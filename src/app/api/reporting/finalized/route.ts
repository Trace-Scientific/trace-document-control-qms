import {NextRequest,NextResponse} from "next/server";
import {z} from "zod";
import {authenticateRequest,AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import {isSameOriginBrowserMutation} from "@/lib/security/browser-mutation-origin";
import {ReportingError} from "@/lib/reporting/reporting";
import {finalizeReportInput} from "@/lib/reporting/report-history";
import {FinalizedReportService} from "@/lib/reporting/finalized-reports";

const service=new FinalizedReportService();
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie"};
export const dynamic="force-dynamic";
function failure(error:unknown){
  if(error instanceof AuthenticationRequiredError)return NextResponse.json({error:"Authentication required"},{status:401,headers});
  if(error instanceof z.ZodError)return NextResponse.json({error:"Invalid finalized report request"},{status:422,headers});
  if(error instanceof ReportingError)return NextResponse.json({error:error.message},{status:400,headers});
  if(error instanceof Error&&error.message==="Access denied")return NextResponse.json({error:"Access denied"},{status:403,headers});
  return NextResponse.json({error:"Finalized reporting operation failed"},{status:500,headers});
}
export async function GET(request:NextRequest){
  try{
    const context=await authenticateRequest(request),params=request.nextUrl.searchParams;
    if(new Set(params.keys()).size!==params.size)return NextResponse.json({error:"Invalid finalized report request"},{status:422,headers});
    const {finalizedReportId}=z.object({finalizedReportId:z.string().uuid().optional()}).strict().parse(Object.fromEntries(params));
    if(finalizedReportId){
      const exported=await service.exportCsv(context,{organizationId:context.organizationId,finalizedReportId});
      return new NextResponse(exported.csv,{headers:{...headers,"Content-Type":"text/csv; charset=utf-8","Content-Disposition":'attachment; filename="'+exported.filename+'"',"X-Content-SHA256":exported.sha256}});
    }
    return NextResponse.json({data:await service.list(context,context.organizationId)},{headers});
  }catch(error){return failure(error);}
}
// Both finalization entry points require the same reviewed digest and reason.
export async function POST(request:NextRequest){
  try{
    const context=await authenticateRequest(request);
    if(!isSameOriginBrowserMutation(request))return NextResponse.json({error:"Invalid request origin"},{status:403,headers});
    if(request.nextUrl.searchParams.size)return NextResponse.json({error:"Invalid finalized report request"},{status:422,headers});
    const body=finalizeReportInput.extend({operation:z.literal("finalize-execution"),reportExecutionId:z.string().uuid()}).parse(await request.json().catch(()=>null));
    return NextResponse.json({data:await service.finalizeExecution(context,{organizationId:context.organizationId,reportExecutionId:body.reportExecutionId,expectedResultSha256:body.expectedResultSha256,reason:body.reason})},{headers});
  }catch(error){return failure(error);}
}
