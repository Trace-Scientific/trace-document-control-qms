import {NextRequest,NextResponse} from "next/server";
import {z} from "zod";
import {authenticateRequest,AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import {currentSourceInput,readCurrentSourceRecords} from "@/lib/reporting/report-source-follow-up";
import {ReportingError} from "@/lib/reporting/reporting";

export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie"};
export async function GET(request:NextRequest,{params}:{params:Promise<{executionId:string}>}){
  const fail=(error:string,status:number)=>NextResponse.json({error},{status,headers});
  try{
    const context=await authenticateRequest(request),id=z.string().uuid().parse((await params).executionId);
    const query=request.nextUrl.searchParams;
    if(new Set(query.keys()).size!==query.size)return fail("Invalid current record selection",422);
    const input=Object.fromEntries(query);
    currentSourceInput.parse(input);
    const data=await readCurrentSourceRecords(context,id,input as z.input<typeof currentSourceInput>);
    return NextResponse.json({data},{headers});
  }catch(error){
    if(error instanceof AuthenticationRequiredError)return fail("Authentication required",401);
    if(error instanceof z.ZodError)return fail("Invalid current record selection",422);
    if(error instanceof Error&&error.message==="Access denied")return fail("Access denied",403);
    if(error instanceof ReportingError)return fail(error.message,error.message==="Report execution not found"?404:409);
    return fail("Current source records unavailable",500);
  }
}
