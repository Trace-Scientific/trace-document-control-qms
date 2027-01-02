import {NextResponse,type NextRequest} from "next/server";
import {db} from "@/lib/db";
import {ClientBillingAccessDenied} from "@/lib/billing/client-authorization";
import {AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import {isSameOriginBrowserMutation} from "@/lib/security/browser-mutation-origin";
import {sandboxWorkbenchScope} from "@/lib/billing/stripe-sandbox-workbench";
import {createPostgresStripeSandboxAutopayStore} from "@/lib/billing/stripe-sandbox-autopay-postgres";
import {autopayFailureHistoryQuery,autopayQuery,autopayCommand} from "@/lib/billing/stripe-sandbox-autopay-input";

export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store"};
const response=(body:object,status=200)=>NextResponse.json(body,{status,headers});
function failure(error:unknown){
  if(error instanceof AuthenticationRequiredError)return response({error:"Authentication required"},401);
  if(error instanceof ClientBillingAccessDenied)return response({error:"Sandbox autopay access denied"},403);
  return response({error:"Sandbox autopay temporarily unavailable"},503);
}
async function store(request:NextRequest){
  const {policy,scope}=await sandboxWorkbenchScope(request);
  return createPostgresStripeSandboxAutopayStore(db,policy,scope);
}
export async function GET(request:NextRequest){
  const params=request.nextUrl.searchParams;
  if([...params.keys()].some(k=>params.getAll(k).length!==1))return response({error:"Invalid query"},400);
  if(params.has("view")){
    const history=autopayFailureHistoryQuery.safeParse(Object.fromEntries(params));
    if(!history.success)return response({error:"Invalid query"},400);
    try{
      const data=await (await store(request)).failureHistory(history.data.scheduleId,history.data.before);
      return data?response({data}):response({error:"Sandbox autopay history unavailable"},403);
    }catch(error){return failure(error);}
  }
  const query=autopayQuery.safeParse(Object.fromEntries(params));if(!query.success)return response({error:"Invalid query"},400);
  try{
    const s=await store(request),q=query.data;
    const data=await (q.format?s.page(q.offset,q.historyOffset,{invoiceId:q.invoiceId,filter:q.filter,exportRequested:true}):q.invoiceId||q.filter?s.page(q.offset,q.historyOffset,{invoiceId:q.invoiceId,filter:q.filter}):s.page(q.offset,q.historyOffset));
    if(q.format){
      if(typeof data?.exportCsv!=="string")return response({error:"Sandbox autopay access denied"},403);
      return new NextResponse(data.exportCsv,{headers:{...headers,"Content-Type":"text/csv; charset=utf-8","Content-Disposition":`attachment; filename="trace-qms-sandbox-autopay-offset-${q.offset}.csv"`,"X-Content-Type-Options":"nosniff"}});
    }
    return data?response({data}):response({error:"Sandbox autopay access denied"},403);
  }catch(error){return failure(error);}
}
async function readCommand(request:NextRequest){
  const reader=request.body?.getReader();if(!reader)return null;
  const chunks:Uint8Array[]=[];let size=0;
  try{
    while(true){
      const part=await reader.read();if(part.done)break;
      size+=part.value.byteLength;
      if(size>4096){await reader.cancel();return null;}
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
  const input=autopayCommand.safeParse(await readCommand(request));if(!input.success)return response({error:"Invalid rehearsal action"},400);
  try{
    const s=await store(request),c=input.data;
    const outcome=await (c.action==="consent"?s.recordConsent(c.id,c.previousId,c.decision):c.action==="mandate"?s.approveMandate(c.consentId):
      c.action==="schedule"?s.scheduleInvoice(c.invoiceId,c.consentId,c.revision):c.action==="notice"?s.recordNotice(c.scheduleId,c.kind,c.revision):c.action==="reviewFailure"?s.reviewFailure(c.scheduleId,c.revision):s.recordOutcome(c.scheduleId,c.outcome));
    if(outcome==="DENIED")return response({error:"Sandbox autopay access denied"},403);
    if(outcome==="INVALID")return response({error:"Invalid rehearsal action"},400);
    if(outcome!=="RECORDED")return response({error:"Review refreshed consent or invoice state before retrying",outcome},409);
    return response({data:{outcome}});
  }catch(error){return failure(error);}
}
