import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import {NextRequest,NextResponse} from "next/server";
import {z} from "zod";
import {authenticateRequest,AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import {QaAccessDenied,QaConflict} from "@/lib/qa/plans";
import {listQaIndicators,createQaIndicator} from "@/lib/qa/indicators";
type Params={params:Promise<{planId:string}>};
function reply(data:unknown,status=200){return NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});}
function failure(e:unknown){
 if(e instanceof AuthenticationRequiredError)return reply({error:"Authentication required"},401);
 if(e instanceof QaAccessDenied)return reply({error:"Access denied"},403);
 if(e instanceof QaConflict)return reply({error:e.message},409);
 if(e instanceof z.ZodError||e instanceof SyntaxError)return reply({error:"Invalid request"},400);
 console.error("QA indicator operation failed",e);return reply({error:"Unable to complete indicator operation"},500);
}
export async function GET(request:NextRequest,{params}:Params){
 try{const context=await authenticateRequest(request);return reply({data:await listQaIndicators(context,z.string().uuid().parse((await params).planId),z.uuid().optional().parse(request.nextUrl.searchParams.get("indicatorId")??undefined))});}catch(e){return failure(e);}
}
export async function POST(request:NextRequest,{params}:Params){
 try{
 if(!isSameOriginBrowserMutation(request))return reply({error:"Invalid origin"},403);
 if(!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))return reply({error:"JSON required"},415);
 const context=await authenticateRequest(request);return reply({data:await createQaIndicator(context,z.string().uuid().parse((await params).planId),await request.json())},201);
 }catch(e){return failure(e);}
}
