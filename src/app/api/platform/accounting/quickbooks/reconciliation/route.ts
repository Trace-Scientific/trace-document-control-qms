import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { financialDownload } from "@/lib/billing/financial-download";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { requirePlatformAuthorization } from "@/lib/platform/authorization";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { writePlatformAudit } from "@/lib/platform/subscriptions";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { LocalReconciliationNotFound, readLocalReconciliation, readReconciliationHistory, reconciliationCsv, reconciliationInput, reconciliationReviewInput, recordReconciliationReview } from "@/lib/platform/quickbooks-local-reconciliation";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
function failure(error: unknown) {
  if (error instanceof LocalReconciliationNotFound) return NextResponse.json({ error: error.message }, { status: 404, headers });
  if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2034" || (error.code === "P2010" && error.meta?.code === "40001")))
    return NextResponse.json({ error: "Accounting evidence changed. Refresh and retry." }, { status: 409, headers });
  const response = respondSubscriptionError(error);
  response.headers.set("Cache-Control", headers["Cache-Control"]);
  return response;
}
export async function GET(request: NextRequest) {
  try {
    const context = await authenticatePlatformRequest(request);
    requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    const params = request.nextUrl.searchParams;
    if ([...params.keys()].some(key => params.getAll(key).length !== 1))
      return NextResponse.json({ error: "Invalid reconciliation filters" }, { status: 400, headers });
    if (params.has("invoiceId")) {
      const input = z.object({ connectionId: z.string().uuid(), invoiceId: z.string().uuid(), before: z.coerce.number().int().positive().max(2147483647).optional() }).strict().parse(Object.fromEntries(params));
      const data = await db.$transaction(tx => readReconciliationHistory(tx, context, input.connectionId, input.invoiceId, input.before), { isolationLevel: "RepeatableRead" });
      return NextResponse.json({ data }, { headers });
    }
    const filter = reconciliationInput.parse(Object.fromEntries(params));
    if (filter.format && params.has("page")) return NextResponse.json({ error: "CSV includes every matching row" }, { status: 400, headers });
    return await db.$transaction(async tx => {
      const report = await readLocalReconciliation(tx, context, filter);
      if (!filter.format) return NextResponse.json({ data: report }, { headers });
      const response = financialDownload("trace-qms-sandbox-accounting-reconciliation.csv", reconciliationCsv(report));
      const sha256 = createHash("sha256").update(new Uint8Array(await response.clone().arrayBuffer())).digest("hex");
      await writePlatformAudit(tx, context, "accounting.reconciliation.local_export.downloaded", "CommercialAccountingConnection", filter.connectionId,
        "Export local sandbox accounting reconciliation", { customerAccountId: filter.customerAccountId ?? null, currency: filter.currency ?? null,
          view: filter.view, asOf: report.asOf, rowCount: report.total, sha256, providerVerified: false });
      return response;
    }, { isolationLevel: "RepeatableRead", timeout: 15000 });
  } catch (error) { return failure(error); }
}
export async function POST(request: NextRequest) {
  try {
    const context = await authenticatePlatformRequest(request);
    requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    requirePlatformAuthorization(context, { permission: "platform.subscription.manage" });
    if (!isSameOriginBrowserMutation(request)) return NextResponse.json({ error: "Invalid request origin" }, { status: 403, headers });
    const input = reconciliationReviewInput.parse(await request.json());
    const data = await db.$transaction(tx => recordReconciliationReview(tx, context, input), { isolationLevel: "Serializable", timeout: 15000 });
    return NextResponse.json({ data }, { headers });
  } catch (error) { return failure(error); }
}
