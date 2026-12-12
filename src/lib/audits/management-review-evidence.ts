import { Prisma } from "@prisma/client";
import { db } from "../db";
import { evaluateAuthorization, type AuthorizationContext } from "../security/authorization";

// Match the reviewed file and digest to the original domain-specific upload.
const reviewUpload = Prisma.sql`EXISTS (
  SELECT 1 FROM "AuditEvent" upload
  WHERE upload."organizationId" = f."organizationId" AND upload."entityId" = f.id
    AND upload."entityType" = 'FileObject' AND upload."action" = 'EVIDENCE_FILE_UPLOADED_PENDING_SCAN'
    AND upload."newHash" = f.sha256 AND upload.metadata->>'evidenceDomain' = 'MANAGEMENT-REVIEW'
)`;

export function reviewEvidenceAccess(context: AuthorizationContext) {
  const canReadDocuments = evaluateAuthorization(context, {
    organizationId: context.organizationId, permission: "document.read",
  }).allowed;
  return Prisma.sql`(${reviewUpload} OR ${canReadDocuments})`;
}

export function listReviewEvidence(organizationId: string) {
  return db.$queryRaw<{ id: string; originalName: string; sizeBytes: bigint; sha256: string; status: string }[]>(Prisma.sql`
    SELECT f.id, f."originalName", f."sizeBytes", f.sha256, f.status FROM "FileObject" f
    WHERE f."organizationId" = ${organizationId}::uuid AND ${reviewUpload}
    ORDER BY f."createdAt" DESC, f.id DESC LIMIT 100
  `);
}

export async function findReviewInputEvidence(context: AuthorizationContext, reviewId: string, inputId: string) {
  const [file] = await db.$queryRaw<{ id: string; originalName: string; storageKey: string; sha256: string }[]>(Prisma.sql`
    SELECT f.id, f."originalName", f."storageKey", f.sha256 FROM "ManagementReviewInput" input
    JOIN "FileObject" f ON f."organizationId" = input."organizationId" AND f.id = input."evidenceFileId"
    WHERE input."organizationId" = ${context.organizationId}::uuid AND input."managementReviewId" = ${reviewId}::uuid
      AND input.id = ${inputId}::uuid AND f.status = 'AVAILABLE' AND ${reviewEvidenceAccess(context)}
  `);
  return file ?? null;
}
