import { Prisma } from "@prisma/client";
import { z } from "zod";
import { utcDate, utcDateFilter } from "./utc-date-filter";

export const amendmentFilters = z.object({
  status: z.enum(["ALL", "PENDING", "ACTIVATED", "CANCELLED"]).default("ALL"),
  subscriptionId: z.string().uuid().optional(),
  start: utcDate.optional(),
  end: utcDate.optional(),
}).strict().refine(v => !v.start || !v.end || v.start <= v.end);
export const amendmentPageInput = amendmentFilters.safeExtend({
  page: z.coerce.number().int().min(1).max(1000000).default(1),
});
export const amendmentExportLimit = 10000;
export type ClientSeatAmendment = {
  id: string; subscriptionId: string; currentAllowance: number; requestedAllowance: number;
  currentRecurringCents: number; revisedRecurringCents: number; currency: string; cadence: string;
  effectiveAt: Date; activatedAt: Date | null; cancelledAt: Date | null;
};
export type AmendmentSummary = { total: number; pending: number; activated: number; cancelled: number };

export async function readClientSeatAmendments(tx: Prisma.TransactionClient, customerAccountId: string,
  filters: z.infer<typeof amendmentPageInput>, mode: "page" | "preview" | "export" = "page") {
  const scope = Prisma.sql`
    FROM "SubscriptionSeatAmendment" a JOIN "Subscription" s ON s."id"=a."subscriptionId"
    JOIN "SubscriptionSeatAmendmentDecision" d ON d."amendmentId"=a."id" AND d."decision"='APPROVED'
    LEFT JOIN "SubscriptionSeatAmendmentActivation" x ON x."amendmentId"=a."id"
    LEFT JOIN "SubscriptionSeatAmendmentCancellation" c ON c."amendmentId"=a."id"
    WHERE s."customerAccountId"=${customerAccountId}::uuid
    ${filters.subscriptionId?Prisma.sql`AND s.id=${filters.subscriptionId}::uuid`:Prisma.empty}
    ${utcDateFilter(Prisma.sql`a."effectiveAt"`, filters)}
  `;
  const selected = filters.status === "PENDING" ? Prisma.sql`AND x."amendmentId" IS NULL AND c."amendmentId" IS NULL`
    : filters.status === "ACTIVATED" ? Prisma.sql`AND x."amendmentId" IS NOT NULL AND c."amendmentId" IS NULL`
      : filters.status === "CANCELLED" ? Prisma.sql`AND c."amendmentId" IS NOT NULL` : Prisma.empty;
  const [snapshot] = await tx.$queryRaw<(AmendmentSummary & {observedAt:Date})[]>(Prisma.sql`
    SELECT COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE x."amendmentId" IS NULL AND c."amendmentId" IS NULL)::int AS pending,
      COUNT(*) FILTER (WHERE x."amendmentId" IS NOT NULL AND c."amendmentId" IS NULL)::int AS activated,
      COUNT(*) FILTER (WHERE c."amendmentId" IS NOT NULL)::int AS cancelled, CURRENT_TIMESTAMP AS "observedAt"
    ${scope}
  `);
  const {observedAt,...summary}=snapshot;
  const total = filters.status === "ALL" ? summary.total : filters.status === "PENDING" ? summary.pending
    : filters.status === "ACTIVATED" ? summary.activated : summary.cancelled;
  const pageSize = mode === "export" ? amendmentExportLimit : mode === "preview" ? 100 : 50;
  const offset = mode === "page" ? (filters.page-1)*pageSize : 0;
  const rows = await tx.$queryRaw<ClientSeatAmendment[]>(Prisma.sql`
    SELECT a."id",a."subscriptionId",a."currentAllowance",a."requestedAllowance",a."currentRecurringCents",a."revisedRecurringCents",
      a."currency",a."cadence",a."effectiveAt",x."createdAt" AS "activatedAt",c."createdAt" AS "cancelledAt"
    ${scope} ${selected}
    ORDER BY a."effectiveAt" DESC,a."id" LIMIT ${pageSize} OFFSET ${offset}
  `);
  return { rows, summary, total, page: filters.page, pageSize, hasMore: offset + rows.length < total,observedAt:observedAt.toISOString(),
    filters:{status:filters.status,subscriptionId:filters.subscriptionId?.toLowerCase()??null,start:filters.start??null,end:filters.end??null} };
}

export function amendmentCsvRows(rows: readonly ClientSeatAmendment[],observedAt:string,subscriptionId?:string) {
  return [["Effective date (UTC)", "Previous full-user allowance", "Revised full-user allowance", "Currency",
      "Previous recurring amount (cents)", "Revised recurring amount (cents)", "Billing cadence", "Status", "Activated at (UTC)", "Cancelled at (UTC)", "Selected contract ID", "Observed at (UTC)"],
    ...rows.map(a => [a.effectiveAt, a.currentAllowance, a.requestedAllowance, a.currency, a.currentRecurringCents,
      a.revisedRecurringCents, a.cadence, a.cancelledAt ? "Cancelled" : a.activatedAt ? "Activated" : "Awaiting activation", a.activatedAt, a.cancelledAt,subscriptionId??null,observedAt])];
}
