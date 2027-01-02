import { Prisma } from "@prisma/client";
import { z } from "zod";
import { ledgerEvents, statementInput } from "./client-statement";

export const reconciliationInput = z.object({
  start: z.string(), end: z.string(), currency: z.string().optional(),
  page: z.string().regex(/^[1-9][0-9]{0,2}$/).optional(),
  format: z.literal("csv").optional(),
}).strict().superRefine((input, ctx) => {
  if (!statementInput.safeParse({ start: input.start, end: input.end, currency: input.currency, page: input.page }).success || input.end > new Date().toISOString().slice(0,10)) {
    ctx.addIssue({ code: "custom", message: "Invalid reconciliation period or currency" });
  }
  if (input.format && input.page !== undefined) ctx.addIssue({ code: "custom", message: "Exports include all matching exceptions, without a page number" });
});
export type ReconciliationInput = z.infer<typeof reconciliationInput>;

export type ReconciliationCurrencyRow = {
  currency: string; invoiceCount: string;
  openingCents: string; issuedCents: string; voidedCents: string;
  paymentCents: string; paymentReversalCents: string; creditCents: string; creditReversalCents: string;
  periodChangeCents: string; closingCents: string; laterChangeCents: string;
  eventBalanceCents: string; currentBalanceCents: string; differenceCents: string;
  exceptionCount: string; absoluteDifferenceCents: string; periodEventCount: string; lateRecordedCount: string;
};
export type ReconciliationException = {
  invoiceId: string; invoiceNumber: string; currency: string; status: string;
  eventBalanceCents: string; currentBalanceCents: string; differenceCents: string;
};
export type BillingReconciliation = {
  start: string; end: string; currency: string | null; observedAt: string;
  basis: "CURRENTLY_RECORDED_EFFECTIVE_UTC"; scope: "page" | "all";
  page: number; hasMore: boolean; currencies: ReconciliationCurrencyRow[]; exceptions: ReconciliationException[];
};
const pageSize = 100, exportLimit = 10000;
export class ReconciliationExportLimitExceeded extends Error {}

// The report is read under the caller's repeatable-read, authorized account
// transaction. All event movements are signed; current balances use the
// independent commercial ledger function. Per-invoice differences prevent
// cancelling variances from making a currency appear reconciled.
export async function readClientBillingReconciliation(
  tx: Prisma.TransactionClient, customerAccountId: string, input: ReconciliationInput,
): Promise<BillingReconciliation> {
  const v = reconciliationInput.parse(input);
  const start = new Date(v.start + "T00:00:00.000Z");
  const end = new Date(Date.parse(v.end + "T00:00:00.000Z") + 86400000);
  const page = Number(v.page ?? 1), all = v.format === "csv";
  const limit = all ? exportLimit : pageSize, offset = all ? 0 : (page - 1) * pageSize;
  const events = ledgerEvents(customerAccountId, v.currency, true);
  const common = Prisma.sql`
    WITH events AS MATERIALIZED (${events}),
    event_by_invoice AS (
      SELECT "invoiceId", SUM(amount) AS balance FROM events GROUP BY "invoiceId"
    ), invoice_check AS MATERIALIZED (
      SELECT i."id"::text AS "invoiceId", i."invoiceNumber"::text AS "invoiceNumber", i."currency",i."status"::text AS status,
        COALESCE(e.balance,0) AS event_balance,
        CASE WHEN i."status"='ISSUED' THEN commercial_invoice_remaining(i."id") ELSE 0::bigint END AS current_balance
      FROM "CommercialInvoice" i LEFT JOIN event_by_invoice e ON e."invoiceId"=i."id"::text
      WHERE i."customerAccountId"=${customerAccountId}::uuid AND i."status" IN ('ISSUED','VOIDED') AND i."issuedAt" IS NOT NULL
      ${v.currency ? Prisma.sql`AND i."currency"=${v.currency}` : Prisma.empty}
    )
  `;
  const currencies = await tx.$queryRaw<ReconciliationCurrencyRow[]>(Prisma.sql`
    ${common},
    movement AS (
      SELECT "currency",
        COALESCE(SUM(amount) FILTER (WHERE "effectiveAt"<${start}),0) AS opening,
        COALESCE(SUM(amount) FILTER (WHERE "effectiveAt">=${start} AND "effectiveAt"<${end}),0) AS change,
        COALESCE(SUM(amount) FILTER (WHERE "effectiveAt"<${end}),0) AS closing,
        COALESCE(SUM(amount) FILTER (WHERE "effectiveAt">=${end}),0) AS later,
        COALESCE(SUM(amount) FILTER (WHERE "effectiveAt">=${start} AND "effectiveAt"<${end} AND kind='INVOICE_ISSUED'),0) AS issued,
        COALESCE(SUM(amount) FILTER (WHERE "effectiveAt">=${start} AND "effectiveAt"<${end} AND kind='INVOICE_VOIDED'),0) AS voided,
        COALESCE(SUM(amount) FILTER (WHERE "effectiveAt">=${start} AND "effectiveAt"<${end} AND kind='PAYMENT'),0) AS payments,
        COALESCE(SUM(amount) FILTER (WHERE "effectiveAt">=${start} AND "effectiveAt"<${end} AND kind='PAYMENT_REVERSAL'),0) AS payment_reversals,
        COALESCE(SUM(amount) FILTER (WHERE "effectiveAt">=${start} AND "effectiveAt"<${end} AND kind='CREDIT'),0) AS credits,
        COALESCE(SUM(amount) FILTER (WHERE "effectiveAt">=${start} AND "effectiveAt"<${end} AND kind='CREDIT_REVERSAL'),0) AS credit_reversals,
        COUNT(*) FILTER (WHERE "effectiveAt">=${start} AND "effectiveAt"<${end}) AS period_events,
        COUNT(*) FILTER (WHERE "effectiveAt">=${start} AND "effectiveAt"<${end} AND "recordedAt">=${end}) AS late_recorded
      FROM events GROUP BY "currency"
    ), checks AS (
      SELECT "currency", COUNT(*) AS invoice_count, SUM(event_balance) AS event_balance, SUM(current_balance) AS current_balance,
        COUNT(*) FILTER (WHERE event_balance<>current_balance) AS exceptions,
        SUM(ABS(event_balance-current_balance)) AS absolute_difference FROM invoice_check GROUP BY "currency"
    )
    SELECT c."currency", c.invoice_count::text AS "invoiceCount",
      COALESCE(m.opening,0)::text AS "openingCents",COALESCE(m.issued,0)::text AS "issuedCents",COALESCE(m.voided,0)::text AS "voidedCents",
      COALESCE(m.payments,0)::text AS "paymentCents",COALESCE(m.payment_reversals,0)::text AS "paymentReversalCents",
      COALESCE(m.credits,0)::text AS "creditCents",COALESCE(m.credit_reversals,0)::text AS "creditReversalCents",
      COALESCE(m.change,0)::text AS "periodChangeCents",COALESCE(m.closing,0)::text AS "closingCents",COALESCE(m.later,0)::text AS "laterChangeCents",
      c.event_balance::text AS "eventBalanceCents",c.current_balance::text AS "currentBalanceCents",(c.event_balance-c.current_balance)::text AS "differenceCents",
      c.exceptions::text AS "exceptionCount",c.absolute_difference::text AS "absoluteDifferenceCents",
      COALESCE(m.period_events,0)::text AS "periodEventCount",COALESCE(m.late_recorded,0)::text AS "lateRecordedCount"
    FROM checks c LEFT JOIN movement m ON m."currency"=c."currency" ORDER BY c."currency"
  `);
  const exceptionCount = currencies.reduce((n, row) => n + BigInt(row.exceptionCount), 0n);
  if (all && exceptionCount > BigInt(exportLimit)) throw new ReconciliationExportLimitExceeded();
  const rows = exceptionCount === 0n ? [] : await tx.$queryRaw<ReconciliationException[]>(Prisma.sql`
    ${common}
    SELECT "invoiceId","invoiceNumber","currency",status,event_balance::text AS "eventBalanceCents",current_balance::text AS "currentBalanceCents",
      (event_balance-current_balance)::text AS "differenceCents"
    FROM invoice_check WHERE event_balance<>current_balance
    ORDER BY "currency","invoiceNumber","invoiceId" LIMIT ${limit + 1} OFFSET ${offset}
  `);
  if (all && rows.length > limit) throw new ReconciliationExportLimitExceeded();
  const [clock] = await tx.$queryRaw<{ observedAt: Date }[]>`SELECT CURRENT_TIMESTAMP AS "observedAt"`;
  return { start: v.start, end: v.end, currency: v.currency ?? null, observedAt: clock.observedAt.toISOString(),
    basis: "CURRENTLY_RECORDED_EFFECTIVE_UTC", scope: all ? "all" : "page", page, hasMore: rows.length > limit,
    currencies, exceptions: rows.slice(0, limit) };
}

