// Detached synthetic ledger exercise only. No provider adapter, credentials,
// public API, sender, or runtime activation. Database guards independently
// bind the exact fixtures, roles, revisions, compensating entries and audits.
import { randomUUID } from "node:crypto";
import type { Prisma,PrismaClient } from "@prisma/client";
import { z } from "zod";
import { paymentUuid } from "./hosted-payment-connection";
import { paymentActivation } from "./payment-intent-input";

export const adjustmentAttestation="ISOLATED_SYNTHETIC_LOCAL_ADJUSTMENT_ONLY";
export const adjustmentReason="Synthetic local accounting adjustment";
export const adjustmentGrants={seed:"platform.billing.adjustment.rehearse.seed",prepare:"platform.billing.adjustment.rehearse.prepare",
  review:"platform.billing.adjustment.rehearse.review",execute:"platform.billing.adjustment.rehearse.execute",
  verify:"platform.billing.adjustment.rehearse.verify",report:"platform.billing.adjustment.rehearse.report"} as const;
export const adjustmentScope=z.object({fixtureId:paymentUuid,customerAccountId:paymentUuid,invoiceId:paymentUuid,identityId:paymentUuid,membershipId:paymentUuid,
  attestation:z.literal(adjustmentAttestation)}).strict();
type Scope=z.infer<typeof adjustmentScope>;
type Tx=Prisma.TransactionClient;
const revision=z.string().regex(/^[a-f0-9]{64}$/);
const reason=z.string().trim().min(1).max(1000);
const confirmation=z.literal(true);
export const adjustmentPrepareFixture=z.object({kind:z.enum(["PAYMENT","CREDIT"]),originalCents:z.number().int().min(1).max(1200)}).strict();
export const adjustmentProposalInput=z.object({proposalId:paymentUuid,expectedSequence:z.number().int().min(0).max(2147483646),revision,
  strategy:z.enum(["REVERSE_ONLY","REVERSE_AND_REPLACE"]),replacementCents:z.number().int().min(0).max(1200),reason,confirmed:confirmation}).strict()
  .refine(v=>(v.strategy==="REVERSE_ONLY")===(v.replacementCents===0));
export const adjustmentDecisionInput=z.object({proposalId:paymentUuid,decisionId:paymentUuid,revision,decision:z.enum(["APPROVE","RETURN","WITHDRAW"]),reason,confirmed:confirmation}).strict();
export const adjustmentRevocationInput=z.object({decisionId:paymentUuid,revocationId:paymentUuid,reason,confirmed:confirmation}).strict();
export const adjustmentExecuteInput=z.object({executionId:paymentUuid,proposalId:paymentUuid,decisionId:paymentUuid,revision,confirmed:confirmation}).strict();
export const adjustmentVerifyInput=z.object({executionId:paymentUuid,verificationId:paymentUuid,revision,reason,confirmed:confirmation}).strict();
export const adjustmentRecoveryInput=z.object({recoveryId:paymentUuid,requestedExecutionId:paymentUuid,requestedProposalId:paymentUuid,
  requestedDecisionId:paymentUuid,requestedRevision:revision,requestedExecutorIdentityId:paymentUuid,requestedExecutorMembershipId:paymentUuid,reason,confirmed:confirmation}).strict();
