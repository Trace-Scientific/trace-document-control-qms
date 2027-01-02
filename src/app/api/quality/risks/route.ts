import { NextRequest,NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest,AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { RiskRegisterError,RiskRegisterExportLimit,RiskRegisterService,riskDispositions } from "@/lib/quality/risk-register";
import {riskRegisterPageInput,riskRegisterExportInput} from "@/lib/quality/risk-register-scope";
import { PrismaRiskRegisterStore } from "@/lib/quality/risk-register-store";

const service=new RiskRegisterService(new PrismaRiskRegisterStore());
const assessment={likelihood:z.number().int().min(1).max(5),impact:z.number().int().min(1).max(5),controls:z.string().trim().min(1).max(5000),
  rationale:z.string().trim().min(1).max(2000),ownerUserId:z.uuid(),reviewDueAt:z.iso.date()};
const schema=z.discriminatedUnion("operation",[
  z.object({operation:z.literal("CREATE"),riskNumber:z.string().trim().min(1).max(120),title:z.string().trim().min(1).max(240),
    process:z.string().trim().min(1).max(240),description:z.string().trim().min(1).max(5000),...assessment}).strict(),
  z.object({operation:z.literal("ASSESS"),riskId:z.uuid(),expectedRevision:z.number().int().min(1).max(2147483646),disposition:z.enum(riskDispositions),...assessment}).strict(),
]);
const reply=(value:object,status=200)=>NextResponse.json(value,{status,headers:{"Cache-Control":"private, no-store",Vary:"Cookie"}});
function fail(error:unknown){
  if(error instanceof AuthenticationRequiredError)return reply({error:"Authentication required"},401);
  if(error instanceof z.ZodError)return reply({error:"Invalid risk register request"},422);
  if(error instanceof RiskRegisterExportLimit)return reply({error:error.message},422);
  if(error instanceof RiskRegisterError)return reply({error:error.message},409);
  if(error instanceof Error&&error.message==="Access denied")return reply({error:"Access denied"},403);
  return reply({error:"Unable to process risk register request"},500);
}
export async function GET(request:NextRequest){
  try{
    const context=await authenticateRequest(request),params=request.nextUrl.searchParams;
    if([...params.keys()].some(key=>params.getAll(key).length!==1))return reply({error:"Invalid risk register request"},422);
    const values=Object.fromEntries(params);
    const data=params.has("riskId")?await service.detail(context,z.object({riskId:z.uuid().transform(v=>v.toLowerCase())}).strict().parse(values).riskId):
      params.has("editOptions")?(z.object({editOptions:z.literal("1")}).strict().parse(values),await service.options(context)):
      await service.list(context,riskRegisterPageInput.parse(values));
    return data?reply({data}):reply({error:"Risk record unavailable"},404);
  }catch(error){return fail(error);}
}
export async function POST(request:NextRequest){
  try{
    if(!isSameOriginBrowserMutation(request))return reply({error:"Invalid request origin"},403);
    if(request.nextUrl.searchParams.size)return reply({error:"Invalid risk register request"},422);
    const context=await authenticateRequest(request),body=await request.json().catch(()=>null);
    if(body?.operation==="EXPORT"){
      const {operation,reason,...filters}=riskRegisterExportInput.parse(body);
      if(operation!=="EXPORT")return reply({error:"Invalid risk register request"},422);
      const result=await service.export(context,filters,reason);
      return new NextResponse(result.csv,{headers:{"Content-Type":"text/csv; charset=utf-8","Content-Disposition":'attachment; filename="trace-qms-risk-register.csv"',
        "Cache-Control":"private, no-store",Vary:"Cookie","X-Content-Type-Options":"nosniff","X-Content-SHA256":result.sha256,"X-Row-Count":String(result.rowCount)}});
    }
    const input=schema.parse(body);
    const data=input.operation==="CREATE"?await service.create(context,input):await service.revise(context,input);
    return reply({data},201);
  }catch(error){return fail(error);}
}
