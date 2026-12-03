import { Prisma } from "@prisma/client";
import { db } from "../db";
import { requireAuthorization, type AuthorizationContext } from "../security/authorization";
import type { MaterialLotStatus } from "./inventory";

export type InventoryLabelHistoryEntry = {
  id: string;
  issuedAt: string;
  issuedBy: string;
  barcodeValue: string;
  status: MaterialLotStatus;
};

export type InventoryLabelHistoryPage = { entries: InventoryLabelHistoryEntry[]; nextCursor: string | null };
const pageSize = 25;

export async function listInventoryLabelHistory(
  context: AuthorizationContext, lotId: string, before?: string,
): Promise<InventoryLabelHistoryPage> {
  const { organizationId } = context;
  requireAuthorization(context, { organizationId, permission: "inventory.manage" });
  const older = before ? Prisma.sql`
    AND (issue."issuedAt", issue.id) < (
      SELECT anchor."issuedAt", anchor.id FROM "InventoryLabelIssue" anchor
      WHERE anchor."organizationId" = ${organizationId}::uuid AND anchor."materialLotId" = ${lotId}::uuid
        AND anchor.id = ${before}::uuid
    )
  ` : Prisma.empty;
  const rows = await db.$queryRaw<Array<Omit<InventoryLabelHistoryEntry, "issuedAt"> & { issuedAt: Date }>>(Prisma.sql`
    SELECT issue.id, issue."issuedAt", issue."barcodeValue", issue."labelPayload"->>'status' AS status,
      concat_ws(' ', actor."firstName", actor."lastName") AS "issuedBy"
    FROM "InventoryLabelIssue" issue
    JOIN "User" actor ON actor."organizationId" = issue."organizationId" AND actor.id = issue."issuedByUserId"
    WHERE issue."organizationId" = ${organizationId}::uuid AND issue."materialLotId" = ${lotId}::uuid ${older}
    ORDER BY issue."issuedAt" DESC, issue.id DESC
    LIMIT ${pageSize + 1}
  `);
  const entries = rows.slice(0, pageSize).map(row => ({ ...row, issuedAt: row.issuedAt.toISOString() }));
  return { entries, nextCursor: rows.length > pageSize ? entries[pageSize - 1].id : null };
}
