import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { NextResponse, type NextRequest } from "next/server";
import { z, ZodError } from "zod";
import { ClientBillingAccessDenied, withClientBillingScope } from "@/lib/billing/client-authorization";
import { historyExportInput, historyExportLimit, readClientBillingHistory, summarizeBillingSettlementHistory, summarizeClientInvoiceHistory } from "@/lib/billing/client-history";
import { billingSettlementCsvRows } from "@/lib/billing/settlement-history-csv";
import { financialDownload } from "@/lib/billing/financial-download";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";

export const dynamic = "force-dynamic";

async function billingHistoryTotalsCsvRows(
  tx: Prisma.TransactionClient,
  customerAccountId: string,
  filters: z.infer<typeof historyExportInput>,
) {
  if (filters.kind === "INVOICES") {
    const totals = await summarizeClientInvoiceHistory(tx, customerAccountId, filters);
    return [
      ["Currency", "Issued invoices", "Voided invoices", "Issued amount (cents)", "Net payments (cents)",
        "Net credits (cents)", "Outstanding (cents)", "Past due (cents)"],
      ...totals.map(row => [row.currency, row.issuedCount, row.voidedCount, row.issuedCents,
        row.paidCents, row.creditCents, row.outstandingCents, row.overdueCents]),
    ];
  }
  const totals = await summarizeBillingSettlementHistory(tx, customerAccountId, { ...filters, kind: filters.kind });
  return [
    ["Currency", "Transactions", "Original amount (cents)", "Reversed amount (cents)", "Net amount (cents)"],
    ...totals.map(row => [row.currency, row.transactionCount, row.originalCents, row.reversedCents, row.netCents]),
  ];
}

export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const { format, ...query } = Object.fromEntries(request.nextUrl.searchParams);
    const totalsOnly = z.literal("totals-csv").optional().parse(format) === "totals-csv";
    const filters = historyExportInput.parse(query);
    return await withClientBillingScope(request, "billing.read", async (tx, actor) => {
      if (totalsOnly) {
        const rows = await billingHistoryTotalsCsvRows(tx, actor.customerAccountId, filters);
        const response = financialDownload(`trace-qms-billing-${filters.kind.toLowerCase()}-totals.csv`, rows);
        const sha256 = createHash("sha256").update(new Uint8Array(await response.clone().arrayBuffer())).digest("hex");
        await tx.auditEvent.create({ data: {
          organizationId: actor.organizationId,
          actorUserId: actor.userId,
          action: "BILLING_HISTORY_TOTALS_EXPORTED_CSV",
          entityType: "CustomerAccount",
          entityId: actor.customerAccountId,
          metadata: { filters, rowCount: rows.length - 1, sha256 },
        } });
        return response;
      }
      const history = await readClientBillingHistory(tx, actor.customerAccountId, { ...filters, page: 1 }, "export");
      if (history.hasMore) {
        return NextResponse.json({
          error: `More than ${historyExportLimit.toLocaleString("en-US")} records match. Narrow the filters and try again.`,
        }, { status: 422, headers });
      }

      const rows = history.kind === "INVOICES" ? [
        ["Invoice", "Currency", "Issued at (UTC)", "Due at (UTC)", "Invoice amount (cents)",
          "Net payments (cents)", "Net credits (cents)", "Balance due (cents)", "Settlement status", "Overdue", "Voided at (UTC)"],
        ...history.rows.map(row => [
          row.invoiceNumber, row.currency, row.issuedAt, row.dueAt, row.baseAmountCents,
          row.paidCents, row.creditCents, row.remainingCents, row.settlementStatus, row.overdue ? "Yes" : "No", row.voidedAt,
        ]),
      ] : billingSettlementCsvRows(history.kind, history.rows);

      const response = financialDownload(`trace-qms-billing-${history.kind.toLowerCase()}.csv`, rows);
      await tx.auditEvent.create({ data: {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: "BILLING_HISTORY_EXPORTED_CSV",
        entityType: "CustomerAccount",
        entityId: actor.customerAccountId,
        metadata: { filters, rowCount: history.rows.length },
      } });
      return response;
    });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401, headers });
    if (error instanceof ClientBillingAccessDenied) return NextResponse.json({ error: "Billing access denied" }, { status: 403, headers });
    if (error instanceof ZodError) return NextResponse.json({ error: "Invalid billing history filter" }, { status: 400, headers });
    return NextResponse.json({ error: "Billing history export unavailable" }, { status: 500, headers });
  }
}
