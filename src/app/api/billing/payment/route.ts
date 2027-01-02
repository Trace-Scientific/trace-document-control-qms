import { NextResponse, type NextRequest } from "next/server";
import { z, ZodError } from "zod";
import { ClientPaymentInvoiceNotFound, getClientPaymentAvailability } from "@/lib/billing/client-payment";
import { ClientBillingAccessDenied } from "@/lib/billing/client-authorization";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const paymentPreviewQuery = z.object({ invoiceId: z.string().uuid().optional() }).strict();

export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    if (params.getAll("invoiceId").length > 1) return NextResponse.json({ error: "Invalid payment preview" }, { status: 400, headers });
    const { invoiceId } = paymentPreviewQuery.parse(Object.fromEntries(params));
    const data = await getClientPaymentAvailability(request, invoiceId?.toLowerCase());
    return NextResponse.json({ data }, { headers });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401, headers });
    if (error instanceof ClientBillingAccessDenied) return NextResponse.json({ error: "Billing access denied" }, { status: 403, headers });
    if (error instanceof ClientPaymentInvoiceNotFound) return NextResponse.json({ error: "Invoice not found" }, { status: 404, headers });
    if (error instanceof ZodError) return NextResponse.json({ error: "Invalid payment preview" }, { status: 400, headers });
    return NextResponse.json({ error: "Payment availability unavailable" }, { status: 500, headers });
  }
}
