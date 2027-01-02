import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { myWorkPriorities, myWorkSources } from "@/lib/workspace/my-work";
import { listSupervisorWork } from "@/lib/workspace/my-work-store";

const schema = z.strictObject({
  source:z.enum(["ALL",...myWorkSources]).default("ALL"),
  priority:z.enum(["ALL",...myWorkPriorities]).default("ALL"),
  search:z.string().trim().max(100).default(""),
  employeeId:z.uuid().optional(),
  siteId:z.uuid().optional(),
  departmentId:z.uuid().optional(),
  page:z.coerce.number().int().min(1).max(10000).default(1),
});
function reply(data:unknown,status=200){return NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});}
export async function GET(request:NextRequest){
  try{
    const context=await authenticateRequest(request);
    const params=request.nextUrl.searchParams;
    if(new Set(params.keys()).size!==params.size)return reply({error:"Invalid work queue filters"},422);
    const filters=schema.parse(Object.fromEntries(params));
    return reply({data:await listSupervisorWork(context,filters)});
  }catch(error){
    if(error instanceof AuthenticationRequiredError)return reply({error:"Authentication required"},401);
    if(error instanceof z.ZodError)return reply({error:"Invalid work queue filters"},422);
    if(error instanceof Error&&error.message==="Access denied")return reply({error:"Access denied"},403);
    return reply({error:"Unable to load supervisor work center"},500);
  }
}
