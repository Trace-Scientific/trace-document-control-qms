import type { Prisma } from "@prisma/client";
import { NextResponse, type NextRequest } from "next/server";
import { z, ZodError } from "zod";
import { documentInput, formatFinancialDocument, readClientFinancialDocument } from "@/lib/billing/client-financial-document";
import { formatClientSubscriptionSnapshot } from "@/lib/billing/client-subscription-snapshot";
import { readClientSubscription } from "@/lib/billing/client-subscription";
import { readClientBillingOverview } from "@/lib/billing/client-overview";
import { formatBillingStatement, readClientBillingStatement, statementInput, StatementExportLimitExceeded } from "@/lib/billing/client-statement";
import { financialDownload } from "@/lib/billing/financial-download";
import { attachFinancialExportReceipt } from "@/lib/billing/client-financial-export-receipt";
import { financialExportPaths } from "@/lib/billing/client-financial-export-scope";
import { ClientBillingAccessDenied, withClientBillingScope } from "@/lib/billing/client-authorization";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { printableFinancialDocument } from "@/lib/billing/financial-print";
import { pdfFinancialDownload, UnsupportedPdfText } from "@/lib/billing/financial-pdf";

export const dynamic = "force-dynamic";

const inputSchema = z.discriminatedUnion("kind", [
  documentInput.extend({ kind: z.literal("invoice") }),
  documentInput.extend({ kind: z.literal("receipt") }),
  documentInput.extend({ kind: z.literal("credit") }),
  z.object({ kind: z.literal("subscription") }).strict(),
  z.object({ kind: z.literal("aging"), currency: z.string().regex(/^[A-Z]{3}$/).optional() }).strict(),
  z.object({
    kind: z.literal("statement"), start: z.string(), end: z.string(),
    page: z.string().optional(), currency: z.string().optional(), scope: z.literal("period").optional(),
  }).strict(),
]);

export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options":"nosniff",Vary:"Cookie" };
  try {
    const query=request.nextUrl.searchParams;
    if(new Set(query.keys()).size!==query.size)return NextResponse.json({error:"Invalid document request"},{status:400,headers});
    const params = Object.fromEntries(query);
    const format = z.enum(["csv", "print", "pdf"]).default("csv").parse(params.format);
    delete params.format;
    const input = inputSchema.parse(params);

    return await withClientBillingScope(request, "billing.read", async (tx, actor) => {
      async function exportDocument(filename: string, rows: readonly (readonly unknown[])[], metadata: Prisma.InputJsonObject,observedAt:string) {
        const response = format === "pdf" ? pdfFinancialDownload(filename, rows)
          : format === "print" ? printableFinancialDocument(rows) : financialDownload(filename, rows);

        const receipt=await attachFinancialExportReceipt(response,{path:financialExportPaths.document,query,format,recordCount:rows.length,observedAt});
        await tx.auditEvent.create({ data: {
          organizationId: actor.organizationId,
          actorUserId: actor.userId,
          action: input.kind === "statement" && input.scope === "period"
            ? "BILLING_STATEMENT_EXPORTED_CSV" : "BILLING_DOCUMENT_EXPORTED",
          entityType: "CustomerAccount",
          entityId: actor.customerAccountId,
          newHash:receipt.sha256,metadata: { kind: input.kind, format, ...metadata,...receipt },
        } });
        return response;
      }

      if (input.kind === "invoice" || input.kind === "receipt" || input.kind === "credit") {
        const data = await readClientFinancialDocument(tx, actor.customerAccountId, input);
        if (!data) return NextResponse.json({ error: "Document not found" }, { status: 404, headers });
        const { filename, rows } = formatFinancialDocument(input.kind, data);
        const [{observedAt}]=await tx.$queryRaw<{observedAt:Date}[]>`SELECT CURRENT_TIMESTAMP AS "observedAt"`;
        return exportDocument(filename, rows, { documentId: input.id },observedAt.toISOString());
      }

      if (input.kind === "aging") {
        const { currency } = input;
        const data = await readClientBillingOverview(tx, actor.customerAccountId, currency);
        const filename = currency ? `trace-qms-aging-${currency}.csv` : "trace-qms-aging.csv";
        return exportDocument(filename, [
          ["Trace QMS", "Accounts receivable aging (cents)"], ["Observed at", data.observedAt],
          ...(currency ? [["Currency filter", currency]] : []),
          ["Currency", "Current", "1-30", "31-60", "61-90", "91-120", "Over 120", "Total"],
          ...data.balances.map(row => [
            row.currency, row.currentCents, row.days1to30Cents, row.days31to60Cents, row.days61to90Cents,
            row.days91to120Cents, row.over120Cents, row.outstandingCents,
          ]),
        ], { observedAt: data.observedAt, ...(currency ? { currency } : {}) },data.observedAt);
      }

      if (input.kind === "subscription") {
        const snapshot = await readClientSubscription(tx, actor);
        return exportDocument("trace-qms-subscription-capacity.csv", formatClientSubscriptionSnapshot(snapshot), {
          observedAt: snapshot.observedAt,
        },snapshot.observedAt);
      }

      const { start, end, scope } = input;
      if (scope === "period" && (format !== "csv" || input.page !== undefined)) {
        return NextResponse.json({ error: "Full statement downloads use CSV without a page number" }, { status: 400, headers });
      }
      const statement = statementInput.parse({ start, end, page: input.page, currency: input.currency });
      const data = await readClientBillingStatement(tx, actor.customerAccountId, statement, scope);
      const { filename, rows, metadata } = formatBillingStatement(data, scope ?? "page");
      return exportDocument(filename, rows, metadata,data.generatedAt);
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
