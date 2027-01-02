import { NextResponse,type NextRequest } from "next/server";
import { ZodError } from "zod";
import { getClientBillingHistory,historyInput } from "@/lib/billing/client-history";
import { ClientBillingAccessDenied } from "@/lib/billing/client-authorization";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";
export const dynamic="force-dynamic";
export async function GET(request:NextRequest){
 const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie"};
 try{
 const params=request.nextUrl.searchParams;
 const input=historyInput.parse(Object.fromEntries(params));
 if(new Set(params.keys()).size!==params.size)return NextResponse.json({error:"Invalid history filter"},{status:400,headers});
 return NextResponse.json({data:await getClientBillingHistory(request,input)},{headers});
 }catch(error){
 if(error instanceof AuthenticationRequiredError)return NextResponse.json({error:"Authentication required"},{status:401,headers});
 if(error instanceof ClientBillingAccessDenied)return NextResponse.json({error:"Billing access denied"},{status:403,headers});
 if(error instanceof ZodError)return NextResponse.json({error:"Invalid history filter"},{status:400,headers});
 return NextResponse.json({error:"Billing history unavailable"},{status:500,headers});
 }
}
