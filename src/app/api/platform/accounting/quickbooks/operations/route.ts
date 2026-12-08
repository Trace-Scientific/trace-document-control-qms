import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { inspectQuickBooksOperations } from "@/lib/platform/quickbooks-operations";
export async function GET(request:NextRequest){
 try{
 const context=await authenticatePlatformRequest(request);
 const connectionId=z.string().uuid().parse(request.nextUrl.searchParams.get("connectionId"));
 return NextResponse.json({data:await inspectQuickBooksOperations(context,connectionId)},{headers:{"Cache-Control":"no-store"}});
 }catch(error){return respondSubscriptionError(error);}
}
