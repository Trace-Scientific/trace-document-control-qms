import { NextRequest,NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest,AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { readinessSelection } from "@/lib/reporting/inspection-readiness";
import { captureInspectionReadinessPacket,exportInspectionReadinessPacket,listInspectionReadinessPackets,ReadinessPacketError } from "@/lib/reporting/inspection-readiness-packet";
const headers={"Cache-Control":"private, no-store",Vary:"Cookie","X-Content-Type-Options":"nosniff"};
const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers});
function fail(error:unknown){
  if(error instanceof AuthenticationRequiredError)return reply({error:"Authentication required"},401);
  if(error instanceof z.ZodError)return reply({error:"Invalid inspection packet request"},422);
  if(error instanceof ReadinessPacketError)return reply({error:error.message},409);
  if(error instanceof Error&&error.message==="Access denied")return reply({error:"Access denied"},403);
  return reply({error:"Unable to process inspection packet"},500);
}
export async function GET(request:NextRequest){
  try{
    const context=await authenticateRequest(request),p=request.nextUrl.searchParams;
    const id=z.uuid().optional().parse(p.get("packetId")??undefined);
    if(id){
      const packet=await exportInspectionReadinessPacket(context,id);
      if(!packet)return reply({error:"Inspection packet unavailable"},404);
      return new NextResponse(new Uint8Array(packet.bytes),{headers:{...headers,"Content-Type":"application/zip","Content-Disposition":`attachment; filename="${packet.filename}"`}});
    }
    const page=z.coerce.number().int().min(1).max(10000).parse(p.get("page")??1);
    return reply({data:await listInspectionReadinessPackets(context,page)});
  }catch(error){return fail(error);}
}
const schema=z.object({requestId:z.uuid(),sourceKeys:readinessSelection}).strict();
export async function POST(request:NextRequest){
  try{
    if(!isSameOriginBrowserMutation(request))return reply({error:"Invalid request origin"},403);
    if(request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")return reply({error:"JSON required"},415);
    const context=await authenticateRequest(request);
    const input=schema.parse(await request.json().catch(()=>null));
    const data=await captureInspectionReadinessPacket(context,input.requestId.toLowerCase(),input.sourceKeys);
    return reply({data},data.created?201:200);
  }catch(error){return fail(error);}
}
