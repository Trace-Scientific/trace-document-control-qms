import { attachFinancialExportReceipt } from "@/lib/billing/client-financial-export-receipt";
import { financialExportPaths } from "@/lib/billing/client-financial-export-scope";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ClientBillingAccessDenied, withClientBillingScope } from "@/lib/billing/client-authorization";
import { amendmentCsvRows, amendmentExportLimit, amendmentFilters, amendmentPageInput, readClientSeatAmendments } from "@/lib/billing/client-seat-amendments";
import { readClientContractById } from "@/lib/billing/client-contract-history";
import { financialDownload } from "@/lib/billing/financial-download";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";

export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie" };
  try {
    const params = request.nextUrl.searchParams;
    if ([...params.keys()].some(key => params.getAll(key).length !== 1)) return NextResponse.json({ error: "Invalid amendment filter" }, { status: 400, headers });
    const { format, ...query } = Object.fromEntries(params);
    const csv = z.literal("csv").optional().parse(format) === "csv";
    const filters = csv ? { ...amendmentFilters.parse(query), page: 1 } : amendmentPageInput.parse(query);
    return await withClientBillingScope(request, "billing.read", async (tx, actor) => {
      if(filters.subscriptionId&&!(await readClientContractById(tx,actor.customerAccountId,filters.subscriptionId,new Date())))
        return NextResponse.json({error:"Contract unavailable"},{status:404,headers});
      const result = await readClientSeatAmendments(tx, actor.customerAccountId, filters, csv ? "export" : "page");
      if (!csv) return NextResponse.json({ data: result }, { headers });
      if (result.hasMore) return NextResponse.json({ error: `More than ${amendmentExportLimit} amendments match. Narrow the effective date range.` }, { status: 422, headers });
      const rows=amendmentCsvRows(result.rows,result.observedAt,filters.subscriptionId);
      const response = financialDownload("trace-qms-approved-seat-amendments.csv", rows);
      const receipt=await attachFinancialExportReceipt(response,{path:financialExportPaths.amendments,query:params,format:"csv",recordCount:rows.length,observedAt:result.observedAt});
      await tx.auditEvent.create({ data: {
        organizationId: actor.organizationId, actorUserId: actor.userId, action: "BILLING_DOCUMENT_EXPORTED",
        entityType: "CustomerAccount", entityId: actor.customerAccountId, newHash:receipt.sha256,metadata: {
          kind: "seat-amendments", format: "csv", subscriptionId:filters.subscriptionId??null,observedAt:result.observedAt,status: filters.status, start: filters.start ?? null, end: filters.end ?? null, rowCount: result.rows.length, ...receipt,
        },
      } });
      return response;
    });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401, headers });
    if (error instanceof ClientBillingAccessDenied) return NextResponse.json({ error: "Billing access denied" }, { status: 403, headers });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Invalid amendment filter" }, { status: 400, headers });
    return NextResponse.json({ error: "Seat amendment history unavailable" }, { status: 500, headers });
  }
}
