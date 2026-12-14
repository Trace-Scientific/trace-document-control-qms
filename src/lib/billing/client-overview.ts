import type { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { invoiceDueWindowDays } from "./client-aging-buckets";
import { withClientBillingScope } from "./client-authorization";
export function getClientBillingOverview(request: NextRequest) {
 return withClientBillingScope(request, "billing.read", (tx, scope) => readClientBillingOverview(tx, scope.customerAccountId));
}

export async function readClientBillingOverview(tx: Prisma.TransactionClient, customerAccountId: string, currency?: string) {
 const rows=await tx.$queryRaw<Array<{currency:string;invoiceCount:string;outstandingCents:string;currentCents:string;dueSoonCents:string;overdueCents:string;netPaidCents:string;netCreditCents:string;ytdNetPaidCents:string;days1to30Cents:string;days31to60Cents:string;days61to90Cents:string;days91to120Cents:string;over120Cents:string}>>`
 WITH balances AS (
 SELECT i."currency",i."baseAmountCents",
 (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date-(i."dueAt" AT TIME ZONE 'UTC')::date AS days,
 COALESCE(p.paid,0) AS paid,COALESCE(p.ytd,0) AS ytd,COALESCE(c.credits,0) AS credits
 FROM "CommercialInvoice" i
 LEFT JOIN LATERAL (
 SELECT SUM(p."amountCents") AS paid,SUM(p."amountCents") FILTER (WHERE p."receivedAt">=date_trunc('year',CURRENT_TIMESTAMP AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS ytd
 FROM "CommercialPayment" p WHERE p."invoiceId"=i."id"
 AND NOT EXISTS(SELECT 1 FROM "CommercialPaymentReversal" r WHERE r."paymentId"=p."id")
 ) p ON true
 LEFT JOIN LATERAL (
 SELECT SUM(c."amountCents") AS credits FROM "CommercialInvoiceCredit" c WHERE c."invoiceId"=i."id"
 AND NOT EXISTS(SELECT 1 FROM "CommercialCreditReversal" r WHERE r."creditId"=c."id")
 ) c ON true
 WHERE i."customerAccountId"=${customerAccountId}::uuid AND i."status"='ISSUED'
   AND (${currency ?? null}::text IS NULL OR i."currency"=${currency ?? null})
 ), net AS (SELECT *, "baseAmountCents"-paid-credits AS remaining FROM balances)
 SELECT "currency",COUNT(*)::text AS "invoiceCount",SUM(remaining)::text AS "outstandingCents",
 COALESCE(SUM(remaining) FILTER (WHERE days<=0),0)::text AS "currentCents",
 COALESCE(SUM(remaining) FILTER (WHERE days BETWEEN ${1 - invoiceDueWindowDays} AND 0 AND remaining > 0),0)::text AS "dueSoonCents",
 COALESCE(SUM(remaining) FILTER (WHERE days>0),0)::text AS "overdueCents",
 SUM(paid)::text AS "netPaidCents",SUM(credits)::text AS "netCreditCents",SUM(ytd)::text AS "ytdNetPaidCents",
 COALESCE(SUM(remaining) FILTER (WHERE days BETWEEN 1 AND 30),0)::text AS "days1to30Cents",
 COALESCE(SUM(remaining) FILTER (WHERE days BETWEEN 31 AND 60),0)::text AS "days31to60Cents",
 COALESCE(SUM(remaining) FILTER (WHERE days BETWEEN 61 AND 90),0)::text AS "days61to90Cents",
 COALESCE(SUM(remaining) FILTER (WHERE days BETWEEN 91 AND 120),0)::text AS "days91to120Cents",
 COALESCE(SUM(remaining) FILTER (WHERE days>120),0)::text AS "over120Cents"
 FROM net GROUP BY "currency" ORDER BY "currency"
 `;
 const [snapshot] = await tx.$queryRaw<{ observedAt: Date; historyCurrencies: string[] }[]>`
   SELECT CURRENT_TIMESTAMP AS "observedAt", ARRAY(
     SELECT DISTINCT "currency" FROM "CommercialInvoice"
     WHERE "customerAccountId" = ${customerAccountId}::uuid
       AND "status" IN ('ISSUED', 'VOIDED') AND "issuedAt" IS NOT NULL
     ORDER BY "currency"
   ) AS "historyCurrencies"
 `;
 return {balances:rows,historyCurrencies:snapshot.historyCurrencies,agingBasis:"UTC_CALENDAR_DAY",
   paymentBasis:"UNREVERSED_PAYMENTS_BY_RECEIPT_DATE",observedAt:snapshot.observedAt.toISOString()};
}
