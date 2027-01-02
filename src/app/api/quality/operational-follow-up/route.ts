import { NextRequest,NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest,AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { listOperationalFollowUp,operationalSources } from "@/lib/quality/operational-follow-up";

const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store",Vary:"Cookie"}});
export async function GET(request:NextRequest){
  try{
    const context=await authenticateRequest(request),p=request.nextUrl.searchParams;
    const source=z.enum(operationalSources).optional().parse(p.get("source")??undefined);
    const sourceId=z.uuid().optional().parse(p.get("sourceId")??undefined);
    const page=z.coerce.number().int().min(1).max(10000).parse(p.get("page")??1);
    if(sourceId&&!source)return reply({error:"Select a source type."},422);
    return reply({data:await listOperationalFollowUp(context,source,sourceId,page)});
  }catch(error){
    if(error instanceof AuthenticationRequiredError)return reply({error:"Authentication required"},401);
    if(error instanceof z.ZodError)return reply({error:"Invalid worklist request"},422);
    if(error instanceof Error&&error.message==="Access denied")return reply({error:"Access denied"},403);
    return reply({error:"Unable to load operational follow-up"},500);
  }
}
