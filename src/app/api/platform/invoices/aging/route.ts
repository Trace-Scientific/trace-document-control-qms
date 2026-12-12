import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { SubscriptionCatalogService } from "@/lib/platform/subscriptions";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";

export async function GET(request: NextRequest) {
  try {
    const context=await authenticatePlatformRequest(request);
    const customerAccountId=z.string().uuid().optional().parse(request.nextUrl.searchParams.get("customerAccountId") ?? undefined);
    const service=new SubscriptionCatalogService();
    const data=await (customerAccountId ? service.accountsReceivableAging(context,customerAccountId) : service.accountsReceivableAging(context));
    return NextResponse.json({data,asOf:new Date().toISOString()},{headers:{"Cache-Control":"no-store"}});
  } catch(error) {return respondSubscriptionError(error);}
}
