import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { readAcknowledgmentOversight } from "@/lib/acknowledgments/oversight";

function reply(body:unknown,status=200) {
  return NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
}
export async function GET(request:NextRequest,{params}:{params:Promise<{assignmentId:string}>}) {
  try {
    const context=await authenticateRequest(request);
    const id=z.uuid().parse((await params).assignmentId);
    if(request.nextUrl.searchParams.size) return reply({error:"Invalid assignment request"},422);
    const data=await readAcknowledgmentOversight(context,id);
    return data?reply({data}):reply({error:"Assignment is no longer available"},404);
  } catch(error) {
    if(error instanceof AuthenticationRequiredError) return reply({error:"Authentication required"},401);
    if(error instanceof z.ZodError) return reply({error:"Invalid assignment request"},422);
    if(error instanceof Error&&error.message==="Access denied") return reply({error:"Access denied"},403);
    return reply({error:"Unable to load acknowledgment oversight"},500);
  }
}
