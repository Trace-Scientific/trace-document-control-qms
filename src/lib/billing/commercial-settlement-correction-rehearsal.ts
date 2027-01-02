// Isolated synthetic evidence and compensating ledger exercise only. No Stripe
// adapter, public route, provider refund, payout, dispute submission or sender.
import {randomUUID} from "node:crypto";
import type {PrismaClient,Prisma} from "@prisma/client";
import {z} from "zod";
import {paymentUuid} from "./hosted-payment-connection";
import {rehearsalAttestation} from "./commercial-settlement-outbox-rehearsal";
import {paymentActivation} from "./payment-intent-input";

export const correctionReason="Synthetic commercial settlement correction";
const prefix="platform.billing.settlement.rehearse.correction.";
export const correctionGrants={observe:prefix+"observe",review:prefix+"review",execute:prefix+"execute"} as const;
export const correctionScopeInput=z.object({customerAccountId:paymentUuid,invoiceId:paymentUuid,identityId:paymentUuid,membershipId:paymentUuid,attestation:z.literal(rehearsalAttestation)}).strict();
const idInput=z.object({evidenceId:paymentUuid}).strict();
const revisionInput=idInput.extend({revision:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export const correctionEventInput=idInput.extend({eventId:paymentUuid,effectKey:paymentUuid,eventKind:z.enum(["REFUND_PENDING","REFUND_SUCCEEDED","REFUND_FAILED","DISPUTE_OPEN","DISPUTE_LOST","DISPUTE_WON","MANUAL_CORRECTION"]),amountCents:z.number().int().positive().max(2147483647),currency:z.literal("USD")}).strict();
export const correctionReviewInput=revisionInput.extend({decision:z.enum(["APPROVE_FULL_SYNTHETIC_REVERSAL","ACKNOWLEDGE_EXCEPTION_NO_EXECUTION"])}).strict();
export const correctionExecuteInput=revisionInput.extend({reviewId:paymentUuid}).strict();
type Scope=z.infer<typeof correctionScopeInput>;
type Decision=z.infer<typeof correctionReviewInput>["decision"];
type Tx=Prisma.TransactionClient;
type Snapshot={revision:string;observationDigest:string;state:string;remainingCents:bigint;originalAmountCents:number;eventCount:number;effectCount:number;paymentReversed:boolean;accountingConflict:boolean};
type Event={id:string;evidenceId:string;effectKey:string;eventKind:string;amountCents:number;currency:string;observerIdentityId:string;observerMembershipId:string;createdAt:Date};
type Review={id:string;revision:string;reviewedState:string;decision:Decision;reviewerIdentityId:string;reviewerMembershipId:string;createdAt:Date};
type Execution={reviewId:string;revision:string;reversalId:string;executorIdentityId:string;executorMembershipId:string;createdAt:Date};
const disabled={mode:"ISOLATED_SYNTHETIC" as const,executionEnabled:false as const,deliveryEnabled:false as const};
const denied={kind:"DENIED" as const};
function recommended(s:Snapshot):Decision|null{
  if(s.state==="READY_FULL_REVERSAL")return "APPROVE_FULL_SYNTHETIC_REVERSAL";
  if(["HELD_PENDING_OR_NONLOSS","HELD_MULTIPLE_EFFECTS","HELD_CONFLICT","HELD_PARTIAL","HELD_LEDGER_OR_ACCOUNTING","HELD_EVIDENCE_AUDIT","REVERSED_WITH_LATE_EVIDENCE"].includes(s.state))return "ACKNOWLEDGE_EXCEPTION_NO_EXECUTION";
  return null;
}
async function snapshot(tx:Tx,s:Scope,id:string){const [row]=await tx.$queryRaw<Snapshot[]>`SELECT * FROM commercial_rehearsal_correction_snapshot(${id}::uuid,${s.customerAccountId}::uuid,${s.invoiceId}::uuid)`;return row;}
async function independent(tx:Tx,s:Scope,id:string){const [row]=await tx.$queryRaw<{ok:boolean}[]>`SELECT commercial_rehearsal_correction_independent(${id}::uuid,${s.customerAccountId}::uuid,${s.identityId}::uuid) AS "ok"`;return row?.ok===true;}
async function currentActor(tx:Tx,s:Scope,identity:string,membership:string,key:string){const [row]=await tx.$queryRaw<{ok:boolean}[]>`SELECT commercial_rehearsal_actor(${s.customerAccountId}::uuid,${identity}::uuid,${membership}::uuid,${key}) AS "ok"`;return row?.ok===true;}
async function writeAudit(tx:Tx,s:Scope,action:string,entityType:string,entityId:string,metadata:object){
  await tx.$executeRaw`INSERT INTO "PlatformAuditEvent" ("id","actorIdentityId","actorMembershipId","action","entityType","entityId","reason","metadata") VALUES (gen_random_uuid(),${s.identityId}::uuid,${s.membershipId}::uuid,${action},${entityType},${entityId}::uuid,${correctionReason},${JSON.stringify({...metadata,...disabled,invoiceId:s.invoiceId})}::jsonb)`;
}
function publicReview(r:Review){return {id:r.id,revision:r.revision,reviewedState:r.reviewedState,decision:r.decision,reviewerIdentityId:r.reviewerIdentityId,createdAt:r.createdAt.toISOString()};}
function publicExecution(r:Execution){return {reviewId:r.reviewId,revision:r.revision,reversalId:r.reversalId,executorIdentityId:r.executorIdentityId,createdAt:r.createdAt.toISOString()};}
export function createCommercialSettlementCorrectionRehearsal(db:PrismaClient){
  async function run<T>(rawScope:unknown,key:string,fn:(tx:Tx,s:Scope)=>Promise<T>){
    const s=correctionScopeInput.safeParse(rawScope);
    if(!s.success||paymentActivation.onlinePaymentsAvailable||paymentActivation.autopayAvailable)return denied;
    try{return await db.$transaction(async tx=>{
      const [guard]=await tx.$queryRaw<{ok:boolean}[]>`SELECT commercial_rehearsal_database() AND commercial_rehearsal_invoice(${s.data.invoiceId}::uuid,${s.data.customerAccountId}::uuid) AND commercial_rehearsal_actor(${s.data.customerAccountId}::uuid,${s.data.identityId}::uuid,${s.data.membershipId}::uuid,${key}) AS "ok"`;
      return guard?.ok===true?fn(tx,s.data):denied;
    },{maxWait:5000,timeout:20000});}catch{return {kind:"HELD_OR_UNAVAILABLE" as const};}
  }
  return {
    async observe(rawScope:unknown,input:unknown){
      const c=correctionEventInput.safeParse(input);if(!c.success)return {kind:"INVALID" as const};const v=c.data;
      return run(rawScope,correctionGrants.observe,async(tx,s)=>{
        const snap=await snapshot(tx,s,v.evidenceId);if(!snap)return denied;
        const [post]=await tx.$queryRaw<{posterIdentityId:string}[]>`SELECT "posterIdentityId" FROM "CommercialSettlementRehearsalPosting" WHERE "evidenceId"=${v.evidenceId}::uuid`;
        if(post?.posterIdentityId===s.identityId)return denied;
        if(v.amountCents>snap.originalAmountCents)return {kind:"HELD" as const};
        const [prior]=await tx.$queryRaw<Event[]>`SELECT * FROM "CommercialSettlementRehearsalCorrectionEvent" WHERE "id"=${v.eventId}::uuid AND "evidenceId"=${v.evidenceId}::uuid`;
        if(prior)return prior.effectKey===v.effectKey&&prior.eventKind===v.eventKind&&prior.amountCents===v.amountCents&&prior.currency===v.currency&&prior.observerIdentityId===s.identityId&&prior.observerMembershipId===s.membershipId?
          {kind:"RECORDED" as const,replayed:true,...disabled}:{kind:"CONFLICT" as const};
        const [row]=await tx.$queryRaw<{id:string}[]>`INSERT INTO "CommercialSettlementRehearsalCorrectionEvent" ("id","evidenceId","effectKey","eventKind","amountCents","currency","observerIdentityId","observerMembershipId") VALUES (${v.eventId}::uuid,${v.evidenceId}::uuid,${v.effectKey}::uuid,${v.eventKind},${v.amountCents},${v.currency},${s.identityId}::uuid,${s.membershipId}::uuid) ON CONFLICT DO NOTHING RETURNING "id"`;
        if(!row)return {kind:"CONFLICT" as const};
        await writeAudit(tx,s,"invoice.payment.synthetic-correction.observed","CommercialSettlementRehearsalCorrectionEvent",row.id,{evidenceId:v.evidenceId,eventKind:v.eventKind,effectKey:v.effectKey,amountCents:v.amountCents});
        return {kind:"RECORDED" as const,replayed:false,...disabled};
      });
    },
    async preview(rawScope:unknown,input:unknown){
      const c=idInput.safeParse(input);if(!c.success)return {kind:"INVALID" as const};const id=c.data.evidenceId;
      return run(rawScope,correctionGrants.review,async(tx,s)=>{
        const snap=await snapshot(tx,s,id);if(!snap)return denied;
        const history=await tx.$queryRaw<Review[]>`SELECT * FROM "CommercialSettlementRehearsalCorrectionReview" WHERE "evidenceId"=${id}::uuid ORDER BY "createdAt" DESC,"id" DESC LIMIT 10`;
        const [current]=await tx.$queryRaw<Review[]>`SELECT * FROM "CommercialSettlementRehearsalCorrectionReview" WHERE "evidenceId"=${id}::uuid AND "revision"=${snap.revision}`;
        const [execution]=await tx.$queryRaw<Execution[]>`SELECT * FROM "CommercialSettlementRehearsalCorrectionExecution" WHERE "evidenceId"=${id}::uuid`;
        const events=await tx.$queryRaw<Event[]>`SELECT * FROM "CommercialSettlementRehearsalCorrectionEvent" WHERE "evidenceId"=${id}::uuid ORDER BY "createdAt" DESC,"id" DESC LIMIT 20`;
        return {kind:"PREVIEW" as const,...disabled,revision:snap.revision,state:snap.state,remainingCents:snap.remainingCents.toString(),originalAmountCents:snap.originalAmountCents,eventCount:snap.eventCount,effectCount:snap.effectCount,paymentReversed:snap.paymentReversed,accountingConflict:snap.accountingConflict,
          independent:await independent(tx,s,id),recommendedDecision:recommended(snap),currentReview:current?publicReview(current):null,history:history.map(publicReview),execution:execution?publicExecution(execution):null,
          events:events.map(v=>({id:v.id,eventKind:v.eventKind,amountCents:v.amountCents,currency:v.currency,observerIdentityId:v.observerIdentityId,createdAt:v.createdAt.toISOString()}))};
      });
    },
    async review(rawScope:unknown,input:unknown){
      const c=correctionReviewInput.safeParse(input);if(!c.success)return {kind:"INVALID" as const};const v=c.data;
      return run(rawScope,correctionGrants.review,async(tx,s)=>{
        const snap=await snapshot(tx,s,v.evidenceId);if(!snap)return denied;
        if(snap.revision!==v.revision)return {kind:"STALE" as const};
        if(!await independent(tx,s,v.evidenceId))return denied;
        if(recommended(snap)!==v.decision)return {kind:"HELD" as const};
        const [prior]=await tx.$queryRaw<Review[]>`SELECT * FROM "CommercialSettlementRehearsalCorrectionReview" WHERE "evidenceId"=${v.evidenceId}::uuid AND "revision"=${v.revision}`;
        if(prior)return prior.reviewerIdentityId===s.identityId&&prior.reviewerMembershipId===s.membershipId&&prior.decision===v.decision?{kind:"REVIEWED" as const,replayed:true,review:publicReview(prior),...disabled}:{kind:"CONFLICT" as const};
        const [r]=await tx.$queryRaw<Review[]>`INSERT INTO "CommercialSettlementRehearsalCorrectionReview" ("evidenceId","revision","reviewedState","decision","reviewerIdentityId","reviewerMembershipId") VALUES (${v.evidenceId}::uuid,${v.revision},${snap.state},${v.decision},${s.identityId}::uuid,${s.membershipId}::uuid) RETURNING *`;
        await writeAudit(tx,s,"invoice.payment.synthetic-correction.reviewed","CommercialSettlementRehearsalCorrectionReview",r.id,{evidenceId:v.evidenceId,revision:v.revision,decision:v.decision});
        return {kind:"REVIEWED" as const,replayed:false,review:publicReview(r),...disabled};
      });
    },
    async execute(rawScope:unknown,input:unknown){
      const c=correctionExecuteInput.safeParse(input);if(!c.success)return {kind:"INVALID" as const};const v=c.data;
      return run(rawScope,correctionGrants.execute,async(tx,s)=>{
        const snap=await snapshot(tx,s,v.evidenceId);if(!snap)return denied;
        const [prior]=await tx.$queryRaw<Execution[]>`SELECT * FROM "CommercialSettlementRehearsalCorrectionExecution" WHERE "evidenceId"=${v.evidenceId}::uuid`;
        if(prior)return prior.reviewId===v.reviewId&&prior.revision===v.revision&&prior.executorIdentityId===s.identityId&&prior.executorMembershipId===s.membershipId?{kind:"REVERSED" as const,replayed:true,execution:publicExecution(prior),currentState:snap.state,...disabled}:{kind:"CONFLICT" as const};
        if(snap.revision!==v.revision)return {kind:"STALE" as const};
        if(snap.state!=="READY_FULL_REVERSAL")return {kind:"HELD" as const};
        const [review]=await tx.$queryRaw<Review[]>`SELECT * FROM "CommercialSettlementRehearsalCorrectionReview" WHERE "id"=${v.reviewId}::uuid AND "evidenceId"=${v.evidenceId}::uuid AND "revision"=${v.revision}`;
        if(!review||review.decision!=="APPROVE_FULL_SYNTHETIC_REVERSAL"||review.reviewerIdentityId===s.identityId||!await independent(tx,s,v.evidenceId)||!await currentActor(tx,s,review.reviewerIdentityId,review.reviewerMembershipId,correctionGrants.review))return denied;
        const [p]=await tx.$queryRaw<{paymentId:string}[]>`SELECT "paymentId" FROM "CommercialSettlementRehearsalPosting" WHERE "evidenceId"=${v.evidenceId}::uuid`;
        if(!p)return denied;
        const reversalId=randomUUID();
        const [x]=await tx.$queryRaw<Execution[]>`INSERT INTO "CommercialSettlementRehearsalCorrectionExecution" ("evidenceId","reviewId","reversalId","revision","observationDigest","executorIdentityId","executorMembershipId") VALUES (${v.evidenceId}::uuid,${review.id}::uuid,${reversalId}::uuid,${v.revision},${snap.observationDigest},${s.identityId}::uuid,${s.membershipId}::uuid) RETURNING *`;
        await tx.$executeRaw`INSERT INTO "CommercialPaymentReversal" ("id","paymentId","reason","createdByIdentityId") VALUES (${reversalId}::uuid,${p.paymentId}::uuid,${correctionReason},${s.identityId}::uuid)`;
        await writeAudit(tx,s,"invoice.payment.synthetic-correction.reversed","CommercialPaymentReversal",reversalId,{evidenceId:v.evidenceId,revision:v.revision,reviewId:review.id,amountCents:snap.originalAmountCents});
        return {kind:"REVERSED" as const,replayed:false,execution:publicExecution(x),currentState:"REVERSED_SYNTHETIC",...disabled};
      });
    },
  };
}
