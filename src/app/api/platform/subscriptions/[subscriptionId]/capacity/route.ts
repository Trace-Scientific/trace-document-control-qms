import {NextRequest,NextResponse} from "next/server";
import {z} from "zod";
import {db} from "@/lib/db";
import {authenticatePlatformRequest} from "@/lib/platform/authenticated-request";
import {requirePlatformAuthorization} from "@/lib/platform/authorization";
import {respondSubscriptionError} from "@/lib/platform/subscription-api";
import {SubscriptionConflictError,SubscriptionNotFoundError} from "@/lib/platform/subscriptions";
const schema=z.object({includedFullUsers:z.number().int().min(0).max(2147483647).nullable().optional(),includedSites:z.number().int().min(0).max(2147483647).nullable(),includedLimitedUsers:z.number().int().min(0).max(2147483647).nullable(),expectedLockVersion:z.number().int().nonnegative(),reason:z.string().trim().min(1).max(1000)}).strict();
type Row={includedFullUsers:number|null;includedSites:number|null;includedLimitedUsers:number|null;lockVersion:number;status:string};
const headers={"Cache-Control":"private, no-store"};
export async function GET(request:NextRequest,{params}:{params:Promise<{subscriptionId:string}>}){
try{const context=await authenticatePlatformRequest(request);requirePlatformAuthorization(context,{permission:"platform.subscription.read"});const id=z.string().uuid().parse((await params).subscriptionId);const rows=await db.$queryRaw<Row[]>`SELECT "contractIncludedFullUsers" AS "includedFullUsers","contractIncludedSites" AS "includedSites","contractIncludedLimitedUsers" AS "includedLimitedUsers","lockVersion","status"::text AS status FROM "Subscription" WHERE "id"=${id}::uuid`;if(!rows[0])throw new SubscriptionNotFoundError();return NextResponse.json({data:rows[0]},{headers});}catch(e){return respondSubscriptionError(e);}
}
export async function PATCH(request:NextRequest,{params}:{params:Promise<{subscriptionId:string}>}){
try{const context=await authenticatePlatformRequest(request);requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});if(request.headers.get("origin")!==request.nextUrl.origin)return NextResponse.json({error:"Invalid origin"},{status:403,headers});const id=z.string().uuid().parse((await params).subscriptionId);const input=schema.parse(await request.json());const data=await db.$transaction(async tx=>{
const rows=await tx.$queryRaw<Row[]>`SELECT "contractIncludedFullUsers" AS "includedFullUsers","contractIncludedSites" AS "includedSites","contractIncludedLimitedUsers" AS "includedLimitedUsers","lockVersion","status"::text AS status FROM "Subscription" WHERE "id"=${id}::uuid FOR UPDATE`;const old=rows[0];if(!old)throw new SubscriptionNotFoundError();if(old.lockVersion!==input.expectedLockVersion||!["PENDING","ACTIVE"].includes(old.status))throw new SubscriptionConflictError();
const full=input.includedFullUsers===undefined?old.includedFullUsers:input.includedFullUsers;
if(old.includedFullUsers===full&&old.includedSites===input.includedSites&&old.includedLimitedUsers===input.includedLimitedUsers)return old;
const next=await tx.$queryRaw<Row[]>`UPDATE "Subscription" SET "contractIncludedFullUsers"=${full},"contractIncludedSites"=${input.includedSites},"contractIncludedLimitedUsers"=${input.includedLimitedUsers},"lockVersion"="lockVersion"+1,"updatedAt"=now() WHERE "id"=${id}::uuid RETURNING "contractIncludedFullUsers" AS "includedFullUsers","contractIncludedSites" AS "includedSites","contractIncludedLimitedUsers" AS "includedLimitedUsers","lockVersion","status"::text AS status`;
await tx.$executeRaw`INSERT INTO "SubscriptionCapacityChange" ("subscriptionId","actorIdentityId","previous","next","reason") VALUES (${id}::uuid,${context.platformIdentityId}::uuid,${JSON.stringify(old)}::jsonb,${JSON.stringify(next[0])}::jsonb,${input.reason})`;return next[0];});return NextResponse.json({data},{headers});}catch(e){return respondSubscriptionError(e);}
}
