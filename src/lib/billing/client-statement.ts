import type { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { withClientBillingScope } from "./client-authorization";

const pageSize = 100;
const maxPages = 100;
const maxExportTransactions = pageSize * maxPages;

export class StatementExportLimitExceeded extends Error {}

// A UTC calendar interval [start, end+1 day). The maximum is 366 days.
export const statementInput = z.object({
  start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  page: z.coerce.number().int().min(1).max(maxPages).default(1),
}).strict().superRefine((value, ctx) => {
  const start = Date.parse(value.start + "T00:00:00.000Z");
  const end = Date.parse(value.end + "T00:00:00.000Z");
  if (!Number.isFinite(start) || !Number.isFinite(end) ||
      new Date(start).toISOString().slice(0, 10) !== value.start ||
      new Date(end).toISOString().slice(0, 10) !== value.end ||
      end < start || end - start > 365 * 86400000 ||
      end >= Date.now() + 86400000) {
    ctx.addIssue({ code: "custom", message: "Invalid statement date range" });
  }
});

type TotalsRow = {currency:string;openingCents:string;closingCents:string;periodChangeCents:string};
type StatementRow = {
  id:string;invoiceId:string;invoiceNumber:string;currency:string;documentId:string|null;
  kind:string;effectiveAt:Date;recordedAt:Date;amountCents:string;
  runningBalanceCents:string;
};

// Accounting policy: invoice issues and voids use their lifecycle timestamps;
// payments use receivedAt as effectiveAt and createdAt as recordedAt;
// credits and both reversal kinds use createdAt for both dates.
// Historical statements are effective-date based and include events recorded by
// the time the statement is generated (not a prior knowledge-cutoff replay).
// Reversals never retroactively erase earlier effective-date transactions.
export function ledgerEvents(customerId: string, currency?: string, visibleOnly = false, invoiceId?: string) {
  const account = Prisma.sql`i."customerAccountId"=${customerId}::uuid
    ${currency ? Prisma.sql`AND i."currency"=${currency}` : Prisma.empty}
    ${invoiceId ? Prisma.sql`AND i."id"=${invoiceId}::uuid` : Prisma.empty}
    ${visibleOnly ? Prisma.sql`AND i."status" IN ('ISSUED','VOIDED')` : Prisma.empty}`;
  return Prisma.sql`
    SELECT i."id"::text AS "invoiceId",i."invoiceNumber"::text AS "invoiceNumber",
      ('ISSUE:'||i."id"::text) AS id,i."currency",'INVOICE_ISSUED'::text AS kind,
      i."issuedAt" AS "effectiveAt",i."issuedAt" AS "recordedAt",
      i."baseAmountCents"::bigint AS amount,NULL::uuid AS "documentId"
    FROM "CommercialInvoice" i
    WHERE ${account} AND i."issuedAt" IS NOT NULL
    UNION ALL
    SELECT i."id"::text,i."invoiceNumber"::text,('VOID:'||i."id"::text),i."currency",
      'INVOICE_VOIDED',i."voidedAt",i."voidedAt",(-i."baseAmountCents")::bigint,NULL::uuid
    FROM "CommercialInvoice" i
    WHERE ${account} AND i."issuedAt" IS NOT NULL AND i."voidedAt" IS NOT NULL
    UNION ALL
    SELECT i."id"::text,i."invoiceNumber"::text,('PAY:'||p."id"::text),i."currency",
      'PAYMENT',p."receivedAt",p."createdAt",(-p."amountCents")::bigint,p."id"
    FROM "CommercialPayment" p JOIN "CommercialInvoice" i ON i."id"=p."invoiceId"
    WHERE ${account} AND i."issuedAt" IS NOT NULL
    UNION ALL
    SELECT i."id"::text,i."invoiceNumber"::text,('PAY_REV:'||r."id"::text),i."currency",
      'PAYMENT_REVERSAL',r."createdAt",r."createdAt",p."amountCents"::bigint,p."id"
    FROM "CommercialPaymentReversal" r
    JOIN "CommercialPayment" p ON p."id"=r."paymentId"
    JOIN "CommercialInvoice" i ON i."id"=p."invoiceId"
    WHERE ${account} AND i."issuedAt" IS NOT NULL
    UNION ALL
    SELECT i."id"::text,i."invoiceNumber"::text,('CREDIT:'||c."id"::text),i."currency",
      'CREDIT',c."createdAt",c."createdAt",(-c."amountCents")::bigint,c."id"
    FROM "CommercialInvoiceCredit" c JOIN "CommercialInvoice" i ON i."id"=c."invoiceId"
    WHERE ${account} AND i."issuedAt" IS NOT NULL
    UNION ALL
    SELECT i."id"::text,i."invoiceNumber"::text,('CREDIT_REV:'||r."id"::text),i."currency",
      'CREDIT_REVERSAL',r."createdAt",r."createdAt",c."amountCents"::bigint,c."id"
    FROM "CommercialCreditReversal" r
    JOIN "CommercialInvoiceCredit" c ON c."id"=r."creditId"
    JOIN "CommercialInvoice" i ON i."id"=c."invoiceId"
    WHERE ${account} AND i."issuedAt" IS NOT NULL
  `;
}
export function getClientBillingStatement(request: NextRequest, input: z.infer<typeof statementInput>) {
  return withClientBillingScope(request, "billing.read", (tx, actor) =>
    readClientBillingStatement(tx, actor.customerAccountId, input));
}

export async function readClientBillingStatement(
  tx: Prisma.TransactionClient, customerAccountId: string, input: z.infer<typeof statementInput>, scope: "page" | "period" = "page",
) {
  const v=statementInput.parse(input);
  const start=new Date(v.start+"T00:00:00.000Z");
  const endExclusive=new Date(Date.parse(v.end+"T00:00:00.000Z")+86400000);
  const limit = scope === "period" ? maxExportTransactions : pageSize;
  const offset = scope === "period" ? 0 : (v.page - 1) * pageSize;
  const events=ledgerEvents(customerAccountId, v.currency);
  const rawTotals=await tx.$queryRaw<(TotalsRow&{transactionCount:string})[]>(Prisma.sql`
    WITH events AS (${events})
    SELECT "currency",
      COALESCE(SUM(amount) FILTER (WHERE "effectiveAt"<${start}),0)::text AS "openingCents",
      COALESCE(SUM(amount) FILTER (WHERE "effectiveAt"<${endExclusive}),0)::text AS "closingCents",
      COALESCE(SUM(amount) FILTER (WHERE "effectiveAt">=${start} AND "effectiveAt"<${endExclusive}),0)::text AS "periodChangeCents",
      COUNT(*) FILTER (WHERE "effectiveAt">=${start} AND "effectiveAt"<${endExclusive})::text AS "transactionCount"
    FROM events WHERE "effectiveAt"<${endExclusive}
    GROUP BY "currency" ORDER BY "currency"
  `);
  const matchingTransactions=rawTotals.reduce((sum,row)=>sum+BigInt(row.transactionCount),0n).toString();
  const totals=rawTotals.map(({currency,openingCents,closingCents,periodChangeCents})=>({currency,openingCents,closingCents,periodChangeCents}));
  if(scope==="period"&&BigInt(matchingTransactions)>BigInt(maxExportTransactions))throw new StatementExportLimitExceeded();
  const rows=await tx.$queryRaw<StatementRow[]>(Prisma.sql`
    WITH events AS (${events}),
    ordered AS (
      SELECT id,"invoiceId","invoiceNumber","currency",kind,"effectiveAt","recordedAt","documentId",
        amount::text AS "amountCents",
        SUM(amount) OVER (PARTITION BY "currency"
          ORDER BY "effectiveAt","recordedAt",id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)::text AS "runningBalanceCents"
      FROM events WHERE "effectiveAt"<${endExclusive}
    )
    SELECT * FROM ordered WHERE "effectiveAt">=${start}
    ORDER BY "effectiveAt","recordedAt",id LIMIT ${limit + 1} OFFSET ${offset}
  `);
  if (scope === "period" && rows.length > limit) throw new StatementExportLimitExceeded();
  return {
    start:v.start,end:v.end,currency:v.currency ?? null,page:v.page,pageSize,matchingTransactions,hasMore:rows.length>limit,
    currencyTotals:totals,transactions:rows.slice(0,limit),
    accountingBasis:"EFFECTIVE_DATE_UTC",
    recordedDatePolicy:"CURRENTLY_RECORDED_EVENTS",
    generatedAt:new Date().toISOString()
  };
}

export function formatBillingStatement(
  data: Awaited<ReturnType<typeof readClientBillingStatement>>,
  scope: "page" | "period",
  customer?: { displayName: string; accountCode: string },
) {
  const { start, end, currency, page } = data;
  const cents = (value: string) => scope === "period" ? BigInt(value) : value;
  const prefix = currency ? `trace-qms-statement-${currency}` : "trace-qms-statement";
  const filename = scope === "period" ? `${prefix}-${start}-to-${end}.csv` : `${prefix}-page-${page}.csv`;
  const rows = [
    ["Trace QMS", "Customer statement (cents)"],
    ...(customer ? [["Customer", customer.displayName, "Account code", customer.accountCode]] : []),
    ["Start", start, "End", end, ...(scope === "period"
      ? ["Transactions", data.transactions.length]
      : ["Page", page, "More pages", data.hasMore ? "Yes" : "No", "Period transactions", data.matchingTransactions])],
    ["Generated", data.generatedAt, "Basis", data.accountingBasis],
    ...(currency ? [["Currency filter", currency]] : []),
    ["Currency", "Period opening", "Period closing", "Period change"],
    ...data.currencyTotals.map(row => [row.currency, cents(row.openingCents), cents(row.closingCents), cents(row.periodChangeCents)]),
    ["Effective date", "Recorded date", "Invoice", "Currency", "Transaction", "Amount", "Running balance"],
    ...data.transactions.map(row => [
      row.effectiveAt, row.recordedAt, row.invoiceNumber, row.currency, row.kind, cents(row.amountCents), cents(row.runningBalanceCents),
    ]),
  ];
  const metadata = {
    start, end, scope, transactionCount: data.transactions.length,
    ...(scope === "period" ? {} : { page }),
    ...(currency ? { currency } : {}),
  };
  return { filename, rows, metadata };
}
