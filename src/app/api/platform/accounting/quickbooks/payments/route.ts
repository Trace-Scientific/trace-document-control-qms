import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { requirePlatformAuthorization } from "@/lib/platform/authorization";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { discoverQuickBooksPayments } from "@/lib/platform/quickbooks-payment-discovery";
import { verifyQuickBooksPayment } from "@/lib/platform/quickbooks-payment-verification";
import { approveQuickBooksPayment,paymentApprovalInput } from "@/lib/platform/quickbooks-payment-approval";
import { paymentWithdrawalInput, withdrawQuickBooksPaymentApproval } from "@/lib/platform/quickbooks-payment-withdrawal";
import { executeApprovedQuickBooksPayment } from "@/lib/platform/quickbooks-payment-execution";

const headers={"Cache-Control":"no-store"};
const enabled=()=>process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED==="true"&&process.env.QBO_SANDBOX_PAYMENT_IMPORT_ENABLED==="true";
function allowed(request:NextRequest){
 try{return process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED==="true"&&request.headers.get("origin")===new URL(process.env.QBO_SANDBOX_REDIRECT_URI??"").origin;}catch{return false;}
}
const denied=()=>NextResponse.json({error:"Sandbox payment operation unavailable"},{status:403,headers});
export async function GET(request:NextRequest){
 try{
 const context=await authenticatePlatformRequest(request);
 requirePlatformAuthorization(context,{permission:"platform.subscription.read"});
 const connectionId=z.string().uuid().parse(request.nextUrl.searchParams.get("connectionId"));
 const rows=await db.$queryRaw<Array<{id:string;externalPaymentId:string;externalVersion:string;amountCents:number;currency:string;transactionDate:string;approvedAt:Date;allocationCount:number;postedCount:number;mappedCount:number;hasLedgerEvidence:boolean;withdrawn:boolean;revision:number;previousApprovalId:string|null;withdrawalReason:string|null;withdrawnAt:Date|null}>>`
 SELECT p."id",p."externalPaymentId",p."externalVersion",p."amountCents",p."currency",p."transactionDate"::text,p."approvedAt",jsonb_array_length(p."allocations") AS "allocationCount",
 p."withdrawn",p."revision",p."previousApprovalId",w."reason" AS "withdrawalReason",w."createdAt" AS "withdrawnAt",
 (SELECT count(*)::integer FROM "CommercialAccountingPaymentMap" m JOIN "CommercialPayment" l ON l."id"=m."paymentId"
 WHERE m."connectionId"=p."connectionId" AND m."externalPaymentId"=p."externalPaymentId" AND l."reference"='QBO:'||p."id"::text) AS "postedCount",
 (SELECT count(*)::integer FROM "CommercialAccountingPaymentMap" m WHERE m."connectionId"=p."connectionId" AND m."externalPaymentId"=p."externalPaymentId") AS "mappedCount",
 EXISTS(SELECT 1 FROM "CommercialPayment" l WHERE l."reference"='QBO:'||p."id"::text) AS "hasLedgerEvidence"
 FROM "CommercialAccountingPaymentApproval" p JOIN "CommercialAccountingConnection" a ON a."id"=p."connectionId"
 LEFT JOIN "CommercialAccountingPaymentApprovalWithdrawal" w ON w."approvalId"=p."id"
 WHERE p."connectionId"=${connectionId}::uuid AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 ORDER BY p."withdrawn",p."approvedAt" DESC,p."id" LIMIT 501
 `;
 return NextResponse.json({data:rows.slice(0,500).map(r=>{
 const canWithdraw=!r.withdrawn&&r.mappedCount===0&&!r.hasLedgerEvidence;
 return {...r,canWithdraw,status:r.withdrawn?"WITHDRAWN":canWithdraw?"APPROVED":r.postedCount===r.allocationCount&&r.mappedCount===r.allocationCount?"SUCCEEDED":"REVIEW_REQUIRED"};
 }),truncated:rows.length>500,executionEnabled:enabled()},{headers});
 }catch(error){return respondSubscriptionError(error);}
}
const discovery=z.object({action:z.literal("DISCOVER"),connectionId:z.string().uuid(),startPosition:z.number().int().min(1).max(1000000).default(1)}).strict();
const verification=z.object({action:z.literal("VERIFY"),connectionId:z.string().uuid(),externalPaymentId:z.string().regex(/^[0-9]{1,200}$/)}).strict();
const approval=paymentApprovalInput.extend({action:z.literal("APPROVE")});
export async function POST(request:NextRequest){
 try{
 const context=await authenticatePlatformRequest(request);
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(!allowed(request))return denied();
 const input=z.discriminatedUnion("action",[discovery,verification,approval]).parse(await request.json());
 if(input.action==="DISCOVER")return NextResponse.json(await discoverQuickBooksPayments(context,input.connectionId,input.startPosition),{headers});
 if(input.action==="VERIFY")return NextResponse.json({data:await verifyQuickBooksPayment(context,input.connectionId,input.externalPaymentId)},{headers});
 const {action:_,...details}=input;
 return NextResponse.json({data:await approveQuickBooksPayment(context,details)},{status:201,headers});
 }catch(error){return respondSubscriptionError(error);}
}
export async function PATCH(request:NextRequest){
 try{
 const context=await authenticatePlatformRequest(request);
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(!allowed(request))return denied();
 const input=z.discriminatedUnion("action",[paymentWithdrawalInput,z.object({action:z.literal("EXECUTE"),approvalId:z.string().uuid(),confirmed:z.literal(true)}).strict()]).parse(await request.json());
 if(input.action==="WITHDRAW")return NextResponse.json({data:await withdrawQuickBooksPaymentApproval(context,input)},{headers});
 if(!enabled())return denied();
 return NextResponse.json({data:await executeApprovedQuickBooksPayment(context,input.approvalId)},{headers});
 }catch(error){return respondSubscriptionError(error);}
}
