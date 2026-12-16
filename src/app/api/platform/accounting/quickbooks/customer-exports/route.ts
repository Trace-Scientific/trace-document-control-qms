import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { requirePlatformAuthorization } from "@/lib/platform/authorization";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { queueQuickBooksCustomerExport } from "@/lib/platform/quickbooks-customer-export";
import { executeCustomerExport } from "@/lib/platform/quickbooks-customer-execution";

const headers={"Cache-Control":"no-store"};
export async function GET(request:NextRequest){
 try{
  const context=await authenticatePlatformRequest(request);
  requirePlatformAuthorization(context,{permission:"platform.subscription.read"});
  const connectionId=z.string().uuid().parse(request.nextUrl.searchParams.get("connectionId"));
  const rows=await db.$queryRaw<Array<{id:string;sourceKey:string;requestId:string;status:string;attemptCount:number;lastErrorCode:string|null;updatedAt:Date}>>`
   SELECT j."id",j."sourceKey",j."requestId",j."status",j."attemptCount",j."lastErrorCode",j."updatedAt"
   FROM "CommercialAccountingSyncJob" j JOIN "CommercialAccountingConnection" a ON a."id"=j."connectionId"
   WHERE j."connectionId"=${connectionId}::uuid AND j."operation"='CUSTOMER_EXPORT' AND a."environment"='SANDBOX'
   ORDER BY j."createdAt" DESC,j."id" LIMIT 501
  `;
  return NextResponse.json({data:rows.slice(0,500),truncated:rows.length>500},{headers});
 }catch(error){return respondSubscriptionError(error);}
}
export async function POST(request:NextRequest){
 try{
  const context=await authenticatePlatformRequest(request);
  requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
  if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true"||request.headers.get("origin")!==new URL(process.env.QBO_SANDBOX_REDIRECT_URI??"").origin)return NextResponse.json({error:"Sandbox export unavailable"},{status:403,headers});
  const input=z.discriminatedUnion("action",[
   z.object({action:z.literal("QUEUE"),connectionId:z.string().uuid(),customerAccountId:z.string().uuid(),reason:z.string().trim().min(1).max(1000)}).strict(),
   z.object({action:z.literal("EXECUTE"),jobId:z.string().uuid()}).strict()
  ]).parse(await request.json());
  const data=input.action==="QUEUE"?await queueQuickBooksCustomerExport(context,input):await executeCustomerExport(context,input.jobId);
  return NextResponse.json({data},{status:input.action==="QUEUE"?201:200,headers});
 }catch(error){return respondSubscriptionError(error);}
}
