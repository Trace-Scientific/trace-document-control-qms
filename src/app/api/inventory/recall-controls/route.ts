import { NextRequest,NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest,AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { InventoryRecallControlService } from "@/lib/inventory/inventory-recall-controls";
import { InventoryValidationError } from "@/lib/inventory/inventory";
const service=new InventoryRecallControlService();
const schema=z.discriminatedUnion("action",[
 z.object({action:z.literal("disposition"),impactId:z.string().uuid(),disposition:z.enum(["NO_IMPACT","POTENTIAL_IMPACT","CONFIRMED_IMPACT"]),reason:z.string().trim().min(1).max(5000)}).strict(),
 z.object({action:z.literal("close"),impactId:z.string().uuid(),reason:z.string().trim().min(1).max(5000)}).strict(),
 z.object({action:z.literal("evaluate")}).strict()
]);
const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store",Vary:"Cookie"}});
export async function POST(request:NextRequest){
  try{
    if(!isSameOriginBrowserMutation(request))return reply({error:"Invalid request origin"},403);
    if(request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")return reply({error:"JSON required"},415);
    const context=await authenticateRequest(request);
    const input=schema.parse(await request.json().catch(()=>null));
    if(input.action==="disposition")return reply({data:await service.dispositionImpact(context,{organizationId:context.organizationId,...input})},201);
    if(input.action==="close")return reply({data:await service.closeImpact(context,{organizationId:context.organizationId,...input})},201);
    return reply({data:await service.evaluateEscalations(context,context.organizationId)});
  }catch(error){
    if(error instanceof AuthenticationRequiredError)return reply({error:"Authentication required"},401);
    if(error instanceof z.ZodError)return reply({error:"Invalid recall control request"},422);
    if(error instanceof InventoryValidationError)return reply({error:error.message},409);
    if(error instanceof Error&&error.message==="Access denied")return reply({error:"Access denied"},403);
    return reply({error:"Recall control operation failed"},500);
  }
}
