import { createHash } from "node:crypto";
import { NextRequest,NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { requirePlatformAuthorization } from "@/lib/platform/authorization";
import { financialDownload } from "@/lib/billing/financial-download";
import { accountingWorklistInput, accountingWorklistCsv, readAccountingWorklist } from "@/lib/platform/quickbooks-accounting-worklist";
import { LocalReconciliationNotFound } from "@/lib/platform/quickbooks-local-reconciliation";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { writePlatformAudit } from "@/lib/platform/subscriptions";

export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store"};
export async function GET(request:NextRequest) {
  try {
    const context=await authenticatePlatformRequest(request);
    requirePlatformAuthorization(context,{permission:"platform.subscription.read"});
    const params=request.nextUrl.searchParams;
    if([...params.keys()].some(k=>params.getAll(k).length!==1))return NextResponse.json({error:"Invalid worklist filters"},{status:400,headers});
    const input=accountingWorklistInput.parse(Object.fromEntries(params));
    if(input.format&&params.has("page"))return NextResponse.json({error:"Export contains all matching rows"},{status:400,headers});
    return await db.$transaction(async tx=>{
      const report=await readAccountingWorklist(tx,context,input);
      if(!input.format)return NextResponse.json({data:report},{headers});
      const response=financialDownload("trace-qms-accounting-exception-worklist.csv",accountingWorklistCsv(report));
      const sha256=createHash("sha256").update(new Uint8Array(await response.clone().arrayBuffer())).digest("hex");
      await writePlatformAudit(tx,context,"accounting.exception.worklist.exported","CommercialAccountingConnection",input.connectionId,
        "Export sandbox accounting exception worklist",{customerAccountId:input.customerAccountId??null,kind:input.kind,view:input.view,
          rowCount:report.total,asOf:report.asOf,sha256,providerVerified:false});
      return response;
    },{isolationLevel:"RepeatableRead",timeout:15000});
  } catch(error) {
    if(error instanceof LocalReconciliationNotFound)return NextResponse.json({error:error.message},{status:404,headers});
    const response=respondSubscriptionError(error);
    response.headers.set("Cache-Control",headers["Cache-Control"]);
    return response;
  }
}
