import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { requirePlatformAuthorization } from "@/lib/platform/authorization";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { discoverQuickBooksCreditMemos } from "@/lib/platform/quickbooks-credit-discovery";
import { inspectQuickBooksCreditMatching } from "@/lib/platform/quickbooks-credit-matching";
import { inspectCreditApplicationEvidence } from "@/lib/platform/quickbooks-credit-application";
import { approveQuickBooksCredit,creditApprovalInput } from "@/lib/platform/quickbooks-credit-approval";
import { executeApprovedQuickBooksCredit } from "@/lib/platform/quickbooks-credit-execution";
const headers={"Cache-Control":"no-store"};
const id=z.string().regex(/^[0-9]{1,200}$/);
const connectionId=z.string().uuid();
function allowed(request:NextRequest){
 try{return process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED==="true"&&request.headers.get("origin")===new URL(process.env.QBO_SANDBOX_REDIRECT_URI??"").origin;}catch{return false;}
}
const denied=()=>NextResponse.json({error:"Sandbox credit operation unavailable"},{status:403,headers});
export async function GET(request:NextRequest){
 try{
 const context=await authenticatePlatformRequest(request);
 requirePlatformAuthorization(context,{permission:"platform.subscription.read"});
 const connection=connectionId.parse(request.nextUrl.searchParams.get("connectionId"));
 const rows=await db.$queryRaw<Array<{id:string;externalCreditMemoId:string;externalApplicationId:string;amountCents:number;currency:string;transactionDate:string;creditId:string|null}>>`
 SELECT p."id",p."externalCreditMemoId",p."externalApplicationId",p."amountCents",p."currency",p."transactionDate"::text,m."creditId"
 FROM "CommercialAccountingCreditApproval" p JOIN "CommercialAccountingConnection" a ON a."id"=p."connectionId"
 LEFT JOIN "CommercialAccountingCreditMap" m ON m."connectionId"=p."connectionId" AND m."externalCreditMemoId"=p."externalCreditMemoId"
 WHERE p."connectionId"=${connection}::uuid AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 ORDER BY p."approvedAt" DESC,p."id" LIMIT 501
 `;
 return NextResponse.json({data:rows.slice(0,500).map(r=>({...r,status:r.creditId?"SUCCEEDED":"APPROVED"})),truncated:rows.length>500,executionEnabled:false,providerValidationRequired:true},{headers});
 }catch(error){return respondSubscriptionError(error);}
}
const actions=z.discriminatedUnion("action",[
 z.object({action:z.literal("DISCOVER"),connectionId,startPosition:z.number().int().min(1).max(1000000).default(1)}).strict(),
 z.object({action:z.literal("INSPECT"),connectionId,externalCreditMemoId:id}).strict(),
 z.object({action:z.literal("EVIDENCE"),connectionId,externalCreditMemoId:id,externalApplicationId:id}).strict(),
 creditApprovalInput.extend({action:z.literal("APPROVE")})
]);
export async function POST(request:NextRequest){
 try{
 const context=await authenticatePlatformRequest(request);
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(!allowed(request))return denied();
 const input=actions.parse(await request.json());
 if(input.action==="DISCOVER")return NextResponse.json(await discoverQuickBooksCreditMemos(context,input.connectionId,input.startPosition),{headers});
 if(input.action==="INSPECT")return NextResponse.json({data:await inspectQuickBooksCreditMatching(context,input.connectionId,input.externalCreditMemoId)},{headers});
 if(input.action==="EVIDENCE")return NextResponse.json({data:await inspectCreditApplicationEvidence(context,input.connectionId,input.externalCreditMemoId,input.externalApplicationId)},{headers});
 const {action:_,...details}=input;
 return NextResponse.json({data:await approveQuickBooksCredit(context,details)},{headers});
 }catch(error){return respondSubscriptionError(error);}
}
export async function PATCH(request:NextRequest){
 try{
 const context=await authenticatePlatformRequest(request);
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(!allowed(request)||process.env.QBO_SANDBOX_CREDIT_IMPORT_ENABLED!=="true")return denied();
 const input=z.object({action:z.literal("EXECUTE"),approvalId:z.string().uuid(),confirmed:z.literal(true)}).strict().parse(await request.json());
 return NextResponse.json({data:await executeApprovedQuickBooksCredit(context,input.approvalId)},{headers});
 }catch(error){return respondSubscriptionError(error);}
}
