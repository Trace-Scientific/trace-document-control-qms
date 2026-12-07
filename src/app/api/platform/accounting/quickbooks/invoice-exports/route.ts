import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { requirePlatformAuthorization } from "@/lib/platform/authorization";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { queueQuickBooksInvoiceExport } from "@/lib/platform/quickbooks-invoice-export";

import { executeInvoiceExport } from "@/lib/platform/quickbooks-invoice-execution";
const executionEnabled=()=>process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED==="true"&&process.env.QBO_SANDBOX_INVOICE_EXECUTION_ENABLED==="true";
const headers={"Cache-Control":"no-store"};
export async function GET(request:NextRequest){
 try{
  const context=await authenticatePlatformRequest(request);
  requirePlatformAuthorization(context,{permission:"platform.subscription.read"});
  const connectionId=z.string().uuid().parse(request.nextUrl.searchParams.get("connectionId"));
  const rows=await db.$queryRaw<Array<{id:string;requestId:string;invoiceId:string;invoiceNumber:string;amountCents:number;currency:string;externalCustomerId:string;externalItemId:string;externalTaxCodeId:string|null;externalInvoiceId:string|null;status:string;approvedAt:Date;updatedAt:Date;lastErrorCode:string|null}>>`
   SELECT j."id",j."requestId",p."invoiceId",p."invoiceNumber"::text,p."amountCents",p."currency",p."externalCustomerId",p."externalItemId",p."externalTaxCodeId",m."externalInvoiceId",j."status",p."approvedAt",j."updatedAt",j."lastErrorCode"
   FROM "CommercialAccountingSyncJob" j
   JOIN "CommercialAccountingInvoiceExportApproval" p ON p."jobId"=j."id"
   JOIN "CommercialAccountingConnection" a ON a."id"=j."connectionId"
   LEFT JOIN "CommercialAccountingInvoiceMap" m ON m."connectionId"=j."connectionId" AND m."invoiceId"=p."invoiceId"
   WHERE j."connectionId"=${connectionId}::uuid AND j."operation"='INVOICE_EXPORT' AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
   ORDER BY p."approvedAt" DESC,j."id" LIMIT 501
  `;
  return NextResponse.json({data:rows.slice(0,500),truncated:rows.length>500,executionEnabled:executionEnabled()},{headers});
 }catch(error){return respondSubscriptionError(error);}
}
export async function POST(request:NextRequest){
 try{
  const context=await authenticatePlatformRequest(request);
  requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
  if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true"||request.headers.get("origin")!==new URL(process.env.QBO_SANDBOX_REDIRECT_URI??"").origin)return NextResponse.json({error:"Sandbox configuration unavailable"},{status:403,headers});
  const input=z.object({connectionId:z.string().uuid(),invoiceId:z.string().uuid(),expectedInvoiceNumber:z.string().regex(/^[0-9]{1,19}$/),expectedAmountCents:z.number().int().positive().max(2147483647),expectedCustomerId:z.string().regex(/^[0-9]{1,200}$/),expectedItemId:z.string().regex(/^[0-9]{1,200}$/),expectedTaxCodeId:z.string().regex(/^[0-9]{1,200}$/),taxVerificationReason:z.string().trim().min(1).max(1000),approvalReason:z.string().trim().min(1).max(1000)}).strict().parse(await request.json());
  return NextResponse.json({data:await queueQuickBooksInvoiceExport(context,input)},{status:201,headers});
 }catch(error){return respondSubscriptionError(error);}
}

export async function PATCH(request:NextRequest){
 try{
  const context=await authenticatePlatformRequest(request);
  requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
  if(!executionEnabled()||request.headers.get("origin")!==new URL(process.env.QBO_SANDBOX_REDIRECT_URI??"").origin)return NextResponse.json({error:"Sandbox invoice execution unavailable"},{status:403,headers});
  const input=z.object({action:z.literal("EXECUTE"),jobId:z.string().uuid(),confirmed:z.literal(true)}).strict().parse(await request.json());
  return NextResponse.json({data:await executeInvoiceExport(context,input.jobId)},{headers});
 }catch(error){return respondSubscriptionError(error);}
}