export function formatBillingReconciliation(data: BillingReconciliation, customer?: { displayName: string; accountCode: string }) {
  if (data.scope !== "all" || data.hasMore) throw new Error("Complete reconciliation export required");
  const amount = (value: string) => BigInt(value);
  const rows: readonly (readonly unknown[])[] = [
    ["Trace QMS", "Commercial ledger reconciliation (signed amounts in cents)"],
    ...(customer ? [["Customer", customer.displayName, "Account code", customer.accountCode]] : []),
    ["Start (UTC)", data.start, "End (UTC)", data.end, "Observed (UTC)", data.observedAt],
    ["Currency filter", data.currency ?? "All currencies", "Basis", data.basis],
    ["Scope", "All matching invoices and discrepancies; internal ledger comparison only"],
    ["Currency","Invoices checked","Opening","Issued","Voids","Payments","Payment reversals","Credits","Credit reversals","Period change","Closing","Later recorded effective activity","All event balance","Current ledger balance","Difference (events minus ledger)","Invoices with differences","Absolute difference","Period events","Period events recorded after end"],
    ...data.currencies.map(r => [r.currency,amount(r.invoiceCount),amount(r.openingCents),amount(r.issuedCents),amount(r.voidedCents),amount(r.paymentCents),amount(r.paymentReversalCents),amount(r.creditCents),amount(r.creditReversalCents),amount(r.periodChangeCents),amount(r.closingCents),amount(r.laterChangeCents),amount(r.eventBalanceCents),amount(r.currentBalanceCents),amount(r.differenceCents),amount(r.exceptionCount),amount(r.absoluteDifferenceCents),amount(r.periodEventCount),amount(r.lateRecordedCount)]),
    ["Invoice","Currency","Lifecycle status","Event balance","Current ledger balance","Difference (events minus ledger)"],
    ...data.exceptions.map(r => [r.invoiceNumber,r.currency,r.status,amount(r.eventBalanceCents),amount(r.currentBalanceCents),amount(r.differenceCents)]),
  ];
  return { filename: `trace-qms-reconciliation-${data.start}-to-${data.end}${data.currency ? "-" + data.currency : ""}.csv`, rows,
    metadata: { start: data.start, end: data.end, currency: data.currency, observedAt: data.observedAt, basis: data.basis,
      currencyCount: data.currencies.length, exceptionCount: data.exceptions.length, scope: "all", format: "csv" } };
}
