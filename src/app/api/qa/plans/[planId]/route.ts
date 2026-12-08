import {NextRequest,NextResponse} from "next/server";
import {z} from "zod";
import {db} from "@/lib/db";
import {authenticateRequest,AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import {authorizeQa,QaAccessDenied} from "@/lib/qa/plans";
function reply(data:unknown,status=200){return NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});}
export async function GET(request:NextRequest,{params}:{params:Promise<{planId:string}>}){
 try{
 const context=await authenticateRequest(request);authorizeQa(context,"qa.read");
 const planId=z.string().uuid().parse((await params).planId);
 const data=await db.$transaction(async tx=>{
 const [plan]=await tx.$queryRaw<Array<Record<string,unknown>>>`SELECT "id","planNumber","title","periodStart"::text AS "periodStart","periodEnd"::text AS "periodEnd","ownerUserId","periodType","annualPlanId","status","lockVersion" FROM "QaPlan" WHERE "organizationId"=${context.organizationId}::uuid AND id=${planId}::uuid`;
 if(!plan)return null;
 const objectives=await tx.$queryRaw`SELECT o.id,o.title,o.description,o.phase,o."ownerUserId",o."reviewDueOn"::text AS "reviewDueOn",u."firstName",u."lastName" FROM "QaObjective" o JOIN "User" u ON u."organizationId"=o."organizationId" AND u.id=o."ownerUserId" WHERE o."organizationId"=${context.organizationId}::uuid AND o."planId"=${planId}::uuid ORDER BY o."reviewDueOn",o.id`;
 return {...plan,objectives};
 },{isolationLevel:"RepeatableRead"});
 return data?reply({data}):reply({error:"Plan not found"},404);
 }catch(error){
 if(error instanceof AuthenticationRequiredError)return reply({error:"Authentication required"},401);
 if(error instanceof QaAccessDenied)return reply({error:"Access denied"},403);
 if(error instanceof z.ZodError)return reply({error:"Invalid plan identifier"},400);
 console.error("QA detail failure",error);return reply({error:"Unable to load QA plan"},500);
 }
}
