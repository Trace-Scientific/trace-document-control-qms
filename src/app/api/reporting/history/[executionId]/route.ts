import {NextRequest,NextResponse} from "next/server";
import {z} from "zod";
import {authenticateRequest,AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import {isSameOriginBrowserMutation} from "@/lib/security/browser-mutation-origin";
import {readReportHistoryDetail,finalizeReportInput} from "@/lib/reporting/report-history";
import {FinalizedReportService} from "@/lib/reporting/finalized-reports";
import {ReportingError} from "@/lib/reporting/reporting";
import {requireAuthorization} from "@/lib/security/authorization";

export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie"};
type Params={params:Promise<{executionId:string}>};
function failure(error:unknown){
  if(error instanceof AuthenticationRequiredError)return NextResponse.json({error:"Authentication required"},{status:401,headers});
  if(error instanceof z.ZodError)return NextResponse.json({error:"Invalid report selection or finalization request"},{status:422,headers});
  if(error instanceof Error&&error.message==="Access denied")return NextResponse.json({error:"Access denied"},{status:403,headers});
  if(error instanceof ReportingError)return NextResponse.json({error:error.message},{status:error.message==="Report execution not found"?404:409,headers});
  return NextResponse.json({error:"Report operation unavailable"},{status:500,headers});
}
export async function GET(request:NextRequest,{params}:Params){
  try{
    const context=await authenticateRequest(request),id=z.string().uuid().parse((await params).executionId);
    if(request.nextUrl.searchParams.size)return NextResponse.json({error:"Invalid report selection"},{status:422,headers});
    const result=await readReportHistoryDetail(context,id);
    return result?NextResponse.json({data:result},{headers}):NextResponse.json({error:"Report execution not found"},{status:404,headers});
  }catch(error){return failure(error);}
}
export async function POST(request:NextRequest,{params}:Params){
  try{
    const context=await authenticateRequest(request),id=z.string().uuid().parse((await params).executionId);
    if(!isSameOriginBrowserMutation(request))return NextResponse.json({error:"Invalid request origin"},{status:403,headers});
    if(request.nextUrl.searchParams.size)return NextResponse.json({error:"Invalid report selection"},{status:422,headers});
    requireAuthorization(context,{organizationId:context.organizationId,permission:"report.read"});
    const input=finalizeReportInput.parse(await request.json().catch(()=>null));
    const result=await new FinalizedReportService().finalizeExecution(context,{organizationId:context.organizationId,reportExecutionId:id,...input});
    return NextResponse.json({data:result},{status:201,headers});
  }catch(error){return failure(error);}
}
