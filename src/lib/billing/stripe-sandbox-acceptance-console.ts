// Detached local acceptance console. Never import from application routes or
// provision/deploy scripts. No live keys, general database URL or real tenant.
import {randomUUID} from "node:crypto";
import type {PrismaClient} from "@prisma/client";
import {z} from "zod";
import {paymentUuid} from "./hosted-payment-connection";
import {stripeFinancialWebhookPolicy} from "./stripe-sandbox-financial-webhook";
import {createStripeSandboxApplication} from "./stripe-sandbox-application";
import {createPostgresStripeSandboxAcceptanceStore,stripeSandboxFinancialAuthorization} from "./stripe-sandbox-acceptance-postgres";
import {MAX_SANDBOX_WEBHOOK_BYTES} from "./hosted-payment-webhook";
import {paymentActivation} from "./payment-intent-input";

export const acceptanceDatabase="trace_qms_stripe_acceptance_test";
export const acceptanceRole="trace_qms_stripe_acceptance";
export const acceptanceAttestation="ISOLATED_SYNTHETIC_STRIPE_TEST_ONLY";
const marker="Synthetic Stripe acceptance only", reason="Synthetic Stripe acceptance console";
const name=(account:string)=>"stripe-accept-"+account;
const email=(role:string,account:string)=>role+"-"+account+"@example.invalid";
const base={attestation:z.literal(acceptanceAttestation)};
const scoped={...base,customerAccountId:paymentUuid,userId:paymentUuid};
export const acceptanceCommand=z.discriminatedUnion("action",[
  z.object({...base,action:z.literal("prepare")}).strict(),
  z.object({...scoped,action:z.literal("inspect"),invoiceId:paymentUuid}).strict(),
  z.object({...scoped,action:z.literal("checkout"),invoiceId:paymentUuid,idempotencyKey:paymentUuid,revealCheckoutUrl:z.boolean().default(false)}).strict(),
  z.object({...scoped,action:z.literal("retryCheckout"),requestId:paymentUuid,revealCheckoutUrl:z.boolean().default(false)}).strict(),
  z.object({...scoped,action:z.literal("recoveryOpen"),requestId:paymentUuid}).strict(),
  z.object({...scoped,action:z.literal("recoveryLookup"),caseId:paymentUuid}).strict(),
  z.object({...scoped,action:z.literal("recoveryReview"),caseId:paymentUuid,lookupId:paymentUuid,decision:z.enum(["KEEP_HELD","RESUME_EXISTING"])}).strict(),
  z.object({...scoped,action:z.literal("authorizeObservation"),requestId:paymentUuid,collectorUserId:paymentUuid,issuanceId:paymentUuid}).strict(),
  z.object({...scoped,action:z.literal("observe"),requestId:paymentUuid,authorization:stripeSandboxFinancialAuthorization}).strict(),
  z.object({...base,action:z.literal("webhook"),signature:z.string().min(1).max(4096),rawBodyBase64:z.string().min(4).max(Math.ceil(MAX_SANDBOX_WEBHOOK_BYTES/3)*4)}).strict(),
]);
export type AcceptanceCommand=z.infer<typeof acceptanceCommand>;

