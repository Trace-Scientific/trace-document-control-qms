import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { NextResponse, type NextRequest } from "next/server";
import { z, ZodError } from "zod";
import { ClientBillingAccessDenied, withClientBillingScope } from "@/lib/billing/client-authorization";
import { historyExportInput, historyExportLimit, readClientBillingHistory, summarizeBillingSettlementHistory, summarizeClientInvoiceHistory } from "@/lib/billing/client-history";
import { billingSettlementCsvRows, billingSettlementTotalsCsvRows } from "@/lib/billing/settlement-history-csv";
import { historyExportScope,historyCsvFilename,type HistoryFormat,type ClientHistoryFilters } from "@/lib/billing/client-history-scope";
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
  return billingSettlementTotalsCsvRows(totals);
}

async function auditedHistoryDownload(
 tx:Prisma.TransactionClient,actor:{organizationId:string;userId:string;customerAccountId:string},
 filters:ClientHistoryFilters,format:HistoryFormat,rows:readonly (readonly unknown[])[],
){
 const response=financialDownload(historyCsvFilename(filters.kind,format),rows);
 const sha256=createHash("sha256").update(new Uint8Array(await response.clone().arrayBuffer())).digest("hex");
 const scopeSha256=createHash("sha256").update(historyExportScope(filters,format)).digest("hex");
 const [{observedAt}]=await tx.$queryRaw<{observedAt:Date}[]>`SELECT CURRENT_TIMESTAMP AS "observedAt"`;
 const rowCount=rows.length-1;
 await tx.auditEvent.create({data:{organizationId:actor.organizationId,actorUserId:actor.userId,
  action:format==="totals"?"BILLING_HISTORY_TOTALS_EXPORTED_CSV":"BILLING_HISTORY_EXPORTED_CSV",
  entityType:"CustomerAccount",entityId:actor.customerAccountId,newHash:sha256,
  metadata:{filters,rowCount,sha256,scopeSha256,format,observedAt:observedAt.toISOString()}}});
 response.headers.set("Vary","Cookie");
 response.headers.set("X-Content-SHA256",sha256);
 response.headers.set("X-Billing-History-Scope-SHA256",scopeSha256);
 response.headers.set("X-Billing-History-Row-Count",String(rowCount));
 response.headers.set("X-Billing-History-Observed-At",observedAt.toISOString());
 return response;
}

export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options":"nosniff",Vary:"Cookie" };
  try {
    const params=request.nextUrl.searchParams;
    if(new Set(params.keys()).size!==params.size)return NextResponse.json({error:"Invalid history filter"},{status:400,headers});
    const { format, ...query } = Object.fromEntries(params);
    const totalsOnly = z.literal("totals-csv").optional().parse(format) === "totals-csv";
    const filters = historyExportInput.parse(query);
    return await withClientBillingScope(request, "billing.read", async (tx, actor) => {
      if (totalsOnly) {
        const rows = await billingHistoryTotalsCsvRows(tx, actor.customerAccountId, filters);
        return auditedHistoryDownload(tx,actor,filters,"totals",rows);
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

      return auditedHistoryDownload(tx,actor,filters,"details",rows);
    });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401, headers });
    if (error instanceof ClientBillingAccessDenied) return NextResponse.json({ error: "Billing access denied" }, { status: 403, headers });
    if (error instanceof ZodError) return NextResponse.json({ error: "Invalid billing history filter" }, { status: 400, headers });
    return NextResponse.json({ error: "Billing history export unavailable" }, { status: 500, headers });
  }
}
