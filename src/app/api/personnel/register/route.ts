import {NextRequest,NextResponse} from "next/server";
import {z} from "zod";
import {authenticateRequest,AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import {isSameOriginBrowserMutation} from "@/lib/security/browser-mutation-origin";
import {registerInput,detailInput,optionsInput,exportInput} from "@/lib/personnel/personnel-register-scope";
import {readPersonnelRegister,readPersonnelDetail,readPersonnelJobOptions,exportPersonnelRegister,PersonnelRegisterLimit,PersonnelNotFound} from "@/lib/personnel/personnel-register";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie"};
function failure(error:unknown){
  if(error instanceof AuthenticationRequiredError)return NextResponse.json({error:"Authentication required"},{status:401,headers});
  if(error instanceof z.ZodError||error instanceof PersonnelRegisterLimit)return NextResponse.json({error:error instanceof PersonnelRegisterLimit?error.message:"Invalid personnel register request"},{status:422,headers});
  if(error instanceof PersonnelNotFound)return NextResponse.json({error:"Employee unavailable"},{status:404,headers});
  if(error instanceof Error&&error.message==="Access denied")return NextResponse.json({error:"Access denied"},{status:403,headers});
  return NextResponse.json({error:"Personnel register unavailable"},{status:500,headers});
}
export async function GET(request:NextRequest){
  try{
    const context=await authenticateRequest(request),params=request.nextUrl.searchParams;
    if(new Set(params.keys()).size!==params.size)return NextResponse.json({error:"Invalid personnel register request"},{status:422,headers});
    const input=Object.fromEntries(params);
    if(params.has("detailId"))return NextResponse.json({data:await readPersonnelDetail(context,detailInput.parse(input))},{headers});
    if(params.has("jobOptions")){optionsInput.parse(input);return NextResponse.json({data:await readPersonnelJobOptions(context)},{headers});}
    return NextResponse.json({data:await readPersonnelRegister(context,registerInput.parse(input))},{headers});
  }catch(error){return failure(error);}
}
export async function POST(request:NextRequest){
  try{
    const context=await authenticateRequest(request);
    if(!isSameOriginBrowserMutation(request))return NextResponse.json({error:"Invalid request origin"},{status:403,headers});
    const result=await exportPersonnelRegister(context,exportInput.parse(await request.json().catch(()=>null)));
    return new NextResponse(result.csv,{headers:{...headers,"Content-Type":"text/csv; charset=utf-8","Content-Disposition":'attachment; filename="trace-qms-personnel-register.csv"',"X-Content-SHA256":result.sha256}});
  }catch(error){return failure(error);}
}
