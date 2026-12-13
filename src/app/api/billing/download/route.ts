import type { Prisma } from "@prisma/client";
import { NextResponse, type NextRequest } from "next/server";
import { z, ZodError } from "zod";
import { documentInput, readClientFinancialDocument } from "@/lib/billing/client-financial-document";
import { readClientBillingOverview } from "@/lib/billing/client-overview";
import { readClientBillingStatement, statementInput, StatementExportLimitExceeded } from "@/lib/billing/client-statement";
import { financialDownload } from "@/lib/billing/financial-download";
import { ClientBillingAccessDenied, withClientBillingScope } from "@/lib/billing/client-authorization";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { printableFinancialDocument } from "@/lib/billing/financial-print";
import { pdfFinancialDownload, UnsupportedPdfText } from "@/lib/billing/financial-pdf";

export const dynamic = "force-dynamic";

const inputSchema = z.discriminatedUnion("kind", [
  documentInput.extend({ kind: z.literal("invoice") }),
  documentInput.extend({ kind: z.literal("receipt") }),
  documentInput.extend({ kind: z.literal("credit") }),
  z.object({ kind: z.literal("aging") }).strict(),
  z.object({
    kind: z.literal("statement"), start: z.string(), end: z.string(),
    page: z.string().optional(), currency: z.string().optional(), scope: z.literal("period").optional(),
  }).strict(),
]);

const documentTemplates = {
  invoice: {
    title: "Invoice", filename: "trace-qms-invoice.csv",
    fields: ["customerName", "invoiceNumber", "currency", "invoiceCents", "status", "issuedAt", "dueAt",
      "voidedAt", "periodStartsAt", "periodEndsAt", "outstandingCents"].map(key => [key, key]),
  },
  receipt: {
    title: "Payment receipt", filename: "trace-qms-receipt.csv",
    fields: ["customerName", "invoiceNumber", "currency", "paymentCents", "receivedAt", "method", "reversedAt"].map(key => [key, key]),
  },
  credit: {
    title: "Credit memo", filename: "trace-qms-credit-memo.csv",
    fields: [
      ["Customer", "customerName"], ["Invoice", "invoiceNumber"], ["Credit memo ID", "creditId"],
      ["Currency", "currency"], ["Original credit (cents)", "creditCents"], ["Status", "status"],
      ["Net applied credit (cents)", "netAppliedCents"], ["Applied at (UTC)", "appliedAt"], ["Reversed at (UTC)", "reversedAt"],
    ],
  },
};

export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const params = Object.fromEntries(request.nextUrl.searchParams.entries());
    const format = z.enum(["csv", "print", "pdf"]).default("csv").parse(params.format);
    delete params.format;
    const input = inputSchema.parse(params);

    return await withClientBillingScope(request, "billing.read", async (tx, actor) => {
      async function exportDocument(filename: string, rows: readonly (readonly unknown[])[], metadata: Prisma.InputJsonObject) {
        const response = format === "pdf" ? pdfFinancialDownload(filename, rows)
          : format === "print" ? printableFinancialDocument(rows) : financialDownload(filename, rows);

        await tx.auditEvent.create({ data: {
          organizationId: actor.organizationId,
          actorUserId: actor.userId,
          action: input.kind === "statement" && input.scope === "period"
            ? "BILLING_STATEMENT_EXPORTED_CSV" : "BILLING_DOCUMENT_EXPORTED",
          entityType: "CustomerAccount",
          entityId: actor.customerAccountId,
          metadata: { kind: input.kind, format, ...metadata },
        } });
        return response;
      }

      if (input.kind === "invoice" || input.kind === "receipt" || input.kind === "credit") {
        const data = await readClientFinancialDocument(tx, actor.customerAccountId, input);
        if (!data) return NextResponse.json({ error: "Document not found" }, { status: 404, headers });
        const { title, filename, fields } = documentTemplates[input.kind];
        return exportDocument(filename, [
          ["Trace QMS", title], ["Field", "Value"],
          ...fields.map(([label, key]) => [label, data[key]]),
        ], { documentId: input.id });
      }

      if (input.kind === "aging") {
        const data = await readClientBillingOverview(tx, actor.customerAccountId);
        return exportDocument("trace-qms-aging.csv", [
          ["Trace QMS", "Accounts receivable aging (cents)"], ["Observed at", data.observedAt],
          ["Currency", "Current", "1-30", "31-60", "61-90", "91-120", "Over 120", "Total"],
          ...data.balances.map(row => [
            row.currency, row.currentCents, row.days1to30Cents, row.days31to60Cents, row.days61to90Cents,
            row.days91to120Cents, row.over120Cents, row.outstandingCents,
          ]),
        ], { observedAt: data.observedAt });
      }

      const { start, end, scope } = input;
      if (scope === "period" && (format !== "csv" || input.page !== undefined)) {
        return NextResponse.json({ error: "Full statement downloads use CSV without a page number" }, { status: 400, headers });
      }
      const statement = statementInput.parse({ start, end, page: input.page, currency: input.currency });
      const data = await readClientBillingStatement(tx, actor.customerAccountId, statement, scope);
      const cents = (value: string) => scope === "period" ? BigInt(value) : value;
      const prefix = statement.currency ? `trace-qms-statement-${statement.currency}` : "trace-qms-statement";
      const filename = scope === "period" ? `${prefix}-${start}-to-${end}.csv` : `${prefix}-page-${statement.page}.csv`;
      return exportDocument(filename, [
        ["Trace QMS", "Customer statement (cents)"],
        ["Start", start, "End", end, ...(scope === "period"
          ? ["Transactions", data.transactions.length]
          : ["Page", statement.page, "More pages", data.hasMore ? "Yes" : "No"])],
        ["Generated", data.generatedAt, "Basis", data.accountingBasis],
        ...(statement.currency ? [["Currency filter", statement.currency]] : []),
        ["Currency", "Period opening", "Period closing", "Period change"],
        ...data.currencyTotals.map(row => [row.currency, cents(row.openingCents), cents(row.closingCents), cents(row.periodChangeCents)]),
        ["Effective date", "Recorded date", "Invoice", "Currency", "Transaction", "Amount", "Running balance"],
        ...data.transactions.map(row => [
          row.effectiveAt, row.recordedAt, row.invoiceNumber, row.currency, row.kind, cents(row.amountCents), cents(row.runningBalanceCents),
        ]),
      ], {
        start, end, scope: scope ?? "page", transactionCount: data.transactions.length,
        ...(scope === "period" ? {} : { page: statement.page }),
        ...(statement.currency ? { currency: statement.currency } : {}),
      });
    });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401, headers });
    if (error instanceof ClientBillingAccessDenied) return NextResponse.json({ error: "Billing access denied" }, { status: 403, headers });
    if (error instanceof StatementExportLimitExceeded) return NextResponse.json({
      error: "This statement has more than 10,000 transactions. Select a shorter date range and try again.",
    }, { status: 422, headers });
    if (error instanceof UnsupportedPdfText) return NextResponse.json({ error: "PDF text encoding unsupported; use printable HTML" }, { status: 422, headers });
    if (error instanceof ZodError) return NextResponse.json({ error: "Invalid document request" }, { status: 400, headers });
    return NextResponse.json({ error: "Financial document unavailable" }, { status: 500, headers });
  }
}
