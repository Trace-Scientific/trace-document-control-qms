import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "../db";
import type { AuthorizationContext } from "../security/authorization";
import { canAssignOrganizationWork,type WorkOwner } from "../workspace/work-owners";
import type { AssessmentOutcome } from "./accreditation-workspace";

export const requirementAccountabilityRead=["accreditation.read","requirement_evidence.read"] as const;
const managePermissions=[...requirementAccountabilityRead,"requirement_evidence.manage"];
export const requirementAssignmentInput=z.object({ownerUserId:z.uuid(),expectedVersion:z.number().int().min(0).max(2147483646),reason:z.string().trim().min(1).max(1000)}).strict();
export class RequirementAssignmentError extends Error {}
type AssignmentEntry={version:number;ownerUserId:string;ownerName:string;ownerActive:boolean;reason:string;actorName:string;recordedAt:string};
export type RequirementAccountabilityDetail={active:boolean;canManage:boolean;stage:string;currentEvidenceCount:number;latestOutcome:AssessmentOutcome|null;
  nextExpiry:string|null;history:AssignmentEntry[];owners:WorkOwner[]};

/** One row per active requirement, even when multiple evidence files are mapped.
 * Only current available mapped files count (linked records alone do not satisfy
 * existing assessment gates). Earliest actual expiry is a follow-up reminder,
 * not a declaration that the requirement becomes noncompliant at that instant. */
export function requirementWorkProjection(org:string,asOf:Date,owner?:string,requirementId?:string){
  return Prisma.sql`SELECT r.id,p.id AS "programId",p."programCode"||' · '||r."requirementCode" AS reference,left(r.title,240) AS title,
    a."ownerUserId",a.version IS NULL OR u.status IS DISTINCT FROM 'ACTIVE' AS "assignmentGap",
    evidence.total AS "currentEvidenceCount",assessment.outcome AS "latestOutcome",evidence.expiry AS "nextExpiry",
    evidence.total=0 OR assessment.outcome IS DISTINCT FROM 'COMPLIANT' AS "coverageGap",
    evidence.total=0 OR assessment.outcome IS DISTINCT FROM 'COMPLIANT' OR a.version IS NULL OR u.status IS DISTINCT FROM 'ACTIVE' AS attention,
    concat_ws(' · ',CASE WHEN a.version IS NULL THEN 'Assignment required' WHEN u.status IS DISTINCT FROM 'ACTIVE' THEN 'Owner unavailable; reassignment required' END,
      CASE WHEN evidence.total=0 THEN 'No current available mapped evidence' END,
      CASE WHEN assessment.outcome IS DISTINCT FROM 'COMPLIANT' THEN 'Internal assessment not compliant' END,
      CASE WHEN evidence.expiry IS NOT NULL THEN CASE WHEN evidence.expiry<=${asOf}::timestamptz+interval '30 days'
        THEN 'Current evidence expiring within 30 days' ELSE 'Scheduled evidence expiry review' END END) AS stage
    FROM "AccreditationRequirement" r JOIN "AccreditationProgram" p ON p."organizationId"=r."organizationId" AND p.id=r."accreditationProgramId"
    LEFT JOIN LATERAL(SELECT version,"ownerUserId" FROM "AccreditationRequirementAssignment" a
      WHERE a."organizationId"=r."organizationId" AND a."accreditationRequirementId"=r.id ORDER BY version DESC LIMIT 1) a ON true
    LEFT JOIN "User" u ON u."organizationId"=r."organizationId" AND u.id=a."ownerUserId"
    LEFT JOIN LATERAL(SELECT outcome FROM "RequirementAssessment" a WHERE a."organizationId"=r."organizationId" AND a."accreditationRequirementId"=r.id
      AND a."assessedAt"<=${asOf}::timestamptz ORDER BY a."assessedAt" DESC,a.id DESC LIMIT 1) assessment ON true
    CROSS JOIN LATERAL(SELECT count(*)::int AS total,min(e."expiresAt") AS expiry FROM "RequirementEvidence" e JOIN "FileObject" f
      ON f."organizationId"=e."organizationId" AND f.id=e."evidenceFileId"
      WHERE e."organizationId"=r."organizationId" AND e."accreditationRequirementId"=r.id AND f.status='AVAILABLE'
        AND e."recordedAt"<=${asOf}::timestamptz AND (e."effectiveAt" IS NULL OR e."effectiveAt"<=${asOf}::timestamptz)
        AND (e."expiresAt" IS NULL OR e."expiresAt">=${asOf}::timestamptz)) evidence
    WHERE r."organizationId"=${org}::uuid AND p.status='ACTIVE'
    ${owner?Prisma.sql`AND a."ownerUserId"=${owner}::uuid AND u.status='ACTIVE'`:Prisma.empty}
    ${requirementId?Prisma.sql`AND r.id=${requirementId}::uuid`:Prisma.empty}`;
}

