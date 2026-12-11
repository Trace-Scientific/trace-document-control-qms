import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import {NextRequest,NextResponse} from "next/server";
import {z} from "zod";
import {authenticateRequest,AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import {listQaPlans,createQaPlan,addQaObjective,QaAccessDenied,QaConflict} from "@/lib/qa/plans";
import {transitionQaPlan} from "@/lib/qa/plan-transition";
const operation=z.discriminatedUnion("operation",[
 z.object({operation:z.literal("create"),input:z.unknown()}).strict(),
 z.object({operation:z.literal("add-objective"),planId:z.string().uuid(),input:z.unknown()}).strict(),
 z.object({operation:z.literal("transition"),planId:z.string().uuid(),input:z.unknown()}).strict()
]);
function reply(data:unknown,status=200){return NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});}
function failure(error:unknown){
 if(error instanceof AuthenticationRequiredError)return reply({error:"Authentication required"},401);
 if(error instanceof QaAccessDenied)return reply({error:"Access denied"},403);
 if(error instanceof z.ZodError||error instanceof SyntaxError)return reply({error:"Invalid request"},400);
 if(error instanceof QaConflict)return reply({error:error.message},409);
 console.error("QA plan operation failed",error);return reply({error:"QA plan operation failed"},500);
}
export async function GET(request:NextRequest){
 try{return reply({data:await listQaPlans(await authenticateRequest(request))});}catch(error){return failure(error);}
}
export async function POST(request:NextRequest){
 try{
 if(!isSameOriginBrowserMutation(request))return reply({error:"Invalid origin"},403);
 if(!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))return reply({error:"JSON required"},415);
 const context=await authenticateRequest(request);
 const body=operation.parse(await request.json());
 if(body.operation==="create")return reply({data:await createQaPlan(context,body.input)},201);
 if(body.operation==="add-objective")return reply({data:await addQaObjective(context,body.planId,body.input)},201);
 return reply({data:await transitionQaPlan(context,body.planId,body.input)});
 }catch(error){return failure(error);}
}
