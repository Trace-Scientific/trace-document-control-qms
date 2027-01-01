import {NextRequest,NextResponse} from "next/server";
import {z} from "zod";
import {authenticateRequest,AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import {isSameOriginBrowserMutation} from "@/lib/security/browser-mutation-origin";
import {assignmentRegisterPageInput,assignmentRegisterExportInput} from "@/lib/training/assignment-register-scope";
import {readTrainingAssignmentRegister,exportTrainingAssignmentRegister,AssignmentRegisterExportLimit} from "@/lib/training/assignment-register";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie"};
function failure(error:unknown){
  if(error instanceof AuthenticationRequiredError)return NextResponse.json({error:"Authentication required"},{status:401,headers});
  if(error instanceof z.ZodError||error instanceof AssignmentRegisterExportLimit)return NextResponse.json({error:error instanceof AssignmentRegisterExportLimit?error.message:"Invalid assignment register filters or export reason"},{status:422,headers});
  if(error instanceof Error&&error.message==="Access denied")return NextResponse.json({error:"Access denied"},{status:403,headers});
  return NextResponse.json({error:"Training assignment register unavailable"},{status:500,headers});
}
export async function GET(request:NextRequest){
  try{
    const context=await authenticateRequest(request),params=request.nextUrl.searchParams;
    if(new Set(params.keys()).size!==params.size)return NextResponse.json({error:"Invalid assignment register filters"},{status:422,headers});
    return NextResponse.json({data:await readTrainingAssignmentRegister(context,assignmentRegisterPageInput.parse(Object.fromEntries(params)))},{headers});
  }catch(error){return failure(error);}
}
export async function POST(request:NextRequest){
  try{
    const context=await authenticateRequest(request);
    if(!isSameOriginBrowserMutation(request))return NextResponse.json({error:"Invalid request origin"},{status:403,headers});
    const result=await exportTrainingAssignmentRegister(context,assignmentRegisterExportInput.parse(await request.json().catch(()=>null)));
    return new NextResponse(result.csv,{headers:{...headers,"Content-Type":"text/csv; charset=utf-8","Content-Disposition":'attachment; filename="trace-qms-training-assignments.csv"',"X-Content-SHA256":result.sha256}});
  }catch(error){return failure(error);}
}
