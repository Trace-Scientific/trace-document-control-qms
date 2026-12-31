import { validationAssignmentFields,validationAssignmentRevision,validationAssignmentHistoryJson,type ValidationAssignmentInput } from "./validation-assignment";
import { laboratoryWorkOwners } from "./work-owners";
import { Prisma } from "@prisma/client";
import type { AuthorizationContext } from "../security/authorization";
import { requireAuthorization } from "../security/authorization";
import { db } from "../db";
import { QmsNotificationRouter } from "../notifications/qms-router";

import { canReadQualityFollowUp,canLinkQualityFollowUp } from "../quality/source-follow-up";
import { qualitySourceFollowUpJson } from "../quality/source-follow-up-store";
import { validationEvidenceAccess } from "./validation-evidence";
import {
  validationTransitionError,
  type ValidationOutcome,
  type ValidationProjectDetail,
  type ValidationProjectSummary,
  type ValidationStatus,
} from "./validation-workspace";

export class LaboratoryValidationError extends Error {}

const notificationRouter=new QmsNotificationRouter();

export class LaboratoryValidationService {
  list(context: AuthorizationContext) {
    const { organizationId } = context;
    requireAuthorization(context, { organizationId, permission: "lab_test.read" });
    return db.$queryRaw<ValidationProjectSummary[]>`
      SELECT id, "projectNumber", title, status FROM "ValidationProject"
      WHERE "organizationId" = ${organizationId}::uuid ORDER BY "createdAt" DESC, id DESC
    `;
  }

  async detail(context: AuthorizationContext, projectId: string) {
    const { organizationId } = context;
    requireAuthorization(context, { organizationId, permission: "lab_test.read" });
    const [project] = await db.$queryRaw<ValidationProjectDetail[]>(Prisma.sql`
      SELECT p.id, p."projectNumber", p.title, p.status, p.objective, m.id AS "methodId",
        m."methodCode", m.name AS "methodName", m.status AS "methodStatus", v."versionLabel",
        ${validationAssignmentHistoryJson(Prisma.sql`p`)} AS "assignmentHistory",
        ${canLinkQualityFollowUp(context,"VALIDATION_RESULT")} AS "canLinkQualityFollowUp",
        COALESCE((
          SELECT json_agg(json_build_object(
            'id', c.id, 'criterionCode', c."criterionCode", 'description', c.description,
            'acceptanceRule', c."acceptanceRule", 'result', CASE WHEN r.id IS NOT NULL THEN json_build_object(
              'id', r.id, 'outcome', r.outcome, 'observedResult', r."observedResult",
              'qualityFollowUp', ${qualitySourceFollowUpJson("VALIDATION_RESULT",Prisma.sql`r`,canReadQualityFollowUp(context,"VALIDATION_RESULT"))},
              'recordedAt', r."recordedAt", 'evidence', CASE WHEN f.id IS NOT NULL THEN json_build_object(
                'name', f."originalName", 'available', f.status = 'AVAILABLE'
              ) END
            ) END
          ) ORDER BY c."criterionCode", c.id)
          FROM "ValidationCriterion" c
          LEFT JOIN "ValidationResult" r ON r."organizationId" = c."organizationId"
            AND r."validationProjectId" = c."validationProjectId" AND r."validationCriterionId" = c.id
          LEFT JOIN "FileObject" f ON f."organizationId" = r."organizationId"
            AND f.id = r."evidenceFileId" AND ${validationEvidenceAccess(context)}
          WHERE c."organizationId" = p."organizationId" AND c."validationProjectId" = p.id
        ), '[]'::json) AS criteria,
        COALESCE((
          SELECT json_agg(json_build_object('id', a.id, 'toStatus', a."toStatus", 'reason', a.reason,
            'recordedAt', a."createdAt") ORDER BY a."createdAt" DESC, a.id DESC)
          FROM "ValidationProjectActionEvent" a
          WHERE a."organizationId" = p."organizationId" AND a."validationProjectId" = p.id
        ), '[]'::json) AS history
      FROM "ValidationProject" p
      JOIN "LaboratoryMethod" m ON m."organizationId" = p."organizationId" AND m.id = p."laboratoryMethodId"
      JOIN "LaboratoryMethodVersion" v
        ON v."organizationId" = p."organizationId" AND v.id = p."laboratoryMethodVersionId"
      WHERE p."organizationId" = ${organizationId}::uuid AND p.id = ${projectId}::uuid
    `);
    return project ?? null;
  }

