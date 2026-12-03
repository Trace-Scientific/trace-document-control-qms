import { Prisma } from "@prisma/client";
import { db } from "../db";
import { evaluateAuthorization, type AuthorizationContext } from "../security/authorization";

// These predicates use the FileObject alias f.
export const inventoryUploadProvenance = Prisma.sql`EXISTS (
  SELECT 1 FROM "AuditEvent" uploaded
  WHERE uploaded."organizationId" = f."organizationId"
    AND uploaded."entityType" = 'FileObject' AND uploaded."entityId" = f."id"
    AND uploaded."action" = 'EVIDENCE_FILE_UPLOADED_PENDING_SCAN'
    AND uploaded."newHash" = f."sha256"
    AND uploaded."metadata"->>'evidenceDomain' = 'INVENTORY'
)`;

export function canReadInventoryLegacyEvidence(context: AuthorizationContext) {
  return evaluateAuthorization(context, { organizationId: context.organizationId, permission: "document.read" }).allowed;
}

function reusableInventoryEvidence(canReadLegacyEvidence: boolean) {
  return Prisma.sql`(${inventoryUploadProvenance} OR (${canReadLegacyEvidence} AND (
    EXISTS (
      SELECT 1 FROM "MaterialLot" lot
      WHERE lot."organizationId" = f."organizationId" AND lot."evidenceFileId" = f."id"
    ) OR EXISTS (
      SELECT 1 FROM "MaterialLotAcceptanceCertificate" certificate
      WHERE certificate."organizationId" = f."organizationId" AND certificate."evidenceFileId" = f."id"
    )
  )))`;
}

export function listInventoryEvidence(context: AuthorizationContext) {
  return db.$queryRaw<Array<{
    id: string; originalName: string; mimeType: string; sizeBytes: bigint;
    sha256: string; status: string; createdAt: Date;
  }>>(Prisma.sql`
    SELECT f."id", f."originalName", f."mimeType", f."sizeBytes", f."sha256", f."status", f."createdAt"
    FROM "FileObject" f
    WHERE f."organizationId" = ${context.organizationId}::uuid
      AND ${reusableInventoryEvidence(canReadInventoryLegacyEvidence(context))}
    ORDER BY f."createdAt" DESC, f."id" DESC
    LIMIT 100
  `);
}

export async function findAttachableInventoryEvidence(
  tx: Prisma.TransactionClient, organizationId: string, fileId: string, canReadLegacyEvidence: boolean,
) {
  const [file] = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT f."id" FROM "FileObject" f
    WHERE f."organizationId" = ${organizationId}::uuid AND f."id" = ${fileId}::uuid
      AND f."status" = 'AVAILABLE' AND ${reusableInventoryEvidence(canReadLegacyEvidence)}
    FOR SHARE OF f
  `);
  return file ?? null;
}
