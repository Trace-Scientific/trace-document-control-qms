import {NextRequest,NextResponse} from "next/server";
import {z} from "zod";
import {db} from "@/lib/db";
import {authenticatePlatformRequest} from "@/lib/platform/authenticated-request";
import {requirePlatformAuthorization} from "@/lib/platform/authorization";
import {respondSubscriptionError} from "@/lib/platform/subscription-api";
import {SubscriptionConflictError,SubscriptionNotFoundError} from "@/lib/platform/subscriptions";
import {quoteSeatAmendment} from "@/lib/billing/seat-amendment";
const headers={"Cache-Control":"private, no-store"};
const reason=z.string().trim().min(1).max(1000);
const schema=z.object({requestedAllowance:z.number().int().positive().max(2147483647),rateCents:z.number().int().min(0).max(2147483647),effectiveAt:z.string().datetime({offset:true}),expectedLockVersion:z.number().int().nonnegative(),reason}).strict();
const decisionSchema=z.object({amendmentId:z.string().uuid(),decision:z.enum(["APPROVED","REJECTED"]),reason}).strict();
type Params={params:Promise<{subscriptionId:string}>};
export async function GET(request:NextRequest,{params}:Params){
 try{
 const context=await authenticatePlatformRequest(request);
 requirePlatformAuthorization(context,{permission:"platform.subscription.read"});
 const id=z.string().uuid().parse((await params).subscriptionId);
 const data=await db.$queryRaw`SELECT a.*,d."decision",d."actorIdentityId" AS "decidedByIdentityId",d."createdAt" AS "decidedAt",x."createdAt" AS "activatedAt",c."createdAt" AS "cancelledAt",c."actorIdentityId" AS "cancelledByIdentityId",c."reason" AS "cancellationReason" FROM "SubscriptionSeatAmendment" a LEFT JOIN "SubscriptionSeatAmendmentDecision" d ON d."amendmentId"=a."id" LEFT JOIN "SubscriptionSeatAmendmentActivation" x ON x."amendmentId"=a."id" LEFT JOIN "SubscriptionSeatAmendmentCancellation" c ON c."amendmentId"=a."id" WHERE a."subscriptionId"=${id}::uuid ORDER BY a."createdAt" DESC LIMIT 100`;
 return NextResponse.json({data},{headers});
 }catch(e){return respondSubscriptionError(e);}
}
export async function POST(request:NextRequest,{params}:Params){
 try{
 const context=await authenticatePlatformRequest(request);
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(request.headers.get("origin")!==request.nextUrl.origin)return NextResponse.json({error:"Invalid origin"},{status:403,headers});
 const id=z.string().uuid().parse((await params).subscriptionId);
 const input=schema.parse(await request.json());
 const effectiveAt=new Date(input.effectiveAt);
 const data=await db.$transaction(async tx=>{
 const rows=await tx.$queryRaw<Array<{allowance:number|null;amount:number|null;currency:string|null;cadence:string|null;lockVersion:number;status:string;startsAt:Date;endsAt:Date|null}>>`
 SELECT COALESCE(s."contractIncludedFullUsers",pv."includedFullUsers") AS allowance,COALESCE(s."contractBaseAmountCents",pv."baseAmountCents") AS amount,COALESCE(s."contractCurrency",pv."currency") AS currency,COALESCE(s."contractBillingCadence",pv."billingCadence")::text AS cadence,s."lockVersion",s."status"::text AS status,s."startsAt",s."endsAt" FROM "Subscription" s JOIN "PlanVersion" pv ON pv."id"=s."planVersionId" WHERE s."id"=${id}::uuid FOR UPDATE OF s`;
 const old=rows[0];if(!old)throw new SubscriptionNotFoundError();
 if(old.status!=="ACTIVE"||old.lockVersion!==input.expectedLockVersion||old.allowance===null||old.amount===null||!old.currency||(old.cadence!=="MONTHLY"&&old.cadence!=="ANNUAL")||effectiveAt<new Date()||effectiveAt<old.startsAt||(old.endsAt&&effectiveAt>=old.endsAt)||input.requestedAllowance<=old.allowance)throw new SubscriptionConflictError();
 const quote=quoteSeatAmendment({currentAllowance:old.allowance,requestedAllowance:input.requestedAllowance,additionalUserRateCents:input.rateCents,currency:old.currency,cadence:old.cadence,currentRecurringCents:old.amount});
 const result=await tx.$queryRaw<Array<{id:string}>>`INSERT INTO "SubscriptionSeatAmendment" ("subscriptionId","createdByIdentityId","expectedLockVersion","currentAllowance","requestedAllowance","rateCents","currentRecurringCents","revisedRecurringCents","currency","cadence","effectiveAt","reason") VALUES (${id}::uuid,${context.platformIdentityId}::uuid,${old.lockVersion},${old.allowance},${input.requestedAllowance},${input.rateCents},${old.amount},${quote.revisedRecurringCents},${old.currency},${old.cadence},${effectiveAt},${input.reason}) RETURNING "id"`;
 return result[0];
 });
 return NextResponse.json({data},{status:201,headers});
 }catch(e){return respondSubscriptionError(e);}
}
export async function PATCH(request:NextRequest,{params}:Params){
 try{
 const context=await authenticatePlatformRequest(request);
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(request.headers.get("origin")!==request.nextUrl.origin)return NextResponse.json({error:"Invalid origin"},{status:403,headers});
 const id=z.string().uuid().parse((await params).subscriptionId);
 const input=decisionSchema.parse(await request.json());
 const data=await db.$transaction(async tx=>{
 const rows=await tx.$queryRaw<Array<{creator:string;expectedLockVersion:number;lockVersion:number;status:string;effectiveAt:Date}>>`SELECT a."createdByIdentityId" AS creator,a."expectedLockVersion",s."lockVersion",s."status"::text AS status,a."effectiveAt" FROM "SubscriptionSeatAmendment" a JOIN "Subscription" s ON s."id"=a."subscriptionId" WHERE a."id"=${input.amendmentId}::uuid AND s."id"=${id}::uuid FOR UPDATE OF s`;
 const old=rows[0];if(!old)throw new SubscriptionNotFoundError();
 if(old.creator===context.platformIdentityId||(input.decision==="APPROVED"&&(old.status!=="ACTIVE"||old.expectedLockVersion!==old.lockVersion||old.effectiveAt<=new Date())))throw new SubscriptionConflictError();
 if (input.decision === "APPROVED") {
   const [outstanding] = await tx.$queryRaw<Array<{ id: string }>>`
     SELECT a."id"
     FROM "SubscriptionSeatAmendment" a
     JOIN "SubscriptionSeatAmendmentDecision" d ON d."amendmentId" = a."id"
     WHERE a."subscriptionId" = ${id}::uuid AND d."decision" = 'APPROVED'
       AND NOT EXISTS (SELECT 1 FROM "SubscriptionSeatAmendmentActivation" x WHERE x."amendmentId" = a."id")
       AND NOT EXISTS (SELECT 1 FROM "SubscriptionSeatAmendmentCancellation" c WHERE c."amendmentId" = a."id")
     LIMIT 1
   `;
   if (outstanding) throw new SubscriptionConflictError("Activate or cancel the outstanding approved amendment before approving another");
 }
 const result=await tx.$queryRaw<Array<{amendmentId:string;decision:string}>>`INSERT INTO "SubscriptionSeatAmendmentDecision" ("amendmentId","creatorIdentityId","actorIdentityId","decision","reason") VALUES (${input.amendmentId}::uuid,${old.creator}::uuid,${context.platformIdentityId}::uuid,${input.decision},${input.reason}) ON CONFLICT ("amendmentId") DO NOTHING RETURNING "amendmentId","decision"`;
 if(!result[0])throw new SubscriptionConflictError();return result[0];
 });
 return NextResponse.json({data},{headers});
 }catch(e){return respondSubscriptionError(e);}
}
