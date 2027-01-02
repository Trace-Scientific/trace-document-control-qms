import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { exportRecordRegister, readRecordRegister, readRecordTypeOptions, recordRegisterExportInput, recordRegisterPage, RecordRegisterExportLimit } from "@/lib/records/register";

export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie"};
function failure(error:unknown) {
  if(error instanceof AuthenticationRequiredError)return NextResponse.json({error:"Authentication required"},{status:401,headers});
  if(error instanceof z.ZodError)return NextResponse.json({error:"Invalid record register filters or export reason"},{status:422,headers});
  if(error instanceof RecordRegisterExportLimit)return NextResponse.json({error:error.message},{status:422,headers});
  if(error instanceof Error&&error.message==="Access denied")return NextResponse.json({error:"Access denied"},{status:403,headers});
  return NextResponse.json({error:"Record register unavailable"},{status:500,headers});
}
export async function GET(request: NextRequest) {
  try {
    const context=await authenticateRequest(request);
    const params=request.nextUrl.searchParams;
    if([...params.keys()].some(key=>params.getAll(key).length!==1))return NextResponse.json({error:"Invalid record register filters"},{status:422,headers});
    if(params.has("typeOptions")){z.object({typeOptions:z.literal("1")}).strict().parse(Object.fromEntries(params));return NextResponse.json({data:await readRecordTypeOptions(context)},{headers});}
    const filters=recordRegisterPage.parse(Object.fromEntries(params));
    return NextResponse.json({data:await readRecordRegister(context,filters)},{headers});
  }catch(error){return failure(error);}
}
export async function POST(request: NextRequest) {
  try {
    const context=await authenticateRequest(request);
    if(!isSameOriginBrowserMutation(request)||!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))return NextResponse.json({error:"Invalid request origin"},{status:403,headers});
    const input=recordRegisterExportInput.parse(await request.json().catch(()=>null));
    const result=await exportRecordRegister(context,input);
    return new NextResponse(result.csv,{headers:{...headers,"Content-Type":"text/csv; charset=utf-8",
      "Content-Disposition":'attachment; filename="trace-qms-record-register.csv"',"X-Content-SHA256":result.sha256,"X-Record-Register-Scope-SHA256":result.scopeSha256}});
  }catch(error){return failure(error);}
}
