import { Prisma } from "@prisma/client";
import { db } from "../db";
import type { AuthorizationContext } from "../security/authorization";
import { requireAuthorization } from "../security/authorization";

import { accreditationFileAccess } from "./accreditation-files";
import type { AssessmentOutcome, EvidenceType, RequirementCoverage, RequirementEvidenceRecord } from "./accreditation-workspace";

export class RequirementEvidenceError extends Error {}

const currentEvidence = Prisma.sql`f.status = 'AVAILABLE'
  AND (e."effectiveAt" IS NULL OR e."effectiveAt" <= CURRENT_TIMESTAMP)
  AND (e."expiresAt" IS NULL OR e."expiresAt" >= CURRENT_TIMESTAMP)`;

export class RequirementEvidenceService {
  async addEvidence(context:AuthorizationContext,input:{organizationId:string;accreditationRequirementId:string;evidenceFileId:string;evidenceType:EvidenceType;description:string;effectiveAt?:string|null;expiresAt?:string|null}){
    requireAuthorization(context,{organizationId:input.organizationId,permission:"requirement_evidence.manage"});
    const description=input.description.trim();
    if (input.effectiveAt && input.expiresAt && Date.parse(input.effectiveAt) > Date.parse(input.expiresAt)) {
      throw new RequirementEvidenceError("Expiration must be on or after the effective time.");
    }
    if(!description)throw new RequirementEvidenceError("Evidence description is required");
    return db.$transaction(async tx=>{
      const requirement=(await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`SELECT id FROM "AccreditationRequirement" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.accreditationRequirementId}::uuid`))[0];
      if(!requirement)throw new RequirementEvidenceError("Accreditation requirement not found");
      const [file] = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT f.id FROM "FileObject" f WHERE f."organizationId" = ${input.organizationId}::uuid
          AND f.id = ${input.evidenceFileId}::uuid AND f.status = 'AVAILABLE' AND ${accreditationFileAccess(context)}
        FOR SHARE OF f
      `);
      if (!file) throw new RequirementEvidenceError("Select permitted evidence that has passed malware scanning.");
      const row=(await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`INSERT INTO "RequirementEvidence" ("organizationId","accreditationRequirementId","evidenceFileId","evidenceType",description,"effectiveAt","expiresAt","recordedByUserId") VALUES (${input.organizationId}::uuid,${input.accreditationRequirementId}::uuid,${input.evidenceFileId}::uuid,${input.evidenceType}::"RequirementEvidenceType",${description},${input.effectiveAt??null}::timestamptz,${input.expiresAt??null}::timestamptz,${context.userId}::uuid) RETURNING id`))[0];
      if(!row)throw new RequirementEvidenceError("Requirement evidence could not be recorded");
      await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:context.userId,action:"REQUIREMENT_EVIDENCE_RECORDED",entityType:"RequirementEvidence",entityId:row.id,metadata:{accreditationRequirementId:input.accreditationRequirementId,evidenceFileId:input.evidenceFileId,evidenceType:input.evidenceType}}});
      return row;
    });
  }

  async assessRequirement(context:AuthorizationContext,input:{organizationId:string;accreditationRequirementId:string;outcome:AssessmentOutcome;rationale:string}){
    requireAuthorization(context,{organizationId:input.organizationId,permission:"requirement_evidence.manage"});
    const rationale=input.rationale.trim();
    if(!rationale)throw new RequirementEvidenceError("Assessment rationale is required");
    return db.$transaction(async tx=>{
      const requirement=(await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`SELECT id FROM "AccreditationRequirement" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.accreditationRequirementId}::uuid`))[0];
      if(!requirement)throw new RequirementEvidenceError("Accreditation requirement not found");
      if(input.outcome==="COMPLIANT"){
        const [evidence] = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
          SELECT e.id FROM "RequirementEvidence" e JOIN "FileObject" f
            ON f."organizationId" = e."organizationId" AND f.id = e."evidenceFileId"
          WHERE e."organizationId" = ${input.organizationId}::uuid
            AND e."accreditationRequirementId" = ${input.accreditationRequirementId}::uuid AND ${currentEvidence}
          ORDER BY e.id LIMIT 1 FOR SHARE OF f
        `);
        if (!evidence) throw new RequirementEvidenceError("A compliant assessment requires at least one current, available evidence file.");

      }
      const row=(await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`INSERT INTO "RequirementAssessment" ("organizationId","accreditationRequirementId",outcome,rationale,"assessedByUserId") VALUES (${input.organizationId}::uuid,${input.accreditationRequirementId}::uuid,${input.outcome}::"RequirementAssessmentOutcome",${rationale},${context.userId}::uuid) RETURNING id`))[0];
      if(!row)throw new RequirementEvidenceError("Requirement assessment could not be recorded");
      await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:context.userId,action:"REQUIREMENT_ASSESSED",entityType:"RequirementAssessment",entityId:row.id,reason:rationale,metadata:{accreditationRequirementId:input.accreditationRequirementId,outcome:input.outcome}}});
      return row;
    });
  }

  async listCoverage(context:AuthorizationContext,input:{organizationId:string;accreditationProgramId:string}, client: Prisma.TransactionClient = db, limit?: number){
    requireAuthorization(context,{organizationId:input.organizationId,permission:"requirement_evidence.read"});
    return client.$queryRaw<RequirementCoverage[]>(Prisma.sql`
      SELECT r.id,r."requirementCode",r.title,
        COALESCE(e."evidenceCount",0)::integer AS "evidenceCount",
        COALESCE(e."currentEvidenceCount",0)::integer AS "currentEvidenceCount",
        a.outcome AS "latestOutcome",a."assessedAt"
      FROM "AccreditationRequirement" r
      LEFT JOIN LATERAL (
        SELECT count(*) AS "evidenceCount", count(*) FILTER (WHERE ${currentEvidence}) AS "currentEvidenceCount"
        FROM "RequirementEvidence" e JOIN "FileObject" f ON f."organizationId" = e."organizationId" AND f.id = e."evidenceFileId"
        WHERE e."organizationId"=r."organizationId" AND e."accreditationRequirementId"=r.id
      ) e ON true
      LEFT JOIN LATERAL (
        SELECT outcome,"assessedAt" FROM "RequirementAssessment" a
        WHERE a."organizationId"=r."organizationId" AND a."accreditationRequirementId"=r.id
        ORDER BY "assessedAt" DESC,id DESC LIMIT 1
      ) a ON true
      WHERE r."organizationId"=${input.organizationId}::uuid AND r."accreditationProgramId"=${input.accreditationProgramId}::uuid
      ORDER BY r."requirementCode" ${limit === undefined ? Prisma.empty : Prisma.sql`LIMIT ${limit}`}`);
  }
  async detail(context: AuthorizationContext, requirementId: string) {
    const { organizationId } = context;
    requireAuthorization(context, { organizationId, permission: "requirement_evidence.read" });
    const [record] = await db.$queryRaw<RequirementEvidenceRecord[]>(Prisma.sql`
      SELECT COALESCE((
        SELECT json_agg(json_build_object('id', e.id, 'evidenceType', e."evidenceType", 'description', e.description,
          'effectiveAt', e."effectiveAt", 'expiresAt', e."expiresAt",
          'state', CASE WHEN f.status <> 'AVAILABLE' THEN 'UNAVAILABLE'
            WHEN e."effectiveAt" > CURRENT_TIMESTAMP THEN 'FUTURE'
            WHEN e."expiresAt" < CURRENT_TIMESTAMP THEN 'EXPIRED' ELSE 'CURRENT' END,
          'file', CASE WHEN ${accreditationFileAccess(context)} THEN json_build_object(
            'name', f."originalName", 'available', f.status = 'AVAILABLE'
          ) END
        ) ORDER BY e."recordedAt" DESC, e.id DESC)
        FROM "RequirementEvidence" e JOIN "FileObject" f ON f."organizationId" = e."organizationId" AND f.id = e."evidenceFileId"
        WHERE e."organizationId" = r."organizationId" AND e."accreditationRequirementId" = r.id
      ), '[]'::json) AS evidence,
      COALESCE((
        SELECT json_agg(json_build_object('id', a.id, 'outcome', a.outcome, 'rationale', a.rationale, 'assessedAt', a."assessedAt")
          ORDER BY a."assessedAt" DESC, a.id DESC)
        FROM "RequirementAssessment" a
        WHERE a."organizationId" = r."organizationId" AND a."accreditationRequirementId" = r.id
      ), '[]'::json) AS assessments
      FROM "AccreditationRequirement" r WHERE r."organizationId" = ${organizationId}::uuid AND r.id = ${requirementId}::uuid
    `);
    return record ?? null;
  }

}
