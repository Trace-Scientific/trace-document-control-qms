import { NextRequest, NextResponse } from "next/server";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { consumeQuickBooksOAuthState } from "@/lib/platform/quickbooks-oauth-state";
import { exchangeQuickBooksAuthorizationCode } from "@/lib/platform/quickbooks-oauth-client";
import { registerQuickBooksSandboxConnection } from "@/lib/platform/quickbooks-credentials";

export async function GET(request:NextRequest){
 let success=false;
 try {
  if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true")throw new Error();
  const query=request.nextUrl.searchParams;
  const state=query.get("state");
  const code=query.get("code");
  const realmId=query.get("realmId");
  if(query.has("error")||!state||!code||!realmId||!/^[0-9]{1,200}$/.test(realmId)||request.cookies.get("__Host-qbo-oauth-state")?.value!==state)throw new Error();
  const context=await authenticatePlatformRequest(request);
  await consumeQuickBooksOAuthState(context,"SANDBOX",state);
  const tokens=await exchangeQuickBooksAuthorizationCode(code);
  const verification=await fetch("https://sandbox-quickbooks.api.intuit.com/v3/company/"+realmId+"/companyinfo/"+realmId,{
   headers:{Authorization:"Bearer "+tokens.accessToken,Accept:"application/json"},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000)
  });
  if(!verification.ok)throw new Error();
  const company=await verification.json();
  if(!company.CompanyInfo||String(company.CompanyInfo.Id)!==realmId)throw new Error();
  await registerQuickBooksSandboxConnection(context,realmId,tokens);
  success=true;
 }catch{/* Do not expose authorization codes, tokens or provider response details. */}
 const response=NextResponse.json({message:success?"QuickBooks sandbox registered. Return to Trace QMS.":"QuickBooks authorization was not completed. Return to Trace QMS and restart authorization."},{status:success?200:400,headers:{"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
 response.cookies.set("__Host-qbo-oauth-state","",{httpOnly:true,secure:true,sameSite:"lax",path:"/",maxAge:0});
 return response;
}
