import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { financialDownload } from "@/lib/billing/financial-download";
import { formatBillingReconciliation, readClientBillingReconciliation, reconciliationInput, ReconciliationExportLimitExceeded } from "@/lib/billing/client-reconciliation";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { requirePlatformAuthorization } from "@/lib/platform/authorization";
import { CustomerAccountNotFoundError } from "@/lib/platform/customer-accounts";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { writePlatformAudit } from "@/lib/platform/subscriptions";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
export async function GET(request: NextRequest, { params }: { params: Promise<{ customerAccountId: string }> }) {
  try {
    const context = await authenticatePlatformRequest(request);
    requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    const id = z.string().uuid().parse((await params).customerAccountId);
    const query = request.nextUrl.searchParams;
    const input = reconciliationInput.safeParse(Object.fromEntries(query));
    if ([...query.keys()].some(key => query.getAll(key).length !== 1) || !input.success) {
      return NextResponse.json({ error: "Invalid reconciliation query" }, { status: 400, headers });
    }
    return await db.$transaction(async tx => {
      const [customer] = await tx.$queryRaw<{ displayName: string; accountCode: string }[]>`
        SELECT "displayName","accountCode" FROM "CustomerAccount" WHERE "id"=${id}::uuid
      `;
      if (!customer) throw new CustomerAccountNotFoundError();
      const data = await readClientBillingReconciliation(tx, id, input.data);
      if (!input.data.format) return NextResponse.json({ customerAccountId:id.toLowerCase(),data }, { headers });
      const { filename, rows, metadata } = formatBillingReconciliation(data, customer);
      const response = financialDownload(filename, rows);
      const sha256 = createHash("sha256").update(new Uint8Array(await response.clone().arrayBuffer())).digest("hex");
      await writePlatformAudit(tx, context, "billing.reconciliation.exported", "CustomerAccount", id,
        "Download customer commercial ledger reconciliation", { ...metadata, sha256 });
      return response;
    }, { isolationLevel: "RepeatableRead" });
  } catch (error) {
    if (error instanceof ReconciliationExportLimitExceeded) return NextResponse.json({
      error: "More than 10,000 discrepancies match. Select a currency and review the affected account if the report is still too large.",
    }, { status: 422, headers });
    const response = respondSubscriptionError(error);
    response.headers.set("Cache-Control", headers["Cache-Control"]);
    return response;
  }
}