// Local dedicated database only. No URL parameters (including alternate hosts,
// schemas or SSL overrides), no implicit default datasource.
export function localAcceptanceDatabaseUrl(value:unknown):string|null{
  if(typeof value!=="string"||value.length>2048||/[\u0000-\u0020\u007f]/.test(value))return null;
  try{
    const u=new URL(value);
    return u.protocol==="postgresql:"&&u.hostname==="127.0.0.1"&&!!u.port&&u.username===acceptanceRole&&!!u.password&&
      u.pathname==="/"+acceptanceDatabase&&!u.search&&!u.hash?value:null;
  }catch{return null;}
}
async function assertDatabase(db:PrismaClient){
  const [row]=await db.$queryRaw<{database:string;role:string;schema:string}[]>`SELECT current_database() AS "database",current_user AS "role",current_schema() AS "schema"`;
  if(row?.database!==acceptanceDatabase||row.role!==acceptanceRole||row.schema!=="public")throw new Error("Dedicated local acceptance database required");
}
async function assertSyntheticScope(db:PrismaClient,providerAccountId:string,customerAccountId:string,userId:string){
  const rows=await db.$queryRaw<{id:string}[]>`SELECT u."id" FROM "CustomerAccount" a
    JOIN "Organization" o ON o."id"=a."organizationId"
    JOIN "User" u ON u."organizationId"=o."id"
    JOIN "HostedSandboxEnrollment" e ON e."customerAccountId"=a."id"
    WHERE a."id"=${customerAccountId}::uuid AND u."id"=${userId}::uuid AND o."loginCode"=${name(customerAccountId)} AND o."legalName"=${marker}
    AND a."legalName"=${marker} AND u."status"='ACTIVE' AND u."email" IN (${email("owner",customerAccountId)},${email("issuer",customerAccountId)},${email("collector",customerAccountId)})
    AND e."provider"='stripe' AND e."providerAccountId"=${providerAccountId}`;
  if(rows.length!==1)throw new Error("Synthetic acceptance scope required");
}
async function prepare(db:PrismaClient,providerAccountId:string){
  const account=randomUUID(),subscription=randomUUID(),product=randomUUID(),plan=randomUUID(),version=randomUUID(),invoice=randomUUID(),identity=randomUUID();
  return db.$transaction(async tx=>{
    const org=await tx.organization.create({data:{loginCode:name(account),legalName:marker,displayName:marker}});
    await tx.$executeRaw`INSERT INTO "CustomerAccount" ("id","organizationId","accountCode","legalName","displayName","status","updatedAt") VALUES (${account}::uuid,${org.id}::uuid,${account},${marker},${marker},'ACTIVE',now())`;
    const createActor=async(roleName:string,extra:string[])=>{
      const user=await tx.user.create({data:{organizationId:org.id,email:email(roleName,account),firstName:"Synthetic",lastName:roleName,status:"ACTIVE"}});
      const role=await tx.role.create({data:{organizationId:org.id,name:"Acceptance "+roleName}});
      const keys=["billing.read","billing.payment.manage",...extra],permissions=await tx.permission.findMany({where:{key:{in:keys}}});
      if(permissions.length!==keys.length)throw new Error("Required migrated billing permissions missing");
      await tx.rolePermission.createMany({data:permissions.map(p=>({roleId:role.id,permissionId:p.id}))});
      await tx.$executeRaw`INSERT INTO "UserRole" ("organizationId","userId","roleId","scopeType") VALUES (${org.id}::uuid,${user.id}::uuid,${role.id}::uuid,'ORGANIZATION')`;
      return user.id;
    };
    const owner=await createActor("owner",["billing.sandbox.financial.review"]),
      issuer=await createActor("issuer",["billing.sandbox.financial.review","billing.sandbox.financial.authorize","billing.sandbox.recovery.review"]),
      collector=await createActor("collector",["billing.sandbox.financial.review"]);
    await tx.$executeRaw`INSERT INTO "Product" ("id","code","name") VALUES (${product}::uuid,${product},${marker})`;
    await tx.$executeRaw`INSERT INTO "Plan" ("id","productId","code","name") VALUES (${plan}::uuid,${product}::uuid,${plan},${marker})`;
    await tx.$executeRaw`INSERT INTO "PlanVersion" ("id","planId","version","status","billingCadence","currency","baseAmountCents","includedFullUsers") VALUES (${version}::uuid,${plan}::uuid,1,'ACTIVE','MONTHLY','USD',1200,10)`;
    await tx.$executeRaw`INSERT INTO "Subscription" ("id","customerAccountId","planVersionId","status","startsAt","endsAt") VALUES (${subscription}::uuid,${account}::uuid,${version}::uuid,'ACTIVE',now()-interval '90 days',now()+interval '180 days')`;
    await tx.$executeRaw`INSERT INTO "PlatformIdentity" ("id","sourceUserId","status","updatedAt") VALUES (${identity}::uuid,${owner}::uuid,'ACTIVE',now())`;
    await tx.$executeRaw`INSERT INTO "CommercialInvoice" ("id","subscriptionId","customerAccountId","periodStartsAt","periodEndsAt","currency","baseAmountCents","createdByIdentityId","reason") VALUES (${invoice}::uuid,${subscription}::uuid,${account}::uuid,now()-interval '30 days',now(),'USD',1200,${identity}::uuid,${reason})`;
    await tx.$executeRaw`UPDATE "CommercialInvoice" SET "status"='ISSUED',"issuedAt"=now(),"dueAt"=now()+interval '30 days' WHERE "id"=${invoice}::uuid`;
    await tx.$executeRaw`INSERT INTO "HostedSandboxEnrollment" ("provider","providerAccountId","customerAccountId") VALUES ('stripe',${providerAccountId},${account}::uuid)`;
    return {kind:"PREPARED",mode:"SANDBOX",customerAccountId:account,invoiceId:invoice,ownerUserId:owner,issuerUserId:issuer,collectorUserId:collector,idempotencyKey:randomUUID()} as const;
  });
}
type Dependencies={clock:()=>Date;fetch:(url:string,init:RequestInit)=>Promise<Response>;keys:Uint8Array;privateTerminal:boolean};
/** Single explicit command, no queue, retries, deployment or commercial posting. */
export async function runStripeSandboxAcceptance(db:PrismaClient,configuration:unknown,credentials:unknown,input:unknown,dependencies:Dependencies){
  const cmd=acceptanceCommand.safeParse(input),policy=stripeFinancialWebhookPolicy(configuration);
  if(!cmd.success||!policy||policy.maxAmountCents<1200||policy.maxAmountCents>99999999||policy.maxSessionSeconds<2100||paymentActivation.onlinePaymentsAvailable||paymentActivation.autopayAvailable)return {kind:"DENIED"} as const;
  try{
    await assertDatabase(db);
    const c=cmd.data;
    // Preparation is entirely local and does not require any Stripe credential.
    if(c.action==="prepare")return await prepare(db,policy.providerAccountId);
    if(c.action!=="webhook")await assertSyntheticScope(db,policy.providerAccountId,c.customerAccountId,c.userId);
    if(c.action==="inspect"||c.action==="checkout"){
      const [row]=await db.$queryRaw<{remainingCents:bigint;payments:bigint;credits:bigint;reservations:bigint;sessions:bigint}[]>`SELECT commercial_invoice_remaining(i."id") AS "remainingCents",
        (SELECT count(*) FROM "CommercialPayment" p WHERE p."invoiceId"=i."id") AS "payments",
        (SELECT count(*) FROM "CommercialInvoiceCredit" c WHERE c."invoiceId"=i."id") AS "credits",
        (SELECT count(*) FROM "HostedSandboxCheckoutReservation" r WHERE r."invoiceId"=i."id") AS "reservations",
        (SELECT count(*) FROM "HostedSandboxCheckoutSession" s JOIN "HostedSandboxCheckoutReservation" r ON r."id"=s."requestId" WHERE r."invoiceId"=i."id") AS "sessions"
        FROM "CommercialInvoice" i WHERE i."id"=${c.invoiceId}::uuid AND i."customerAccountId"=${c.customerAccountId}::uuid AND i."reason"=${reason}`;
      if(!row)return {kind:"DENIED"} as const;
      if(c.action==="inspect")return {kind:"INSPECTED",mode:"SANDBOX",remainingCents:row.remainingCents.toString(),payments:row.payments.toString(),credits:row.credits.toString(),reservations:row.reservations.toString(),sessions:row.sessions.toString(),commercialLedgerUnchanged:row.remainingCents===1200n&&row.payments===0n&&row.credits===0n} as const;
      if(row.remainingCents!==1200n||row.payments!==0n||row.credits!==0n)return {kind:"HELD"} as const;
    }
    if(c.action==="authorizeObservation"){
      await assertSyntheticScope(db,policy.providerAccountId,c.customerAccountId,c.collectorUserId);
      return await createPostgresStripeSandboxAcceptanceStore(db,policy,{customerAccountId:c.customerAccountId,userId:c.userId})
        .issue(c.requestId,c.collectorUserId,"SYNTHETIC_READ_ONLY_ACCEPTANCE",5,c.issuanceId);
    }
    const app=createStripeSandboxApplication(db,policy,credentials,dependencies);
    if(c.action==="webhook"){
      const body=Buffer.from(c.rawBodyBase64,"base64");
      if(!body.length||body.length>MAX_SANDBOX_WEBHOOK_BYTES||body.toString("base64")!==c.rawBodyBase64)return {kind:"INVALID"} as const;
      const result=await app.intake({rawHeaders:[["Stripe-Signature",c.signature]],body:(async function*(){yield body;})()});
      return result.kind==="RECORDED"?{kind:result.kind,rail:result.rail,decision:result.decision}:{kind:result.kind};
    }
    const scopedApp=app.forScope({customerAccountId:c.customerAccountId,userId:c.userId});
    if(c.action==="checkout"||c.action==="retryCheckout"){
      const r=c.action==="checkout"?await scopedApp.checkout({invoiceId:c.invoiceId,idempotencyKey:c.idempotencyKey}):await scopedApp.retryCheckout(c.requestId);
      // A checkout URL is a bearer link. Only reveal to a directly attached
      // private terminal on explicit operator request; never to pipeline logs.
      return r.kind==="READY"?{kind:r.kind,mode:"SANDBOX",requestId:r.requestId,expiresAt:r.expiresAt,replayed:r.replayed,
        ...(dependencies.privateTerminal&&c.revealCheckoutUrl?{checkoutUrl:r.checkoutUrl}:{checkoutUrlWithheld:true})}:{kind:r.kind};
    }
    if(c.action==="recoveryOpen"){
      const r=await scopedApp.recovery.open(c.requestId,reason);
      return r.kind==="OPENED"?{kind:r.kind,caseId:r.caseId}:{kind:r.kind};
    }
    if(c.action==="recoveryLookup"){
      const r=await scopedApp.recovery.reconcile(c.caseId);
      return r.kind==="RECORDED"||r.kind==="SUPERSEDED"?{kind:r.kind,lookupId:r.lookupId,status:r.status}:{kind:r.kind};
    }
    if(c.action==="recoveryReview")return {kind:await scopedApp.recovery.review(c.caseId,c.lookupId,c.decision,reason)};
    const r=await scopedApp.financial.reconcile(c.requestId,c.authorization);return {kind:r.kind,...("outcome" in r?{outcome:r.outcome}:{})};
  }catch{return {kind:"DENIED_OR_UNAVAILABLE"} as const;}
}
