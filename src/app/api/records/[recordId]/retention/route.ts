import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { requireAuthorization } from "@/lib/security/authorization";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { PrismaRetentionStore, readQualityRecordRetentionDetail } from "@/lib/retention/prisma-store";
import { RetentionService, RetentionValidationError } from "@/lib/retention/service";

const service=new RetentionService(new PrismaRetentionStore());
const paramsSchema=z.object({recordId:z.string().uuid().transform(v=>v.toLowerCase())});
const command=z.discriminatedUnion("operation",[
  z.object({operation:z.literal("CREATE_HOLD"),reason:z.string().trim().min(1).max(500)}).strict(),
  z.object({operation:z.literal("RELEASE_HOLD"),holdId:z.string().uuid(),reason:z.string().trim().min(1).max(500)}).strict(),
]);
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie"};
function failure(error:unknown){
  if(error instanceof AuthenticationRequiredError)return NextResponse.json({error:"Authentication required"},{status:401,headers});
  if(error instanceof z.ZodError)return NextResponse.json({error:"Invalid record retention request"},{status:422,headers});
  if(error instanceof RetentionValidationError)return NextResponse.json({error:error.message},{status:409,headers});
  if(error instanceof Error&&error.message==="Access denied")return NextResponse.json({error:"Access denied"},{status:403,headers});
  return NextResponse.json({error:"Record retention unavailable"},{status:500,headers});
}
type Params={params:Promise<{recordId:string}>};
export async function GET(request:NextRequest,{params}:Params){
  try{
    const context=await authenticateRequest(request),{recordId}=paramsSchema.parse(await params);
    if(request.nextUrl.searchParams.size)return NextResponse.json({error:"Unexpected query filter"},{status:422,headers});
    return NextResponse.json({data:await readQualityRecordRetentionDetail(context,recordId)},{headers});
  }catch(error){return failure(error);}
}
export async function POST(request:NextRequest,{params}:Params){
  try{
    const context=await authenticateRequest(request),{recordId}=paramsSchema.parse(await params);
    requireAuthorization(context,{organizationId:context.organizationId,permission:"record.read"});
    requireAuthorization(context,{organizationId:context.organizationId,permission:"administration.manage"});
    if(!isSameOriginBrowserMutation(request)||!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
      return NextResponse.json({error:"Invalid request origin or content type"},{status:403,headers});
    if(request.nextUrl.searchParams.size)return NextResponse.json({error:"Unexpected query filter"},{status:422,headers});
    const input=command.parse(await request.json().catch(()=>null));
    if(input.operation==="CREATE_HOLD"){
      const hold=await service.createHold(context,{organizationId:context.organizationId,entityType:"QualityRecord",entityId:recordId,reason:input.reason});
      return NextResponse.json({data:hold},{status:201,headers});
    }
    await service.releaseHold(context,{organizationId:context.organizationId,holdId:input.holdId,expectedRecordId:recordId,reason:input.reason});
    return NextResponse.json({data:{id:input.holdId,released:true}},{headers});
  }catch(error){return failure(error);}
}
