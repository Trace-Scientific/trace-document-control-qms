// Detached production-shaped transaction exercise. The database itself refuses
// every synthetic posting outside the disposable fixture DB. This module has
// no route, provider transport, recipient resolver, sender, or activation flag.
import {randomUUID} from "node:crypto";
import type {Prisma,PrismaClient} from "@prisma/client";
import {z} from "zod";
import {isoInstant,paymentUuid} from "./hosted-payment-connection";
import {paymentActivation} from "./payment-intent-input";

export const rehearsalAttestation="ISOLATED_SYNTHETIC_LEDGER_AND_NOTICE_ONLY";
export const rehearsalReason="Synthetic commercial settlement rehearsal";
const referencePrefix="synthetic-online-settlement:";
const grants={observe:"platform.billing.settlement.rehearse.observe",approve:"platform.billing.settlement.rehearse.approve",post:"platform.billing.settlement.rehearse.post",notice:"platform.billing.settlement.rehearse.notice",closeout:"platform.billing.settlement.rehearse.closeout"} as const;
const scopeInput=z.object({customerAccountId:paymentUuid,invoiceId:paymentUuid,identityId:paymentUuid,membershipId:paymentUuid,attestation:z.literal(rehearsalAttestation)}).strict();
const captureInput=z.object({eventId:paymentUuid,paymentKey:paymentUuid,amountCents:z.number().int().positive().max(2147483647),currency:z.literal("USD"),receivedAt:isoInstant}).strict();
const idInput=z.object({evidenceId:paymentUuid}).strict();
const outcomeInput=idInput.extend({expectedDisposition:z.enum(["READY_NOT_SENT","HELD_CONTACT_CHANGED","HELD_PAYMENT_REVERSED","HELD_CORRECTION_EVIDENCE","SUPPRESSED"]),outcome:z.enum(["SIMULATED_ACCEPTED","SIMULATED_FAILED","SIMULATED_UNKNOWN","HELD_CONTACT_CHANGED","HELD_PAYMENT_REVERSED","HELD_CORRECTION_EVIDENCE","SUPPRESSED"])}).strict();
const closeoutInput=idInput.extend({revision:z.string().regex(/^[a-f0-9]{64}$/),decision:z.enum(["REVIEWED_SIMULATED_ACCEPTANCE_ONLY","ACKNOWLEDGED_EXCEPTION_NO_RETRY"])}).strict();
type CloseoutDecision=z.infer<typeof closeoutInput>["decision"];
type CloseoutSnapshot={revision:string;state:string;remainingCents:bigint;noticeOutcome:string|null;noticeDisposition:string;accountingConflict:boolean;paymentReversed:boolean};
type CloseoutReview={id:string;revision:string;reviewedState:string;decision:CloseoutDecision;reviewerIdentityId:string;reviewerMembershipId:string;createdAt:Date};
type Tx=Prisma.TransactionClient;
type Scope=z.infer<typeof scopeInput>;
type Evidence={id:string;paymentKey:string;invoiceId:string;customerAccountId:string;amountCents:number;currency:string;receivedAt:Date;observerIdentityId:string;observerMembershipId:string};
type Approval={reviewerIdentityId:string;reviewerMembershipId:string};
type Posting={paymentId:string;posterIdentityId:string;posterMembershipId:string;reversed:boolean};
type Notice={contactVersion:number;initialState:string;recipientCount:number;outcome:string|null};
const denied={kind:"DENIED" as const};
async function lockedScope(tx:Tx,s:Scope,key:string){
  const [guard]=await tx.$queryRaw<{ok:boolean}[]>`SELECT commercial_rehearsal_database() AND commercial_rehearsal_invoice(${s.invoiceId}::uuid,${s.customerAccountId}::uuid)
    AND commercial_rehearsal_actor(${s.customerAccountId}::uuid,${s.identityId}::uuid,${s.membershipId}::uuid,${key}) AS "ok"`;
  return guard?.ok===true;
}
async function actor(tx:Tx,s:Scope,identity:string,membership:string,key:string){
  const [row]=await tx.$queryRaw<{ok:boolean}[]>`SELECT commercial_rehearsal_actor(${s.customerAccountId}::uuid,${identity}::uuid,${membership}::uuid,${key}) AS "ok"`;
  return row?.ok===true;
}
async function evidence(tx:Tx,s:Scope,id:string){
  const [row]=await tx.$queryRaw<Evidence[]>`SELECT * FROM "CommercialSettlementRehearsalEvidence" WHERE "id"=${id}::uuid AND "invoiceId"=${s.invoiceId}::uuid AND "customerAccountId"=${s.customerAccountId}::uuid`;
  return row;
}
async function approval(tx:Tx,id:string){
  const [row]=await tx.$queryRaw<Approval[]>`SELECT "reviewerIdentityId","reviewerMembershipId" FROM "CommercialSettlementRehearsalApproval" WHERE "evidenceId"=${id}::uuid`;return row;
}
async function posting(tx:Tx,id:string){
  const [row]=await tx.$queryRaw<Posting[]>`SELECT p."paymentId",p."posterIdentityId",p."posterMembershipId",
    EXISTS(SELECT 1 FROM "CommercialPaymentReversal" r WHERE r."paymentId"=p."paymentId") AS "reversed"
    FROM "CommercialSettlementRehearsalPosting" p WHERE p."evidenceId"=${id}::uuid`;return row;
}
async function notice(tx:Tx,id:string){
  const [row]=await tx.$queryRaw<Notice[]>`SELECT n."contactVersion",n."initialState",cardinality(n."recipientHashes") AS "recipientCount",o."outcome"
    FROM "CommercialSettlementRehearsalNotice" n LEFT JOIN "CommercialSettlementRehearsalNoticeOutcome" o ON o."evidenceId"=n."evidenceId" WHERE n."evidenceId"=${id}::uuid`;return row;
}
async function currentInvoice(tx:Tx,s:Scope,amount:number){
  const [row]=await tx.$queryRaw<{ok:boolean}[]>`SELECT commercial_invoice_remaining(${s.invoiceId}::uuid)=${amount}::bigint AND commercial_invoice_void_disposition(${s.invoiceId}::uuid)='AVAILABLE' AS "ok"`;
  return row?.ok===true;
}
async function audit(tx:Tx,s:Scope,action:string,entityType:string,entityId:string,metadata:object){
  await tx.$executeRaw`INSERT INTO "PlatformAuditEvent" ("id","actorIdentityId","actorMembershipId","action","entityType","entityId","reason","metadata")
    VALUES (gen_random_uuid(),${s.identityId}::uuid,${s.membershipId}::uuid,${action},${entityType},${entityId}::uuid,${rehearsalReason},${JSON.stringify({mode:"ISOLATED_SYNTHETIC",invoiceId:s.invoiceId,...metadata})}::jsonb)`;
}
async function disposition(tx:Tx,id:string){
  const [row]=await tx.$queryRaw<{value:string}[]>`SELECT commercial_rehearsal_notice_disposition(${id}::uuid) AS "value"`;
  return row?.value??"DENIED";
}

