import { NextRequest,NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest,AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { RiskRegisterError,RiskRegisterService,riskDispositions } from "@/lib/quality/risk-register";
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
  if(error instanceof RiskRegisterError)return reply({error:error.message},409);
  if(error instanceof Error&&error.message==="Access denied")return reply({error:"Access denied"},403);
  return reply({error:"Unable to process risk register request"},500);
}
export async function GET(request:NextRequest){
  try{
    const context=await authenticateRequest(request),id=request.nextUrl.searchParams.get("riskId");
    const data=id?await service.detail(context,z.uuid().parse(id)):await service.list(context);
    return data?reply({data}):reply({error:"Risk record unavailable"},404);
  }catch(error){return fail(error);}
}
export async function POST(request:NextRequest){
  try{
    if(!isSameOriginBrowserMutation(request))return reply({error:"Invalid request origin"},403);
    const context=await authenticateRequest(request),input=schema.parse(await request.json().catch(()=>null));
    const data=input.operation==="CREATE"?await service.create(context,input):await service.revise(context,input);
    return reply({data},201);
  }catch(error){return fail(error);}
}