const empty=z.object({}).strict();
export const adjustmentCommand=z.discriminatedUnion("action",[
  z.object({action:z.literal("prepareAdjustment"),attestation:z.literal(adjustmentAttestation),input:adjustmentPrepareFixture}).strict(),
  z.object({action:z.literal("previewAdjustment"),attestation:z.literal(adjustmentAttestation),scope:adjustmentScope,input:empty}).strict(),
  z.object({action:z.literal("proposeAdjustment"),attestation:z.literal(adjustmentAttestation),scope:adjustmentScope,input:adjustmentProposalInput}).strict(),
  z.object({action:z.literal("decideAdjustment"),attestation:z.literal(adjustmentAttestation),scope:adjustmentScope,input:adjustmentDecisionInput}).strict(),
  z.object({action:z.literal("revokeAdjustment"),attestation:z.literal(adjustmentAttestation),scope:adjustmentScope,input:adjustmentRevocationInput}).strict(),
  z.object({action:z.literal("executeAdjustment"),attestation:z.literal(adjustmentAttestation),scope:adjustmentScope,input:adjustmentExecuteInput}).strict(),
  z.object({action:z.literal("verifyAdjustment"),attestation:z.literal(adjustmentAttestation),scope:adjustmentScope,input:adjustmentVerifyInput}).strict(),
  z.object({action:z.literal("recoverAdjustment"),attestation:z.literal(adjustmentAttestation),scope:adjustmentScope,input:adjustmentRecoveryInput}).strict(),
  z.object({action:z.literal("reportAdjustment"),attestation:z.literal(adjustmentAttestation),scope:adjustmentScope,input:empty}).strict(),
]);
type Command=z.infer<typeof adjustmentCommand>;
const denied={kind:"DENIED" as const},held={kind:"HELD" as const},conflict={kind:"CONFLICT" as const},stale={kind:"STALE" as const};
const flags={syntheticOnly:true as const,livePaymentsEnabled:false as const,providerRequestsMade:false as const,deliveryEnabled:false as const};
const actorScope=(s:Scope)=>({fixtureId:s.fixtureId,customerAccountId:s.customerAccountId,invoiceId:s.invoiceId});
type Actor={actorIdentityId:string;actorMembershipId:string};
type Fixture=Actor&{id:string;customerAccountId:string;invoiceId:string;kind:"PAYMENT"|"CREDIT";originalCents:number;originalPaymentId:string|null;originalCreditId:string|null};
type Snapshot={revision:string;state:"READY"|"EXECUTED"|"HELD_LEDGER";kind:Fixture["kind"];originalCents:number;balanceCents:bigint;paymentCount:number;creditCount:number;reversalCount:number;executionId:string|null};
type Proposal=Actor&{id:string;fixtureId:string;sequence:number;revision:string;strategy:string;replacementCents:number;beforeCents:number;afterCents:number;reason:string;recordedAt:Date};
type Decision=Actor&{id:string;proposalId:string;revision:string;decision:string;reason:string;recordedAt:Date};
type Revocation=Actor&{id:string;decisionId:string;reason:string;recordedAt:Date};
type Execution=Actor&{id:string;fixtureId:string;proposalId:string;decisionId:string;revision:string;beforeCents:number;afterCents:number;
  paymentReversalId:string|null;creditReversalId:string|null;replacementPaymentId:string|null;replacementCreditId:string|null;recordedAt:Date};
