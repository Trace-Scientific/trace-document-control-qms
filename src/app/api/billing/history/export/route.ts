import { NextResponse, type NextRequest } from "next/server";
import { ZodError } from "zod";
import { ClientBillingAccessDenied, withClientBillingScope } from "@/lib/billing/client-authorization";
import { historyExportInput, historyExportLimit, readClientBillingHistory } from "@/lib/billing/client-history";
import { financialDownload } from "@/lib/billing/financial-download";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const filters = historyExportInput.parse(Object.fromEntries(request.nextUrl.searchParams));
    return await withClientBillingScope(request, "billing.read", async (tx, actor) => {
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
      ] : [
        ["Invoice", "Transaction ID", "Currency", history.kind === "PAYMENTS" ? "Received at (UTC)" : "Applied at (UTC)",
          "Original amount (cents)", "Net amount (cents)", "Status", "Reversed at (UTC)",
          ...(history.kind === "PAYMENTS" ? ["Method"] : [])],
        ...history.rows.map(row => [
          row.invoiceNumber, row.id, row.currency, row.transactionAt, row.amountCents,
          row.reversedAt ? 0 : row.amountCents, row.reversedAt ? "Reversed" : "Recorded", row.reversedAt,
          ...(history.kind === "PAYMENTS" ? [row.method] : []),
        ]),
      ];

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
