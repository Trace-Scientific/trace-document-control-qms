import type { NextRequest } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { withClientBillingScope } from "./client-authorization";
import { clientAgingBuckets } from "./client-aging-buckets";

import { utcDate, utcDateFilter } from "./utc-date-filter";

export const historyExportInput = z.object({
 invoiceId: z.string().uuid().optional(),
 subscriptionId: z.string().uuid().optional(),
 kind: z.enum(["INVOICES", "PAYMENTS", "CREDITS"]).default("INVOICES"),
 number: z.string().regex(/^[0-9]{1,19}$/).optional(),
 status: z.enum(["OPEN", "PARTIAL", "PAID", "CREDITED", "SETTLED", "NO_BALANCE", "VOIDED", "OVERDUE", "OUTSTANDING", "RECORDED", "REVERSED"]).optional(),
 currency: z.string().regex(/^[A-Z]{3}$/).optional(),
 agingBucket: z.enum(clientAgingBuckets.map(bucket => bucket.key)).optional(),
 start: utcDate.optional(),
 end: utcDate.optional(),
 dueStart: utcDate.optional(),
 dueEnd: utcDate.optional(),
 sort: z.literal("DUE_ASC").optional(),
}).strict()
 .refine(v => {
   const activityStatus = v.status === "RECORDED" || v.status === "REVERSED";
   return v.kind === "INVOICES" ? !activityStatus : !v.agingBucket && !v.dueStart && !v.dueEnd && !v.sort && (!v.status || activityStatus);
 }, { message: "A status, due date, aging filter, or sort is unavailable for this transaction type" })
 .refine(v => !v.start || !v.end || v.start <= v.end, { message: "End date must be on or after start date" })
 .refine(v => !v.dueStart || !v.dueEnd || v.dueStart <= v.dueEnd, { message: "Due end date must be on or after due start date" });

export const historyInput = historyExportInput.safeExtend({
 page: z.coerce.number().int().min(1).max(10000).default(1),
});

export const historyPageSize = 50;
export const historyExportLimit = 10_000;

export type ClientSettlementHistoryRow = {
 id: string;
 invoiceId: string;
 invoiceNumber: string;
 currency: string;
 amountCents: number;
 netAmountCents: number;
 transactionAt: Date;
 method: string | null;
 reversedAt: Date | null;
};

export type ClientInvoiceHistoryRow = {
 id: string;
 invoiceNumber: string;
 currency: string;
 baseAmountCents: number;
 status: "ISSUED" | "VOIDED";
 issuedAt: Date;
 dueAt: Date;
 voidedAt: Date | null;
 periodStartsAt: Date;
 periodEndsAt: Date;
 paidCents: string;
 creditCents: string;
 remainingCents: string;
 settlementStatus: string;
 overdue: boolean;
};

export async function getClientBillingHistory(request: NextRequest, input: z.infer<typeof historyInput>) {
 const query = historyInput.parse(input);
 return withClientBillingScope(request, "billing.read", async (tx, scope) => {
   if (query.kind === "INVOICES") {
     const history = await readClientBillingHistory(tx, scope.customerAccountId, query);
     const invoiceTotals = await summarizeClientInvoiceHistory(tx, scope.customerAccountId, query);
     return { ...history, invoiceTotals, pageSize:historyPageSize, matchingRows:invoiceTotals.reduce((n,row)=>n+BigInt(row.issuedCount)+BigInt(row.voidedCount),0n).toString() };
   }
   const filters = { ...query, kind: query.kind };
   const history = await readBillingSettlementHistory(tx, scope.customerAccountId, filters, "page");
   const totals = await summarizeBillingSettlementHistory(tx, scope.customerAccountId, filters);
   return { ...history, totals, pageSize:historyPageSize, matchingRows:totals.reduce((n,row)=>n+BigInt(row.transactionCount),0n).toString() };
 });
}

type SettlementHistoryQuery = Pick<z.infer<typeof historyInput>, "invoiceId" | "subscriptionId" | "number" | "currency" | "status" | "start" | "end" | "page"> &
 { kind: "PAYMENTS" | "CREDITS" };

export type BillingSettlementHistoryRow = ClientSettlementHistoryRow & { reference?: string };

function billingInvoiceHistoryFilter(customerAccountId: string, v: Pick<SettlementHistoryQuery, "invoiceId" | "subscriptionId" | "number" | "currency">) {
 return Prisma.sql`
   i."customerAccountId" = ${customerAccountId}::uuid AND i."issuedAt" IS NOT NULL AND i."status" IN ('ISSUED', 'VOIDED')
   ${v.invoiceId ? Prisma.sql`AND i."id" = ${v.invoiceId}::uuid` : Prisma.empty}
   ${v.subscriptionId ? Prisma.sql`AND i."subscriptionId" = ${v.subscriptionId}::uuid` : Prisma.empty}
   ${v.number ? Prisma.sql`AND i."invoiceNumber"::text = ${v.number}` : Prisma.empty}
   ${v.currency ? Prisma.sql`AND i."currency" = ${v.currency}` : Prisma.empty}
 `;
}

