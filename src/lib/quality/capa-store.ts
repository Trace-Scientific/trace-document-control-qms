import { Prisma } from "@prisma/client";
import { db } from "../db";
import { canCreateCapaInStatus, QualityCapaValidationError, type CapaAssignmentChange, type CapaAssignmentInput, type CapaEffectivenessHistoryEntry, type CapaRecord, type CapaWorkItem, type EffectivenessCheckRecord, type QualityCapaStore } from "./capa";

// Closure takes the same event lock. Acquire it before any CAPA action lock.
async function lockOpenQualityEvent(tx: Prisma.TransactionClient, organizationId: string, eventId: string) {
  const [event] = await tx.$queryRaw<{ status: string }[]>(Prisma.sql`
    SELECT "status" FROM "QualityEvent"
    WHERE "organizationId" = ${organizationId}::uuid AND "id" = ${eventId}::uuid
    FOR UPDATE
  `);
  if (!event) throw new QualityCapaValidationError("Quality event not found");
  if (event.status === "CLOSED") throw new QualityCapaValidationError("CAPA evidence cannot be changed after quality event closure");
  return event;
}

async function requireAvailableEvidenceFile(tx:Prisma.TransactionClient,organizationId:string,fileId:string|null){
  if(!fileId)return;
  const file=await tx.fileObject.findFirst({where:{organizationId,id:fileId,status:"AVAILABLE"},select:{id:true}});
  if(!file)throw new QualityCapaValidationError("Supporting evidence file must be AVAILABLE in the same tenant");
}