async function closeoutSnapshot(tx:Tx,s:Scope,id:string){
  const [row]=await tx.$queryRaw<CloseoutSnapshot[]>`SELECT * FROM commercial_rehearsal_closeout_snapshot(${id}::uuid,${s.customerAccountId}::uuid,${s.invoiceId}::uuid)`;
  return row;
}
async function independentCloseout(tx:Tx,s:Scope,id:string){
  const [row]=await tx.$queryRaw<{ok:boolean}[]>`SELECT ${s.identityId}::uuid NOT IN (e."observerIdentityId",a."reviewerIdentityId",p."posterIdentityId",o."actorIdentityId") AS "ok"
    FROM "CommercialSettlementRehearsalEvidence" e JOIN "CommercialSettlementRehearsalApproval" a ON a."evidenceId"=e."id"
    JOIN "CommercialSettlementRehearsalPosting" p ON p."evidenceId"=e."id"
    JOIN "CommercialSettlementRehearsalNoticeOutcome" o ON o."evidenceId"=e."id"
    WHERE e."id"=${id}::uuid AND e."customerAccountId"=${s.customerAccountId}::uuid AND e."invoiceId"=${s.invoiceId}::uuid`;
  return row?.ok===true;
}
function closeoutDecision(s:CloseoutSnapshot):CloseoutDecision|null{
  if(!s.noticeOutcome)return null;
  if(s.state==="REVIEWABLE_SIMULATED_ACCEPTANCE")return "REVIEWED_SIMULATED_ACCEPTANCE_ONLY";
  if(["REVIEWABLE_NOTICE_EXCEPTION","HELD_LEDGER_CHANGED","HELD_ACCOUNTING_CONFLICT","HELD_AUDIT_MISMATCH","HELD_CONTACT_CHANGED","HELD_CORRECTION_EVIDENCE"].includes(s.state))return "ACKNOWLEDGED_EXCEPTION_NO_RETRY";
  return null;
}
async function closeoutHistory(tx:Tx,id:string){
  return tx.$queryRaw<CloseoutReview[]>`SELECT * FROM "CommercialSettlementRehearsalCloseout" WHERE "evidenceId"=${id}::uuid ORDER BY "createdAt" DESC,"id" DESC LIMIT 10`;
}
function publicReview(r:CloseoutReview){
  return {id:r.id,revision:r.revision,reviewedState:r.reviewedState,decision:r.decision,reviewerIdentityId:r.reviewerIdentityId,createdAt:r.createdAt.toISOString()};
}