  async createProject(context:AuthorizationContext,input:{organizationId:string;projectNumber:string;laboratoryMethodId:string;laboratoryMethodVersionId:string;title:string;objective:string;assignment?:ValidationAssignmentInput}){
    requireAuthorization(context,{organizationId:input.organizationId,permission:"lab_test.manage"});
    const assignment=input.assignment?validationAssignmentFields.safeParse(input.assignment):null;
    if(assignment){requireAuthorization(context,{organizationId:input.organizationId,permission:"lab_test.read"});if(!assignment.success)throw new LaboratoryValidationError("Invalid initial assignment");}
    const projectNumber=input.projectNumber.trim(),title=input.title.trim(),objective=input.objective.trim();
    if(!projectNumber||!title||!objective)throw new LaboratoryValidationError("Project number, title, and objective are required");
    return db.$transaction(async tx=>{
      const method=(await tx.$queryRaw<Array<{id:string;status:string}>>(Prisma.sql`SELECT id,status FROM "LaboratoryMethod" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.laboratoryMethodId}::uuid`))[0];
      if(!method||method.status==="RETIRED")throw new LaboratoryValidationError("Laboratory method not found or retired");
      const version=(await tx.$queryRaw<Array<{id:string;laboratoryMethodId:string}>>(Prisma.sql`SELECT id,"laboratoryMethodId" FROM "LaboratoryMethodVersion" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.laboratoryMethodVersionId}::uuid`))[0];
      if(!version||version.laboratoryMethodId!==input.laboratoryMethodId)throw new LaboratoryValidationError("Method version does not belong to selected method");
      const row=(await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`INSERT INTO "ValidationProject" ("organizationId","projectNumber","laboratoryMethodId","laboratoryMethodVersionId",title,objective,"createdByUserId") VALUES (${input.organizationId}::uuid,${projectNumber},${input.laboratoryMethodId}::uuid,${input.laboratoryMethodVersionId}::uuid,${title},${objective},${context.userId}::uuid) ON CONFLICT ("organizationId","projectNumber") DO NOTHING RETURNING id`))[0];
      if(!row)throw new LaboratoryValidationError("This project number is already in use.");
      if(assignment?.success)await this.appendAssignment(tx,context,input.organizationId,row.id,assignment.data,0,"Initial project assignment");
      await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:context.userId,action:"VALIDATION_PROJECT_CREATED",entityType:"ValidationProject",entityId:row.id,metadata:{projectNumber,laboratoryMethodId:input.laboratoryMethodId,laboratoryMethodVersionId:input.laboratoryMethodVersionId}}});
      await notificationRouter.publishConfigured(tx,{organizationId:input.organizationId,topicKey:"laboratory.validation.project.created",eventKey:`validation-project:${row.id}:created`,payload:{validationProjectId:row.id,projectNumber,laboratoryMethodId:input.laboratoryMethodId,laboratoryMethodVersionId:input.laboratoryMethodVersionId}});
      return row;
    });
  }

  assignmentOwners(context:AuthorizationContext){return laboratoryWorkOwners(context);}

  async reviseAssignment(context:AuthorizationContext,input:ValidationAssignmentInput&{organizationId:string;validationProjectId:string;expectedVersion:number;reason:string}){
    for(const permission of ["lab_test.read","lab_test.manage"])requireAuthorization(context,{organizationId:input.organizationId,permission});
    const parsed=validationAssignmentRevision.safeParse({operation:"revise-assignment",validationProjectId:input.validationProjectId,
      ownerUserId:input.ownerUserId,dueOn:input.dueOn,expectedVersion:input.expectedVersion,reason:input.reason});
    if(!parsed.success)throw new LaboratoryValidationError("Invalid assignment revision");
    return db.$transaction(tx=>this.appendAssignment(tx,context,input.organizationId,parsed.data.validationProjectId,parsed.data,parsed.data.expectedVersion,parsed.data.reason));
  }

  private async appendAssignment(tx:Prisma.TransactionClient,context:AuthorizationContext,org:string,projectId:string,assignment:ValidationAssignmentInput,expectedVersion:number,reason:string){
    const [project]=await tx.$queryRaw<{status:ValidationStatus}[]>`SELECT status FROM "ValidationProject"
      WHERE "organizationId"=${org}::uuid AND id=${projectId}::uuid FOR UPDATE`;
    if(!project)throw new LaboratoryValidationError("Validation project unavailable");
    if(project.status!=="DRAFT"&&project.status!=="IN_PROGRESS")throw new LaboratoryValidationError("Validation project is no longer active");
    const [previous]=await tx.$queryRaw<{version:number;ownerUserId:string;dueOn:string}[]>`SELECT version,"ownerUserId","dueOn"::text
      FROM "ValidationProjectAssignment" WHERE "organizationId"=${org}::uuid AND "projectId"=${projectId}::uuid ORDER BY version DESC LIMIT 1`;
    if((previous?.version??0)!==expectedVersion)throw new LaboratoryValidationError("Assignment changed; refresh and review before saving");
    if(previous?.ownerUserId===assignment.ownerUserId&&previous.dueOn===assignment.dueOn)throw new LaboratoryValidationError("Change the owner or due date");
    const [owner]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM "User" WHERE "organizationId"=${org}::uuid AND id=${assignment.ownerUserId}::uuid AND status='ACTIVE' FOR SHARE`;
    if(!owner)throw new LaboratoryValidationError("Select an active user in this laboratory");
    const [row]=await tx.$queryRaw<{id:string;version:number}[]>`INSERT INTO "ValidationProjectAssignment"
      ("organizationId","projectId",version,"ownerUserId","dueOn",reason,"actorUserId")
      VALUES (${org}::uuid,${projectId}::uuid,${expectedVersion+1},${owner.id}::uuid,${assignment.dueOn}::date,${reason},${context.userId}::uuid) RETURNING id,version`;
    await tx.auditEvent.create({data:{organizationId:org,actorUserId:context.userId,action:"VALIDATION_PROJECT_ASSIGNMENT_REVISED",
      entityType:"ValidationProject",entityId:projectId,reason,metadata:{assignmentId:row.id,version:row.version,ownerUserId:owner.id,dueOn:assignment.dueOn,
      previousOwnerUserId:previous?.ownerUserId??null,previousDueOn:previous?.dueOn??null}}});
    return row;
  }

  async addCriterion(context:AuthorizationContext,input:{organizationId:string;validationProjectId:string;criterionCode:string;description:string;acceptanceRule:string}){
    requireAuthorization(context,{organizationId:input.organizationId,permission:"lab_test.manage"});
    const criterionCode=input.criterionCode.trim(),description=input.description.trim(),acceptanceRule=input.acceptanceRule.trim();
    if(!criterionCode||!description||!acceptanceRule)throw new LaboratoryValidationError("Criterion code, description, and acceptance rule are required");
    return db.$transaction(async tx=>{
      const project=(await tx.$queryRaw<Array<{status:string}>>(Prisma.sql`SELECT status FROM "ValidationProject" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.validationProjectId}::uuid FOR UPDATE`))[0];
      if(!project||project.status!=="DRAFT")throw new LaboratoryValidationError("Criteria may only be added while validation project is DRAFT");
      const row=(await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`INSERT INTO "ValidationCriterion" ("organizationId","validationProjectId","criterionCode",description,"acceptanceRule") VALUES (${input.organizationId}::uuid,${input.validationProjectId}::uuid,${criterionCode},${description},${acceptanceRule}) ON CONFLICT ("organizationId","validationProjectId","criterionCode") DO NOTHING RETURNING id`))[0];
      if(!row)throw new LaboratoryValidationError("This criterion code is already in use on the project.");
      await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:context.userId,action:"VALIDATION_CRITERION_CREATED",entityType:"ValidationProject",entityId:input.validationProjectId,metadata:{criterionId:row.id,criterionCode}}});
      return row;
    });
  }

  async transitionProject(context:AuthorizationContext,input:{organizationId:string;validationProjectId:string;toStatus:"IN_PROGRESS"|"COMPLETED"|"CANCELLED";reason:string}){
    requireAuthorization(context,{organizationId:input.organizationId,permission:"lab_test.manage"});
    const reason=input.reason.trim(); if(!reason)throw new LaboratoryValidationError("Transition reason is required");
    return db.$transaction(async tx=>{
      const current=(await tx.$queryRaw<Array<{status:ValidationStatus}>>(Prisma.sql`SELECT status FROM "ValidationProject" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.validationProjectId}::uuid FOR UPDATE`))[0];
      if(!current)throw new LaboratoryValidationError("Validation project not found");
      const results = await tx.$queryRaw<{ outcome: ValidationOutcome | null }[]>`
        SELECT r.outcome FROM "ValidationCriterion" c
        LEFT JOIN "ValidationResult" r ON r."organizationId" = c."organizationId"
          AND r."validationProjectId" = c."validationProjectId" AND r."validationCriterionId" = c.id
        WHERE c."organizationId" = ${input.organizationId}::uuid AND c."validationProjectId" = ${input.validationProjectId}::uuid
      `;
      const error = validationTransitionError(current.status, input.toStatus, results.map(result => result.outcome));
      if (error) throw new LaboratoryValidationError(error);
      const nowColumn=input.toStatus==="IN_PROGRESS"?Prisma.sql`,"startedAt"=COALESCE("startedAt",CURRENT_TIMESTAMP)`:input.toStatus==="COMPLETED"?Prisma.sql`,"completedAt"=CURRENT_TIMESTAMP`:Prisma.empty;
      await tx.$executeRaw(Prisma.sql`UPDATE "ValidationProject" SET status=${input.toStatus}::"ValidationProjectStatus","updatedAt"=CURRENT_TIMESTAMP ${nowColumn} WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.validationProjectId}::uuid`);
      await tx.$executeRaw(Prisma.sql`INSERT INTO "ValidationProjectActionEvent" ("organizationId","validationProjectId",action,"fromStatus","toStatus",reason,"actorUserId") VALUES (${input.organizationId}::uuid,${input.validationProjectId}::uuid,${input.toStatus},${current.status}::"ValidationProjectStatus",${input.toStatus}::"ValidationProjectStatus",${reason},${context.userId}::uuid)`);
      await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:context.userId,action:`VALIDATION_PROJECT_${input.toStatus}`,entityType:"ValidationProject",entityId:input.validationProjectId,reason,metadata:{fromStatus:current.status,toStatus:input.toStatus}}});
      await notificationRouter.publishConfigured(tx,{organizationId:input.organizationId,topicKey:"laboratory.validation.project.status",eventKey:`validation-project:${input.validationProjectId}:status:${input.toStatus}`,payload:{validationProjectId:input.validationProjectId,fromStatus:current.status,toStatus:input.toStatus,reason}});
      return{status:input.toStatus};
    });
  }

  async recordResult(context:AuthorizationContext,input:{organizationId:string;validationProjectId:string;validationCriterionId:string;outcome:"PASS"|"FAIL";observedResult:string;evidenceFileId?:string|null}){
    requireAuthorization(context,{organizationId:input.organizationId,permission:"lab_test.manage"});
    const observedResult=input.observedResult.trim(); if(!observedResult)throw new LaboratoryValidationError("Observed result is required");
    return db.$transaction(async tx=>{
      const project=(await tx.$queryRaw<Array<{status:string}>>(Prisma.sql`SELECT status FROM "ValidationProject" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.validationProjectId}::uuid FOR UPDATE`))[0];
      if(!project||project.status!=="IN_PROGRESS")throw new LaboratoryValidationError("Results may only be recorded while validation project is IN_PROGRESS");
      const [criterion] = await tx.$queryRaw<{ hasResult: boolean }[]>`
        SELECT EXISTS (SELECT 1 FROM "ValidationResult" r WHERE r."organizationId" = c."organizationId"
          AND r."validationProjectId" = c."validationProjectId" AND r."validationCriterionId" = c.id) AS "hasResult"
        FROM "ValidationCriterion" c WHERE c."organizationId" = ${input.organizationId}::uuid
          AND c."validationProjectId" = ${input.validationProjectId}::uuid AND c.id = ${input.validationCriterionId}::uuid
      `;
      if (!criterion) throw new LaboratoryValidationError("Criterion does not belong to this project.");
      if (criterion.hasResult) throw new LaboratoryValidationError("This criterion already has a recorded result.");
      if (input.evidenceFileId) {
        const [file] = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
          SELECT f.id FROM "FileObject" f
          WHERE f."organizationId" = ${input.organizationId}::uuid AND f.id = ${input.evidenceFileId}::uuid
            AND f.status = 'AVAILABLE' AND ${validationEvidenceAccess(context)}
          FOR SHARE OF f
        `);
        if (!file) throw new LaboratoryValidationError("Select a permitted evidence file that has passed malware scanning.");
      }
      const row=(await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`INSERT INTO "ValidationResult" ("organizationId","validationProjectId","validationCriterionId",outcome,"observedResult","evidenceFileId","recordedByUserId") VALUES (${input.organizationId}::uuid,${input.validationProjectId}::uuid,${input.validationCriterionId}::uuid,${input.outcome}::"ValidationResultOutcome",${observedResult},${input.evidenceFileId??null}::uuid,${context.userId}::uuid) RETURNING id`))[0];
      if(!row)throw new LaboratoryValidationError("Validation result could not be recorded");
      await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:context.userId,action:"VALIDATION_RESULT_RECORDED",entityType:"ValidationProject",entityId:input.validationProjectId,metadata:{validationResultId:row.id,validationCriterionId:input.validationCriterionId,outcome:input.outcome,evidenceFileId:input.evidenceFileId??null}}});
      await notificationRouter.publishConfigured(tx,{organizationId:input.organizationId,topicKey:"laboratory.validation.result.recorded",eventKey:`validation-result:${row.id}:recorded`,payload:{validationProjectId:input.validationProjectId,validationResultId:row.id,validationCriterionId:input.validationCriterionId,outcome:input.outcome}});
      return row;
    });
  }

  async activateValidatedMethod(context:AuthorizationContext,input:{organizationId:string;laboratoryMethodId:string;validationProjectId?:string;reason:string}){
    requireAuthorization(context,{organizationId:input.organizationId,permission:"lab_test.manage"});
    const reason=input.reason.trim(); if(!reason)throw new LaboratoryValidationError("Activation reason is required");
    return db.$transaction(async tx=>{
      const method=(await tx.$queryRaw<Array<{status:"DRAFT"|"ACTIVE"|"RETIRED";laboratoryTestId:string}>>(Prisma.sql`SELECT status,"laboratoryTestId" FROM "LaboratoryMethod" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.laboratoryMethodId}::uuid FOR UPDATE`))[0];
      if(!method||method.status!=="DRAFT")throw new LaboratoryValidationError("Only DRAFT methods may be activated");
      const [project] = await tx.$queryRaw<{ id: string; laboratoryMethodVersionId: string }[]>(Prisma.sql`
        SELECT id, "laboratoryMethodVersionId" FROM "ValidationProject"
        WHERE "organizationId" = ${input.organizationId}::uuid AND "laboratoryMethodId" = ${input.laboratoryMethodId}::uuid
          AND status = 'COMPLETED'
          ${input.validationProjectId ? Prisma.sql`AND id = ${input.validationProjectId}::uuid` : Prisma.empty}
        ORDER BY "completedAt" DESC, id DESC LIMIT 1
      `);
      if (!project) throw new LaboratoryValidationError("Method activation requires a completed passing validation project.");
      await tx.$executeRaw(Prisma.sql`UPDATE "LaboratoryMethod" SET status='ACTIVE',"updatedAt"=CURRENT_TIMESTAMP WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.laboratoryMethodId}::uuid`);
      await tx.$executeRaw(Prisma.sql`INSERT INTO "LaboratoryMethodStatusChange" ("organizationId","laboratoryMethodId","fromStatus","toStatus",reason,"actorUserId") VALUES (${input.organizationId}::uuid,${input.laboratoryMethodId}::uuid,'DRAFT','ACTIVE',${reason},${context.userId}::uuid)`);
      const test=(await tx.$queryRaw<Array<{status:string}>>(Prisma.sql`SELECT status FROM "LaboratoryTest" WHERE "organizationId"=${input.organizationId}::uuid AND id=${method.laboratoryTestId}::uuid FOR UPDATE`))[0];
      if(test?.status==="DRAFT"){
        await tx.$executeRaw(Prisma.sql`UPDATE "LaboratoryTest" SET status='ACTIVE',"updatedAt"=CURRENT_TIMESTAMP WHERE "organizationId"=${input.organizationId}::uuid AND id=${method.laboratoryTestId}::uuid`);
        await tx.$executeRaw(Prisma.sql`INSERT INTO "LaboratoryTestStatusChange" ("organizationId","laboratoryTestId","fromStatus","toStatus",reason,"actorUserId") VALUES (${input.organizationId}::uuid,${method.laboratoryTestId}::uuid,'DRAFT','ACTIVE',${reason},${context.userId}::uuid)`);
      }
      await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:context.userId,action:"LABORATORY_METHOD_ACTIVATED",entityType:"LaboratoryMethod",entityId:input.laboratoryMethodId,reason,metadata:{laboratoryTestId:method.laboratoryTestId,validationProjectId:project.id,laboratoryMethodVersionId:project.laboratoryMethodVersionId}}});
      await notificationRouter.publishConfigured(tx,{organizationId:input.organizationId,topicKey:"laboratory.method.activated",eventKey:`laboratory-method:${input.laboratoryMethodId}:activated`,payload:{laboratoryMethodId:input.laboratoryMethodId,laboratoryTestId:method.laboratoryTestId,reason}});
      return{methodStatus:"ACTIVE" as const,testStatus:"ACTIVE" as const};
    });
  }
}
