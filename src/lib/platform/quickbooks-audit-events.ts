import { Prisma } from "@prisma/client";

export type AccountingEventCursor = { occurredAt: string; id: string };

export type AccountingEvent = {
  id: string;
  occurredAt: string;
  action: string;
  entityType: string;
  entityId: string | null;
  platformIdentityId: string | null;
  actorMembershipId: string | null;
  reason: string | null;
};

const pageSize = 50;

export async function readQuickBooksAuditEvents(
  tx: Prisma.TransactionClient,
  connectionId: string,
  cursor?: AccountingEventCursor,
) {
  const rows = await tx.$queryRaw<(Omit<AccountingEvent, "occurredAt"> & { occurredAt: Date })[]>(Prisma.sql`
    SELECT e."id", e."occurredAt",
      e."action", e."entityType", e."entityId", e."actorIdentityId" AS "platformIdentityId",
      e."actorMembershipId", e."reason"
    FROM "PlatformAuditEvent" e
    WHERE e."action" LIKE 'accounting.%'
      AND CASE WHEN e."entityType"='CommercialAccountingConnection' THEN e."entityId"::text
        ELSE lower(e."metadata"->>'connectionId') END = ${connectionId}::uuid::text
      ${cursor ? Prisma.sql`AND (e."occurredAt", e."id") < (${cursor.occurredAt}::timestamptz, ${cursor.id}::uuid)` : Prisma.empty}
    ORDER BY e."occurredAt" DESC, e."id" DESC
    LIMIT ${pageSize + 1}
  `);
  const events = rows.slice(0, pageSize).map(row => ({ ...row, occurredAt: row.occurredAt.toISOString() }));
  const last = events.at(-1);
  const nextCursor = rows.length > pageSize && last ? { occurredAt: last.occurredAt, id: last.id } : null;
  return { events, nextCursor };
}