function billingSettlementHistorySource(customerAccountId: string, v: Omit<SettlementHistoryQuery, "page">, reference?: string) {
 const payment = v.kind === "PAYMENTS";
 const transactionDate = payment ? Prisma.sql`t."receivedAt"` : Prisma.sql`t."createdAt"`;
 const reversalFilter = v.status === "REVERSED" ? Prisma.sql`AND r."createdAt" IS NOT NULL`
   : v.status === "RECORDED" ? Prisma.sql`AND r."createdAt" IS NULL` : Prisma.empty;
 const filter = billingInvoiceHistoryFilter(customerAccountId, v);
 return { payment, transactionDate, from: Prisma.sql` FROM ${payment?Prisma.sql`"CommercialPayment"`:Prisma.sql`"CommercialInvoiceCredit"`} t
 JOIN "CommercialInvoice" i ON i."id"=t."invoiceId"
 LEFT JOIN ${payment?Prisma.sql`"CommercialPaymentReversal" r ON r."paymentId"=t."id"`:Prisma.sql`"CommercialCreditReversal" r ON r."creditId"=t."id"`}
 WHERE ${filter} ${utcDateFilter(transactionDate, v)} ${reversalFilter}
 ${reference ? Prisma.sql`AND strpos(lower(t."reference"), lower(${reference})) > 0` : Prisma.empty}
 ` };
}

export type BillingSettlementTotals = {
 currency: string;
 transactionCount: string;
 originalCents: string;
 reversedCents: string;
 netCents: string;
};

export function summarizeBillingSettlementHistory(
 tx: Prisma.TransactionClient,
 customerAccountId: string,
 filters: Omit<SettlementHistoryQuery, "page">,
 reference?: string,
) {
 const { from } = billingSettlementHistorySource(customerAccountId, filters, reference);
 return tx.$queryRaw<BillingSettlementTotals[]>(Prisma.sql`
   SELECT i."currency", COUNT(*)::text AS "transactionCount",
     SUM(t."amountCents")::text AS "originalCents",
     COALESCE(SUM(t."amountCents") FILTER (WHERE r."createdAt" IS NOT NULL), 0)::text AS "reversedCents",
     COALESCE(SUM(t."amountCents") FILTER (WHERE r."createdAt" IS NULL), 0)::text AS "netCents"
   ${from}
   GROUP BY i."currency"
   ORDER BY i."currency"
 `);
}

export async function readBillingSettlementHistory(
 tx: Prisma.TransactionClient,
 customerAccountId: string,
 v: SettlementHistoryQuery,
 scope: "page" | "export",
 platform?: { reference?: string },
) {
 const { payment, transactionDate, from } = billingSettlementHistorySource(customerAccountId, v, platform?.reference);
 const limit = scope === "export" ? historyExportLimit : historyPageSize;
 const offset = scope === "export" ? 0 : (v.page - 1) * historyPageSize;
 const rows = await tx.$queryRaw<BillingSettlementHistoryRow[]>(Prisma.sql`
 SELECT t."id",i."id" AS "invoiceId",i."invoiceNumber"::text AS "invoiceNumber",i."currency",t."amountCents",
 CASE WHEN r."createdAt" IS NULL THEN t."amountCents" ELSE 0 END AS "netAmountCents",
 ${transactionDate} AS "transactionAt",
 ${payment?Prisma.sql`t."method"`:Prisma.sql`NULL::text`} AS "method",
 r."createdAt" AS "reversedAt"
 ${platform ? Prisma.sql`,t."reference"` : Prisma.empty}
 ${from}
 ORDER BY "transactionAt" DESC,t."id" DESC LIMIT ${limit + 1} OFFSET ${offset}
 `);
 return {kind:v.kind,page:v.page,rows:rows.slice(0,limit),hasMore:rows.length>limit};
}

export async function readClientBillingHistory(
 tx: Prisma.TransactionClient,
 customerAccountId: string,
 v: z.infer<typeof historyInput>,
 scope: "page" | "export" = "page",
) {
 if (v.kind === "PAYMENTS" || v.kind === "CREDITS") {
   return readBillingSettlementHistory(tx, customerAccountId, { ...v, kind: v.kind }, scope);
 }
 const limit = scope === "export" ? historyExportLimit : historyPageSize;
 const offset = scope === "export" ? 0 : (v.page - 1) * historyPageSize;
 const rows = await tx.$queryRaw<ClientInvoiceHistoryRow[]>(Prisma.sql`
 ${clientInvoiceHistoryMatches(customerAccountId, v)}
 SELECT "id","invoiceNumber","currency","baseAmountCents","status","issuedAt","dueAt","voidedAt","periodStartsAt","periodEndsAt",
   paid::text AS "paidCents", credits::text AS "creditCents", remaining::text AS "remainingCents", "settlementStatus", overdue
 FROM matches
 ORDER BY ${v.sort === "DUE_ASC" ? Prisma.sql`"dueAt" ASC NULLS LAST,` : Prisma.empty} "issuedAt" DESC,"id" DESC LIMIT ${limit + 1} OFFSET ${offset}
 `);
 return {kind:v.kind,page:v.page,rows:rows.slice(0,limit),hasMore:rows.length>limit};
}

