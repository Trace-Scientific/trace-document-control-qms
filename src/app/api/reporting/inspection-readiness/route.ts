import { NextRequest,NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest,AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { readinessSources } from "@/lib/reporting/inspection-readiness";
import { listInspectionReadiness } from "@/lib/reporting/inspection-readiness-store";
const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store",Vary:"Cookie"}});
export async function GET(request:NextRequest){
  try{
    const context=await authenticateRequest(request),p=request.nextUrl.searchParams;
    const source=z.enum(readinessSources).optional().parse(p.get("source")??undefined);
    const page=z.coerce.number().int().min(1).max(10000).parse(p.get("page")??1);
    if(!source&&page!==1)return reply({error:"Select a readiness category before paging."},422);
    return reply({data:await listInspectionReadiness(context,source,page)});
  }catch(error){
    if(error instanceof AuthenticationRequiredError)return reply({error:"Authentication required"},401);
    if(error instanceof z.ZodError)return reply({error:"Invalid readiness request"},422);
    if(error instanceof Error&&error.message==="Access denied")return reply({error:"Access denied"},403);
    return reply({error:"Unable to load inspection readiness"},500);
  }
}
