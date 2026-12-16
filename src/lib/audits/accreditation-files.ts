import { Prisma } from "@prisma/client";
import { db } from "../db";
import { evaluateAuthorization, type AuthorizationContext } from "../security/authorization";

const accreditationUpload = Prisma.sql`EXISTS (
  SELECT 1 FROM "AuditEvent" upload WHERE upload."organizationId" = f."organizationId"
    AND upload."entityId" = f.id AND upload."entityType" = 'FileObject'
    AND upload."action" = 'EVIDENCE_FILE_UPLOADED_PENDING_SCAN'
    AND upload."newHash" = f.sha256 AND upload.metadata->>'evidenceDomain' = 'ACCREDITATION'
)`;

export function accreditationFileAccess(context: AuthorizationContext) {
  const canReadDocuments = evaluateAuthorization(context, {
    organizationId: context.organizationId, permission: "document.read",
  }).allowed;
  return Prisma.sql`(${accreditationUpload} OR ${canReadDocuments})`;
}

export function listAccreditationFiles(organizationId: string) {
  return db.$queryRaw<{ id: string; originalName: string; sizeBytes: bigint; sha256: string; status: string }[]>(Prisma.sql`
    SELECT f.id, f."originalName", f."sizeBytes", f.sha256, f.status FROM "FileObject" f
    WHERE f."organizationId" = ${organizationId}::uuid AND ${accreditationUpload}
    ORDER BY f."createdAt" DESC, f.id DESC LIMIT 100
  `);
}

export async function findAccreditationFile(context: AuthorizationContext, requirementId: string, evidenceId: string) {
  const [file] = await db.$queryRaw<{ id: string; originalName: string; storageKey: string; sha256: string }[]>(Prisma.sql`
    SELECT f.id, f."originalName", f."storageKey", f.sha256 FROM "RequirementEvidence" e
    JOIN "FileObject" f ON f."organizationId" = e."organizationId" AND f.id = e."evidenceFileId"
    WHERE e."organizationId" = ${context.organizationId}::uuid
      AND e."accreditationRequirementId" = ${requirementId}::uuid AND e.id = ${evidenceId}::uuid
      AND f.status = 'AVAILABLE' AND ${accreditationFileAccess(context)}
  `);
  return file ?? null;
}