export function createCommercialSettlementOutboxRehearsal(db:PrismaClient){
  async function run<T>(rawScope:unknown,key:string,fn:(tx:Tx,s:Scope)=>Promise<T>){
    const s=scopeInput.safeParse(rawScope);
    if(!s.success||paymentActivation.onlinePaymentsAvailable||paymentActivation.autopayAvailable)return denied;
    try{return await db.$transaction(async tx=>{
      if(!await lockedScope(tx,s.data,key))return denied;
      return fn(tx,s.data);
    },{maxWait:5000,timeout:20000});}catch{return {kind:"HELD_OR_UNAVAILABLE" as const};}
  }
  return {
    async observe(rawScope:unknown,input:unknown){
      const c=captureInput.safeParse(input);if(!c.success)return {kind:"INVALID" as const};
      return run(rawScope,grants.observe,async(tx,s)=>{
        const v=c.data,prior=await evidence(tx,s,v.eventId);
        if(prior)return prior.paymentKey===v.paymentKey&&prior.amountCents===v.amountCents&&prior.currency===v.currency&&prior.receivedAt.toISOString()===v.receivedAt&&prior.observerIdentityId===s.identityId&&prior.observerMembershipId===s.membershipId?
          {kind:"RECORDED" as const,evidenceId:prior.id,replayed:true}:{kind:"CONFLICT" as const};
        if(!await currentInvoice(tx,s,v.amountCents))return {kind:"HELD" as const};
        const [row]=await tx.$queryRaw<{id:string}[]>`INSERT INTO "CommercialSettlementRehearsalEvidence" ("id","paymentKey","invoiceId","customerAccountId","amountCents","currency","receivedAt","observerIdentityId","observerMembershipId")
          VALUES (${v.eventId}::uuid,${v.paymentKey}::uuid,${s.invoiceId}::uuid,${s.customerAccountId}::uuid,${v.amountCents},${v.currency},${new Date(v.receivedAt)},${s.identityId}::uuid,${s.membershipId}::uuid)
          ON CONFLICT DO NOTHING RETURNING "id"`;
        if(!row)return {kind:"CONFLICT" as const};
        await audit(tx,s,"invoice.payment.synthetic-evidence.recorded","CommercialSettlementRehearsalEvidence",row.id,{amountCents:v.amountCents,currency:v.currency});
        return {kind:"RECORDED" as const,evidenceId:row.id,replayed:false};
      });
    },
    async approve(rawScope:unknown,input:unknown){
      const c=idInput.safeParse(input);if(!c.success)return {kind:"INVALID" as const};
      return run(rawScope,grants.approve,async(tx,s)=>{
        const e=await evidence(tx,s,c.data.evidenceId);
        if(!e||s.identityId===e.observerIdentityId||!await actor(tx,s,e.observerIdentityId,e.observerMembershipId,grants.observe))return denied;
        const a=await approval(tx,e.id);
        if(a)return a.reviewerIdentityId===s.identityId&&a.reviewerMembershipId===s.membershipId?{kind:"APPROVED" as const,replayed:true}:{kind:"CONFLICT" as const};
        if(!await currentInvoice(tx,s,e.amountCents))return {kind:"HELD" as const};
        await tx.$executeRaw`INSERT INTO "CommercialSettlementRehearsalApproval" ("evidenceId","reviewerIdentityId","reviewerMembershipId") VALUES (${e.id}::uuid,${s.identityId}::uuid,${s.membershipId}::uuid)`;
        await audit(tx,s,"invoice.payment.synthetic-evidence.approved","CommercialSettlementRehearsalEvidence",e.id,{});
        return {kind:"APPROVED" as const,replayed:false};
      });
    },
    async post(rawScope:unknown,input:unknown){
      const c=idInput.safeParse(input);if(!c.success)return {kind:"INVALID" as const};
      return run(rawScope,grants.post,async(tx,s)=>{
        const e=await evidence(tx,s,c.data.evidenceId);if(!e)return denied;
        const a=await approval(tx,e.id);
        if(!a||[a.reviewerIdentityId,e.observerIdentityId].includes(s.identityId)
          ||!await actor(tx,s,e.observerIdentityId,e.observerMembershipId,grants.observe)
          ||!await actor(tx,s,a.reviewerIdentityId,a.reviewerMembershipId,grants.approve))return denied;
        const prior=await posting(tx,e.id);
        if(prior){
          if(prior.reversed)return {kind:"HELD" as const};
          return prior.posterIdentityId===s.identityId&&prior.posterMembershipId===s.membershipId?
            {kind:"POSTED" as const,paymentId:prior.paymentId,replayed:true,notice:await notice(tx,e.id)}:{kind:"CONFLICT" as const};
        }
        if(!await currentInvoice(tx,s,e.amountCents))return {kind:"HELD" as const};
        const paymentId=randomUUID();
        await tx.$executeRaw`INSERT INTO "CommercialPayment" ("id","invoiceId","amountCents","receivedAt","method","reference","reason","createdByIdentityId")
          VALUES (${paymentId}::uuid,${s.invoiceId}::uuid,${e.amountCents},${e.receivedAt},'CARD',${referencePrefix+e.id},${rehearsalReason},${s.identityId}::uuid)`;
        await tx.$executeRaw`INSERT INTO "CommercialSettlementRehearsalPosting" ("evidenceId","paymentId","posterIdentityId","posterMembershipId") VALUES (${e.id}::uuid,${paymentId}::uuid,${s.identityId}::uuid,${s.membershipId}::uuid)`;
        await tx.$executeRaw`INSERT INTO "CommercialSettlementRehearsalNotice" ("evidenceId","contactVersion","contactDigest","recipientHashes","initialState")
          SELECT ${e.id}::uuid,n."contactVersion",n."contactDigest",n."recipientHashes",n."initialState" FROM commercial_rehearsal_notice_snapshot(${s.customerAccountId}::uuid) n`;
        await audit(tx,s,"invoice.payment.synthetic-settlement-rehearsal","CommercialPayment",paymentId,{evidenceId:e.id,amountCents:e.amountCents,currency:e.currency,notificationDelivery:"DISABLED"});
        return {kind:"POSTED" as const,paymentId,replayed:false,notice:await notice(tx,e.id)};
      });
    },
    async previewNotice(rawScope:unknown,input:unknown){
      const c=idInput.safeParse(input);if(!c.success)return {kind:"INVALID" as const};
      return run(rawScope,grants.notice,async(tx,s)=>{
        const e=await evidence(tx,s,c.data.evidenceId);if(!e)return denied;
        const p=await posting(tx,e.id),n=await notice(tx,e.id);
        if(!p||!n)return {kind:"HELD" as const};
        return {kind:"PREVIEW" as const,deliveryEnabled:false,independent:p.posterIdentityId!==s.identityId,disposition:await disposition(tx,e.id),notice:n};
      });
    },
    async previewCloseout(rawScope:unknown,input:unknown){
      const c=idInput.safeParse(input);if(!c.success)return {kind:"INVALID" as const};
      return run(rawScope,grants.closeout,async(tx,s)=>{
        const snap=await closeoutSnapshot(tx,s,c.data.evidenceId);if(!snap)return {kind:"HELD" as const};
        const history=await closeoutHistory(tx,c.data.evidenceId);
        const [current]=await tx.$queryRaw<CloseoutReview[]>`SELECT * FROM "CommercialSettlementRehearsalCloseout" WHERE "evidenceId"=${c.data.evidenceId}::uuid AND "revision"=${snap.revision}`;
        return {kind:"PREVIEW" as const,deliveryEnabled:false,executionEnabled:false,mode:"ISOLATED_SYNTHETIC" as const,
          ...snap,remainingCents:snap.remainingCents.toString(),independent:await independentCloseout(tx,s,c.data.evidenceId),
          recommendedDecision:closeoutDecision(snap),currentReview:current?publicReview(current):null,history:history.map(publicReview)};
      });
    },
    async recordCloseout(rawScope:unknown,input:unknown){
      const c=closeoutInput.safeParse(input);if(!c.success)return {kind:"INVALID" as const};
      return run(rawScope,grants.closeout,async(tx,s)=>{
        const v=c.data,snap=await closeoutSnapshot(tx,s,v.evidenceId);if(!snap)return {kind:"HELD" as const};
        if(snap.revision!==v.revision)return {kind:"STALE" as const};
        if(!await independentCloseout(tx,s,v.evidenceId))return denied;
        if(closeoutDecision(snap)!==v.decision)return {kind:"HELD" as const};
        const [prior]=await tx.$queryRaw<CloseoutReview[]>`SELECT * FROM "CommercialSettlementRehearsalCloseout" WHERE "evidenceId"=${v.evidenceId}::uuid AND "revision"=${v.revision}`;
        if(prior)return prior.reviewerIdentityId===s.identityId&&prior.reviewerMembershipId===s.membershipId&&prior.decision===v.decision?
          {kind:"REVIEWED" as const,replayed:true,deliveryEnabled:false,executionEnabled:false,review:publicReview(prior)}:{kind:"CONFLICT" as const};
        const [row]=await tx.$queryRaw<CloseoutReview[]>`INSERT INTO "CommercialSettlementRehearsalCloseout" ("evidenceId","revision","reviewedState","decision","reviewerIdentityId","reviewerMembershipId")
          VALUES (${v.evidenceId}::uuid,${v.revision},${snap.state},${v.decision},${s.identityId}::uuid,${s.membershipId}::uuid) RETURNING *`;
        await audit(tx,s,"invoice.payment.synthetic-closeout.reviewed","CommercialSettlementRehearsalCloseout",row.id,{evidenceId:v.evidenceId,revision:v.revision,decision:v.decision,reviewedState:snap.state,deliveryEnabled:false,executionEnabled:false});
        return {kind:"REVIEWED" as const,replayed:false,deliveryEnabled:false,executionEnabled:false,review:publicReview(row)};
      });
    },
    async recordNotice(rawScope:unknown,input:unknown){
      const c=outcomeInput.safeParse(input);if(!c.success)return {kind:"INVALID" as const};
      return run(rawScope,grants.notice,async(tx,s)=>{
        const e=await evidence(tx,s,c.data.evidenceId);if(!e)return denied;
        const p=await posting(tx,e.id);if(!p||p.posterIdentityId===s.identityId)return denied;
        const [prior]=await tx.$queryRaw<{actorIdentityId:string;actorMembershipId:string;outcome:string}[]>`SELECT "actorIdentityId","actorMembershipId","outcome" FROM "CommercialSettlementRehearsalNoticeOutcome" WHERE "evidenceId"=${e.id}::uuid`;
        if(prior)return prior.actorIdentityId===s.identityId&&prior.actorMembershipId===s.membershipId&&prior.outcome===c.data.outcome?
          {kind:"RECORDED" as const,replayed:true,deliveryEnabled:false}:{kind:"CONFLICT" as const};
        const d=await disposition(tx,e.id);
        if(d!==c.data.expectedDisposition)return {kind:"STALE" as const};
        if(d==="READY_NOT_SENT"?!c.data.outcome.startsWith("SIMULATED_"):c.data.outcome!==d)return {kind:"HELD" as const};
        await tx.$executeRaw`INSERT INTO "CommercialSettlementRehearsalNoticeOutcome" ("evidenceId","actorIdentityId","actorMembershipId","outcome") VALUES (${e.id}::uuid,${s.identityId}::uuid,${s.membershipId}::uuid,${c.data.outcome})`;
        await audit(tx,s,"invoice.payment.synthetic-notice.disposition","CommercialSettlementRehearsalNotice",e.id,{outcome:c.data.outcome,deliveryEnabled:false});
        return {kind:"RECORDED" as const,replayed:false,deliveryEnabled:false};
      });
    }
  };
}
