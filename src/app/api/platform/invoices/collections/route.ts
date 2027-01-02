import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { financialDownload } from "@/lib/billing/financial-download";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { requirePlatformAuthorization } from "@/lib/platform/authorization";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { writePlatformAudit } from "@/lib/platform/subscriptions";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { CollectionNotFound, readCollections, readCollectionHistory, collectionCsv, collectionFilter, collectionDetail, collectionReview, recordCollectionReview } from "@/lib/platform/invoice-collections";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
function failure(error: unknown) {
  if (error instanceof CollectionNotFound) return NextResponse.json({ error: error.message }, { status: 404, headers });
  if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2034" || (error.code === "P2010" && error.meta?.code === "40001")))
    return NextResponse.json({ error: "Invoice evidence changed. Refresh and retry." }, { status: 409, headers });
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
      return NextResponse.json({ error: "Invalid collection filters" }, { status: 400, headers });
    if (params.has("invoiceId")) {
      const input = collectionDetail.parse(Object.fromEntries(params));
      const data = await db.$transaction(tx => readCollectionHistory(tx, context, input.invoiceId, input.before), { isolationLevel: "RepeatableRead" });
      return NextResponse.json({ data }, { headers });
    }
    const filter = collectionFilter.parse(Object.fromEntries(params));
    if (filter.format && params.has("page")) return NextResponse.json({ error: "CSV includes every matching row" }, { status: 400, headers });
    return await db.$transaction(async tx => {
      const report = await readCollections(tx, context, filter);
      if (!filter.format) return NextResponse.json({ data: report }, { headers });
      const response = financialDownload("trace-qms-collection-follow-up.csv", collectionCsv(report));
      const sha256 = createHash("sha256").update(new Uint8Array(await response.clone().arrayBuffer())).digest("hex");
      await writePlatformAudit(tx, context, "billing.invoice.collection_export.downloaded", filter.customerAccountId ? "CustomerAccount" : "PlatformMembership", filter.customerAccountId ?? context.platformMembershipId,
        "Export internal collection follow-up", { customerAccountId: filter.customerAccountId ?? null, currency: filter.currency ?? null,
          view: filter.view, focus: filter.focus, searchApplied: Boolean(filter.search), asOf: report.asOf, rowCount: report.total, sha256 });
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
    const input = collectionReview.parse(await request.json());
    const data = await db.$transaction(tx => recordCollectionReview(tx, context, input), { isolationLevel: "Serializable", timeout: 15000 });
    return NextResponse.json({ data }, { headers });
  } catch (error) { return failure(error); }
}
