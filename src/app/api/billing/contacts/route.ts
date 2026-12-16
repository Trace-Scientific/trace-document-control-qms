import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { NextResponse,type NextRequest } from "next/server";
import { getBillingContacts,saveBillingContacts,BillingContactConflict,BillingContactSaveUnavailable } from "@/lib/billing/client-contacts";
import { billingContactsInput } from "@/lib/billing/client-contact-input";
import { ClientBillingAccessDenied } from "@/lib/billing/client-authorization";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store"};
function failure(error:unknown){
 if(error instanceof AuthenticationRequiredError)return NextResponse.json({error:"Authentication required"},{status:401,headers});
 if(error instanceof ClientBillingAccessDenied)return NextResponse.json({error:"Billing access denied"},{status:403,headers});
 if(error instanceof BillingContactSaveUnavailable)return NextResponse.json({error:"Billing contact save temporarily unavailable"},{status:503,headers});
 if(error instanceof BillingContactConflict)
 return NextResponse.json({error:"Contacts changed; refresh and retry"},{status:409,headers});
 return NextResponse.json({error:"Billing contacts unavailable"},{status:500,headers});
}
export async function GET(request:NextRequest){
 try{return NextResponse.json({data:await getBillingContacts(request)},{headers});}catch(error){return failure(error);}
}
export async function PUT(request:NextRequest){
 if(!isSameOriginBrowserMutation(request)||!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
 return NextResponse.json({error:"Invalid request origin or content type"},{status:403,headers});
 let body:unknown;
 try{body=await request.json();}catch{return NextResponse.json({error:"Invalid JSON"},{status:400,headers});}
 const input=billingContactsInput.safeParse(body);
 if(!input.success)return NextResponse.json({error:"Invalid billing contacts"},{status:400,headers});
 try{return NextResponse.json({data:await saveBillingContacts(request,input.data)},{headers});}catch(error){return failure(error);}
}
