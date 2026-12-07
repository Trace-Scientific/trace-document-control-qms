import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { SubscriptionCatalogService } from "@/lib/platform/subscriptions";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";

const service = new SubscriptionCatalogService();

export async function GET(request: NextRequest) {
  try {
    const context = await authenticatePlatformRequest(request);
    const customerAccountId = z.string().uuid().parse(request.nextUrl.searchParams.get("customerAccountId"));
    return NextResponse.json({ data: await service.inspectCustomerEntitlements(context, customerAccountId) },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return respondSubscriptionError(error); }
}
