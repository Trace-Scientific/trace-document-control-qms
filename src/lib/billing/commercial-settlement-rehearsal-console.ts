// Detached local-only commands. All mutations are isolated synthetic exercises;
// no payment-provider adapter, credentials, delivery sender or normal API.
import {randomUUID} from "node:crypto";
import type {PrismaClient} from "@prisma/client";
import {z} from "zod";
import {paymentUuid} from "./hosted-payment-connection";
import {paymentActivation} from "./payment-intent-input";
import {createCommercialSettlementOutboxRehearsal,rehearsalAttestation,rehearsalReason} from "./commercial-settlement-outbox-rehearsal";
import {createCommercialSettlementCorrectionRehearsal,correctionGrants,correctionScopeInput} from "./commercial-settlement-correction-rehearsal";

import {adjustmentCommand,runAccountingAdjustmentRehearsal} from "./commercial-accounting-adjustment-rehearsal";

export const commercialConsoleMode="ISOLATED_SYNTHETIC_COMMERCIAL_REHEARSAL_ONLY";
export const commercialConsoleDatabase="trace_qms_stripe_acceptance_test";
export const commercialConsoleRole="trace_qms_stripe_acceptance";
const reportGrant="platform.billing.settlement.rehearse.report";
const grantPrefix="platform.billing.settlement.rehearse.";
const grants={observer:grantPrefix+"observe",approver:grantPrefix+"approve",poster:grantPrefix+"post",notifier:grantPrefix+"notice",closer:grantPrefix+"closeout",correctionObserver:correctionGrants.observe,correctionReviewer:correctionGrants.review,correctionExecutor:correctionGrants.execute,reporter:reportGrant} as const;
const action=z.enum(["observe","approve","post","previewNotice","recordNotice","previewCloseout","recordCloseout","observeCorrection","previewCorrection","reviewCorrection","executeCorrection","report"]);
const scopedCommand=z.object({attestation:z.literal(commercialConsoleMode),action,scope:correctionScopeInput,input:z.unknown()}).strict();
const legacyCommand=z.union([z.object({attestation:z.literal(commercialConsoleMode),action:z.literal("prepare"),contacts:z.enum(["VALID_SYNTHETIC","NONE","HELD_INVALID"]).default("VALID_SYNTHETIC")}).strict(),scopedCommand]);
export const commercialConsoleCommand=z.union([legacyCommand,adjustmentCommand]);
const flags={mode:"ISOLATED_SYNTHETIC" as const,executionEnabled:false as const,deliveryEnabled:false as const};
export function commercialConsoleDatabaseUrl(value:unknown):string|null{
  if(typeof value!=="string"||value.length>2048||/[\u0000-\u0020\u007f]/.test(value))return null;
  try{const u=new URL(value);return u.protocol==="postgresql:"&&u.hostname==="127.0.0.1"&&!!u.port&&u.username===commercialConsoleRole&&!!u.password&&u.pathname==="/"+commercialConsoleDatabase&&!u.search&&!u.hash?value:null;}catch{return null;}
}
async function prepare(db:PrismaClient,contacts:"VALID_SYNTHETIC"|"NONE"|"HELD_INVALID"){
  const account=randomUUID(),subscription=randomUUID(),product=randomUUID(),plan=randomUUID(),version=randomUUID(),invoice=randomUUID();
  return db.$transaction(async tx=>{
    const [dbGuard]=await tx.$queryRaw<{ok:boolean}[]>`SELECT commercial_rehearsal_database() AS "ok"`;if(!dbGuard?.ok)throw Error("Not isolated");
    const org=await tx.organization.create({data:{loginCode:"settle-"+account,legalName:rehearsalReason,displayName:rehearsalReason}});
    await tx.$executeRaw`INSERT INTO "CustomerAccount" ("id","organizationId","accountCode","legalName","displayName","status","updatedAt") VALUES (${account}::uuid,${org.id}::uuid,${account},${rehearsalReason},${rehearsalReason},'ACTIVE',now())`;
    const actors={} as Record<keyof typeof grants,z.infer<typeof correctionScopeInput>>;
    for(const roleName of Object.keys(grants) as (keyof typeof grants)[]){
      const user=await tx.user.create({data:{organizationId:org.id,email:roleName.toLowerCase()+"-"+account+"@example.invalid",firstName:"Synthetic",lastName:roleName,status:"ACTIVE"}});
      const i=randomUUID(),m=randomUUID(),r=randomUUID();
      await tx.$executeRaw`INSERT INTO "PlatformIdentity" ("id","sourceUserId","status","updatedAt") VALUES (${i}::uuid,${user.id}::uuid,'ACTIVE',now())`;
      await tx.$executeRaw`INSERT INTO "PlatformMembership" ("id","identityId","status","updatedAt") VALUES (${m}::uuid,${i}::uuid,'ACTIVE',now())`;
      await tx.$executeRaw`INSERT INTO "PlatformRole" ("id","name","updatedAt") VALUES (${r}::uuid,${roleName+account},now())`;
      if(await tx.$executeRaw`INSERT INTO "PlatformRolePermission" ("roleId","permissionId") SELECT ${r}::uuid,"id" FROM "PlatformPermission" WHERE "key"=${grants[roleName]}`!==1)throw Error("Migrated grant missing");
      await tx.$executeRaw`INSERT INTO "PlatformMembershipRole" ("membershipId","roleId") VALUES (${m}::uuid,${r}::uuid)`;
      actors[roleName]={customerAccountId:account,invoiceId:invoice,identityId:i,membershipId:m,attestation:rehearsalAttestation};
    }
    await tx.$executeRaw`INSERT INTO "Product" ("id","code","name") VALUES (${product}::uuid,${product},${rehearsalReason})`;
    await tx.$executeRaw`INSERT INTO "Plan" ("id","productId","code","name") VALUES (${plan}::uuid,${product}::uuid,${plan},${rehearsalReason})`;
    await tx.$executeRaw`INSERT INTO "PlanVersion" ("id","planId","version","status","billingCadence","currency","baseAmountCents","includedFullUsers") VALUES (${version}::uuid,${plan}::uuid,1,'ACTIVE','MONTHLY','USD',1200,10)`;
    await tx.$executeRaw`INSERT INTO "Subscription" ("id","customerAccountId","planVersionId","status","startsAt","endsAt") VALUES (${subscription}::uuid,${account}::uuid,${version}::uuid,'ACTIVE',now()-interval '90 days',now()+interval '180 days')`;
    await tx.$executeRaw`INSERT INTO "CommercialInvoice" ("id","subscriptionId","customerAccountId","periodStartsAt","periodEndsAt","currency","baseAmountCents","createdByIdentityId","reason") VALUES (${invoice}::uuid,${subscription}::uuid,${account}::uuid,now()-interval '30 days',now(),'USD',1200,${actors.observer.identityId}::uuid,${rehearsalReason})`;
    await tx.$executeRaw`UPDATE "CommercialInvoice" SET "status"='ISSUED',"issuedAt"=now(),"dueAt"=now()+interval '30 days' WHERE "id"=${invoice}::uuid`;
    if(contacts!=="NONE"){
      const email=contacts==="VALID_SYNTHETIC"?"fixture@example.invalid":"fixture@held.invalid";
      await tx.$executeRaw`INSERT INTO "ClientBillingContacts" ("customerAccountId","contacts","version") VALUES (${account}::uuid,${JSON.stringify([{name:"Synthetic",email,phone:null,purpose:"PRIMARY"}])}::jsonb,1)`;
    }
    const [now]=await tx.$queryRaw<{receivedAt:Date}[]>`SELECT clock_timestamp() AS "receivedAt"`;
    return {kind:"PREPARED" as const,...flags,customerAccountId:account,invoiceId:invoice,actors,capture:{eventId:randomUUID(),paymentKey:randomUUID(),amountCents:1200,currency:"USD" as const,receivedAt:now.receivedAt.toISOString()}};
  },{maxWait:5000,timeout:20000});
}
const reportInput=z.object({evidenceId:paymentUuid}).strict();
async function report(db:PrismaClient,scope:z.infer<typeof correctionScopeInput>,input:unknown){
  const parsed=reportInput.safeParse(input);if(!parsed.success)return {kind:"INVALID" as const};const id=parsed.data.evidenceId;
  return db.$transaction(async tx=>{
    const [guard]=await tx.$queryRaw<{ok:boolean}[]>`SELECT commercial_rehearsal_database() AND commercial_rehearsal_invoice(${scope.invoiceId}::uuid,${scope.customerAccountId}::uuid) AND commercial_rehearsal_actor(${scope.customerAccountId}::uuid,${scope.identityId}::uuid,${scope.membershipId}::uuid,${reportGrant}) AS "ok"`;
    if(!guard?.ok)return {kind:"DENIED" as const};
    const [ledger]=await tx.$queryRaw<{amountCents:number;remainingCents:bigint;paymentCount:bigint;reversalCount:bigint;creditCount:bigint;recorded:boolean}[]>`SELECT i."baseAmountCents" AS "amountCents",commercial_invoice_remaining(i."id") AS "remainingCents",
      (SELECT count(*) FROM "CommercialPayment" p WHERE p."invoiceId"=i."id") AS "paymentCount", (SELECT count(*) FROM "CommercialPayment" p JOIN "CommercialPaymentReversal" r ON r."paymentId"=p."id" WHERE p."invoiceId"=i."id") AS "reversalCount", (SELECT count(*) FROM "CommercialInvoiceCredit" c WHERE c."invoiceId"=i."id") AS "creditCount",
      EXISTS(SELECT 1 FROM "CommercialSettlementRehearsalEvidence" e WHERE e."id"=${id}::uuid AND e."invoiceId"=i."id" AND e."customerAccountId"=i."customerAccountId") AS "recorded"
      FROM "CommercialInvoice" i WHERE i."id"=${scope.invoiceId}::uuid AND i."customerAccountId"=${scope.customerAccountId}::uuid`;
    if(!ledger?.recorded)return {kind:"HELD" as const};
    const [closeout]=await tx.$queryRaw<{revision:string;state:string;noticeOutcome:string|null;noticeDisposition:string;accountingConflict:boolean;reviewed:boolean}[]>`SELECT s."revision",s."state",s."noticeOutcome",s."noticeDisposition",s."accountingConflict",EXISTS(SELECT 1 FROM "CommercialSettlementRehearsalCloseout" r WHERE r."evidenceId"=${id}::uuid AND r."revision"=s."revision") AS "reviewed" FROM commercial_rehearsal_closeout_snapshot(${id}::uuid,${scope.customerAccountId}::uuid,${scope.invoiceId}::uuid) s`;
    const [correction]=await tx.$queryRaw<{revision:string;state:string;eventCount:number;effectCount:number;paymentReversed:boolean;reviewed:boolean}[]>`SELECT s."revision",s."state",s."eventCount",s."effectCount",s."paymentReversed",EXISTS(SELECT 1 FROM "CommercialSettlementRehearsalCorrectionReview" r WHERE r."evidenceId"=${id}::uuid AND r."revision"=s."revision") AS "reviewed" FROM commercial_rehearsal_correction_snapshot(${id}::uuid,${scope.customerAccountId}::uuid,${scope.invoiceId}::uuid) s`;
    const reportId=randomUUID();
    await tx.$executeRaw`INSERT INTO "PlatformAuditEvent" ("id","actorIdentityId","actorMembershipId","action","entityType","entityId","reason","metadata") VALUES (${reportId}::uuid,${scope.identityId}::uuid,${scope.membershipId}::uuid,'invoice.payment.synthetic-reconciliation.reported','CommercialSettlementRehearsalEvidence',${id}::uuid,${rehearsalReason},${JSON.stringify({...flags,closeoutRevision:closeout?.revision??null,correctionRevision:correction?.revision??null})}::jsonb)`;
    return {kind:"REPORTED" as const,...flags,reportId,evidenceId:id,currency:"USD",invoiceAmountCents:ledger.amountCents,remainingCents:ledger.remainingCents.toString(),paymentCount:ledger.paymentCount.toString(),reversalCount:ledger.reversalCount.toString(),creditCount:ledger.creditCount.toString(),closeout:closeout??null,correction:correction??null};
  },{maxWait:5000,timeout:20000});
}
export async function runCommercialRehearsalConsole(db:PrismaClient,input:unknown){
  const adjustment=adjustmentCommand.safeParse(input);
  if(adjustment.success)return runAccountingAdjustmentRehearsal(db,adjustment.data);
  const command=legacyCommand.safeParse(input);
  if(!command.success||paymentActivation.onlinePaymentsAvailable||paymentActivation.autopayAvailable)return {kind:"DENIED"} as const;
  try{
    const [guard]=await db.$queryRaw<{ok:boolean}[]>`SELECT commercial_rehearsal_database() AS "ok"`;
    if(!guard?.ok)return {kind:"DENIED"} as const;
    const c=command.data;
    if(c.action==="prepare")return await prepare(db,c.contacts);
    const settlement=createCommercialSettlementOutboxRehearsal(db),correction=createCommercialSettlementCorrectionRehearsal(db);
    if(c.action==="observeCorrection")return await correction.observe(c.scope,c.input);
    if(c.action==="previewCorrection")return await correction.preview(c.scope,c.input);
    if(c.action==="reviewCorrection")return await correction.review(c.scope,c.input);
    if(c.action==="executeCorrection")return await correction.execute(c.scope,c.input);
    if(c.action==="report")return await report(db,c.scope,c.input);
    return await settlement[c.action](c.scope,c.input);
  }catch{return {kind:"DENIED_OR_UNAVAILABLE"} as const;}
}
