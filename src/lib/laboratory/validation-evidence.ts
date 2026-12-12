import { Prisma } from "@prisma/client";
import { db } from "../db";
import { evaluateAuthorization, type AuthorizationContext } from "../security/authorization";

const validationUpload = Prisma.sql`EXISTS (
  SELECT 1 FROM "AuditEvent" upload
  WHERE upload."organizationId" = f."organizationId" AND upload."entityId" = f.id
    AND upload."entityType" = 'FileObject' AND upload."action" = 'EVIDENCE_FILE_UPLOADED_PENDING_SCAN'
    AND upload."newHash" = f.sha256 AND upload.metadata->>'evidenceDomain' = 'VALIDATION'
)`;

export function validationEvidenceAccess(context: AuthorizationContext) {
  const canReadDocuments = evaluateAuthorization(context, {
    organizationId: context.organizationId, permission: "document.read",
  }).allowed;
  return Prisma.sql`(${validationUpload} OR ${canReadDocuments})`;
}

export function listValidationEvidence(organizationId: string) {
  return db.$queryRaw<Array<{
    id: string; originalName: string; sizeBytes: bigint; sha256: string; status: string;
  }>>(Prisma.sql`
    SELECT f.id, f."originalName", f."sizeBytes", f.sha256, f.status
    FROM "FileObject" f
    WHERE f."organizationId" = ${organizationId}::uuid AND ${validationUpload}
    ORDER BY f."createdAt" DESC, f.id DESC LIMIT 100
  `);
}

export async function findValidationResultEvidence(context: AuthorizationContext, projectId: string, resultId: string) {
  const [file] = await db.$queryRaw<Array<{ id: string; originalName: string; storageKey: string; sha256: string }>>(Prisma.sql`
    SELECT f.id, f."originalName", f."storageKey", f.sha256
    FROM "ValidationResult" result
    JOIN "FileObject" f ON f."organizationId" = result."organizationId" AND f.id = result."evidenceFileId"
    WHERE result."organizationId" = ${context.organizationId}::uuid
      AND result."validationProjectId" = ${projectId}::uuid AND result.id = ${resultId}::uuid
      AND f.status = 'AVAILABLE' AND ${validationEvidenceAccess(context)}
  `);
  return file ?? null;
}
