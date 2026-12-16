import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { formatFinancialDocument, readClientFinancialDocument } from "@/lib/billing/client-financial-document";
import { financialDownload } from "@/lib/billing/financial-download";
import { printableFinancialDocument } from "@/lib/billing/financial-print";
import { pdfFinancialDownload, UnsupportedPdfText } from "@/lib/billing/financial-pdf";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { requirePlatformAuthorization } from "@/lib/platform/authorization";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { writePlatformAudit } from "@/lib/platform/subscriptions";

export const dynamic = "force-dynamic";

const formatInput = z.enum(["csv", "print", "pdf"]).default("csv");
const query = z.union([
  z.object({ format: formatInput }).strict().transform(({ format }) => ({ kind: "invoice" as const, format, documentId: null })),
  z.object({ kind: z.enum(["receipt", "credit"]), documentId: z.string().uuid(), format: formatInput }).strict(),
]);
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest, { params }: { params: Promise<{ invoiceId: string }> }) {
  try {
    const context = await authenticatePlatformRequest(request);
    requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    const id = z.string().uuid().parse((await params).invoiceId);
    const { format, kind, documentId } = query.parse(Object.fromEntries(request.nextUrl.searchParams));
    return await db.$transaction(async tx => {
      const [invoice] = await tx.$queryRaw<{ customerAccountId: string }[]>`
        SELECT "customerAccountId" FROM "CommercialInvoice"
        WHERE "id" = ${id}::uuid AND "issuedAt" IS NOT NULL AND "status" IN ('ISSUED', 'VOIDED')
      `;
      const data = invoice ? await readClientFinancialDocument(tx, invoice.customerAccountId, { kind, id: documentId ?? id }, id) : null;
      if (!data) return NextResponse.json({ error: "Invoice document not found" }, { status: 404, headers });
      const { filename, rows } = formatFinancialDocument(kind, data);
      const response = format === "pdf" ? pdfFinancialDownload(filename, rows)
        : format === "print" ? printableFinancialDocument(rows) : financialDownload(filename, rows);
      const sha256 = createHash("sha256").update(new Uint8Array(await response.clone().arrayBuffer())).digest("hex");
      await writePlatformAudit(tx, context, "invoice.document.exported", "CommercialInvoice", id,
        documentId ? "Download customer invoice activity document" : "Download customer invoice", {
          customerAccountId: invoice.customerAccountId, format, sha256,
          ...(documentId ? { kind, documentId } : {}),
        });
      return response;
    }, { isolationLevel: "RepeatableRead" });
  } catch (error) {
    if (error instanceof UnsupportedPdfText) {
      return NextResponse.json({ error: "PDF text encoding unsupported; use printable HTML" }, { status: 422, headers });
    }
    const response = respondSubscriptionError(error);
    response.headers.set("Cache-Control", headers["Cache-Control"]);
    return response;
  }
}
