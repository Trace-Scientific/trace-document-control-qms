import type { Prisma } from "@prisma/client";
import { db } from "../db";
import { InventoryValidationError } from "./inventory";
import { findAttachableInventoryEvidence } from "./lot-evidence-policy";

export type AcceptanceCertificateDetails = { summary: string; recordedBy: string; recordedAt: string };

export async function findAcceptanceCertificate(organizationId: string, lotId: string): Promise<AcceptanceCertificateDetails | null> {
  const [certificate] = await db.$queryRaw<Array<{ summary: string; recordedBy: string; recordedAt: Date }>>`
    SELECT certificate."summary", certificate."createdAt" AS "recordedAt",
      concat_ws(' ', actor."firstName", actor."lastName") AS "recordedBy"
    FROM "MaterialLotAcceptanceCertificate" certificate
    JOIN "User" actor ON actor."organizationId" = certificate."organizationId" AND actor."id" = certificate."acceptedByUserId"
    WHERE certificate."organizationId" = ${organizationId}::uuid AND certificate."materialLotId" = ${lotId}::uuid
  `;
  return certificate ? { ...certificate, recordedAt: certificate.recordedAt.toISOString() } : null;
}

// The caller locks the lot and checks that its status permits certification.
export async function recordAcceptanceCertificate(
  tx: Prisma.TransactionClient,
  { organizationId, lotId, evidenceFileId, summary, actorUserId, canReadLegacyEvidence }: {
    organizationId: string;
    lotId: string;
    evidenceFileId: string;
    summary: string;
    actorUserId: string;
    canReadLegacyEvidence: boolean;
  },
) {
  const file = await findAttachableInventoryEvidence(tx, organizationId, evidenceFileId, canReadLegacyEvidence);
  if (!file) throw new InventoryValidationError("Available acceptance evidence file not found");

  const [certificate] = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO "MaterialLotAcceptanceCertificate" ("organizationId", "materialLotId", "evidenceFileId", summary, "acceptedByUserId")
    VALUES (${organizationId}::uuid, ${lotId}::uuid, ${file.id}::uuid, ${summary}, ${actorUserId}::uuid)
    ON CONFLICT ("organizationId", "materialLotId") DO NOTHING
    RETURNING id
  `;
  if (!certificate) throw new InventoryValidationError("This lot already has an acceptance certificate. Refresh the register and review the lot again.");

  await tx.auditEvent.create({ data: {
    organizationId, actorUserId, action: "MATERIAL_LOT_ACCEPTANCE_CERTIFICATE_CREATED",
    entityType: "MaterialLot", entityId: lotId, metadata: { certificateId: certificate.id, evidenceFileId: file.id },
  } });
  return certificate;
}
