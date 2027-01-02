import { NextRequest,NextResponse } from "next/server";
import { z } from "zod";
import { LotAccountabilityService,LotAssignmentError,lotAssignmentInput } from "@/lib/inventory/lot-accountability";
import { authenticateRequest,AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";

const service=new LotAccountabilityService();
type Params={params:Promise<{lotId:string}>};
function reply(body:unknown,status=200){return NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store",Vary:"Cookie"}});}
function failed(error:unknown){
  if(error instanceof AuthenticationRequiredError)return reply({error:"Authentication required"},401);
  if(error instanceof z.ZodError||error instanceof SyntaxError)return reply({error:"Invalid lot assignment request"},422);
  if(error instanceof LotAssignmentError)return reply({error:error.message},409);
  if(error instanceof Error&&error.message==="Access denied")return reply({error:"Access denied"},403);
  return reply({error:"Unable to process lot accountability"},500);
}
export async function GET(request:NextRequest,{params}:Params){
  try{
    const context=await authenticateRequest(request),id=z.uuid().parse((await params).lotId);
    const detail=await service.detail(context,id);
    return detail?reply({data:detail}):reply({error:"Lot unavailable"},404);
  }catch(error){return failed(error);}
}
export async function POST(request:NextRequest,{params}:Params){
  try{
    if(!isSameOriginBrowserMutation(request))return reply({error:"Invalid origin"},403);
    if(request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")return reply({error:"JSON required"},415);
    const context=await authenticateRequest(request),id=z.uuid().parse((await params).lotId);
    const input=lotAssignmentInput.parse(await request.json());
    return reply({data:await service.revise(context,id,input)});
  }catch(error){return failed(error);}
}
