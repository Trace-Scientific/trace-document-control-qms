import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { searchQuickBooksCustomers,listQuickBooksCustomerMappings,mapQuickBooksCustomer } from "@/lib/platform/quickbooks-customer-mapping";

const headers={"Cache-Control":"no-store"};
export async function GET(request:NextRequest){
 try{
  const context=await authenticatePlatformRequest(request);
  const connectionId=z.string().uuid().parse(request.nextUrl.searchParams.get("connectionId"));
  const search=request.nextUrl.searchParams.get("search");
  if(search!==null)return NextResponse.json(await searchQuickBooksCustomers(context,connectionId,search),{headers});
  const rows=await listQuickBooksCustomerMappings(context,connectionId);
  return NextResponse.json({data:rows.slice(0,500),truncated:rows.length>500},{headers});
 }catch(error){return respondSubscriptionError(error);}
}
export async function POST(request:NextRequest){
 try{
  const context=await authenticatePlatformRequest(request);
  if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true"||request.headers.get("origin")!==new URL(process.env.QBO_SANDBOX_REDIRECT_URI??"").origin)return NextResponse.json({error:"Sandbox mapping unavailable"},{status:403,headers});
  const input=z.object({connectionId:z.string().uuid(),customerAccountId:z.string().uuid(),externalCustomerId:z.string().regex(/^[0-9]{1,200}$/),expectedDisplayName:z.string().min(1).max(500),reason:z.string().trim().min(1).max(1000)}).strict().parse(await request.json());
  const data=await mapQuickBooksCustomer(context,input);
  return NextResponse.json({data},{status:201,headers});
 }catch(error){return respondSubscriptionError(error);}
}
