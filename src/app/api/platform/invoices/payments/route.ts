import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { SubscriptionCatalogService } from "@/lib/platform/subscriptions";
import { invoiceLedgerHistoryPage, parseInvoiceLedgerHistory } from "@/lib/platform/invoice-ledger-history";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";

const schema = z.object({
  invoiceId: z.string().uuid(),
  amountCents: z.number().int().positive().max(2147483647),
  receivedAt: z.string().datetime().transform(value => new Date(value)),
  method: z.enum(["ACH","CHECK","WIRE","CARD","OTHER"]),
  reference: z.string().trim().min(1).max(200),
  reason: z.string().trim().min(1).max(1000),
}).strict();

export async function POST(request: NextRequest) {
  try {
    const context = await authenticatePlatformRequest(request);
    const input = schema.parse(await request.json());
    const data = await new SubscriptionCatalogService().recordInvoicePayment(context, input);
    return NextResponse.json({ data }, { status: data.replayed ? 200 : 201 });
  } catch (error) {return respondSubscriptionError(error);}
}

export async function GET(request: NextRequest) {
  try {
    const context = await authenticatePlatformRequest(request);
    const query = parseInvoiceLedgerHistory(request.nextUrl.searchParams);
    const rows = await new SubscriptionCatalogService().listInvoicePayments(context, query);
    return NextResponse.json(invoiceLedgerHistoryPage(rows, query.limit), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch(error) {return respondSubscriptionError(error);}
}

export async function PATCH(request: NextRequest) {
  try {
    const context=await authenticatePlatformRequest(request);
    const input=z.object({paymentId:z.string().uuid(),reason:z.string().trim().min(1).max(1000)}).strict().parse(await request.json());
    return NextResponse.json({data:await new SubscriptionCatalogService().reverseInvoicePayment(context,input)});
  } catch(error) {return respondSubscriptionError(error);}
}
