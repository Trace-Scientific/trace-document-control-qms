import { NextRequest, NextResponse } from "next/server";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { issueQuickBooksOAuthState } from "@/lib/platform/quickbooks-oauth-state";
import { quickBooksAuthorizationUrl } from "@/lib/platform/quickbooks-oauth-client";

export async function POST(request:NextRequest){
 try {
  if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true")return NextResponse.json({error:"QuickBooks authorization unavailable"},{status:503});
  const origin=new URL(process.env.QBO_SANDBOX_REDIRECT_URI??"").origin;
  if(request.headers.get("origin")!==origin)return NextResponse.json({error:"Invalid request origin"},{status:403});
  const context=await authenticatePlatformRequest(request);
  const state=await issueQuickBooksOAuthState(context,"SANDBOX");
  const response=NextResponse.json({authorizationUrl:quickBooksAuthorizationUrl(state)},{headers:{"Cache-Control":"no-store"}});
  response.cookies.set("__Host-qbo-oauth-state",state,{httpOnly:true,secure:true,sameSite:"lax",path:"/",maxAge:600});
  return response;
 }catch{return NextResponse.json({error:"QuickBooks authorization unavailable"},{status:403,headers:{"Cache-Control":"no-store"}});}
}
