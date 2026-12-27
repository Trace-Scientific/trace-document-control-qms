import { NextResponse, type NextRequest } from "next/server";
import { ClientBillingAccessDenied } from "@/lib/billing/client-authorization";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { readSandboxWorkbench,mutateSandboxWorkbench } from "@/lib/billing/stripe-sandbox-workbench";
import { workbenchQuery,workbenchCommand } from "@/lib/billing/stripe-sandbox-workbench-input";

import {formatSandboxLedgerReceipt} from "@/lib/billing/stripe-sandbox-ledger";

export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store"};
const response=(body:object,status=200)=>NextResponse.json(body,{status,headers});
function failure(error:unknown){
  if(error instanceof AuthenticationRequiredError)return response({error:"Authentication required"},401);
  if(error instanceof ClientBillingAccessDenied)return response({error:"Sandbox workbench access denied"},403);
  return response({error:"Sandbox workbench temporarily unavailable"},503);
}
export async function GET(request:NextRequest){
  const params=request.nextUrl.searchParams;
  if([...params.keys()].some(k=>params.getAll(k).length!==1))return response({error:"Invalid workbench query"},400);
  const query=workbenchQuery.safeParse(Object.fromEntries(params));if(!query.success)return response({error:"Invalid workbench query"},400);
  try{
    const data=await readSandboxWorkbench(request,query.data);
    if(query.data.view==="operationsExport"){
      if(!data||!("exportCsv" in data)||typeof data.exportCsv!=="string")return response({error:"Sandbox workbench access denied"},403);
      return new NextResponse(data.exportCsv,{headers:{...headers,"Content-Type":"text/csv; charset=utf-8","Content-Disposition":`attachment; filename="trace-qms-sandbox-payments-offset-${query.data.offset}.csv"`,"X-Content-Type-Options":"nosniff"}});
    }
    if(query.data.view==="ledgerReceipt"){
      if(!data||!("receipt" in data)||data.mode!=="SANDBOX")return response({error:"Sandbox workbench access denied"},403);
      return new NextResponse(formatSandboxLedgerReceipt(data),{headers:{...headers,"Content-Type":"text/plain; charset=utf-8","Content-Disposition":`attachment; filename="sandbox-receipt-${query.data.receiptId}.txt"`,"X-Content-Type-Options":"nosniff"}});
    }
    // Do not distinguish wrong tenant, missing record, revoked enrollment or grant.
    return data?response({data}):response({error:"Sandbox workbench access denied"},403);
  }catch(error){return failure(error);}
}
const maxCommandBytes=4096;
async function readCommand(request:NextRequest){
  const reader=request.body?.getReader();if(!reader)return null;
  const chunks:Uint8Array[]=[];let size=0;
  try{
    while(true){
      const part=await reader.read();if(part.done)break;
      size+=part.value.byteLength;
      if(size>maxCommandBytes){await reader.cancel();return null;}
      chunks.push(part.value);
    }
    const bytes=new Uint8Array(size);let position=0;
    for(const chunk of chunks){bytes.set(chunk,position);position+=chunk.byteLength;}
    return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)) as unknown;
  }catch{return null;}finally{reader.releaseLock();}
}
export async function POST(request:NextRequest){
  if(!isSameOriginBrowserMutation(request)||request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")
    return response({error:"Invalid request origin or content type"},403);
  const input=workbenchCommand.safeParse(await readCommand(request));
  if(!input.success)return response({error:"Invalid workbench action"},400);
  try{
    const outcome=await mutateSandboxWorkbench(request,input.data);
    if(outcome==="DENIED")return response({error:"Sandbox workbench access denied"},403);
    if(outcome==="INVALID")return response({error:"Invalid workbench action"},400);
    if(["STALE","CONFLICT","HELD","NOT_REQUIRED"].includes(outcome))return response({error:"Evidence or assignment changed; refresh before attempting another action",outcome},409);
    return response({data:{outcome}});
  }catch(error){return failure(error);}
}
