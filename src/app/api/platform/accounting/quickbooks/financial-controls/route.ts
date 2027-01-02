import { createHash } from "node:crypto";
import { NextRequest,NextResponse } from "next/server";
import { db } from "@/lib/db";
import { financialDownload } from "@/lib/billing/financial-download";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { financialControls,financialControlsCsv,financialControlsRead } from "@/lib/platform/quickbooks-financial-controls";
import { requireAccountingRead } from "@/lib/platform/quickbooks-exception-cases";
import { LocalReconciliationNotFound } from "@/lib/platform/quickbooks-local-reconciliation";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { writePlatformAudit } from "@/lib/platform/subscriptions";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store"};
export async function GET(request:NextRequest){
  try{
    const context=await authenticatePlatformRequest(request);requireAccountingRead(context);
    const q=request.nextUrl.searchParams;
    if([...q.keys()].some(k=>q.getAll(k).length!==1)||q.has("format")&&q.has("page"))return NextResponse.json({error:"Invalid financial control filters"},{status:400,headers});
    const input=financialControlsRead.parse(Object.fromEntries(q));
    return await db.$transaction(async tx=>{
      const report=await financialControls(tx,context,input);
      if(!input.format)return NextResponse.json({data:report},{headers});
      const res=financialDownload("trace-qms-accounting-financial-controls.csv",financialControlsCsv(report));
      const sha256=createHash("sha256").update(new Uint8Array(await res.clone().arrayBuffer())).digest("hex");
      await writePlatformAudit(tx,context,"accounting.financial.controls.exported","CommercialAccountingConnection",input.connectionId,"Export financial controls",
        {connectionId:input.connectionId,customerAccountId:input.customerAccountId??null,view:input.view,ownerMembershipId:input.ownerMembershipId??null,rowCount:report.total,evidenceDigest:report.evidenceDigest,sha256,providerVerified:false,ledgerMutation:false,executionEnabled:false});
      return res;
    },{isolationLevel:"RepeatableRead",timeout:25000});
  }catch(e){
    if(e instanceof LocalReconciliationNotFound)return NextResponse.json({error:e.message},{status:404,headers});
    const res=respondSubscriptionError(e);res.headers.set("Cache-Control",headers["Cache-Control"]);return res;
  }
}