type Verification=Actor&{id:string;executionId:string;revision:string;balanceCents:number;reason:string;recordedAt:Date};
type RecoveryEvidence={ledgerRevision:string;balanceCents:number;disposition:"COMMITTED_VERIFIED"|"COMMITTED_VERIFY_REQUIRED"|"NOT_RECORDED_IDENTICAL_RETRY_ONLY"|"HELD_LEDGER"|"HELD_CONFLICT"|"HELD_STALE_APPROVAL"|"HELD_AUTHORIZATION";verificationId:string|null};
type RecoveryInput=z.infer<typeof adjustmentRecoveryInput>;
type RecoveryObservation=Actor&RecoveryEvidence&Omit<RecoveryInput,"recoveryId"|"confirmed">&{id:string;fixtureId:string;recordedAt:Date};
const recoveryFlags={ledgerMutation:false as const,automaticRetry:false as const,authorizationGranted:false as const};
export function matchesAdjustmentRecovery(row:RecoveryObservation,s:Scope,i:RecoveryInput){
  return row.fixtureId===s.fixtureId&&isActor(row,s)&&row.id===i.recoveryId&&row.requestedExecutionId===i.requestedExecutionId&&
    row.requestedProposalId===i.requestedProposalId&&row.requestedDecisionId===i.requestedDecisionId&&row.requestedRevision===i.requestedRevision&&
    row.requestedExecutorIdentityId===i.requestedExecutorIdentityId&&row.requestedExecutorMembershipId===i.requestedExecutorMembershipId&&row.reason===i.reason;
}
const isActor=(row:Actor,s:Scope)=>row.actorIdentityId===s.identityId&&row.actorMembershipId===s.membershipId;
const publicSnapshot=(snap:Snapshot)=>({...snap,balanceCents:snap.balanceCents.toString()});
function currentBalance(s:Snapshot){return Number(s.balanceCents);}
export function projectSyntheticAdjustment(balanceCents:number,originalCents:number,replacementCents:number){
  const after=balanceCents+originalCents-replacementCents;
  if(![balanceCents,originalCents,replacementCents,after].every(Number.isSafeInteger)||originalCents<1||originalCents>1200||balanceCents!==1200-originalCents
    ||replacementCents<0||replacementCents>1200||replacementCents===originalCents||after<0||after>1200)return null;
  return {beforeCents:balanceCents,afterCents:after};
}
async function audit(tx:Tx,s:Scope,type:string,id:string,action:string,metadata:object,why=adjustmentReason,auditId=randomUUID()){
  await tx.$executeRaw`INSERT INTO "PlatformAuditEvent" ("id","actorIdentityId","actorMembershipId","action","entityType","entityId","reason","metadata")
    VALUES (${auditId}::uuid,${s.identityId}::uuid,${s.membershipId}::uuid,${"accounting.synthetic-adjustment."+action},${type},${id}::uuid,${why},
      ${JSON.stringify({...actorScope(s),...metadata,...flags})}::jsonb)`;
}
async function snapshot(tx:Tx,s:Scope){
  const [row]=await tx.$queryRaw<Snapshot[]>`SELECT * FROM synthetic_adjustment_snapshot(${s.fixtureId}::uuid,${s.customerAccountId}::uuid,${s.invoiceId}::uuid)`;
  return row??null;
}
async function activeActor(tx:Tx,s:Scope,actor:Actor,grant:string){
  const [r]=await tx.$queryRaw<{ok:boolean}[]>`SELECT commercial_rehearsal_actor(${s.customerAccountId}::uuid,${actor.actorIdentityId}::uuid,${actor.actorMembershipId}::uuid,${grant}) AS "ok"`;
  return r?.ok===true;
}
async function fixture(tx:Tx,s:Scope){
  const [f]=await tx.$queryRaw<Fixture[]>`SELECT * FROM "CommercialSyntheticAdjustmentFixture" WHERE "id"=${s.fixtureId}::uuid
    AND "customerAccountId"=${s.customerAccountId}::uuid AND "invoiceId"=${s.invoiceId}::uuid`;
  return f??null;
}
async function latestProposal(tx:Tx,s:Scope){
  const [p]=await tx.$queryRaw<Proposal[]>`SELECT * FROM "CommercialSyntheticAdjustmentProposal" WHERE "fixtureId"=${s.fixtureId}::uuid ORDER BY "sequence" DESC LIMIT 1`;
  return p??null;
}
async function decisionFor(tx:Tx,p:Proposal){
  const [d]=await tx.$queryRaw<Decision[]>`SELECT * FROM "CommercialSyntheticAdjustmentDecision" WHERE "proposalId"=${p.id}::uuid`;
  return d??null;
}
async function revocationFor(tx:Tx,d:Decision){
  const [r]=await tx.$queryRaw<Revocation[]>`SELECT * FROM "CommercialSyntheticAdjustmentRevocation" WHERE "decisionId"=${d.id}::uuid`;
  return r??null;
}
async function executionFor(tx:Tx,s:Scope){
  const [x]=await tx.$queryRaw<Execution[]>`SELECT * FROM "CommercialSyntheticAdjustmentExecution" WHERE "fixtureId"=${s.fixtureId}::uuid`;
  return x??null;
}
async function verificationFor(tx:Tx,x:Execution){
  const [v]=await tx.$queryRaw<Verification[]>`SELECT * FROM "CommercialSyntheticAdjustmentVerification" WHERE "executionId"=${x.id}::uuid`;
  return v??null;
}
async function postEntry(tx:Tx,s:Scope,kind:Fixture["kind"],id:string,cents:number,suffix:"original"|"replacement"){
  const reference="synthetic-local-adjustment:"+s.fixtureId+":"+suffix;
  if(kind==="PAYMENT")await tx.$executeRaw`INSERT INTO "CommercialPayment" ("id","invoiceId","amountCents","receivedAt","method","reference","reason","createdByIdentityId")
    VALUES (${id}::uuid,${s.invoiceId}::uuid,${cents},CURRENT_TIMESTAMP,'OTHER',${reference},${adjustmentReason},${s.identityId}::uuid)`;
  else await tx.$executeRaw`INSERT INTO "CommercialInvoiceCredit" ("id","invoiceId","amountCents","reference","reason","createdByIdentityId")
    VALUES (${id}::uuid,${s.invoiceId}::uuid,${cents},${reference},${adjustmentReason},${s.identityId}::uuid)`;
}
async function prepareFixture(db:PrismaClient,input:z.infer<typeof adjustmentPrepareFixture>){
  const account=randomUUID(),invoice=randomUUID(),fixtureId=randomUUID(),subscription=randomUUID(),product=randomUUID(),plan=randomUUID(),version=randomUUID(),original=randomUUID();
  return db.$transaction(async tx=>{
    const [guard]=await tx.$queryRaw<{ok:boolean}[]>`SELECT commercial_rehearsal_database() AS "ok"`;
    if(!guard?.ok)return denied;
    const org=await tx.organization.create({data:{loginCode:"adj-"+account,legalName:adjustmentReason,displayName:adjustmentReason}});
    await tx.$executeRaw`INSERT INTO "CustomerAccount" ("id","organizationId","accountCode","legalName","displayName","status","updatedAt")
      VALUES (${account}::uuid,${org.id}::uuid,${account},${adjustmentReason},${adjustmentReason},'ACTIVE',now())`;
    const actors={} as Record<keyof typeof adjustmentGrants,Scope>;
    for(const roleName of Object.keys(adjustmentGrants) as (keyof typeof adjustmentGrants)[]){
      const u=await tx.user.create({data:{organizationId:org.id,email:"adjustment-"+roleName+"-"+account+"@example.invalid",firstName:"Synthetic",lastName:roleName,status:"ACTIVE"}});
      const identity=randomUUID(),membership=randomUUID(),role=randomUUID();
      await tx.$executeRaw`INSERT INTO "PlatformIdentity" ("id","sourceUserId","status","updatedAt") VALUES (${identity}::uuid,${u.id}::uuid,'ACTIVE',now())`;
      await tx.$executeRaw`INSERT INTO "PlatformMembership" ("id","identityId","status","updatedAt") VALUES (${membership}::uuid,${identity}::uuid,'ACTIVE',now())`;
      await tx.$executeRaw`INSERT INTO "PlatformRole" ("id","name","updatedAt") VALUES (${role}::uuid,${"adjustment-"+roleName+"-"+account},now())`;
      if(await tx.$executeRaw`INSERT INTO "PlatformRolePermission" ("roleId","permissionId") SELECT ${role}::uuid,"id" FROM "PlatformPermission" WHERE "key"=${adjustmentGrants[roleName]}`!==1)throw Error("Missing migrated grant");
      await tx.$executeRaw`INSERT INTO "PlatformMembershipRole" ("membershipId","roleId") VALUES (${membership}::uuid,${role}::uuid)`;
      actors[roleName]={fixtureId,customerAccountId:account,invoiceId:invoice,identityId:identity,membershipId:membership,attestation:adjustmentAttestation};
    }
    const s=actors.seed;
    await tx.$executeRaw`INSERT INTO "Product" ("id","code","name") VALUES (${product}::uuid,${product},${adjustmentReason})`;
    await tx.$executeRaw`INSERT INTO "Plan" ("id","productId","code","name") VALUES (${plan}::uuid,${product}::uuid,${plan},${adjustmentReason})`;
    await tx.$executeRaw`INSERT INTO "PlanVersion" ("id","planId","version","status","billingCadence","currency","baseAmountCents","includedFullUsers")
      VALUES (${version}::uuid,${plan}::uuid,1,'ACTIVE','MONTHLY','USD',1200,10)`;
    await tx.$executeRaw`INSERT INTO "Subscription" ("id","customerAccountId","planVersionId","status","startsAt","endsAt")
      VALUES (${subscription}::uuid,${account}::uuid,${version}::uuid,'ACTIVE',now()-interval '90 days',now()+interval '180 days')`;
    await tx.$executeRaw`INSERT INTO "CommercialInvoice" ("id","subscriptionId","customerAccountId","periodStartsAt","periodEndsAt","currency","baseAmountCents","createdByIdentityId","reason")
      VALUES (${invoice}::uuid,${subscription}::uuid,${account}::uuid,now()-interval '30 days',now(),'USD',1200,${s.identityId}::uuid,${adjustmentReason})`;
    await tx.$executeRaw`UPDATE "CommercialInvoice" SET "status"='ISSUED',"issuedAt"=now(),"dueAt"=now()+interval '30 days' WHERE "id"=${invoice}::uuid`;
    const originalPaymentId=input.kind==="PAYMENT"?original:null,originalCreditId=input.kind==="CREDIT"?original:null;
    await tx.$executeRaw`INSERT INTO "CommercialSyntheticAdjustmentFixture" ("id","customerAccountId","invoiceId","kind","originalPaymentId","originalCreditId","originalCents","actorIdentityId","actorMembershipId")
      VALUES (${fixtureId}::uuid,${account}::uuid,${invoice}::uuid,${input.kind},${originalPaymentId}::uuid,${originalCreditId}::uuid,${input.originalCents},${s.identityId}::uuid,${s.membershipId}::uuid)`;
    await postEntry(tx,s,input.kind,original,input.originalCents,"original");
    await audit(tx,s,"CommercialSyntheticAdjustmentFixture",fixtureId,"fixture",{originalPaymentId,originalCreditId,originalCents:input.originalCents});
    return {kind:"ADJUSTMENT_PREPARED" as const,...flags,fixtureId,customerAccountId:account,invoiceId:invoice,originalPaymentId,originalCreditId,
      originalCents:input.originalCents,invoiceCents:1200,actors};
  },{maxWait:5000,timeout:25000});
}
function grantFor(c:Exclude<Command,{action:"prepareAdjustment"}>){
  switch(c.action){
    case "previewAdjustment":case "reportAdjustment":case "recoverAdjustment":return adjustmentGrants.report;
    case "proposeAdjustment":return adjustmentGrants.prepare;
    case "decideAdjustment":return c.input.decision==="WITHDRAW"?adjustmentGrants.prepare:adjustmentGrants.review;
    case "revokeAdjustment":return adjustmentGrants.review;
    case "executeAdjustment":return adjustmentGrants.execute;
    case "verifyAdjustment":return adjustmentGrants.verify;
  }
}

