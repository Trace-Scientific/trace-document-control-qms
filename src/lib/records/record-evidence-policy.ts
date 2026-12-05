import { Prisma } from "@prisma/client";
import { db } from "../db";
import { requireAuthorization, type AuthorizationContext } from "../security/authorization";

export function listRecordEvidence(context: AuthorizationContext) {
  requireAuthorization(context, { organizationId: context.organizationId, permission: "record.create" });
  return db.$queryRaw<Array<{
    id: string; originalName: string; mimeType: string; sizeBytes: bigint;
    sha256: string; status: string; createdAt: Date;
  }>>(Prisma.sql`
    SELECT f."id", f."originalName", f."mimeType", f."sizeBytes", f."sha256", f."status", f."createdAt"
    FROM "FileObject" f
    WHERE f."organizationId" = ${context.organizationId}::uuid
      AND f."uploadedByUserId" = ${context.userId}::uuid
      AND EXISTS (
        SELECT 1 FROM "AuditEvent" uploaded
        WHERE uploaded."organizationId" = f."organizationId"
          AND uploaded."entityType" = 'FileObject'
          AND uploaded."entityId" = f."id"
          AND uploaded."action" = 'EVIDENCE_FILE_UPLOADED_PENDING_SCAN'
          AND uploaded."newHash" = f."sha256"
          AND uploaded."metadata"->>'evidenceDomain' = 'RECORDS'
      )
    ORDER BY f."createdAt" DESC, f."id" DESC
    LIMIT 100
  `);
}