export class RequirementAccountabilityService {
  async detail(context:AuthorizationContext,requirementId:string):Promise<RequirementAccountabilityDetail|null>{
    if(!canAssignOrganizationWork(context,requirementAccountabilityRead))throw Error("Access denied");
    const org=context.organizationId,canManage=canAssignOrganizationWork(context,managePermissions);
    return db.$transaction(async tx=>{
      const [requirement]=await tx.$queryRaw<{active:boolean}[]>`SELECT p.status='ACTIVE' AS active FROM "AccreditationRequirement" r
        JOIN "AccreditationProgram" p ON p."organizationId"=r."organizationId" AND p.id=r."accreditationProgramId"
        WHERE r."organizationId"=${org}::uuid AND r.id=${requirementId}::uuid`;
      if(!requirement)return null;
      const [clock]=await tx.$queryRaw<{asOf:Date}[]>`SELECT CURRENT_TIMESTAMP AS "asOf"`;
      const [work]=await tx.$queryRaw<{stage:string;currentEvidenceCount:number;latestOutcome:AssessmentOutcome|null;nextExpiry:Date|null}[]>(Prisma.sql`
        SELECT stage,"currentEvidenceCount","latestOutcome","nextExpiry" FROM (${requirementWorkProjection(org,clock.asOf,undefined,requirementId)}) w`);
      const history=await tx.$queryRaw<AssignmentEntry[]>`SELECT a.version,a."ownerUserId",concat_ws(' ',u."firstName",u."lastName") AS "ownerName",
        u.status='ACTIVE' AS "ownerActive",a.reason,concat_ws(' ',actor."firstName",actor."lastName") AS "actorName",
        to_char(a."createdAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "recordedAt"
        FROM "AccreditationRequirementAssignment" a JOIN "User" u ON u."organizationId"=a."organizationId" AND u.id=a."ownerUserId"
        JOIN "User" actor ON actor."organizationId"=a."organizationId" AND actor.id=a."actorUserId"
        WHERE a."organizationId"=${org}::uuid AND a."accreditationRequirementId"=${requirementId}::uuid ORDER BY a.version DESC LIMIT 50`;
      const owners=requirement.active&&canManage?await tx.user.findMany({where:{organizationId:org,status:"ACTIVE"},select:{id:true,firstName:true,lastName:true},
        orderBy:[{lastName:"asc"},{firstName:"asc"},{id:"asc"}]}):[];
      return {active:requirement.active,canManage,stage:requirement.active?(work?.stage||"No outstanding evidence review"):"Inactive program",
        currentEvidenceCount:work?.currentEvidenceCount??0,latestOutcome:work?.latestOutcome??null,nextExpiry:work?.nextExpiry?.toISOString()??null,history,owners};
    },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
  }
  async revise(context:AuthorizationContext,requirementId:string,input:z.infer<typeof requirementAssignmentInput>){
    if(!canAssignOrganizationWork(context,managePermissions))throw Error("Access denied");
    const org=context.organizationId,parsed=requirementAssignmentInput.safeParse(input);
    if(!parsed.success)throw new RequirementAssignmentError("Invalid requirement assignment");
    const {ownerUserId,expectedVersion,reason}=parsed.data;
    return db.$transaction(async tx=>{
      const [requirement]=await tx.$queryRaw<{active:boolean}[]>`SELECT p.status='ACTIVE' AS active FROM "AccreditationRequirement" r
        JOIN "AccreditationProgram" p ON p."organizationId"=r."organizationId" AND p.id=r."accreditationProgramId"
        WHERE r."organizationId"=${org}::uuid AND r.id=${requirementId}::uuid FOR UPDATE OF r FOR SHARE OF p`;
      if(!requirement)throw new RequirementAssignmentError("Requirement unavailable");
      if(!requirement.active)throw new RequirementAssignmentError("Requirement is not in an active program");
      const [previous]=await tx.$queryRaw<{version:number;ownerUserId:string}[]>`SELECT version,"ownerUserId" FROM "AccreditationRequirementAssignment"
        WHERE "organizationId"=${org}::uuid AND "accreditationRequirementId"=${requirementId}::uuid ORDER BY version DESC LIMIT 1`;
      if((previous?.version??0)!==expectedVersion)throw new RequirementAssignmentError("Assignment changed; refresh and review before saving");
      if(previous?.ownerUserId===ownerUserId)throw new RequirementAssignmentError("Select a different accountable owner");
      const [owner]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM "User" WHERE "organizationId"=${org}::uuid AND id=${ownerUserId}::uuid AND status='ACTIVE' FOR SHARE`;
      if(!owner)throw new RequirementAssignmentError("Select an active user in this laboratory");
      const [row]=await tx.$queryRaw<{id:string;version:number}[]>`INSERT INTO "AccreditationRequirementAssignment" ("organizationId","accreditationRequirementId",version,"ownerUserId","actorUserId",reason)
        VALUES (${org}::uuid,${requirementId}::uuid,${expectedVersion+1},${ownerUserId}::uuid,${context.userId}::uuid,${reason}) RETURNING id,version`;
      await tx.auditEvent.create({data:{organizationId:org,actorUserId:context.userId,action:"ACCREDITATION_REQUIREMENT_ASSIGNMENT_REVISED",entityType:"AccreditationRequirement",
        entityId:requirementId,reason,metadata:{assignmentId:row.id,version:row.version,ownerUserId,previousOwnerUserId:previous?.ownerUserId??null}}});
      return row;
    });
  }
}
