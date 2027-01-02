import { NextRequest,NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest,AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { evidenceExportInput,evidencePageInput,exportTrainingEvidence,readTrainingEvidence,TrainingEvidenceExportLimit } from "@/lib/training/evidence-history";

export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie"};
function failure(error:unknown){
  if(error instanceof AuthenticationRequiredError)return NextResponse.json({error:"Authentication required"},{status:401,headers});
  if(error instanceof z.ZodError||error instanceof TrainingEvidenceExportLimit)return NextResponse.json({error:error instanceof TrainingEvidenceExportLimit?error.message:"Invalid training evidence filters or export reason"},{status:422,headers});
  if(error instanceof Error&&error.message==="Access denied")return NextResponse.json({error:"Access denied"},{status:403,headers});
  return NextResponse.json({error:"Training evidence history unavailable"},{status:500,headers});
}
export async function GET(request:NextRequest){
  try{
    const context=await authenticateRequest(request),params=request.nextUrl.searchParams;
    if(new Set(params.keys()).size!==params.size)return NextResponse.json({error:"Invalid training evidence filters"},{status:422,headers});
    const filters=evidencePageInput.parse(Object.fromEntries(params));
    return NextResponse.json({data:await readTrainingEvidence(context,filters)},{headers});
  }catch(error){return failure(error);}
}
export async function POST(request:NextRequest){
  try{
    const context=await authenticateRequest(request);
    if(!isSameOriginBrowserMutation(request))return NextResponse.json({error:"Invalid request origin"},{status:403,headers});
    const input=evidenceExportInput.parse(await request.json().catch(()=>null)),result=await exportTrainingEvidence(context,input);
    const filename=result.kind==="COMPLETIONS"?"trace-qms-training-completions.csv":"trace-qms-training-assessments.csv";
    return new NextResponse(result.csv,{headers:{...headers,"Content-Type":"text/csv; charset=utf-8","Content-Disposition":'attachment; filename="'+filename+'"',"X-Content-SHA256":result.sha256}});
  }catch(error){return failure(error);}
}
