import { Prisma } from "@prisma/client";
import { db } from "../db";
import { requireAuthorization, type AuthorizationContext } from "../security/authorization";

export type StockLocation = { materialLotId: string; siteId: string | null; departmentId: string | null };
export type StockHistoryEntry = {
  id: string;
  transactionType: string;
  quantity: string;
  unitOfMeasure: string;
  reason: string;
  actorName: string;
  occurredAt: string;
};

export async function listStockHistory(context: AuthorizationContext, location: StockLocation) {
  const { organizationId } = context;
  requireAuthorization(context, { organizationId, permission: "inventory.read" });
  const rows = await db.$queryRaw<Array<Omit<StockHistoryEntry, "occurredAt"> & { occurredAt: Date }>>(Prisma.sql`
    SELECT t.id, t."transactionType"::text, t.quantity::text, t."unitOfMeasure", t.reason, t."occurredAt",
      concat_ws(' ', actor."firstName", actor."lastName") AS "actorName"
    FROM "InventoryTransaction" t
    JOIN "User" actor ON actor."organizationId" = t."organizationId" AND actor.id = t."actorUserId"
    WHERE t."organizationId" = ${organizationId}::uuid
      AND t."materialLotId" = ${location.materialLotId}::uuid
      AND t."siteId" IS NOT DISTINCT FROM ${location.siteId}::uuid
      AND t."departmentId" IS NOT DISTINCT FROM ${location.departmentId}::uuid
    ORDER BY t."occurredAt" DESC, t."createdAt" DESC, t.id DESC
    LIMIT 51
  `);
  return {
    entries: rows.slice(0, 50).map(row => ({ ...row, occurredAt: row.occurredAt.toISOString() })),
    hasMore: rows.length > 50,
  };
}
