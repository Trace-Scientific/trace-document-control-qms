import { NextResponse,type NextRequest } from "next/server";
import { getClientSubscription } from "@/lib/billing/client-subscription";
import { ClientBillingAccessDenied } from "@/lib/billing/client-authorization";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";
export const dynamic="force-dynamic";
export async function GET(request:NextRequest){
 const headers={"Cache-Control":"private, no-store"};
 try{return NextResponse.json({data:await getClientSubscription(request)},{headers});}
 catch(error){
 if(error instanceof AuthenticationRequiredError)return NextResponse.json({error:"Authentication required"},{status:401,headers});
 if(error instanceof ClientBillingAccessDenied)return NextResponse.json({error:"Billing access denied"},{status:403,headers});
 return NextResponse.json({error:"Subscription unavailable"},{status:500,headers});
 }
}
