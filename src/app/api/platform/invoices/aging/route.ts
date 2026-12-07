import { NextRequest, NextResponse } from "next/server";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { SubscriptionCatalogService } from "@/lib/platform/subscriptions";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";

export async function GET(request: NextRequest) {
  try {
    const context=await authenticatePlatformRequest(request);
    const data=await new SubscriptionCatalogService().accountsReceivableAging(context);
    return NextResponse.json({data,asOf:new Date().toISOString()},{headers:{"Cache-Control":"no-store"}});
  } catch(error) {return respondSubscriptionError(error);}
}