export async function runAccountingAdjustmentRehearsal(db:PrismaClient,input:unknown){
  const cmd=adjustmentCommand.safeParse(input);
  if(!cmd.success||paymentActivation.onlinePaymentsAvailable||paymentActivation.autopayAvailable)return denied;
  try{
    const c=cmd.data;
    if(c.action==="prepareAdjustment")return await prepareFixture(db,c.input);
    const s=c.scope;
    return await db.$transaction(async tx=>{
      const [guard]=await tx.$queryRaw<{ok:boolean}[]>`SELECT synthetic_adjustment_scope(${s.customerAccountId}::uuid,${s.invoiceId}::uuid)
        AND commercial_rehearsal_actor(${s.customerAccountId}::uuid,${s.identityId}::uuid,${s.membershipId}::uuid,${grantFor(c)}) AS "ok"`;
      if(!guard?.ok)return denied;
      const f=await fixture(tx,s),snap=await snapshot(tx,s);if(!f||!snap)return denied;
      const latest=await latestProposal(tx,s),d=latest?await decisionFor(tx,latest):null,r=d?await revocationFor(tx,d):null;
      const x=await executionFor(tx,s),v=x?await verificationFor(tx,x):null;
      if(c.action==="recoverAdjustment"){
        const i=c.input;
        const [prior]=await tx.$queryRaw<RecoveryObservation[]>`SELECT * FROM "CommercialSyntheticAdjustmentRecoveryObservation" WHERE "id"=${i.recoveryId}::uuid`;
        if(prior)return matchesAdjustmentRecovery(prior,s,i)?{kind:"ADJUSTMENT_RECOVERY_OBSERVED" as const,observation:prior,replayed:true,historical:true,...flags,...recoveryFlags}:conflict;
        if([f.actorIdentityId,latest?.actorIdentityId,d?.actorIdentityId,x?.actorIdentityId,i.requestedExecutorIdentityId].includes(s.identityId))return denied;
        const [e]=await tx.$queryRaw<RecoveryEvidence[]>`SELECT * FROM synthetic_adjustment_recovery_snapshot(${f.id}::uuid,${s.customerAccountId}::uuid,${s.invoiceId}::uuid,
          ${i.requestedExecutionId}::uuid,${i.requestedProposalId}::uuid,${i.requestedDecisionId}::uuid,${i.requestedRevision},${i.requestedExecutorIdentityId}::uuid,${i.requestedExecutorMembershipId}::uuid)`;
        if(!e)return held;
        const [saved]=await tx.$queryRaw<RecoveryObservation[]>`INSERT INTO "CommercialSyntheticAdjustmentRecoveryObservation"
          ("id","fixtureId","requestedExecutionId","requestedProposalId","requestedDecisionId","requestedRevision","requestedExecutorIdentityId","requestedExecutorMembershipId",
           "ledgerRevision","balanceCents","disposition","verificationId","reason","actorIdentityId","actorMembershipId")
          VALUES (${i.recoveryId}::uuid,${f.id}::uuid,${i.requestedExecutionId}::uuid,${i.requestedProposalId}::uuid,${i.requestedDecisionId}::uuid,${i.requestedRevision},
            ${i.requestedExecutorIdentityId}::uuid,${i.requestedExecutorMembershipId}::uuid,${e.ledgerRevision},${e.balanceCents},${e.disposition},${e.verificationId}::uuid,${i.reason},${s.identityId}::uuid,${s.membershipId}::uuid)
          RETURNING *`;
        await audit(tx,s,"CommercialSyntheticAdjustmentRecoveryObservation",saved.id,"recovery.observed",{
          requestedExecutionId:i.requestedExecutionId,requestedProposalId:i.requestedProposalId,requestedDecisionId:i.requestedDecisionId,requestedRevision:i.requestedRevision,
          requestedExecutorIdentityId:i.requestedExecutorIdentityId,requestedExecutorMembershipId:i.requestedExecutorMembershipId,...e,...recoveryFlags},i.reason);
        return {kind:"ADJUSTMENT_RECOVERY_OBSERVED" as const,observation:saved,replayed:false,historical:false,...flags,...recoveryFlags};
      }
      if(c.action==="previewAdjustment"||c.action==="reportAdjustment"){
        const history=await tx.$queryRaw<(Proposal&{decision:string|null;decisionId:string|null;revocationId:string|null})[]>`
          SELECT p.*,d."decision",d."id" AS "decisionId",r."id" AS "revocationId" FROM "CommercialSyntheticAdjustmentProposal" p
          LEFT JOIN "CommercialSyntheticAdjustmentDecision" d ON d."proposalId"=p."id" LEFT JOIN "CommercialSyntheticAdjustmentRevocation" r ON r."decisionId"=d."id"
          WHERE p."fixtureId"=${s.fixtureId}::uuid ORDER BY p."sequence" DESC LIMIT 50`;
        const recoveries=await tx.$queryRaw<RecoveryObservation[]>`SELECT * FROM "CommercialSyntheticAdjustmentRecoveryObservation" WHERE "fixtureId"=${s.fixtureId}::uuid ORDER BY "recordedAt" DESC,"id" DESC LIMIT 50`;
        if(c.action==="reportAdjustment"){
          const reportId=randomUUID();
          await audit(tx,s,"CommercialSyntheticAdjustmentFixture",f.id,"reported",{reportId,revision:snap.revision,state:snap.state,verificationId:v?.id??null,
            executionId:x?.id??null,balanceCents:currentBalance(snap)},adjustmentReason,reportId);
          return {kind:"ADJUSTMENT_REPORTED" as const,...flags,reportId,scope:actorScope(s),snapshot:publicSnapshot(snap),latest,decision:d,revocation:r,execution:x,verification:v,verificationCurrent:v!==null&&v.revision===snap.revision&&snap.state==="EXECUTED",history,recoveries};
        }
        return {kind:"ADJUSTMENT_PREVIEW" as const,...flags,scope:actorScope(s),snapshot:publicSnapshot(snap),latest,decision:d,revocation:r,execution:x,verification:v,verificationCurrent:v!==null&&v.revision===snap.revision&&snap.state==="EXECUTED",history,recoveries};
      }
      if(c.action==="proposeAdjustment"){
        const i=c.input;
        const [prior]=await tx.$queryRaw<Proposal[]>`SELECT * FROM "CommercialSyntheticAdjustmentProposal" WHERE "id"=${i.proposalId}::uuid`;
        if(prior)return prior.fixtureId===f.id&&isActor(prior,s)&&prior.sequence===i.expectedSequence+1&&prior.revision===i.revision&&prior.strategy===i.strategy&&prior.replacementCents===i.replacementCents&&prior.reason===i.reason?
          {kind:"ADJUSTMENT_PROPOSED" as const,proposal:prior,replayed:true,...flags}:conflict;
        if(snap.revision!==i.revision||(latest?.sequence??0)!==i.expectedSequence)return stale;
        if(snap.state!=="READY"||x||latest&&(!d||d.decision==="APPROVE"&&!r)||s.identityId===f.actorIdentityId)return held;
        const projection=projectSyntheticAdjustment(currentBalance(snap),snap.originalCents,i.replacementCents);if(!projection)return held;
        const [p]=await tx.$queryRaw<Proposal[]>`INSERT INTO "CommercialSyntheticAdjustmentProposal" ("id","fixtureId","sequence","revision","strategy","replacementCents","beforeCents","afterCents","reason","actorIdentityId","actorMembershipId")
          VALUES (${i.proposalId}::uuid,${f.id}::uuid,${i.expectedSequence+1},${i.revision},${i.strategy},${i.replacementCents},${projection.beforeCents},${projection.afterCents},${i.reason},${s.identityId}::uuid,${s.membershipId}::uuid) RETURNING *`;
        await audit(tx,s,"CommercialSyntheticAdjustmentProposal",p.id,"proposed",{revision:p.revision,...projection},i.reason);
        return {kind:"ADJUSTMENT_PROPOSED" as const,proposal:p,replayed:false,...flags};
      }
      if(c.action==="decideAdjustment"){
        const i=c.input;
        const [prior]=await tx.$queryRaw<(Decision&{fixtureId:string})[]>`SELECT d.*,p."fixtureId" FROM "CommercialSyntheticAdjustmentDecision" d JOIN "CommercialSyntheticAdjustmentProposal" p ON p."id"=d."proposalId" WHERE d."id"=${i.decisionId}::uuid`;
        if(prior)return prior.fixtureId===f.id&&prior.proposalId===i.proposalId&&prior.revision===i.revision&&prior.decision===i.decision&&prior.reason===i.reason&&isActor(prior,s)?
          {kind:"ADJUSTMENT_DECIDED" as const,decision:prior,replayed:true,...flags}:conflict;
        if(!latest||latest.id!==i.proposalId||latest.revision!==i.revision)return stale;
        if(d||x)return conflict;
        if(i.decision==="WITHDRAW"?!isActor(latest,s):[latest.actorIdentityId,f.actorIdentityId].includes(s.identityId))return denied;
        if(i.decision==="APPROVE"&&(snap.state!=="READY"||snap.revision!==i.revision||!await activeActor(tx,s,latest,adjustmentGrants.prepare)))return stale;
        const [saved]=await tx.$queryRaw<Decision[]>`INSERT INTO "CommercialSyntheticAdjustmentDecision" ("id","proposalId","revision","decision","reason","actorIdentityId","actorMembershipId")
          VALUES (${i.decisionId}::uuid,${latest.id}::uuid,${i.revision},${i.decision},${i.reason},${s.identityId}::uuid,${s.membershipId}::uuid) RETURNING *`;
        await audit(tx,s,"CommercialSyntheticAdjustmentDecision",saved.id,"decided",{proposalId:saved.proposalId,revision:saved.revision,decision:saved.decision},i.reason);
        return {kind:"ADJUSTMENT_DECIDED" as const,decision:saved,replayed:false,...flags};
      }
      if(c.action==="revokeAdjustment"){
        const i=c.input;
        const [prior]=await tx.$queryRaw<(Revocation&{fixtureId:string})[]>`SELECT r.*,p."fixtureId" FROM "CommercialSyntheticAdjustmentRevocation" r JOIN "CommercialSyntheticAdjustmentDecision" d ON d."id"=r."decisionId"
          JOIN "CommercialSyntheticAdjustmentProposal" p ON p."id"=d."proposalId" WHERE r."id"=${i.revocationId}::uuid`;
        if(prior)return prior.fixtureId===f.id&&prior.decisionId===i.decisionId&&prior.reason===i.reason&&isActor(prior,s)?{kind:"ADJUSTMENT_REVOKED" as const,revocation:prior,replayed:true,...flags}:conflict;
        if(!d||d.id!==i.decisionId||d.decision!=="APPROVE"||r||x)return held;
        if(!isActor(d,s))return denied;
        const [saved]=await tx.$queryRaw<Revocation[]>`INSERT INTO "CommercialSyntheticAdjustmentRevocation" ("id","decisionId","reason","actorIdentityId","actorMembershipId")
          VALUES (${i.revocationId}::uuid,${d.id}::uuid,${i.reason},${s.identityId}::uuid,${s.membershipId}::uuid) RETURNING *`;
        await audit(tx,s,"CommercialSyntheticAdjustmentRevocation",saved.id,"revoked",{decisionId:d.id},i.reason);
        return {kind:"ADJUSTMENT_REVOKED" as const,revocation:saved,replayed:false,...flags};
      }
      if(c.action==="executeAdjustment"){
        const i=c.input;
        if(x)return x.id===i.executionId&&x.proposalId===i.proposalId&&x.decisionId===i.decisionId&&x.revision===i.revision&&isActor(x,s)?
          {kind:"ADJUSTMENT_EXECUTED" as const,execution:x,snapshot:publicSnapshot(snap),replayed:true,...flags}:conflict;
        if(snap.revision!==i.revision||latest?.id!==i.proposalId)return stale;
        if(!latest||!d||d.id!==i.decisionId||d.decision!=="APPROVE"||r||snap.state!=="READY"||latest.revision!==i.revision)return held;
        if([f.actorIdentityId,latest.actorIdentityId,d.actorIdentityId].includes(s.identityId)||!await activeActor(tx,s,latest,adjustmentGrants.prepare)||!await activeActor(tx,s,d,adjustmentGrants.review))return denied;
        const reversalId=randomUUID(),replacementId=latest.replacementCents>0?randomUUID():null;
        const paymentReversalId=f.kind==="PAYMENT"?reversalId:null,creditReversalId=f.kind==="CREDIT"?reversalId:null;
        const replacementPaymentId=f.kind==="PAYMENT"?replacementId:null,replacementCreditId=f.kind==="CREDIT"?replacementId:null;
        const [saved]=await tx.$queryRaw<Execution[]>`INSERT INTO "CommercialSyntheticAdjustmentExecution" ("id","fixtureId","proposalId","decisionId","revision","beforeCents","afterCents","paymentReversalId","creditReversalId","replacementPaymentId","replacementCreditId","actorIdentityId","actorMembershipId")
          VALUES (${i.executionId}::uuid,${f.id}::uuid,${latest.id}::uuid,${d.id}::uuid,${i.revision},${latest.beforeCents},${latest.afterCents},${paymentReversalId}::uuid,${creditReversalId}::uuid,
            ${replacementPaymentId}::uuid,${replacementCreditId}::uuid,${s.identityId}::uuid,${s.membershipId}::uuid) RETURNING *`;
        if(f.kind==="PAYMENT")await tx.$executeRaw`INSERT INTO "CommercialPaymentReversal" ("id","paymentId","reason","createdByIdentityId")
          VALUES (${reversalId}::uuid,${f.originalPaymentId}::uuid,${adjustmentReason},${s.identityId}::uuid)`;
        else await tx.$executeRaw`INSERT INTO "CommercialCreditReversal" ("id","creditId","reason","createdByIdentityId")
          VALUES (${reversalId}::uuid,${f.originalCreditId}::uuid,${adjustmentReason},${s.identityId}::uuid)`;
        if(replacementId)await postEntry(tx,s,f.kind,replacementId,latest.replacementCents,"replacement");
        await audit(tx,s,"CommercialSyntheticAdjustmentExecution",saved.id,"executed",{proposalId:latest.id,decisionId:d.id,revision:i.revision,
          beforeCents:saved.beforeCents,afterCents:saved.afterCents,paymentReversalId,creditReversalId,replacementPaymentId,replacementCreditId});
        const after=await snapshot(tx,s);
        if(after?.state!=="EXECUTED"||currentBalance(after)!==saved.afterCents)throw Error("Atomic synthetic adjustment did not tie out");
        return {kind:"ADJUSTMENT_EXECUTED" as const,execution:saved,snapshot:publicSnapshot(after),replayed:false,...flags};
      }
      const i=c.input;
      if(v)return v.id===i.verificationId&&v.executionId===i.executionId&&v.revision===i.revision&&v.reason===i.reason&&isActor(v,s)?{kind:"ADJUSTMENT_VERIFIED" as const,verification:v,replayed:true,...flags}:conflict;
      if(!x||x.id!==i.executionId||snap.revision!==i.revision)return stale;
      if(snap.state!=="EXECUTED"||!latest||!d||[f.actorIdentityId,latest.actorIdentityId,d.actorIdentityId,x.actorIdentityId].includes(s.identityId))return denied;
      const [saved]=await tx.$queryRaw<Verification[]>`INSERT INTO "CommercialSyntheticAdjustmentVerification" ("id","executionId","revision","balanceCents","reason","actorIdentityId","actorMembershipId")
        VALUES (${i.verificationId}::uuid,${x.id}::uuid,${i.revision},${currentBalance(snap)},${i.reason},${s.identityId}::uuid,${s.membershipId}::uuid) RETURNING *`;
      await audit(tx,s,"CommercialSyntheticAdjustmentVerification",saved.id,"verified",{executionId:x.id,revision:saved.revision,balanceCents:saved.balanceCents},i.reason);
      return {kind:"ADJUSTMENT_VERIFIED" as const,verification:saved,replayed:false,...flags};
    },{maxWait:5000,timeout:25000});
  }catch{return {kind:"HELD_OR_UNAVAILABLE" as const};}
}