export class PrismaQualityCapaStore implements QualityCapaStore{
  constructor(private readonly reader: Prisma.TransactionClient = db) {}
  list(organizationId:string,eventId:string){return this.reader.$queryRaw<CapaRecord[]>(Prisma.sql`SELECT a.*,trim(concat(u."firstName",' ',u."lastName")) AS "ownerName" FROM "QualityCapaAction" a JOIN "User" u ON u."organizationId"=a."organizationId" AND u."id"=a."ownerUserId" WHERE a."organizationId"=${organizationId}::uuid AND a."eventId"=${eventId}::uuid ORDER BY a."createdAt" ASC`);}
  listAssignmentHistory(organizationId:string,eventId:string){
    return this.reader.$queryRaw<CapaAssignmentChange[]>`
      SELECT h."id",h."capaActionId",h."version",h."previousDueAt",h."nextDueAt",h."reason",h."createdAt",
        trim(concat(old_owner."firstName",' ',old_owner."lastName")) AS "previousOwnerName",
        trim(concat(new_owner."firstName",' ',new_owner."lastName")) AS "nextOwnerName",
        trim(concat(actor."firstName",' ',actor."lastName")) AS "actorName"
      FROM "QualityCapaAssignmentChange" h
      JOIN "User" old_owner ON old_owner."organizationId"=h."organizationId" AND old_owner."id"=h."previousOwnerUserId"
      JOIN "User" new_owner ON new_owner."organizationId"=h."organizationId" AND new_owner."id"=h."nextOwnerUserId"
      JOIN "User" actor ON actor."organizationId"=h."organizationId" AND actor."id"=h."actorUserId"
      WHERE h."organizationId"=${organizationId}::uuid AND h."eventId"=${eventId}::uuid ORDER BY h."version" DESC,h."id"
    `;
  }
  async changeAssignment(input:CapaAssignmentInput & {actorUserId:string}){
    return db.$transaction(async tx=>{
      await lockOpenQualityEvent(tx,input.organizationId,input.eventId);
      const [action]=await tx.$queryRaw<CapaRecord[]>`SELECT * FROM "QualityCapaAction"
        WHERE "organizationId"=${input.organizationId}::uuid AND "eventId"=${input.eventId}::uuid AND "id"=${input.capaActionId}::uuid FOR UPDATE`;
      if(!action||action.status!=="OPEN")throw new QualityCapaValidationError("Only open CAPA actions can be reassigned");
      if(action.assignmentVersion!==input.expectedVersion)throw new QualityCapaValidationError("Assignment changed; refresh and review the current owner and due date");
      const owner=await tx.user.findFirst({where:{organizationId:input.organizationId,id:input.ownerUserId,status:"ACTIVE"},select:{id:true}});
      if(!owner)throw new QualityCapaValidationError("Select an active owner in this laboratory");
      const due=input.dueAt.toISOString().slice(0,10),previousDue=action.dueAt.toISOString().slice(0,10);
      if(action.ownerUserId===input.ownerUserId&&previousDue===due)throw new QualityCapaValidationError("Choose a different owner or due date");
      const [change]=await tx.$queryRaw<{id:string}[]>`INSERT INTO "QualityCapaAssignmentChange"
        ("organizationId","eventId","capaActionId","version","previousOwnerUserId","nextOwnerUserId","previousDueAt","nextDueAt","actorUserId","reason")
        VALUES (${input.organizationId}::uuid,${input.eventId}::uuid,${input.capaActionId}::uuid,${input.expectedVersion+1},
          ${action.ownerUserId}::uuid,${input.ownerUserId}::uuid,${previousDue}::date,${due}::date,${input.actorUserId}::uuid,${input.reason}) RETURNING "id"`;
      const [updated]=await tx.$queryRaw<CapaRecord[]>`SELECT * FROM "QualityCapaAction" WHERE "organizationId"=${input.organizationId}::uuid AND "id"=${input.capaActionId}::uuid`;
      if(!change||!updated||updated.assignmentVersion!==input.expectedVersion+1)throw new QualityCapaValidationError("Assignment change could not be confirmed");
      await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:input.actorUserId,action:"QUALITY_CAPA_ASSIGNMENT_CHANGED",
        entityType:"QualityCapaAction",entityId:input.capaActionId,reason:input.reason,metadata:{eventId:input.eventId,changeId:change.id,
          version:updated.assignmentVersion,previousOwnerUserId:action.ownerUserId,nextOwnerUserId:updated.ownerUserId,previousDueAt:previousDue,nextDueAt:due}}});
      return updated;
    });
  }

  listEffectivenessHistory(organizationId: string, eventId: string) {
    return this.reader.$queryRaw<CapaEffectivenessHistoryEntry[]>(Prisma.sql`
      SELECT e."id", e."capaActionId", e."result", e."evidence", e."evidenceFileId", e."checkedAt",
             TRIM(CONCAT(u."firstName", ' ', u."lastName")) AS "checkerName"
      FROM "QualityEffectivenessCheck" e
      JOIN "QualityCapaAction" a ON a."organizationId" = e."organizationId"
        AND a."eventId" = e."eventId" AND a."id" = e."capaActionId"
      JOIN "User" u ON u."organizationId" = e."organizationId" AND u."id" = e."checkedByUserId"
      WHERE e."organizationId" = ${organizationId}::uuid AND e."eventId" = ${eventId}::uuid
      ORDER BY e."checkedAt" DESC, e."id" DESC
    `);
  }

  listWorklist(organizationId: string) {
    return this.reader.$queryRaw<CapaWorkItem[]>(Prisma.sql`
      SELECT a."id", a."eventId", q."eventNumber", q."summary" AS "eventSummary",
             q."status" AS "eventStatus", a."description", a."ownerUserId",
             TRIM(CONCAT(u."firstName", ' ', u."lastName")) AS "ownerName",
             to_char(a."dueAt", 'YYYY-MM-DD') AS "dueAt",
             to_char(a."completedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS "completedAt",
             CASE
               WHEN a."status" = 'OPEN' THEN 'OPEN'
               WHEN checks."hasFailure" THEN 'FAILED_CHECK'
               ELSE 'NEEDS_CHECK'
             END AS "stage"
      FROM "QualityCapaAction" a
      JOIN "QualityEvent" q ON q."organizationId" = a."organizationId" AND q."id" = a."eventId"
      JOIN "User" u ON u."organizationId" = a."organizationId" AND u."id" = a."ownerUserId"
      LEFT JOIN LATERAL (
        SELECT bool_or(e."result" = 'PASS') AS "hasPass",
               bool_or(e."result" = 'FAIL') AS "hasFailure"
        FROM "QualityEffectivenessCheck" e
        WHERE e."organizationId" = a."organizationId" AND e."eventId" = a."eventId"
          AND e."capaActionId" = a."id" AND a."status" = 'COMPLETED'
      ) checks ON TRUE
      WHERE a."organizationId" = ${organizationId}::uuid AND q."status" <> 'CLOSED'
        AND (a."status" = 'OPEN' OR checks."hasPass" IS NOT TRUE)
      ORDER BY CASE WHEN a."status" = 'OPEN' THEN 0 ELSE 1 END,
               CASE WHEN a."status" = 'OPEN' THEN a."dueAt" END,
               a."completedAt", a."id"
    `);
  }

  async create(input:Parameters<QualityCapaStore["create"]>[0]){
    return db.$transaction(async tx=>{
      const event = await lockOpenQualityEvent(tx, input.organizationId, input.eventId);
      if (!canCreateCapaInStatus(event.status)) {
        throw new QualityCapaValidationError("CAPA actions require an ACTION_REQUIRED or VERIFICATION quality event");
      }
      const owner=await tx.user.findFirst({where:{organizationId:input.organizationId,id:input.ownerUserId,status:"ACTIVE"},select:{id:true}});if(!owner)throw new Error("Access denied");
      const rows=await tx.$queryRaw<CapaRecord[]>(Prisma.sql`INSERT INTO "QualityCapaAction" ("organizationId","eventId","actionType","description","ownerUserId","dueAt","createdByUserId") VALUES (${input.organizationId}::uuid,${input.eventId}::uuid,${input.actionType}::"QualityCapaActionType",${input.description},${input.ownerUserId}::uuid,${input.dueAt.toISOString().slice(0, 10)}::date,${input.actorUserId}::uuid) RETURNING *`);
      const action=rows[0];if(!action)throw new QualityCapaValidationError("CAPA action could not be created");
      await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:input.actorUserId,action:"QUALITY_CAPA_ACTION_CREATED",entityType:"QualityCapaAction",entityId:action.id,metadata:{eventId:input.eventId,actionType:action.actionType,ownerUserId:action.ownerUserId,dueAt:action.dueAt.toISOString().slice(0,10)}}});return action;
    });
  }
  async complete(input:Parameters<QualityCapaStore["complete"]>[0]){
    return db.$transaction(async tx=>{
      await lockOpenQualityEvent(tx, input.organizationId, input.eventId);
      const rows=await tx.$queryRaw<CapaRecord[]>(Prisma.sql`SELECT * FROM "QualityCapaAction" WHERE "organizationId"=${input.organizationId}::uuid AND "eventId"=${input.eventId}::uuid AND "id"=${input.capaActionId}::uuid FOR UPDATE`);
      const action=rows[0];if(!action)throw new QualityCapaValidationError("CAPA action not found");if(action.status!=="OPEN")throw new QualityCapaValidationError("Only open CAPA actions can be completed");
      if(input.expectedAssignmentVersion!==undefined && action.assignmentVersion!==input.expectedAssignmentVersion)throw new QualityCapaValidationError("Assignment changed; refresh and review the current action before recording completion");
      await requireAvailableEvidenceFile(tx,input.organizationId,input.completionEvidenceFileId);
      const updatedRows=await tx.$queryRaw<CapaRecord[]>(Prisma.sql`UPDATE "QualityCapaAction" SET "status"='COMPLETED',"completedAt"=CURRENT_TIMESTAMP,"completionEvidence"=${input.completionEvidence},"completionEvidenceFileId"=${input.completionEvidenceFileId}::uuid WHERE "organizationId"=${input.organizationId}::uuid AND "id"=${input.capaActionId}::uuid RETURNING *`);const updated=updatedRows[0];if(!updated)throw new QualityCapaValidationError("CAPA action could not be completed");
      await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:input.actorUserId,action:"QUALITY_CAPA_ACTION_COMPLETED",entityType:"QualityCapaAction",entityId:updated.id,metadata:{eventId:input.eventId,completionEvidenceFileId:input.completionEvidenceFileId}}});return updated;
    });
  }
  async verify(input:Parameters<QualityCapaStore["verify"]>[0]){
    return db.$transaction(async tx=>{
      await lockOpenQualityEvent(tx, input.organizationId, input.eventId);
      const actions=await tx.$queryRaw<CapaRecord[]>(Prisma.sql`SELECT * FROM "QualityCapaAction" WHERE "organizationId"=${input.organizationId}::uuid AND "eventId"=${input.eventId}::uuid AND "id"=${input.capaActionId}::uuid FOR UPDATE`);const action=actions[0];if(!action)throw new QualityCapaValidationError("CAPA action not found");if(action.status!=="COMPLETED")throw new QualityCapaValidationError("Effectiveness can be checked only after CAPA completion");
      await requireAvailableEvidenceFile(tx,input.organizationId,input.evidenceFileId);
      const rows=await tx.$queryRaw<EffectivenessCheckRecord[]>(Prisma.sql`INSERT INTO "QualityEffectivenessCheck" ("organizationId","eventId","capaActionId","result","evidence","evidenceFileId","checkedByUserId") VALUES (${input.organizationId}::uuid,${input.eventId}::uuid,${input.capaActionId}::uuid,${input.result}::"QualityEffectivenessResult",${input.evidence},${input.evidenceFileId}::uuid,${input.actorUserId}::uuid) RETURNING *`);const check=rows[0];if(!check)throw new QualityCapaValidationError("Effectiveness check could not be recorded");
      await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:input.actorUserId,action:"QUALITY_CAPA_EFFECTIVENESS_RECORDED",entityType:"QualityEffectivenessCheck",entityId:check.id,metadata:{eventId:input.eventId,capaActionId:input.capaActionId,result:input.result,evidenceFileId:input.evidenceFileId}}});return check;
    });
  }
}
