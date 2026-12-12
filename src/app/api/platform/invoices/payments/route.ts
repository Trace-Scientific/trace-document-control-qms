import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { SubscriptionCatalogService } from "@/lib/platform/subscriptions";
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
    const invoiceId = z.string().uuid().parse(request.nextUrl.searchParams.get("invoiceId"));
    const rows = await new SubscriptionCatalogService().listInvoicePayments(context,invoiceId);
    return NextResponse.json({data:rows.slice(0,500),truncated:rows.length>500},{headers:{"Cache-Control":"private, no-store"}});
  } catch(error) {return respondSubscriptionError(error);}
}

export async function PATCH(request: NextRequest) {
  try {
    const context=await authenticatePlatformRequest(request);
    const input=z.object({paymentId:z.string().uuid(),reason:z.string().trim().min(1).max(1000)}).strict().parse(await request.json());
    return NextResponse.json({data:await new SubscriptionCatalogService().reverseInvoicePayment(context,input)});
  } catch(error) {return respondSubscriptionError(error);}
}
