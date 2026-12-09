import { Prisma } from "@prisma/client";
import { db } from "../db";
import { evaluateAuthorization, type AuthorizationContext } from "../security/authorization";

const proficiencyUpload = Prisma.sql`EXISTS (
  SELECT 1 FROM "AuditEvent" upload WHERE upload."organizationId" = f."organizationId"
    AND upload."entityId" = f.id AND upload."entityType" = 'FileObject'
    AND upload."action" = 'EVIDENCE_FILE_UPLOADED_PENDING_SCAN'
    AND upload."newHash" = f.sha256 AND upload.metadata->>'evidenceDomain' = 'PROFICIENCY-TESTING'
)`;

function proficiencyFileAccess(context: AuthorizationContext) {
  const canReadDocuments = evaluateAuthorization(context, {
    organizationId: context.organizationId, permission: "document.read",
  }).allowed;
  return Prisma.sql`(${proficiencyUpload} OR ${canReadDocuments})`;
}

export function ptEvidenceColumn(context: AuthorizationContext) {
  return Prisma.sql`CASE WHEN f.id IS NOT NULL AND ${proficiencyFileAccess(context)} THEN json_build_object(
    'id', f.id, 'name', f."originalName", 'available', f.status = 'AVAILABLE'
  ) END`;
}

export function listPtEvidenceFiles(organizationId: string) {
  return db.$queryRaw<{ id: string; originalName: string; sizeBytes: bigint; sha256: string; status: string }[]>(Prisma.sql`
    SELECT f.id, f."originalName", f."sizeBytes", f.sha256, f.status FROM "FileObject" f
    WHERE f."organizationId" = ${organizationId}::uuid AND ${proficiencyUpload}
    ORDER BY f."createdAt" DESC, f.id DESC LIMIT 100
  `);
}

export async function findAttachablePtFile(client: Prisma.TransactionClient, context: AuthorizationContext, fileId: string) {
  const [file] = await client.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT f.id FROM "FileObject" f WHERE f."organizationId" = ${context.organizationId}::uuid
      AND f.id = ${fileId}::uuid AND f.status = 'AVAILABLE' AND ${proficiencyFileAccess(context)}
    FOR SHARE OF f
  `);
  return file ?? null;
}

export async function findLinkedPtFile(context: AuthorizationContext, eventId: string, fileId: string) {
  const [file] = await db.$queryRaw<{ id: string; originalName: string; storageKey: string; sha256: string }[]>(Prisma.sql`
    SELECT f.id, f."originalName", f."storageKey", f.sha256 FROM "FileObject" f
    WHERE f."organizationId" = ${context.organizationId}::uuid AND f.id = ${fileId}::uuid
      AND f.status = 'AVAILABLE' AND ${proficiencyFileAccess(context)}
      AND EXISTS (
        SELECT 1 FROM "ProficiencyTestingSubmission" record
        WHERE record."organizationId" = f."organizationId" AND record."proficiencyTestingEventId" = ${eventId}::uuid
          AND record."evidenceFileId" = f.id
        UNION ALL
        SELECT 1 FROM "ProficiencyTestingScore" record
        WHERE record."organizationId" = f."organizationId" AND record."proficiencyTestingEventId" = ${eventId}::uuid
          AND record."evidenceFileId" = f.id
        UNION ALL
        SELECT 1 FROM "ProficiencyTestingFollowUp" record
        WHERE record."organizationId" = f."organizationId" AND record."proficiencyTestingEventId" = ${eventId}::uuid
          AND record."evidenceFileId" = f.id
      )
  `);
  return file ?? null;
}
