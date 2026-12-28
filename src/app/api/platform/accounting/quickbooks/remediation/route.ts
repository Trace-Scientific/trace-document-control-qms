import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { NextRequest,NextResponse } from "next/server";
import { db } from "@/lib/db";
import { financialDownload } from "@/lib/billing/financial-download";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { requireAccountingManage,requireAccountingRead } from "@/lib/platform/quickbooks-exception-cases";
import { LocalReconciliationNotFound } from "@/lib/platform/quickbooks-local-reconciliation";
import { readRemediation,recordRemediation,remediationCsv,remediationHistory,remediationMutation,remediationPreview,remediationRead } from "@/lib/platform/quickbooks-remediation";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { writePlatformAudit } from "@/lib/platform/subscriptions";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store"};
const error=(message:string,status:number)=>NextResponse.json({error:message},{status,headers});
function fail(e:unknown){
  if(e instanceof LocalReconciliationNotFound)return error(e.message,404);
  if(e instanceof Prisma.PrismaClientKnownRequestError&&(e.code==="P2034"||(e.code==="P2010"&&e.meta?.code==="40001")))return error("Remediation evidence changed; refresh",409);
  const res=respondSubscriptionError(e);res.headers.set("Cache-Control",headers["Cache-Control"]);return res;
}
export async function GET(request:NextRequest){
  try{
    const context=await authenticatePlatformRequest(request);requireAccountingRead(context);
    const q=request.nextUrl.searchParams;
    if([...q.keys()].some(k=>q.getAll(k).length!==1))return error("Invalid remediation filters",400);
    const input=remediationRead.parse(Object.fromEntries(q));
    if((input.mode==="preview")!==!!input.method||(input.mode==="record")!==!!input.packetId||(input.mode!=="history"&&q.has("page"))||(input.format&&input.mode!=="record"))
      return error("Invalid remediation scope or filters",400);
    return await db.$transaction(async tx=>{
      if(input.mode==="preview")return NextResponse.json({data:await remediationPreview(tx,context,input,input.method!)},{headers});
      if(input.mode==="history")return NextResponse.json({data:await remediationHistory(tx,context,input,input.page)},{headers});
      const p=await readRemediation(tx,context,input,input.packetId!);
      if(!input.format)return NextResponse.json({data:p},{headers});
      const res=financialDownload("trace-qms-accounting-remediation.csv",remediationCsv(p));
      const sha256=createHash("sha256").update(new Uint8Array(await res.clone().arrayBuffer())).digest("hex");
      await writePlatformAudit(tx,context,"accounting.remediation.exported","CommercialAccountingRemediationPacket",p.id,"Export remediation evidence",
        {connectionId:input.connectionId,customerAccountId:input.customerAccountId,sourceKind:input.sourceKind,sourceId:input.sourceId,ordinal:input.ordinal,evidenceDigest:p.evidenceDigest,sha256,providerVerified:false});
      return res;
    },{isolationLevel:"RepeatableRead",timeout:25000});
  }catch(e){return fail(e);}
}
export async function POST(request:NextRequest){
  try{
    const context=await authenticatePlatformRequest(request);requireAccountingManage(context);
    if(!isSameOriginBrowserMutation(request))return error("Invalid request origin",403);
    const input=remediationMutation.parse(await request.json());
    return NextResponse.json({data:await db.$transaction(tx=>recordRemediation(tx,context,input),{isolationLevel:"Serializable",timeout:25000})},{headers});
  }catch(e){return fail(e);}
}
