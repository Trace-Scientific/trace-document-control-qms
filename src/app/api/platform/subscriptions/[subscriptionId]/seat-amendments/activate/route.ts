import {NextRequest,NextResponse} from "next/server";
import {z} from "zod";
import {db} from "@/lib/db";
import {authenticatePlatformRequest} from "@/lib/platform/authenticated-request";
import {requirePlatformAuthorization} from "@/lib/platform/authorization";
import {respondSubscriptionError} from "@/lib/platform/subscription-api";
import {SubscriptionConflictError,SubscriptionNotFoundError} from "@/lib/platform/subscriptions";
import {billingSchedule} from "@/lib/platform/billing-schedule";
const headers={"Cache-Control":"private, no-store"};
const schema=z.object({amendmentId:z.string().uuid()}).strict();
type Row={expectedLockVersion:number;lockVersion:number;status:string;decision:string;effectiveAt:Date;startsAt:Date;endsAt:Date|null;currentAllowance:number;requestedAllowance:number;currentRecurringCents:number;revisedRecurringCents:number;allowance:number|null;amount:number|null;currency:string;cadence:string;actualCurrency:string|null;actualCadence:string|null;activated:boolean};
export async function POST(request:NextRequest,{params}:{params:Promise<{subscriptionId:string}>}){
 try{
 const context=await authenticatePlatformRequest(request);
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(request.headers.get("origin")!==request.nextUrl.origin)return NextResponse.json({error:"Invalid origin"},{status:403,headers});
 const id=z.string().uuid().parse((await params).subscriptionId);
 const {amendmentId}=schema.parse(await request.json());
 const data=await db.$transaction(async tx=>{
 const rows=await tx.$queryRaw<Row[]>`
 SELECT a."expectedLockVersion",s."lockVersion",s."status"::text AS status,d."decision",a."effectiveAt",s."startsAt",s."endsAt",a."currentAllowance",a."requestedAllowance",a."currentRecurringCents",a."revisedRecurringCents",a."currency",a."cadence",
 COALESCE(s."contractIncludedFullUsers",pv."includedFullUsers") AS allowance,COALESCE(s."contractBaseAmountCents",pv."baseAmountCents") AS amount,
 COALESCE(s."contractCurrency",pv."currency") AS "actualCurrency",COALESCE(s."contractBillingCadence",pv."billingCadence")::text AS "actualCadence",
 EXISTS(SELECT 1 FROM "SubscriptionSeatAmendmentActivation" x WHERE x."amendmentId"=a."id") AS activated
 FROM "SubscriptionSeatAmendment" a JOIN "SubscriptionSeatAmendmentDecision" d ON d."amendmentId"=a."id"
 JOIN "Subscription" s ON s."id"=a."subscriptionId" JOIN "PlanVersion" pv ON pv."id"=s."planVersionId"
 WHERE a."id"=${amendmentId}::uuid AND s."id"=${id}::uuid FOR UPDATE OF s`;
 const old=rows[0];if(!old)throw new SubscriptionNotFoundError();
 if(old.activated)return {amendmentId,status:"ALREADY_ACTIVATED"};
 const now=new Date();
 if(old.decision!=="APPROVED"||old.status!=="ACTIVE"||old.expectedLockVersion!==old.lockVersion||old.effectiveAt>now||old.startsAt>now||(old.endsAt&&old.endsAt<=now)||old.allowance!==old.currentAllowance||old.amount!==old.currentRecurringCents||old.actualCurrency!==old.currency||old.actualCadence!==old.cadence)throw new SubscriptionConflictError();
 const schedule=billingSchedule({startsAt:old.startsAt.toISOString(),endsAt:old.endsAt?.toISOString()??null,cadence:old.cadence,currency:old.currency,baseAmountCents:old.currentRecurringCents});
 if(!schedule.periods.some(p=>p.startsAt===old.effectiveAt.toISOString()&&p.baseAmountCents!==null))throw new SubscriptionConflictError("Select a complete billing period boundary");
 const conflicts=await tx.$queryRaw<Array<{id:string}>>`SELECT "id" FROM "CommercialInvoice" WHERE "subscriptionId"=${id}::uuid AND "periodEndsAt">${old.effectiveAt} AND "status"<>'VOID' LIMIT 1`;
 if(conflicts.length)throw new SubscriptionConflictError("Affected invoice already exists; reconcile before activation");
 await tx.$executeRaw`UPDATE "Subscription" SET "contractIncludedFullUsers"=${old.requestedAllowance},"contractBaseAmountCents"=${old.revisedRecurringCents},"lockVersion"="lockVersion"+1,"updatedAt"=now() WHERE "id"=${id}::uuid`;
 await tx.$executeRaw`INSERT INTO "SubscriptionSeatAmendmentActivation" ("amendmentId","actorIdentityId","previousLockVersion","nextLockVersion") VALUES (${amendmentId}::uuid,${context.platformIdentityId}::uuid,${old.lockVersion},${old.lockVersion+1})`;
 return {amendmentId,status:"ACTIVATED",includedFullUsers:old.requestedAllowance,baseAmountCents:old.revisedRecurringCents};
 });
 return NextResponse.json({data},{headers});
 }catch(e){return respondSubscriptionError(e);}
}
