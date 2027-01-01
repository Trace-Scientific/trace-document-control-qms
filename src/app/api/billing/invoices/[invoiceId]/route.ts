import { NextResponse, type NextRequest } from "next/server";
import { z, ZodError } from "zod";
import { ClientBillingAccessDenied, withClientBillingScope } from "@/lib/billing/client-authorization";
import { readClientInvoiceContract } from "@/lib/billing/client-contract-history";
import { readClientBillingHistory } from "@/lib/billing/client-history";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ invoiceId: string }> }) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const invoiceId = z.string().uuid().parse((await params).invoiceId);
    const invoice = await withClientBillingScope(request, "billing.read", async (tx, scope) => {
      const history = await readClientBillingHistory(tx, scope.customerAccountId, { kind: "INVOICES", invoiceId, page: 1 });
      const row=history.kind === "INVOICES" ? history.rows[0] : undefined;
      return row?{...row,contract:await readClientInvoiceContract(tx,scope.customerAccountId,invoiceId)}:undefined;
    });
    return invoice
      ? NextResponse.json({ data: invoice }, { headers })
      : NextResponse.json({ error: "Invoice not found" }, { status: 404, headers });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401, headers });
    if (error instanceof ClientBillingAccessDenied) return NextResponse.json({ error: "Billing access denied" }, { status: 403, headers });
    if (error instanceof ZodError) return NextResponse.json({ error: "Invalid invoice identifier" }, { status: 400, headers });
    return NextResponse.json({ error: "Invoice unavailable" }, { status: 500, headers });
  }
}
