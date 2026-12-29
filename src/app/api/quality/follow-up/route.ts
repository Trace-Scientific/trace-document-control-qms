import { NextRequest,NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest,AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { qualityFollowUpSources,QualityFollowUpService,QualityFollowUpError } from "@/lib/quality/source-follow-up";
import { PrismaQualityFollowUpStore } from "@/lib/quality/source-follow-up-store";

const service=new QualityFollowUpService(new PrismaQualityFollowUpStore());
const base={source:z.enum(qualityFollowUpSources),sourceId:z.uuid(),reason:z.string().trim().min(1).max(2000)};
const command=z.discriminatedUnion("operation",[
  z.object({...base,operation:z.literal("CREATE"),severity:z.enum(["LOW","MEDIUM","HIGH","CRITICAL"]).optional()}).strict(),
  z.object({...base,operation:z.literal("REUSE"),eventId:z.uuid()}).strict(),
]);
const reply=(data:object,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store",Vary:"Cookie"}});
function fail(error:unknown){
  if(error instanceof AuthenticationRequiredError)return reply({error:"Authentication required"},401);
  if(error instanceof z.ZodError)return reply({error:"Invalid follow-up request"},422);
  if(error instanceof QualityFollowUpError)return reply({error:error.message},409);
  if(error instanceof Error&&error.message==="Access denied")return reply({error:"Access denied"},403);
  return reply({error:"Unable to process quality follow-up"},500);
}
export async function GET(request:NextRequest){
  try{
    const context=await authenticateRequest(request);
    const p=request.nextUrl.searchParams;
    const data=await service.options(context,z.enum(qualityFollowUpSources).parse(p.get("source")),z.uuid().parse(p.get("sourceId")),z.string().max(120).parse(p.get("query")??""));
    return data?reply({data}):reply({error:"Source record unavailable"},404);
  }catch(error){return fail(error);}
}
export async function POST(request:NextRequest){
  try{
    if(!isSameOriginBrowserMutation(request))return reply({error:"Invalid request origin"},403);
    if(request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")return reply({error:"JSON required"},415);
    const context=await authenticateRequest(request);
    const data=await service.link(context,command.parse(await request.json().catch(()=>null)));
    return reply({data},data.linked?201:200);
  }catch(error){return fail(error);}
}
