import { createHash, randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { financialDownload } from "@/lib/billing/financial-download";
import { authenticatePlatformRequest, PlatformAuthenticationRequiredError } from "@/lib/platform/authenticated-request";
import { PlatformAuthorizationError } from "@/lib/platform/authorization";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { HelpSupportQueueConflictError, HelpSupportQueueValidationError } from "@/lib/platform/help-support-queue";
import { authorizeBillingWorklist, billingFollowUpHistoryInput, billingFollowUpInput, billingWorklistCsv, billingWorklistInput, BillingWorklistLimit, BillingWorklistNotFound,
  readBillingWorklist, readBillingFollowUpHistory, recordBillingFollowUp } from "@/lib/platform/billing-support-worklist";
import { writePlatformAudit } from "@/lib/platform/subscriptions";

export const dynamic = "force-dynamic";
const headers = {"Cache-Control":"private, no-store"};
function fail(error:unknown) {
  if(error instanceof PlatformAuthenticationRequiredError)return NextResponse.json({error:"Platform authentication required"},{status:401,headers});
  if(error instanceof PlatformAuthorizationError)return NextResponse.json({error:"Platform access denied"},{status:403,headers});
  if(error instanceof BillingWorklistNotFound)return NextResponse.json({error:"Billing request not found"},{status:404,headers});
  if(error instanceof BillingWorklistLimit)return NextResponse.json({error:"More than 10,000 matching requests; narrow the filters."},{status:422,headers});
  if(error instanceof HelpSupportQueueConflictError)return NextResponse.json({error:error.message},{status:409,headers});
  if(error instanceof z.ZodError||error instanceof HelpSupportQueueValidationError)return NextResponse.json({error:"Invalid billing worklist request"},{status:400,headers});
  return NextResponse.json({error:"Billing worklist operation failed"},{status:500,headers});
}

export async function GET(request:NextRequest) {
  try {
    const context=await authenticatePlatformRequest(request);
    authorizeBillingWorklist(context);
    const params=request.nextUrl.searchParams;
    if([...params.keys()].some(k=>params.getAll(k).length!==1))return NextResponse.json({error:"Invalid billing worklist filter"},{status:400,headers});
    if(params.has("requestId")) {
      const {requestId,before}=billingFollowUpHistoryInput.parse(Object.fromEntries(params));
      const history=await db.$transaction(tx=>readBillingFollowUpHistory(tx,context,requestId,before),{isolationLevel:"RepeatableRead"});
      return NextResponse.json(history,{headers});
    }
    const input=billingWorklistInput.parse(Object.fromEntries(params));
    if(input.format&&params.has("page"))return NextResponse.json({error:"CSV exports include all matching requests"},{status:400,headers});
    return await db.$transaction(async tx=>{
      const report=await readBillingWorklist(tx,context,input);
      if(!input.format)return NextResponse.json({data:report},{headers});
      const response=financialDownload("trace-qms-billing-support-worklist.csv",billingWorklistCsv(report,input));
      const sha256=createHash("sha256").update(new Uint8Array(await response.clone().arrayBuffer())).digest("hex");
      await writePlatformAudit(tx,context,"billing.support.worklist.exported","BillingSupportWorklistExport",randomUUID(),
        "Export billing support worklist",{asOf:report.asOf,status:input.status,focus:input.focus,invoiceId:input.invoiceId??null,rowCount:report.total,sha256});
      return response;
    },{isolationLevel:"RepeatableRead",timeout:15000});
  } catch(error){return fail(error);}
}
export async function POST(request:NextRequest) {
  try {
    const context=await authenticatePlatformRequest(request);
    authorizeBillingWorklist(context);
    if(!isSameOriginBrowserMutation(request))return NextResponse.json({error:"Invalid request origin"},{status:403,headers});
    const input=billingFollowUpInput.parse(await request.json());
    const data=await db.$transaction(tx=>recordBillingFollowUp(tx,context,input));
    return NextResponse.json({data},{headers});
  }catch(error){return fail(error);}
}
