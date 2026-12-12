import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { SubscriptionCatalogService } from "@/lib/platform/subscriptions";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";

const query = z.object({
  customerAccountId: z.string().uuid().optional(),
  format: z.enum(["csv"]).optional(),
  search: z.string().trim().max(120).default(""),
}).strict();

export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const context = await authenticatePlatformRequest(request);
    const input = query.parse(Object.fromEntries(request.nextUrl.searchParams));
    const service = new SubscriptionCatalogService();
    if (input.format === "csv") {
      const csv = await service.exportAccountsReceivableAging(context, input);
      return new Response(csv, { headers: {
        ...headers,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="trace-qms-receivables-aging.csv"',
        "X-Content-Type-Options": "nosniff",
      } });
    }
    const { rows, asOf } = await service.accountsReceivableAging(context, input.customerAccountId);
    return NextResponse.json({ data: rows, asOf }, { headers });
  } catch (error) {
    const response = respondSubscriptionError(error);
    response.headers.set("Cache-Control", headers["Cache-Control"]);
    return response;
  }
}
