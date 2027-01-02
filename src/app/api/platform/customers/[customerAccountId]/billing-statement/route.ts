import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { formatBillingStatement, readClientBillingStatement, statementInput, StatementExportLimitExceeded } from "@/lib/billing/client-statement";
import { financialDownload } from "@/lib/billing/financial-download";
import { pdfFinancialDownload, UnsupportedPdfText } from "@/lib/billing/financial-pdf";
import { printableFinancialDocument } from "@/lib/billing/financial-print";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { requirePlatformAuthorization } from "@/lib/platform/authorization";
import { CustomerAccountNotFoundError } from "@/lib/platform/customer-accounts";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { writePlatformAudit } from "@/lib/platform/subscriptions";

const headers = { "Cache-Control": "private, no-store" };
const formatInput = z.enum(["csv", "print", "pdf"]).optional();
const scopeInput = z.literal("period").optional();

export async function GET(request: NextRequest, { params }: { params: Promise<{ customerAccountId: string }> }) {
  try {
    const context = await authenticatePlatformRequest(request);
    requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    const id = z.string().uuid().parse((await params).customerAccountId);
    const query=request.nextUrl.searchParams;
    if(new Set(query.keys()).size!==query.size)return NextResponse.json({error:"Invalid statement filter"},{status:422,headers});
    const { format, scope, ...filters } = Object.fromEntries(query);
    const exportFormat = formatInput.parse(format);
    const exportScope = scopeInput.parse(scope);
    if (exportScope && (exportFormat !== "csv" || filters.page !== undefined)) {
      return NextResponse.json({ error: "Full statement downloads use CSV without a page number" }, { status: 422, headers });
    }
    const input = statementInput.parse(filters);
    return await db.$transaction(async tx => {
      const [customer] = await tx.$queryRaw<{ displayName: string; accountCode: string }[]>`
        SELECT "displayName", "accountCode" FROM "CustomerAccount" WHERE "id" = ${id}::uuid
      `;
      if (!customer) throw new CustomerAccountNotFoundError();
      const data = await readClientBillingStatement(tx, id, input, exportScope);
      if (!exportFormat) {
        const currencies = await tx.$queryRaw<{ currency: string }[]>`
          SELECT DISTINCT "currency" FROM "CommercialInvoice"
          WHERE "customerAccountId" = ${id}::uuid AND "issuedAt" IS NOT NULL
          ORDER BY "currency"
        `;
        return NextResponse.json({ data, customerAccountId:id, currencies: currencies.map(row => row.currency) }, { headers });
      }

      const { filename, rows, metadata } = formatBillingStatement(data, exportScope ?? "page", customer);
      const response = exportFormat === "pdf" ? pdfFinancialDownload(filename, rows)
        : exportFormat === "print" ? printableFinancialDocument(rows) : financialDownload(filename, rows);
      const sha256 = createHash("sha256").update(new Uint8Array(await response.clone().arrayBuffer())).digest("hex");
      await writePlatformAudit(tx, context, "billing.statement.exported", "CustomerAccount", id,
        "Download customer account statement", { ...metadata, format: exportFormat, sha256 });
      return response;
    }, { isolationLevel: "RepeatableRead" });
  } catch (error) {
    if (error instanceof StatementExportLimitExceeded || error instanceof UnsupportedPdfText) {
      const message = error instanceof StatementExportLimitExceeded
        ? "This statement has more than 10,000 transactions. Select a shorter date range and try again."
        : "PDF text encoding unsupported; use printable HTML";
      return NextResponse.json({ error: message }, { status: 422, headers });
    }
    const response = respondSubscriptionError(error);
    response.headers.set("Cache-Control", headers["Cache-Control"]);
    return response;
  }
}
