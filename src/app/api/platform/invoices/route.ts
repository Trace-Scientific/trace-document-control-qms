import { utcDate } from "@/lib/billing/utc-date-filter";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { SubscriptionCatalogService } from "@/lib/platform/subscriptions";
import { receivablesAgingColumns } from "@/lib/platform/receivables-aging";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";

const schema = z.object({
  subscriptionId: z.string().uuid(),
  periodStartsAt: z.string().datetime().transform(value => new Date(value)),
  replacesInvoiceId: z.string().uuid().optional(),
  expectedPrice: z.object({
    currency: z.string().regex(/^[A-Z]{3}$/),
    baseAmountCents: z.number().int().min(0).max(2147483647),
  }).strict().optional(),
  reason: z.string().trim().min(1).max(1000),
}).strict();

export async function POST(request: NextRequest) {
  try {
    const context = await authenticatePlatformRequest(request);
    const input = schema.parse(await request.json());
    const data = await new SubscriptionCatalogService().createDraftInvoice(context, input);
    return NextResponse.json({ data }, { status: data.replayed ? 200 : 201 });
  } catch (error) { return respondSubscriptionError(error); }
}

export async function GET(request: NextRequest) {
  try {
    const context = await authenticatePlatformRequest(request);
    const params = request.nextUrl.searchParams;
    const query = z.object({
      search: z.string().trim().max(120),
      offset: z.coerce.number().int().min(0).max(1000000).optional(),
      format: z.enum(["csv", "totals-csv"]).optional(),
      includeTotals: z.literal("1").optional(),
      customerAccountId: z.string().uuid().optional(),
      subscriptionId: z.string().uuid().optional(),
      invoiceId: z.string().uuid().optional(),
      status: z.enum(["DRAFT", "ISSUED", "VOIDED", "OUTSTANDING"]).optional(),
      issuedStart: utcDate.optional(),
      issuedEnd: utcDate.optional(),
      dueStart: utcDate.optional(),
      dueEnd: utcDate.optional(),
      sort: z.literal("DUE_ASC").optional(),
      bucket: z.enum([...receivablesAgingColumns.map(([, , key]) => key), "OVERDUE"] as const).optional(),
      currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    }).refine(({ bucket, currency, customerAccountId }) => (!bucket || currency !== undefined) && (!currency || customerAccountId !== undefined))
      .refine(({ format, offset, includeTotals }) => !format || (offset === undefined && !includeTotals))
      .refine(({ issuedStart, issuedEnd }) => !issuedStart || !issuedEnd || issuedStart <= issuedEnd)
      .refine(({ dueStart, dueEnd }) => !dueStart || !dueEnd || dueStart <= dueEnd)
      .parse({
        search: params.get("search") ?? "",
        offset: params.get("offset") ?? undefined,
        format: params.get("format") ?? undefined,
        includeTotals: params.get("includeTotals") ?? undefined,
        customerAccountId: params.get("customerAccountId") ?? undefined,
        subscriptionId: params.get("subscriptionId") ?? undefined,
        invoiceId: params.get("invoiceId") ?? undefined,
        status: params.get("status") ?? undefined,
        issuedStart: params.get("issuedStart") ?? undefined,
        issuedEnd: params.get("issuedEnd") ?? undefined,
        dueStart: params.get("dueStart") ?? undefined,
        dueEnd: params.get("dueEnd") ?? undefined,
        sort: params.get("sort") ?? undefined,
        bucket: params.get("agingBucket") ?? undefined,
        currency: params.get("currency") ?? undefined,
      });
    const { bucket, currency, format, offset, includeTotals, ...scope } = query;
    const filters = { ...scope, currency: bucket ? undefined : currency, aging: bucket && currency ? { bucket, currency } : undefined };
    const service = new SubscriptionCatalogService();
    if (format) {
      const filename = format === "totals-csv" ? "trace-qms-invoice-register-totals.csv" : "trace-qms-invoice-register.csv";
      return new NextResponse(await service.exportInvoiceRegister(context, filters, format), { headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "X-Content-Type-Options": "nosniff",
      } });
    }
    const { rows, totals } = await service.listInvoices(context, { ...filters, offset: offset ?? 0 }, includeTotals === "1");
    return NextResponse.json({ data: rows.slice(0, 50), hasMore: rows.length > 50, ...(totals ? { totals } : {}) }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    const response = respondSubscriptionError(error);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const context = await authenticatePlatformRequest(request);
    const input = z.object({
      invoiceId: z.string().uuid(),
      action: z.enum(["ISSUE","VOID"]),
      expectedStatus: z.enum(["DRAFT","ISSUED"]),
      dueAt: z.string().datetime().transform(value => new Date(value)).optional(),
      reason: z.string().trim().min(1).max(1000),
    }).strict().parse(await request.json());
    return NextResponse.json({data:await new SubscriptionCatalogService().transitionInvoice(context,input)});
  } catch (error) { return respondSubscriptionError(error); }
}
