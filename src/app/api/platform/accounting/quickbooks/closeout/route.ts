import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { NextRequest,NextResponse } from "next/server";
import { db } from "@/lib/db";
import { financialDownload } from "@/lib/billing/financial-download";
import { ReconciliationExportLimitExceeded } from "@/lib/billing/client-reconciliation";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { requirePlatformAuthorization } from "@/lib/platform/authorization";
import { LocalReconciliationNotFound } from "@/lib/platform/quickbooks-local-reconciliation";
import { closeoutHistory,closeoutMutation,closeoutPacketCsv,closeoutOversight,closeoutOversightCsv,closeoutPortfolio,closeoutPortfolioCsv,closeoutPreview,closeoutRead,
  decideCloseout,prepareCloseout,readCloseoutRecord } from "@/lib/platform/quickbooks-period-closeout";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { writePlatformAudit } from "@/lib/platform/subscriptions";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";

export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store"};
const failure=(message:string,status:number)=>NextResponse.json({error:message},{status,headers});
function errorResponse(error:unknown){
  if(error instanceof LocalReconciliationNotFound)return failure(error.message,404);
  if(error instanceof ReconciliationExportLimitExceeded)return failure("Ledger discrepancies exceed the closeout evidence limit",422);
  if(error instanceof Prisma.PrismaClientKnownRequestError&&(error.code==="P2034"||(error.code==="P2010"&&error.meta?.code==="40001")))
    return failure("Closeout evidence changed; refresh and retry",409);
  const res=respondSubscriptionError(error);res.headers.set("Cache-Control",headers["Cache-Control"]);return res;
}
export async function GET(request:NextRequest){
  try{
    const context=await authenticatePlatformRequest(request);
    requirePlatformAuthorization(context,{permission:"platform.subscription.read"});
    const query=request.nextUrl.searchParams;
    if([...query.keys()].some(key=>query.getAll(key).length!==1))return failure("Invalid closeout filters",400);
    const input=closeoutRead.parse(Object.fromEntries(query));
    const register=input.mode==="portfolio"||input.mode==="oversight";
    if((register&&!!input.customerAccountId)||(!register&&!input.customerAccountId)||
      ((input.mode==="record")!==!!input.closeoutId)||(input.mode!=="portfolio"&&query.has("view"))||
      ((input.mode==="preview"||input.mode==="record")&&query.has("page"))||(input.mode==="history"&&input.format)||
      (input.format&&input.mode!=="oversight"&&query.has("page")))return failure("Invalid closeout scope or filters",400);
    return await db.$transaction(async tx=>{
      if(input.mode==="oversight"){
        const report=await closeoutOversight(tx,context,input);
        if(!input.format)return NextResponse.json({data:report},{headers});
        const res=financialDownload("trace-qms-sandbox-closeout-oversight-page.csv",closeoutOversightCsv(report));
        const sha256=createHash("sha256").update(new Uint8Array(await res.clone().arrayBuffer())).digest("hex");
        await writePlatformAudit(tx,context,"accounting.period.closeout.oversight.exported","CommercialAccountingConnection",input.connectionId,
          "Export current local closeout oversight page",{connectionId:input.connectionId,month:input.month,page:report.page,rowCount:report.rows.length,
            totalCandidates:report.total,evidenceDigest:report.evidenceDigest,sha256,providerVerified:false,periodLocked:false,ledgerMutation:false});
        return res;
      }
      if(input.mode==="portfolio"){
        const report=await closeoutPortfolio(tx,context,input);
        if(!input.format)return NextResponse.json({data:report},{headers});
        const res=financialDownload("trace-qms-sandbox-closeout-register.csv",closeoutPortfolioCsv(report));
        const sha256=createHash("sha256").update(new Uint8Array(await res.clone().arrayBuffer())).digest("hex");
        await writePlatformAudit(tx,context,"accounting.period.closeout.register.exported","CommercialAccountingConnection",input.connectionId,
          "Export recorded closeout register",{connectionId:input.connectionId,month:input.month,view:input.view,rowCount:report.total,sha256,providerVerified:false,periodLocked:false});
        return res;
      }
      const scope={connectionId:input.connectionId,customerAccountId:input.customerAccountId!,month:input.month};
      if(input.mode==="history")return NextResponse.json({data:await closeoutHistory(tx,context,scope,input.page)},{headers});
      const record=input.mode==="record"?await readCloseoutRecord(tx,context,scope,input.closeoutId!):null;
      const preview=record?null:await closeoutPreview(tx,context,scope);
      if(!input.format)return NextResponse.json({data:record??preview},{headers});
      const snapshot=record?.snapshot??preview!.snapshot;
      const res=financialDownload("trace-qms-sandbox-closeout-evidence.csv",closeoutPacketCsv(snapshot,record??undefined));
      const sha256=createHash("sha256").update(new Uint8Array(await res.clone().arrayBuffer())).digest("hex");
      await writePlatformAudit(tx,context,"accounting.period.closeout.evidence.exported",record?"CommercialAccountingPeriodCloseout":"CommercialAccountingConnection",
        record?.id??scope.connectionId,"Export local closeout evidence",{...scope,closeoutId:record?.id??null,evidenceDigest:snapshot.evidenceDigest,sha256,providerVerified:false,periodLocked:false});
      return res;
    },{isolationLevel:"RepeatableRead",timeout:25000});
  }catch(error){return errorResponse(error);}
}
export async function POST(request:NextRequest){
  try{
    const context=await authenticatePlatformRequest(request);
    requirePlatformAuthorization(context,{permission:"platform.subscription.read"});
    requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
    if(!isSameOriginBrowserMutation(request))return failure("Invalid request origin",403);
    const input=closeoutMutation.parse(await request.json());
    const data=await db.$transaction(async tx=>input.action==="PREPARE"?prepareCloseout(tx,context,input):decideCloseout(tx,context,input),
      {isolationLevel:"Serializable",timeout:25000});
    return NextResponse.json({data},{headers});
  }catch(error){return errorResponse(error);}
}
