import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { financialDownload } from "@/lib/billing/financial-download";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { requirePlatformAuthorization } from "@/lib/platform/authorization";
import { LocalReconciliationNotFound } from "@/lib/platform/quickbooks-local-reconciliation";
import { listStatementComparisons, previewStatement, readStatementComparison, readStatementReviewHistory,
  recordStatement, recordStatementReview, statementComparisonCsv, statementMutation, statementReadInput } from "@/lib/platform/quickbooks-statement-comparison";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { writePlatformAudit } from "@/lib/platform/subscriptions";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const invalid = (error: string, status = 400) => NextResponse.json({ error }, { status, headers });
class OversizedStatement extends Error {}
async function boundedBody(request: NextRequest) {
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError("Missing body");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1_048_576) { await reader.cancel(); throw new OversizedStatement(); }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally { reader.releaseLock(); }
}
function failure(error: unknown) {
  if (error instanceof OversizedStatement) return invalid("Statement request too large", 413);
  if (error instanceof SyntaxError) return invalid("Invalid JSON request");
  if (error instanceof LocalReconciliationNotFound) return invalid(error.message, 404);
  if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2034" || (error.code === "P2010" && error.meta?.code === "40001")))
    return invalid("Accounting evidence or review changed; refresh and retry", 409);
  const res = respondSubscriptionError(error);
  res.headers.set("Cache-Control", headers["Cache-Control"]);
  return res;
}
export async function GET(request: NextRequest) {
  try {
    const context = await authenticatePlatformRequest(request);
    requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    const params = request.nextUrl.searchParams;
    if ([...params.keys()].some(key => params.getAll(key).length !== 1)) return invalid("Invalid statement filters");
    const input = statementReadInput.parse(Object.fromEntries(params));
    if ((!input.comparisonId && (input.ordinal || input.format || input.before || params.has("view"))) ||
      (input.ordinal && (input.format || params.has("view") || params.has("page"))) || (input.before && !input.ordinal) || (input.format && params.has("page")))
      return invalid("Invalid statement scope or filters");
    return await db.$transaction(async tx => {
      if (!input.comparisonId) return NextResponse.json({ data: await listStatementComparisons(tx, context, input) }, { headers });
      const exact = { ...input, comparisonId: input.comparisonId };
      if (input.ordinal) return NextResponse.json({ data: await readStatementReviewHistory(tx, context, { ...exact, ordinal: input.ordinal }) }, { headers });
      const detail = await readStatementComparison(tx, context, exact);
      if (!input.format) return NextResponse.json({ data: detail }, { headers });
      const response = financialDownload("trace-qms-sandbox-statement-comparison.csv", statementComparisonCsv(detail));
      const sha256 = createHash("sha256").update(new Uint8Array(await response.clone().arrayBuffer())).digest("hex");
      await writePlatformAudit(tx, context, "accounting.statement.comparison.exported", "CommercialAccountingStatementComparison", exact.comparisonId,
        "Export recorded statement comparison", { connectionId: input.connectionId, customerAccountId: input.customerAccountId, view: input.view, rowCount: detail.total, sha256,
          comparisonDigest: detail.header.comparisonDigest, providerVerified: false });
      return response;
    }, { isolationLevel: "RepeatableRead", timeout: 15000 });
  } catch (error) { return failure(error); }
}
export async function POST(request: NextRequest) {
  try {
    const context = await authenticatePlatformRequest(request);
    requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    requirePlatformAuthorization(context, { permission: "platform.subscription.manage" });
    if (!isSameOriginBrowserMutation(request)) return invalid("Invalid request origin", 403);
    const input = statementMutation.parse(await boundedBody(request));
    const data = await db.$transaction(async tx => input.action === "PREVIEW" ? previewStatement(tx, context, input) :
      input.action === "RECORD" ? recordStatement(tx, context, input) : recordStatementReview(tx, context, input),
    { isolationLevel: input.action === "PREVIEW" ? "RepeatableRead" : "Serializable", timeout: 15000 });
    return NextResponse.json({ data }, { headers });
  } catch (error) { return failure(error); }
}