export type ClientInvoiceHistoryTotals = {
 currency: string;
 issuedCount: string;
 voidedCount: string;
 issuedCents: string;
 paidCents: string;
 creditCents: string;
 outstandingCents: string;
 overdueCents: string;
};

function clientInvoiceHistoryMatches(customerAccountId: string, v: z.infer<typeof historyExportInput>) {
 const filter = billingInvoiceHistoryFilter(customerAccountId, v);
 const bucket = clientAgingBuckets.find(item => item.key === v.agingBucket);
 const outstandingFilter = bucket || v.status === "OUTSTANDING"
   ? Prisma.sql`WHERE "status" = 'ISSUED' AND remaining > 0`
   : Prisma.empty;
 const agingFilter = bucket ? Prisma.sql`
   ${bucket.min === null ? Prisma.empty : Prisma.sql`AND days >= ${bucket.min}`}
   ${bucket.max === null ? Prisma.empty : Prisma.sql`AND days <= ${bucket.max}`}` : Prisma.empty;
 const statusFilter = v.status === "OVERDUE" ? Prisma.sql`WHERE overdue`
   : v.status && v.status !== "OUTSTANDING" ? Prisma.sql`WHERE "settlementStatus" = ${v.status}` : Prisma.empty;
 return Prisma.sql`
 WITH invoices AS (
 SELECT i."id",i."invoiceNumber"::text AS "invoiceNumber",i."currency",i."baseAmountCents",i."status",i."issuedAt",i."dueAt",i."voidedAt",i."periodStartsAt",i."periodEndsAt",
 (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date - (i."dueAt" AT TIME ZONE 'UTC')::date AS days,
 COALESCE((SELECT SUM(p."amountCents") FROM "CommercialPayment" p WHERE p."invoiceId"=i."id" AND NOT EXISTS(SELECT 1 FROM "CommercialPaymentReversal" r WHERE r."paymentId"=p."id")),0) AS paid,
 COALESCE((SELECT SUM(c."amountCents") FROM "CommercialInvoiceCredit" c WHERE c."invoiceId"=i."id" AND NOT EXISTS(SELECT 1 FROM "CommercialCreditReversal" r WHERE r."creditId"=c."id")),0) AS credits
 FROM "CommercialInvoice" i WHERE ${filter} ${utcDateFilter(Prisma.sql`i."issuedAt"`, v)}
 ${utcDateFilter(Prisma.sql`i."dueAt"`, { start: v.dueStart, end: v.dueEnd })}
 
 ), balances AS (SELECT *,CASE WHEN "status"='VOIDED' THEN 0 ELSE "baseAmountCents"-paid-credits END AS remaining FROM invoices)
 , classified AS (SELECT "id","invoiceNumber","currency","baseAmountCents","status","issuedAt","dueAt","voidedAt","periodStartsAt","periodEndsAt",
 paid, credits, remaining,
 CASE WHEN "status"='VOIDED' THEN 'VOIDED' WHEN remaining=0 AND credits>0 AND paid=0 THEN 'CREDITED' WHEN remaining=0 AND credits>0 THEN 'SETTLED' WHEN remaining=0 AND "baseAmountCents"=0 THEN 'NO_BALANCE' WHEN remaining=0 THEN 'PAID' WHEN paid+credits>0 THEN 'PARTIAL' ELSE 'OPEN' END AS "settlementStatus",
 ("status"='ISSUED' AND remaining>0 AND days>0) AS overdue
 FROM balances ${outstandingFilter} ${agingFilter})
 , matches AS (SELECT * FROM classified ${statusFilter})
 `;
}

export function summarizeClientInvoiceHistory(
 tx: Prisma.TransactionClient,
 customerAccountId: string,
 query: z.infer<typeof historyExportInput>,
) {
 return tx.$queryRaw<ClientInvoiceHistoryTotals[]>(Prisma.sql`
   ${clientInvoiceHistoryMatches(customerAccountId, query)}
   SELECT "currency",
     (COUNT(*) FILTER (WHERE "status" = 'ISSUED'))::text AS "issuedCount",
     (COUNT(*) FILTER (WHERE "status" = 'VOIDED'))::text AS "voidedCount",
     COALESCE(SUM("baseAmountCents") FILTER (WHERE "status" = 'ISSUED'), 0)::text AS "issuedCents",
     COALESCE(SUM(paid) FILTER (WHERE "status" = 'ISSUED'), 0)::text AS "paidCents",
     COALESCE(SUM(credits) FILTER (WHERE "status" = 'ISSUED'), 0)::text AS "creditCents",
     COALESCE(SUM(remaining), 0)::text AS "outstandingCents",
     COALESCE(SUM(remaining) FILTER (WHERE overdue), 0)::text AS "overdueCents"
   FROM matches GROUP BY "currency" ORDER BY "currency"
 `);
}
