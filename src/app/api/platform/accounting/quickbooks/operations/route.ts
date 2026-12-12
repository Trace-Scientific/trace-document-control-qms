import { adoptionWithdrawalInput, withdrawInvoiceAdoptionIntent } from "@/lib/platform/quickbooks-invoice-adoption-withdrawal";
import { adoptionAuthorizationInput,recordInvoiceAdoptionIntent } from "@/lib/platform/quickbooks-invoice-adoption-authorization";
import { inspectTransactionalInvoiceAdoption } from "@/lib/platform/quickbooks-invoice-adoption-preflight";
import { recoveryEligibilityInput } from "@/lib/platform/quickbooks-invoice-recovery-eligibility";
import { recordInvoiceRecoveryReview,invoiceRecoveryReviewInput } from "@/lib/platform/quickbooks-invoice-recovery-review";
import { verifyInvoiceRecoveryCandidate,invoiceRecoveryVerificationInput } from "@/lib/platform/quickbooks-invoice-recovery-verification";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { inspectQuickBooksOperations, pageQuickBooksAuditEvents } from "@/lib/platform/quickbooks-operations";
const auditCursorInput = z.object({
  occurredAt: z.iso.datetime({ precision: 3 }),
  id: z.string().uuid(),
});

export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const context = await authenticatePlatformRequest(request);
    const params = request.nextUrl.searchParams;
    const connectionId = z.string().uuid().parse(params.get("connectionId"));
    const data = params.has("before") || params.has("beforeId")
      ? await pageQuickBooksAuditEvents(context, connectionId, auditCursorInput.parse({
        occurredAt: params.get("before"), id: params.get("beforeId"),
      }))
      : await inspectQuickBooksOperations(context, connectionId);
    return data
      ? NextResponse.json({ data }, { headers })
      : NextResponse.json({ error: "Sandbox connection unavailable" }, { status: 404, headers });
  } catch (error) {
    const response = respondSubscriptionError(error);
    response.headers.set("Cache-Control", headers["Cache-Control"]);
    return response;
  }
}

import { recoverExpiredQuickBooksJob,recoveryInput } from "@/lib/platform/quickbooks-operations-recovery";
export async function PATCH(request:NextRequest){
 try{
 const context=await authenticatePlatformRequest(request);
 let allowed=false;
 try{allowed=process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED==="true"&&request.headers.get("origin")===new URL(process.env.QBO_SANDBOX_REDIRECT_URI??"").origin;}catch{}
 if(!allowed)return NextResponse.json({error:"Sandbox recovery unavailable"},{status:403,headers:{"Cache-Control":"no-store"}});
 const input=recoveryInput.extend({action:z.literal("RECOVER_EXPIRED")}).parse(await request.json());
 const {action:_,...details}=input;
 return NextResponse.json({data:await recoverExpiredQuickBooksJob(context,details)},{headers:{"Cache-Control":"no-store"}});
 }catch(error){return respondSubscriptionError(error);}
}

import { inspectQuickBooksExportOutcome,outcomeInspectionInput } from "@/lib/platform/quickbooks-outcome-inspection";
export async function POST(request:NextRequest){
 try{
 const context=await authenticatePlatformRequest(request);
 let allowed=false;
 try{allowed=process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED==="true"&&request.headers.get("origin")===new URL(process.env.QBO_SANDBOX_REDIRECT_URI??"").origin;}catch{}
 if(!allowed)return NextResponse.json({error:"Sandbox inspection unavailable"},{status:403,headers:{"Cache-Control":"no-store"}});
 const input=z.discriminatedUnion("action",[outcomeInspectionInput.extend({action:z.literal("INSPECT_OUTCOME")}),invoiceRecoveryVerificationInput.extend({action:z.literal("VERIFY_INVOICE")}),invoiceRecoveryReviewInput.extend({action:z.literal("RECORD_REVIEW")}),recoveryEligibilityInput.extend({action:z.literal("INSPECT_ELIGIBILITY")}),adoptionAuthorizationInput.extend({action:z.literal("RECORD_ADOPTION_INTENT")}), adoptionWithdrawalInput.extend({action:z.literal("WITHDRAW_ADOPTION_INTENT")})]).parse(await request.json());
 if (input.action === "WITHDRAW_ADOPTION_INTENT") {
   const { connectionId, jobId, reviewId, authorizationId, reason, confirmed } = input;
   const data = await withdrawInvoiceAdoptionIntent(context, { connectionId, jobId, reviewId, authorizationId, reason, confirmed });
   return NextResponse.json({ data }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
 }
 if(input.action==="RECORD_ADOPTION_INTENT"){const {action:_,...details}=input;return NextResponse.json({data:await recordInvoiceAdoptionIntent(context,details)},{status:201,headers:{"Cache-Control":"no-store"}});}
 if(input.action==="INSPECT_ELIGIBILITY"){const {action:_,...details}=input;return NextResponse.json({data:await inspectTransactionalInvoiceAdoption(context,details)},{headers:{"Cache-Control":"no-store"}});}
 if(input.action==="RECORD_REVIEW"){const {action:_,...details}=input;return NextResponse.json({data:await recordInvoiceRecoveryReview(context,details)},{status:201,headers:{"Cache-Control":"no-store"}});}
 if(input.action==="VERIFY_INVOICE"){const {action:_,...details}=input;return NextResponse.json({data:await verifyInvoiceRecoveryCandidate(context,details)},{headers:{"Cache-Control":"no-store"}});}
 const {action:_,...details}=input;
 return NextResponse.json({data:await inspectQuickBooksExportOutcome(context,details)},{headers:{"Cache-Control":"no-store"}});
 }catch(error){return respondSubscriptionError(error);}
}
