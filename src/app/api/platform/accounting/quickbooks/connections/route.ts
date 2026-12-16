import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { listQuickBooksConnections } from "@/lib/platform/quickbooks-connection-status";
import { disconnectQuickBooksSandbox } from "@/lib/platform/quickbooks-credentials";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";

const headers={"Cache-Control":"no-store"};
export async function GET(request:NextRequest){
 try{
  const context=await authenticatePlatformRequest(request);
  const data=await listQuickBooksConnections(context);
  return NextResponse.json({data,authorizationEnabled:process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED==="true"},{headers});
 }catch(error){return respondSubscriptionError(error);}
}
export async function PATCH(request:NextRequest){
 try{
  const context=await authenticatePlatformRequest(request);
  const origin=new URL(process.env.QBO_SANDBOX_REDIRECT_URI??"").origin;
  if(request.headers.get("origin")!==origin)return NextResponse.json({error:"Invalid request origin"},{status:403,headers});
  const input=z.object({connectionId:z.string().uuid(),action:z.literal("DISCONNECT"),reason:z.string().trim().min(1).max(1000)}).strict().parse(await request.json());
  const data=await disconnectQuickBooksSandbox(context,input.connectionId,input.reason);
  return NextResponse.json({data},{headers});
 }catch(error){return respondSubscriptionError(error);}
}
