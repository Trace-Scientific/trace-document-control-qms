import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { NextRequest,NextResponse } from "next/server";
import { db } from "@/lib/db";
import { financialDownload } from "@/lib/billing/financial-download";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { LocalReconciliationNotFound } from "@/lib/platform/quickbooks-local-reconciliation";
import { accountingOwners,caseDetail,caseMutation,caseRead,caseRegister,caseRegisterCsv,recordCaseEvent,requireAccountingManage,requireAccountingRead } from "@/lib/platform/quickbooks-exception-cases";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { writePlatformAudit } from "@/lib/platform/subscriptions";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";

export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store"};
const error=(message:string,status:number)=>NextResponse.json({error:message},{status,headers});
function fail(e:unknown){
  if(e instanceof LocalReconciliationNotFound)return error(e.message,404);
  if(e instanceof Prisma.PrismaClientKnownRequestError&&(e.code==="P2034"||(e.code==="P2010"&&e.meta?.code==="40001")))return error("Case evidence changed; refresh",409);
  const res=respondSubscriptionError(e);res.headers.set("Cache-Control",headers["Cache-Control"]);return res;
}
export async function GET(request:NextRequest){
  try{
    const context=await authenticatePlatformRequest(request);requireAccountingRead(context);
    const q=request.nextUrl.searchParams;
    if([...q.keys()].some(k=>q.getAll(k).length!==1))return error("Invalid case filters",400);
    const input=caseRead.parse(Object.fromEntries(q));
    if((input.mode==="detail"&&(!input.customerAccountId||!input.sourceKind||!input.sourceId||input.ordinal===undefined||q.has("page")||q.has("view")||input.format))||
      (input.mode!=="detail"&&(input.sourceKind||input.sourceId||input.ordinal!==undefined||input.before))||
      (input.mode==="owners"&&(input.customerAccountId||q.has("page")||q.has("view")||input.format))||(input.format&&q.has("page")))return error("Invalid case scope or filters",400);
    return await db.$transaction(async tx=>{
      if(input.mode==="owners")return NextResponse.json({data:await accountingOwners(tx,context,input.connectionId)},{headers});
      if(input.mode==="detail")return NextResponse.json({data:await caseDetail(tx,context,{connectionId:input.connectionId,customerAccountId:input.customerAccountId!,
        sourceKind:input.sourceKind!,sourceId:input.sourceId!,ordinal:input.ordinal!},input.before)},{headers});
      const report=await caseRegister(tx,context,input);
      if(!input.format)return NextResponse.json({data:report},{headers});
      const res=financialDownload("trace-qms-accounting-case-register.csv",caseRegisterCsv(report));
      const sha256=createHash("sha256").update(new Uint8Array(await res.clone().arrayBuffer())).digest("hex");
      await writePlatformAudit(tx,context,"accounting.exception.case.register.exported","CommercialAccountingConnection",input.connectionId,
        "Export accounting case register",{connectionId:input.connectionId,customerAccountId:input.customerAccountId??null,view:input.view,rowCount:report.total,sha256});
      return res;
    },{isolationLevel:"RepeatableRead",timeout:15000});
  }catch(e){return fail(e);}
}
export async function POST(request:NextRequest){
  try{
    const context=await authenticatePlatformRequest(request);requireAccountingManage(context);
    if(!isSameOriginBrowserMutation(request))return error("Invalid request origin",403);
    const input=caseMutation.parse(await request.json());
    return NextResponse.json({data:await db.$transaction(tx=>recordCaseEvent(tx,context,input),{isolationLevel:"Serializable",timeout:15000})},{headers});
  }catch(e){return fail(e);}
}
