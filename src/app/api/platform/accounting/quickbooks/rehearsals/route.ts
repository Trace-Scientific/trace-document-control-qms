import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { NextRequest,NextResponse } from "next/server";
import { db } from "@/lib/db";
import { financialDownload } from "@/lib/billing/financial-download";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { previewCorrection,readRehearsal,rehearsalCsv,rehearsalHistory,rehearsalMutation,rehearsalRead,recordCorrection } from "@/lib/platform/quickbooks-correction-rehearsal";
import { requireAccountingRead,requireAccountingManage } from "@/lib/platform/quickbooks-exception-cases";
import { LocalReconciliationNotFound } from "@/lib/platform/quickbooks-local-reconciliation";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { writePlatformAudit } from "@/lib/platform/subscriptions";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";

export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store"};
const error=(message:string,status:number)=>NextResponse.json({error:message},{status,headers});
function fail(e:unknown){
  if(e instanceof LocalReconciliationNotFound)return error(e.message,404);
  if(e instanceof Prisma.PrismaClientKnownRequestError&&(e.code==="P2034"||(e.code==="P2010"&&e.meta?.code==="40001")))return error("Simulation evidence changed; refresh",409);
  const res=respondSubscriptionError(e);res.headers.set("Cache-Control",headers["Cache-Control"]);return res;
}
export async function GET(request:NextRequest){
  try{
    const context=await authenticatePlatformRequest(request);requireAccountingRead(context);
    const q=request.nextUrl.searchParams;
    if([...q.keys()].some(k=>q.getAll(k).length!==1))return error("Invalid simulation filters",400);
    const input=rehearsalRead.parse(Object.fromEntries(q));
    if((input.mode==="preview")!==!!input.strategy||(input.mode==="record")!==!!input.rehearsalId||(input.mode!=="history"&&q.has("page"))||(input.format&&input.mode!=="record"))
      return error("Invalid simulation scope or filters",400);
    return await db.$transaction(async tx=>{
      if(input.mode==="preview")return NextResponse.json({data:await previewCorrection(tx,context,input,input.strategy!)},{headers});
      if(input.mode==="history")return NextResponse.json({data:await rehearsalHistory(tx,context,input,input.page)},{headers});
      const record=await readRehearsal(tx,context,input,input.rehearsalId!);
      if(!input.format)return NextResponse.json({data:record},{headers});
      const res=financialDownload("trace-qms-accounting-correction-simulation.csv",rehearsalCsv(record));
      const sha256=createHash("sha256").update(new Uint8Array(await res.clone().arrayBuffer())).digest("hex");
      await writePlatformAudit(tx,context,"accounting.correction.rehearsal.exported","CommercialAccountingCorrectionRehearsal",record.id,"Export correction simulation",
        {connectionId:input.connectionId,customerAccountId:input.customerAccountId,comparisonId:input.comparisonId,ordinal:input.ordinal,evidenceDigest:record.evidenceDigest,sha256,executionEnabled:false});
      return res;
    },{isolationLevel:"RepeatableRead",timeout:25000});
  }catch(e){return fail(e);}
}
export async function POST(request:NextRequest){
  try{
    const context=await authenticatePlatformRequest(request);requireAccountingManage(context);
    if(!isSameOriginBrowserMutation(request))return error("Invalid request origin",403);
    const input=rehearsalMutation.parse(await request.json());
    return NextResponse.json({data:await db.$transaction(tx=>recordCorrection(tx,context,input),{isolationLevel:"Serializable",timeout:25000})},{headers});
  }catch(e){return fail(e);}
}
