import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getBillingContactHistory } from "@/lib/billing/client-contacts";
import { ClientBillingAccessDenied } from "@/lib/billing/client-authorization";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";

export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store"};
export async function GET(request:NextRequest){
  try{
    const params=request.nextUrl.searchParams;
    if([...params.keys()].some(key=>params.getAll(key).length!==1))return NextResponse.json({error:"Invalid contact history reference"},{status:400,headers});
    const input=z.object({before:z.coerce.number().int().positive().max(2147483647).optional()}).strict().parse(Object.fromEntries(params));
    return NextResponse.json({data:await getBillingContactHistory(request,input.before)},{headers});
  }catch(error){
    if(error instanceof AuthenticationRequiredError)return NextResponse.json({error:"Authentication required"},{status:401,headers});
    if(error instanceof ClientBillingAccessDenied)return NextResponse.json({error:"Billing access denied"},{status:403,headers});
    if(error instanceof z.ZodError)return NextResponse.json({error:"Invalid contact history reference or stored history unavailable"},{status:400,headers});
    return NextResponse.json({error:"Billing contact history unavailable"},{status:500,headers});
  }
}
