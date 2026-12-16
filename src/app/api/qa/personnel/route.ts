import {NextRequest,NextResponse} from "next/server";
import {db} from "@/lib/db";
import {authenticateRequest,AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import {authorizeQa,QaAccessDenied} from "@/lib/qa/plans";
function reply(data:unknown,status=200){return NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});}
export async function GET(request:NextRequest){
 try{
 const context=await authenticateRequest(request);authorizeQa(context,"qa.manage");
 const users=await db.user.findMany({where:{organizationId:context.organizationId,status:"ACTIVE"},select:{id:true,firstName:true,lastName:true},orderBy:[{lastName:"asc"},{firstName:"asc"},{id:"asc"}],take:501});
 return reply({data:users.slice(0,500),truncated:users.length>500});
 }catch(error){
 if(error instanceof AuthenticationRequiredError)return reply({error:"Authentication required"},401);
 if(error instanceof QaAccessDenied)return reply({error:"Access denied"},403);
 console.error("QA personnel failure",error);return reply({error:"Unable to load personnel"},500);
 }
}
