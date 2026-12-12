import {NextRequest,NextResponse} from "next/server";
import {authenticateRequest,AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import {evaluateAuthorization} from "@/lib/security/authorization";
export async function GET(request:NextRequest){
 const headers={"Cache-Control":"private, no-store"};
 try{
 const context=await authenticateRequest(request);
 const allowed=(permission:string)=>evaluateAuthorization(context,{organizationId:context.organizationId,permission}).allowed;
 if(!allowed("qa.read"))return NextResponse.json({error:"Access denied"},{status:403,headers});
 return NextResponse.json({data:{canManage:allowed("qa.manage"),canApprove:allowed("qa.approve"),canExport:allowed("report.export"),canEscalate:allowed("qa.manage")&&allowed("quality_event.manage")&&allowed("quality_event.read"),userId:context.userId}},{headers});
 }catch(error){
 if(error instanceof AuthenticationRequiredError)return NextResponse.json({error:"Authentication required"},{status:401,headers});
 return NextResponse.json({error:"Unable to load QA capabilities"},{status:500,headers});
 }
}
