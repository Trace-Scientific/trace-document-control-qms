import { z } from "zod";
import { db } from "../db";
import { sha256Json } from "../reporting/report-integrity";
import { PlatformAuthorizationError, requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { SubscriptionConflictError, SubscriptionNotFoundError } from "./subscriptions";
import { inspectCreditApplicationEvidence } from "./quickbooks-credit-application";
import type { Prisma } from "@prisma/client";

const id = z.string().regex(/^[0-9]{1,200}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const scope = z.object({ connectionId: z.string().uuid(), externalCreditMemoId: id, externalApplicationId: id }).strict();
export const creditObservationRecordInput = scope.extend({
  action: z.literal("RECORD"), submissionId: z.string().uuid(), expectedDigest: digest, reason: z.string().trim().min(1).max(1000), confirmed: z.literal(true),
});
export const creditObservationDecisionInput = z.object({
  action: z.literal("DECIDE"), connectionId: z.string().uuid(), observationId: z.string().uuid(), expectedDigest: digest,
  decision: z.enum(["ACKNOWLEDGED","FOLLOW_UP_REQUIRED","WITHDRAWN"]), reason: z.string().trim().min(1).max(1000), dueAt: z.string().date().nullable(), confirmed: z.literal(true),
}).strict().superRefine((v,ctx) => {
  if ((v.decision === "FOLLOW_UP_REQUIRED") !== (v.dueAt !== null)) ctx.addIssue({code:"custom",path:["dueAt"],message:"Only follow-up requires a due date"});
});
export const creditObservationPreviewInput = scope.extend({action:z.literal("PREVIEW")});
type Scope = z.infer<typeof scope>;
type Local = { invoiceId:string; invoiceNumber:string; customerAccountId:string; status:string; currency:string; remainingCents:string; customerMatches:boolean; hasCredits:boolean };
export async function previewCreditObservation(context:PlatformAuthorizationContext,input:Scope){
  requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
  const v=scope.parse(input);
  const evidence=await inspectCreditApplicationEvidence(context,v.connectionId,v.externalCreditMemoId,v.externalApplicationId);
  const {memo,application,candidateInvoiceId}=evidence;
  const [local]=candidateInvoiceId?await db.$queryRaw<Local[]>`
    SELECT i."id" AS "invoiceId",i."invoiceNumber"::text,i."customerAccountId",i."status",i."currency",commercial_invoice_remaining(i."id")::text AS "remainingCents",
    EXISTS(SELECT 1 FROM "CommercialAccountingCustomerMap" c WHERE c."connectionId"=m."connectionId" AND c."customerAccountId"=i."customerAccountId" AND c."externalCustomerId"=${memo.externalCustomerId}) AS "customerMatches",
    EXISTS(SELECT 1 FROM "CommercialInvoiceCredit" c WHERE c."invoiceId"=i."id") AS "hasCredits"
    FROM "CommercialAccountingInvoiceMap" m JOIN "CommercialInvoice" i ON i."id"=m."invoiceId" WHERE m."connectionId"=${v.connectionId}::uuid AND m."externalInvoiceId"=${candidateInvoiceId}
  `:[];
  const [mapping]=await db.$queryRaw<{creditId:string}[]>`
    SELECT "creditId" FROM "CommercialAccountingCreditMap" WHERE "connectionId"=${v.connectionId}::uuid AND "externalCreditMemoId"=${v.externalCreditMemoId}
  `;
  const blockers=new Set([...evidence.blockers,"PROVIDER_APPLICATION_VALIDATION_REQUIRED"]);
  if(!local)blockers.add("INVOICE_MAPPING_REQUIRED");
  else{
    if(!local.customerMatches||local.status!=="ISSUED"||local.currency!==memo.currency)blockers.add("INVOICE_ELIGIBILITY_MISMATCH");
    if(local.hasCredits)blockers.add("EXISTING_CREDIT_REVIEW_REQUIRED");
    if(Number(local.remainingCents)<Math.round(memo.totalAmount*100))blockers.add("CREDIT_EXCEEDS_BALANCE");
  }
  if(mapping)blockers.add("CREDIT_ALREADY_MAPPED");
  if(memo.balance!==0)blockers.add("MEMO_BALANCE_UNVERIFIED");
  if(!z.string().date().safeParse(memo.transactionDate).success||memo.transactionDate>new Date().toISOString().slice(0,10))blockers.add("INVALID_TRANSACTION_DATE");
  const {verifiedAt: _verifiedAt,...memoSource}=memo;
  void _verifiedAt;
  const snapshot={
    externalCreditMemoId:v.externalCreditMemoId,externalApplicationId:v.externalApplicationId,
    memo:{version:memo.externalVersion,transactionDate:memo.transactionDate,customerId:memo.externalCustomerId,currency:memo.currency,totalAmount:memo.totalAmount,balance:memo.balance,remainingCredit:memo.remainingCredit,sourceDigest:sha256Json(memoSource)},
    application:{version:application.externalVersion,customerId:application.externalCustomerId,currency:application.currency,totalAmount:application.totalAmount,unappliedAmount:application.unappliedAmount,lineCount:application.lineCount,linkCount:application.links.length,links:application.links.slice(0,30),sourceDigest:application.sourceDigest},
    candidateInvoiceId,local:local??null,mappedCreditId:mapping?.creditId??null,blockers:[...blockers].sort(),
    providerValidationRequired:true as const,preparationEligible:false as const,executionEnabled:false as const,
  };
  // No raw provider response or credentials are persisted. The full normalized
  // provider digests still bind changes beyond the displayed sample.
  return {snapshot,evidenceDigest:sha256Json(snapshot),observedAt:evidence.verifiedAt};
}
type Preview=Awaited<ReturnType<typeof previewCreditObservation>>;
type ObservationRow={id:string;externalCreditMemoId:string;externalApplicationId:string;sequence:number;evidenceDigest:string;snapshot:Preview["snapshot"];observedAt:Date;reason:string;actorIdentityId:string;createdAt:Date;decision:string|null;decisionReason:string|null;decisionAt:Date|null;dueAt:string|null;decisionActorIdentityId:string|null};
export async function listCreditObservations(context:PlatformAuthorizationContext,connectionId:string,page:number,view:"pending"|"follow-up"|"all"){
  requirePlatformAuthorization(context,{permission:"platform.subscription.read"});
  z.string().uuid().parse(connectionId);
  const rows=await db.$queryRaw<ObservationRow[]>`
    SELECT o."id",o."externalCreditMemoId",o."externalApplicationId",o."sequence",o."evidenceDigest",o."snapshot",o."observedAt",o."reason",o."actorIdentityId",o."createdAt",
    d."decision",d."reason" AS "decisionReason",d."createdAt" AS "decisionAt",d."dueAt"::text,d."actorIdentityId" AS "decisionActorIdentityId"
    FROM "CommercialAccountingCreditObservation" o JOIN "CommercialAccountingConnection" a ON a."id"=o."connectionId"
    LEFT JOIN "CommercialAccountingCreditObservationDecision" d ON d."observationId"=o."id"
    WHERE o."connectionId"=${connectionId}::uuid AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
    AND (${view}='all' OR (${view}='pending' AND d."decision" IS NULL) OR (${view}='follow-up' AND d."decision"='FOLLOW_UP_REQUIRED' AND NOT EXISTS (
      SELECT 1 FROM "CommercialAccountingCreditObservation" n WHERE n."connectionId"=o."connectionId" AND n."externalCreditMemoId"=o."externalCreditMemoId" AND n."sequence">o."sequence")))
    ORDER BY CASE WHEN ${view}='follow-up' THEN d."dueAt" END ASC NULLS LAST,o."createdAt" DESC,o."id" DESC LIMIT 51 OFFSET ${(page-1)*50}
  `;
  return {rows:rows.slice(0,50).map(r=>({...r,overdue:view==="follow-up"&&r.dueAt!==null&&r.dueAt<new Date().toISOString().slice(0,10),canWithdraw:r.decision===null&&r.actorIdentityId===context.platformIdentityId,canReview:r.decision===null&&r.actorIdentityId!==context.platformIdentityId})),hasMore:rows.length>50,page,providerValidationRequired:true,executionEnabled:false};
}
async function lockScope(tx:Prisma.TransactionClient,connectionId:string,memoId:string){
  await tx.$queryRaw`SELECT lock_credit_observation_scope(${connectionId}::uuid,${memoId}) IS NULL AS locked`;
}
async function receipt(connectionId:string,submissionId:string){
  const [row]=await db.$queryRaw<{id:string;actorIdentityId:string;actorMembershipId:string;evidenceDigest:string;reason:string;externalCreditMemoId:string;externalApplicationId:string}[]>`
    SELECT "id","actorIdentityId","actorMembershipId","evidenceDigest","reason","externalCreditMemoId","externalApplicationId"
    FROM "CommercialAccountingCreditObservation" WHERE "connectionId"=${connectionId}::uuid AND "submissionId"=${submissionId}::uuid
  `;
  return row??null;
}
async function requireActiveReviewer(context:PlatformAuthorizationContext){
  requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
  requirePlatformAuthorization(context,{permission:"platform.subscription.read"});
  const [row]=await db.$queryRaw<{active:boolean}[]>`
    SELECT accounting_statement_reviewer_active(${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid) AS active
  `;
  if(!row?.active)throw new PlatformAuthorizationError("missing_permission");
}
export async function recordCreditObservation(context:PlatformAuthorizationContext,input:unknown){
  await requireActiveReviewer(context);
  if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true")throw new SubscriptionConflictError("Sandbox administration disabled");
  const v=creditObservationRecordInput.parse(input);
  const same=(row:NonNullable<Awaited<ReturnType<typeof receipt>>>)=>row.actorIdentityId===context.platformIdentityId&&row.actorMembershipId===context.platformMembershipId&&row.evidenceDigest===v.expectedDigest&&row.reason===v.reason&&row.externalCreditMemoId===v.externalCreditMemoId&&row.externalApplicationId===v.externalApplicationId;
  const saved=await receipt(v.connectionId,v.submissionId);
  if(saved){if(!same(saved))throw new SubscriptionConflictError("Submission conflicts with recorded observation");return {id:saved.id,replayed:true};}
  const current=await previewCreditObservation(context,{connectionId:v.connectionId,externalCreditMemoId:v.externalCreditMemoId,externalApplicationId:v.externalApplicationId});
  if(current.evidenceDigest!==v.expectedDigest)throw new SubscriptionConflictError("Credit application or local evidence changed. Inspect again.");
  return db.$transaction(async tx=>{
    const key="credit-observation-submission:"+v.connectionId.toLowerCase()+":"+v.submissionId.toLowerCase();
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0)) IS NULL AS locked`;
    await lockScope(tx,v.connectionId,v.externalCreditMemoId);
    const [again]=await tx.$queryRaw<NonNullable<Awaited<ReturnType<typeof receipt>>>[]>`
      SELECT "id","actorIdentityId","actorMembershipId","evidenceDigest","reason","externalCreditMemoId","externalApplicationId"
      FROM "CommercialAccountingCreditObservation" WHERE "connectionId"=${v.connectionId}::uuid AND "submissionId"=${v.submissionId}::uuid
    `;
    if(again){if(!same(again))throw new SubscriptionConflictError("Submission conflicts with recorded observation");return {id:again.id,replayed:true};}
    const [prior]=await tx.$queryRaw<{sequence:number;decision:string|null}[]>`
      SELECT o."sequence",d."decision" FROM "CommercialAccountingCreditObservation" o LEFT JOIN "CommercialAccountingCreditObservationDecision" d ON d."observationId"=o."id"
      WHERE o."connectionId"=${v.connectionId}::uuid AND o."externalCreditMemoId"=${v.externalCreditMemoId} ORDER BY o."sequence" DESC LIMIT 1
    `;
    if(prior&&!prior.decision)throw new SubscriptionConflictError("Resolve the existing pending observation before recording another");
    const [row]=await tx.$queryRaw<{id:string}[]>`
      INSERT INTO "CommercialAccountingCreditObservation" ("connectionId","externalCreditMemoId","externalApplicationId","sequence","submissionId","evidenceDigest","snapshot","observedAt","reason","actorIdentityId","actorMembershipId")
      VALUES (${v.connectionId}::uuid,${v.externalCreditMemoId},${v.externalApplicationId},${(prior?.sequence??0)+1},${v.submissionId}::uuid,${current.evidenceDigest},${JSON.stringify(current.snapshot)}::jsonb,${current.observedAt}::timestamptz,${v.reason},${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid) RETURNING id
    `;
    await audit(tx,context,v.connectionId,row.id,"accounting.credit.observation.recorded",v.reason,current.evidenceDigest);
    return {id:row.id,replayed:false};
  });
}
async function audit(tx:Prisma.TransactionClient,c:PlatformAuthorizationContext,connectionId:string,observationId:string,action:string,reason:string,evidenceDigest:string){
  await tx.$executeRaw`
    INSERT INTO "PlatformAuditEvent" ("id","actorIdentityId","actorMembershipId","action","entityType","entityId","reason","metadata")
    VALUES (gen_random_uuid(),${c.platformIdentityId}::uuid,${c.platformMembershipId}::uuid,${action},'CommercialAccountingCreditObservation',${observationId}::uuid,${reason},
    ${JSON.stringify({connectionId,evidenceDigest,providerValidated:false,ledgerChanged:false,executionEnabled:false})}::jsonb)
  `;
}
export async function decideCreditObservation(context:PlatformAuthorizationContext,input:unknown){
  await requireActiveReviewer(context);
  if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true")throw new SubscriptionConflictError("Sandbox administration disabled");
  const v=creditObservationDecisionInput.parse(input);
  const [row]=await db.$queryRaw<{id:string;externalCreditMemoId:string;externalApplicationId:string;evidenceDigest:string;actorIdentityId:string}[]>`
    SELECT o."id",o."externalCreditMemoId",o."externalApplicationId",o."evidenceDigest",o."actorIdentityId" FROM "CommercialAccountingCreditObservation" o JOIN "CommercialAccountingConnection" a ON a."id"=o."connectionId"
    WHERE o."id"=${v.observationId}::uuid AND o."connectionId"=${v.connectionId}::uuid AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
  `;
  if(!row)throw new SubscriptionNotFoundError();
  if(row.evidenceDigest!==v.expectedDigest||(v.decision==="WITHDRAWN")!==(row.actorIdentityId===context.platformIdentityId))throw new SubscriptionConflictError("Recorded evidence and reviewer separation required");
  const [priorDecision]=await db.$queryRaw<{matches:boolean}[]>`
    SELECT ("decision"=${v.decision} AND "reason"=${v.reason} AND "dueAt" IS NOT DISTINCT FROM ${v.dueAt}::date
      AND "actorIdentityId"=${context.platformIdentityId}::uuid AND "actorMembershipId"=${context.platformMembershipId}::uuid) AS matches
    FROM "CommercialAccountingCreditObservationDecision" WHERE "observationId"=${row.id}::uuid
  `;
  if(priorDecision){if(priorDecision.matches)return {id:row.id,replayed:true};throw new SubscriptionConflictError("Observation already decided");}
  if(v.dueAt&&v.dueAt<new Date().toISOString().slice(0,10))throw new SubscriptionConflictError("Follow-up deadline must be current or future");
  let reobservedAt:string|null=null;
  if(v.decision==="ACKNOWLEDGED"){
    const fresh=await previewCreditObservation(context,{connectionId:v.connectionId,externalCreditMemoId:row.externalCreditMemoId,externalApplicationId:row.externalApplicationId});
    if(fresh.evidenceDigest!==row.evidenceDigest)throw new SubscriptionConflictError("Evidence changed; return for follow-up rather than acknowledging");
    reobservedAt=fresh.observedAt;
  }
  return db.$transaction(async tx=>{
    await lockScope(tx,v.connectionId,row.externalCreditMemoId);
    const [existing]=await tx.$queryRaw<{matches:boolean}[]>`
      SELECT ("decision"=${v.decision} AND "reason"=${v.reason} AND "dueAt" IS NOT DISTINCT FROM ${v.dueAt}::date
        AND "actorIdentityId"=${context.platformIdentityId}::uuid AND "actorMembershipId"=${context.platformMembershipId}::uuid) AS matches
      FROM "CommercialAccountingCreditObservationDecision" WHERE "observationId"=${row.id}::uuid
    `;
    if(existing){if(existing.matches)return {id:row.id,replayed:true};throw new SubscriptionConflictError("Observation already decided");}
    await tx.$executeRaw`
      INSERT INTO "CommercialAccountingCreditObservationDecision" ("observationId","decision","evidenceDigest","reason","dueAt","reobservedAt","actorIdentityId","actorMembershipId")
      VALUES (${row.id}::uuid,${v.decision},${row.evidenceDigest},${v.reason},${v.dueAt}::date,${reobservedAt}::timestamptz,${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid)
    `;
    await audit(tx,context,v.connectionId,row.id,"accounting.credit.observation."+v.decision.toLowerCase(),v.reason,row.evidenceDigest);
    return {id:row.id,replayed:false};
  });
}
