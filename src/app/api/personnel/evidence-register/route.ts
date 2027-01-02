import {NextRequest,NextResponse} from "next/server";
import {z} from "zod";
import {authenticateRequest,AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import {isSameOriginBrowserMutation} from "@/lib/security/browser-mutation-origin";
import {evidencePageInput,evidenceExportInput} from "@/lib/personnel/evidence-register-scope";
import {readEvidenceRegister,exportEvidenceRegister,EvidenceExportLimit} from "@/lib/personnel/evidence-register";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie"};
function failure(err:unknown){
  if(err instanceof AuthenticationRequiredError)return NextResponse.json({error:"Authentication required"},{status:401,headers});
  if(err instanceof z.ZodError||err instanceof EvidenceExportLimit)return NextResponse.json({error:err instanceof EvidenceExportLimit?err.message:"Invalid personnel evidence register request"},{status:422,headers});
  if(err instanceof Error&&err.message==="Access denied")return NextResponse.json({error:"Access denied"},{status:403,headers});
  return NextResponse.json({error:"Personnel evidence register unavailable"},{status:500,headers});
}
export async function GET(request:NextRequest){
  try{
    const context=await authenticateRequest(request),params=request.nextUrl.searchParams;
    if(new Set(params.keys()).size!==params.size)return NextResponse.json({error:"Invalid personnel evidence register request"},{status:422,headers});
    return NextResponse.json({data:await readEvidenceRegister(context,evidencePageInput.parse(Object.fromEntries(params)))},{headers});
  }catch(err){return failure(err);}
}
export async function POST(request:NextRequest){
  try{
    const context=await authenticateRequest(request);
    if(!isSameOriginBrowserMutation(request))return NextResponse.json({error:"Invalid request origin"},{status:403,headers});
    const input=evidenceExportInput.parse(await request.json().catch(()=>null)),result=await exportEvidenceRegister(context,input);
    return new NextResponse(result.csv,{headers:{...headers,"Content-Type":"text/csv; charset=utf-8","Content-Disposition":'attachment; filename="trace-qms-personnel-'+input.kind+'s.csv"',"X-Content-SHA256":result.sha256}});
  }catch(err){return failure(err);}
}
