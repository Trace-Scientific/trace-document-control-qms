import { NextResponse,type NextRequest } from "next/server";
import { getClientBillingOverview } from "@/lib/billing/client-overview";
import { ClientBillingAccessDenied } from "@/lib/billing/client-authorization";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";
export const dynamic="force-dynamic";
export async function GET(request:NextRequest){
 const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie"};
 try{if(request.nextUrl.searchParams.size)return NextResponse.json({error:"Unexpected billing overview filters"},{status:400,headers});return NextResponse.json({data:await getClientBillingOverview(request)},{headers});}
 catch(error){
 if(error instanceof AuthenticationRequiredError)return NextResponse.json({error:"Authentication required"},{status:401,headers});
 if(error instanceof ClientBillingAccessDenied)return NextResponse.json({error:"Billing access denied"},{status:403,headers});
 return NextResponse.json({error:"Billing overview unavailable"},{status:500,headers});
 }
}
