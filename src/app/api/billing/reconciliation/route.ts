import { attachFinancialExportReceipt } from "@/lib/billing/client-financial-export-receipt";
import { financialExportPaths } from "@/lib/billing/client-financial-export-scope";
import { NextResponse, type NextRequest } from "next/server";
import { ClientBillingAccessDenied, withClientBillingScope } from "@/lib/billing/client-authorization";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { financialDownload } from "@/lib/billing/financial-download";
import { formatBillingReconciliation, readClientBillingReconciliation, reconciliationInput, ReconciliationExportLimitExceeded } from "@/lib/billing/client-reconciliation";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie" };
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const input = reconciliationInput.safeParse(Object.fromEntries(params));
  if ([...params.keys()].some(key => params.getAll(key).length !== 1) || !input.success) {
    return NextResponse.json({ error: "Invalid reconciliation query" }, { status: 400, headers });
  }
  try {
    return await withClientBillingScope(request, "billing.read", async (tx, actor) => {
      const data = await readClientBillingReconciliation(tx, actor.customerAccountId, input.data);
      if (!input.data.format) return NextResponse.json({ data }, { headers });
      const { filename, rows, metadata } = formatBillingReconciliation(data);
      const response = financialDownload(filename, rows);
      const receipt=await attachFinancialExportReceipt(response,{path:financialExportPaths.reconciliation,query:params,format:"csv",recordCount:rows.length,observedAt:data.observedAt});
      await tx.auditEvent.create({ data: { organizationId: actor.organizationId, actorUserId: actor.userId,
        action: "BILLING_RECONCILIATION_EXPORTED_CSV", entityType: "CustomerAccount", entityId: actor.customerAccountId,
        newHash:receipt.sha256,metadata: { ...metadata,...receipt } } });
      return response;
    });
  } catch (error) {
    const status = error instanceof AuthenticationRequiredError ? 401 : error instanceof ClientBillingAccessDenied ? 403
      : error instanceof ReconciliationExportLimitExceeded ? 422 : 503;
    const message = status === 401 ? "Authentication required" : status === 403 ? "Billing access denied"
      : status === 422 ? "More than 10,000 discrepancies match. Select a currency and contact billing support if the report is still too large." : "Reconciliation temporarily unavailable";
    return NextResponse.json({ error: message }, { status, headers });
  }
}
