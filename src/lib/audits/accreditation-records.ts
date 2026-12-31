import { auditAssignmentHistoryJson } from "./audit-work-assignment";
import { db } from "../db";
import { Prisma } from "@prisma/client";
import { canReadQualityFollowUp,canLinkQualityFollowUp } from "../quality/source-follow-up";
import { qualitySourceFollowUpJson } from "../quality/source-follow-up-store";
import { evaluateAuthorization, requireAuthorization, type AuthorizationContext } from "../security/authorization";
import type { AccreditationProgram, AuditRecord, AuditSummary, Requirement } from "./accreditation-workspace";

export function accreditationPermissions(context: AuthorizationContext) {
  const allows = (permission: string) => evaluateAuthorization(context, { organizationId: context.organizationId, permission }).allowed;
  return {
    auditRead: allows("audit.read"), auditManage: allows("audit.manage"),
    programRead: allows("accreditation.read"), programManage: allows("accreditation.manage"),
    evidenceRead: allows("requirement_evidence.read"), evidenceManage: allows("requirement_evidence.manage"),
    reportExport: allows("report.export"),
  };
}

export async function listAccreditationWork(context: AuthorizationContext) {
  const { organizationId } = context;
  const permissions = accreditationPermissions(context);
  const [programs, audits, assignmentOwners] = await Promise.all([
    permissions.programRead || permissions.evidenceRead ? db.$queryRaw<AccreditationProgram[]>`
      SELECT id, "programCode", name, "authorityName", status FROM "AccreditationProgram"
      WHERE "organizationId" = ${organizationId}::uuid ORDER BY "programCode", id
    ` : [],
    permissions.auditRead ? db.$queryRaw<AuditSummary[]>`
      SELECT id, "auditNumber", title, status FROM "Audit" WHERE "organizationId" = ${organizationId}::uuid
      ORDER BY (status IN ('PLANNED', 'IN_PROGRESS')) DESC, "scheduledStartAt" DESC NULLS LAST, "createdAt" DESC, id
    ` : [],
    permissions.auditRead && permissions.auditManage ? db.user.findMany({
      where:{organizationId,status:"ACTIVE"},select:{id:true,firstName:true,lastName:true},
      orderBy:[{lastName:"asc"},{firstName:"asc"},{id:"asc"}],
    }) : [],
  ]);
  return { permissions, programs, audits, assignmentOwners };
}

export async function listProgramRequirements(context: AuthorizationContext, programId: string) {
  const { organizationId } = context;
  requireAuthorization(context, { organizationId, permission: "accreditation.read" });
  const [program] = await db.$queryRaw<{ requirements: Requirement[] }[]>`
    SELECT COALESCE(json_agg(json_build_object('id', r.id, 'requirementCode', r."requirementCode", 'title', r.title,
      'requirementText', r."requirementText") ORDER BY r."requirementCode", r.id) FILTER (WHERE r.id IS NOT NULL), '[]'::json) AS requirements
    FROM "AccreditationProgram" p LEFT JOIN "AccreditationRequirement" r
      ON r."organizationId" = p."organizationId" AND r."accreditationProgramId" = p.id
    WHERE p."organizationId" = ${organizationId}::uuid AND p.id = ${programId}::uuid GROUP BY p.id
  `;
  return program?.requirements ?? null;
}

export async function getAuditRecord(context: AuthorizationContext, auditId: string) {
  const { organizationId } = context;
  requireAuthorization(context, { organizationId, permission: "audit.read" });
  const { programRead } = accreditationPermissions(context);
  const canReadFollowUp=canReadQualityFollowUp(context,"AUDIT_FINDING");
  const canLinkFollowUp=canLinkQualityFollowUp(context,"AUDIT_FINDING");
  const [audit] = await db.$queryRaw<AuditRecord[]>`
    SELECT a.id, a."auditNumber", a.title, a.status, a.scope, a."scheduledStartAt", p.name AS "programName",
      p.id AS "programId", ${auditAssignmentHistoryJson(Prisma.sql`a`,Prisma.sql`NULL::uuid`)} AS "assignmentHistory", ${canLinkFollowUp} AS "canLinkQualityFollowUp",
      COALESCE((
        SELECT json_agg(json_build_object('id', r.id, 'requirementCode', r."requirementCode", 'title', r.title)
          ORDER BY r."requirementCode", r.id)
        FROM "AccreditationRequirement" r
        WHERE r."organizationId" = p."organizationId" AND r."accreditationProgramId" = p.id
      ), '[]'::json) AS requirements,
      COALESCE((
        SELECT json_agg(json_build_object('id', f.id, 'findingNumber', f."findingNumber", 'description', f.description,
          'severity', f.severity, 'status', f.status, 'assignmentHistory', ${auditAssignmentHistoryJson(Prisma.sql`a`,Prisma.sql`f.id`)}, 'qualityFollowUp', ${qualitySourceFollowUpJson("AUDIT_FINDING",Prisma.sql`f`,canReadFollowUp)}, 'requirementCode', r."requirementCode", 'requirementId', r.id, 'history', COALESCE((
            SELECT json_agg(json_build_object('id', h.id, 'status', h."toStatus", 'reason', h.reason,
              'recordedAt', h."createdAt") ORDER BY h."createdAt" DESC, h.id DESC)
            FROM "AuditFindingStatusChange" h WHERE h."organizationId" = f."organizationId" AND h."auditFindingId" = f.id
          ), '[]'::json)) ORDER BY f."findingNumber", f.id)
        FROM "AuditFinding" f LEFT JOIN "AccreditationRequirement" r
          ON ${programRead} AND r."organizationId" = f."organizationId" AND r.id = f."requirementId"
        WHERE f."organizationId" = a."organizationId" AND f."auditId" = a.id
      ), '[]'::json) AS findings,
      COALESCE((
        SELECT json_agg(json_build_object('id', h.id, 'status', h."toStatus", 'reason', h.reason,
          'recordedAt', h."createdAt") ORDER BY h."createdAt" DESC, h.id DESC)
        FROM "AuditStatusChange" h WHERE h."organizationId" = a."organizationId" AND h."auditId" = a.id
      ), '[]'::json) AS history
    FROM "Audit" a LEFT JOIN "AccreditationProgram" p
      ON ${programRead} AND p."organizationId" = a."organizationId" AND p.id = a."accreditationProgramId"
    WHERE a."organizationId" = ${organizationId}::uuid AND a.id = ${auditId}::uuid
  `;
  return audit ?? null;
}
