import { Prisma } from "@prisma/client";
import { db } from "../db";

export async function findReceiptEvidenceFile(organizationId: string, lotId: string, canReadDocuments: boolean) {
  const [file] = await db.$queryRaw<Array<{ id: string; storageKey: string; originalName: string; sha256: string }>>(Prisma.sql`
    SELECT f."id", f."storageKey", f."originalName", f."sha256"
    FROM "MaterialLot" lot
    JOIN "FileObject" f ON f."organizationId" = lot."organizationId" AND f."id" = lot."evidenceFileId"
    WHERE lot."organizationId" = ${organizationId}::uuid AND lot."id" = ${lotId}::uuid
      AND f."status" = 'AVAILABLE'
      AND (${canReadDocuments} OR EXISTS (
        SELECT 1 FROM "AuditEvent" uploaded
        WHERE uploaded."organizationId" = f."organizationId"
          AND uploaded."entityType" = 'FileObject' AND uploaded."entityId" = f."id"
          AND uploaded."action" = 'EVIDENCE_FILE_UPLOADED_PENDING_SCAN'
          AND uploaded."newHash" = f."sha256"
          AND uploaded."metadata"->>'evidenceDomain' = 'INVENTORY'
      ))
  `);
  return file ?? null;
}
