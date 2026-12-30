import { Prisma } from "@prisma/client";
import { db } from "../db";
import { requireAuthorization, type AuthorizationContext } from "../security/authorization";
import { canReadQualityFollowUp,canLinkQualityFollowUp,type QualitySourceFollowUp } from "../quality/source-follow-up";
import { qualitySourceFollowUpJson } from "../quality/source-follow-up-store";
import { lotQualityActive } from "./quality-follow-up-projections";
import type { MaterialLotStatus } from "./inventory";

export type LotDispositionEntry = {
  id: string;
  fromStatus: MaterialLotStatus;
  toStatus: MaterialLotStatus;
  reason: string;
  actorName: string | null;
  sourceSystem: string | null;
  recordedAt: string;
  qualityFollowUp?: QualitySourceFollowUp | null;
  canLinkQualityFollowUp?: boolean;
};

export type LotDispositionPage = { entries: LotDispositionEntry[]; nextCursor: string | null };
const pageSize = 50;

export async function listLotDispositionHistory(
  context: AuthorizationContext, lotId: string, before?: string,
): Promise<LotDispositionPage> {
  const { organizationId } = context;
  requireAuthorization(context, { organizationId, permission: "inventory.read" });
  const canRead=canReadQualityFollowUp(context,"MATERIAL_LOT_DISPOSITION"),canLink=canLinkQualityFollowUp(context,"MATERIAL_LOT_DISPOSITION");
  const scope = Prisma.sql`change."organizationId" = ${organizationId}::uuid AND change."materialLotId" = ${lotId}::uuid`;
  const older = before ? Prisma.sql`
    AND (change."createdAt", change.id) < (
      SELECT change."createdAt", change.id FROM "MaterialLotStatusChange" change
      WHERE change.id = ${before}::uuid AND ${scope}
    )
  ` : Prisma.empty;
  const rows = await db.$queryRaw<Array<Omit<LotDispositionEntry, "recordedAt"> & { recordedAt: Date }>>(Prisma.sql`
    SELECT change.id, change."fromStatus"::text, change."toStatus"::text, change.reason, change."sourceSystem",
      CASE WHEN actor.id IS NOT NULL THEN concat_ws(' ', actor."firstName", actor."lastName") END AS "actorName",
      change."createdAt" AS "recordedAt",
      ${qualitySourceFollowUpJson("MATERIAL_LOT_DISPOSITION",Prisma.sql`change`,canRead)} AS "qualityFollowUp",
      (${canLink} AND ${lotQualityActive}) AS "canLinkQualityFollowUp"
    FROM "MaterialLotStatusChange" change
    JOIN "MaterialLot" lot ON lot."organizationId"=change."organizationId" AND lot.id=change."materialLotId"
    LEFT JOIN "User" actor ON actor."organizationId" = change."organizationId" AND actor.id = change."actorUserId"
    WHERE ${scope} ${older}
    ORDER BY change."createdAt" DESC, change.id DESC
    LIMIT ${pageSize + 1}
  `);
  const entries = rows.slice(0, pageSize).map(row => ({ ...row, recordedAt: row.recordedAt.toISOString() }));
  return { entries, nextCursor: rows.length > pageSize ? entries[pageSize - 1].id : null };
}
