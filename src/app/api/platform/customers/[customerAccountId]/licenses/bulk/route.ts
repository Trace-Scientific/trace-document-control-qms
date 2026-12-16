import {NextRequest,NextResponse} from "next/server";
import {z} from "zod";
import {db} from "@/lib/db";
import {lockLicenseCapacity,requireLicenseCapacity} from "@/lib/billing/license-capacity";
import {authenticatePlatformRequest} from "@/lib/platform/authenticated-request";
import {requirePlatformAuthorization} from "@/lib/platform/authorization";
import {respondSubscriptionError} from "@/lib/platform/subscription-api";
import {SubscriptionConflictError,SubscriptionNotFoundError} from "@/lib/platform/subscriptions";
const license=z.enum(["FULL","LIMITED","NON_BILLABLE"]).nullable();
const schema=z.object({users:z.array(z.object({userId:z.string().uuid(),expectedClass:license}).strict()).min(1).max(100),nextClass:license,reason:z.string().trim().min(1).max(1000)}).strict().refine(v=>new Set(v.users.map(u=>u.userId.toLowerCase())).size===v.users.length,"Duplicate user");
type Row={id:string;firstName:string;lastName:string;licenseClass:z.infer<typeof license>};
const headers={"Cache-Control":"private, no-store"};
export async function PATCH(request:NextRequest,{params}:{params:Promise<{customerAccountId:string}>}){
try{const context=await authenticatePlatformRequest(request);requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});if(request.headers.get("origin")!==request.nextUrl.origin)return NextResponse.json({error:"Invalid origin"},{status:403,headers});const id=z.string().uuid().parse((await params).customerAccountId);const input=schema.parse(await request.json());const data=await db.$transaction(async tx=>{
await lockLicenseCapacity(tx,id);
const result:Row[]=[];
for(const user of [...input.users].sort((a,b)=>a.userId.localeCompare(b.userId))){
const rows=await tx.$queryRaw<Row[]>`SELECT u."id",u."firstName",u."lastName",u."commercialLicenseClass" AS "licenseClass" FROM "User" u JOIN "CustomerAccount" a ON a."organizationId"=u."organizationId" WHERE a."id"=${id}::uuid AND a."status"='ACTIVE' AND u."id"=${user.userId}::uuid AND u."status"='ACTIVE' FOR UPDATE OF u,a`;
const old=rows[0];if(!old)throw new SubscriptionNotFoundError();if(old.licenseClass!==user.expectedClass)throw new SubscriptionConflictError();
if(old.licenseClass!==input.nextClass){
await requireLicenseCapacity(tx,id,old.licenseClass,input.nextClass);
await tx.$executeRaw`UPDATE "User" SET "commercialLicenseClass"=${input.nextClass} WHERE "id"=${old.id}::uuid`;
await tx.$executeRaw`INSERT INTO "CommercialUserLicenseChange" ("customerAccountId","userId","actorIdentityId","previousClass","nextClass","reason") VALUES (${id}::uuid,${old.id}::uuid,${context.platformIdentityId}::uuid,${old.licenseClass},${input.nextClass},${input.reason})`;
}
result.push({...old,licenseClass:input.nextClass});
}
return result;},{timeout:30000});return NextResponse.json({data},{headers});}catch(e){return respondSubscriptionError(e);}
}
