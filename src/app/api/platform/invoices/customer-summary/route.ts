import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { SubscriptionCatalogService } from "@/lib/platform/subscriptions";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";

export async function GET(request: NextRequest) {
  try {
    const context=await authenticatePlatformRequest(request);
    const customerAccountId=z.string().uuid().parse(request.nextUrl.searchParams.get("customerAccountId"));
    const data=await new SubscriptionCatalogService().customerBillingSummary(context,customerAccountId);
    return NextResponse.json({data,asOf:new Date().toISOString()},{headers:{"Cache-Control":"no-store"}});
  } catch(error) {return respondSubscriptionError(error);}
}
