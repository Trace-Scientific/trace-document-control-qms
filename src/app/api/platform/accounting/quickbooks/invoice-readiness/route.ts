import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { inspectQuickBooksInvoiceExport } from "@/lib/platform/quickbooks-invoice-preparation";

export async function GET(request:NextRequest){
 try{
  const context=await authenticatePlatformRequest(request);
  const input=z.object({connectionId:z.string().uuid(),invoiceId:z.string().uuid()}).parse({
   connectionId:request.nextUrl.searchParams.get("connectionId"),
   invoiceId:request.nextUrl.searchParams.get("invoiceId")
  });
  const data=await inspectQuickBooksInvoiceExport(context,input.connectionId,input.invoiceId);
  return NextResponse.json({data},{headers:{"Cache-Control":"no-store"}});
 }catch(error){return respondSubscriptionError(error);}
}
