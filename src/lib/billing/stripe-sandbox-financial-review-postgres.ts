import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { isoInstant, paymentUuid } from "./hosted-payment-connection";
import type { HostedCheckoutScope } from "./hosted-payment-checkout";
import { heldBySandboxRetry, hostedSandboxDigest, hostedSandboxTransactionOptions, lockHostedSandboxInvoiceSnapshot, lockHostedSandboxScope, type HostedSandboxReservationRow } from "./hosted-payment-postgres-checkout";
import { workbenchReviewerPageSize,workbenchReviewerRole,workbenchReviewerSearch,type workbenchHistoryKinds } from "./stripe-sandbox-workbench-input";
import { financialExceptionStatus } from "./stripe-sandbox-exception-status";
import { lockFinancialActor } from "./stripe-sandbox-acceptance-postgres";
import { lockStripeFinancialMerchant } from "./stripe-sandbox-financial-lock";
import { stripeFinancialTarget, validateStripeFinancialObservation, summarizeStripeFinancialEvidence, type StripeFinancialTarget, type StripeFinancialEvidence } from "./stripe-sandbox-financial-evidence";
import { stripeFinancialObservationDigest } from "./stripe-sandbox-financial-postgres";
import { financialEventFingerprint, stripeFinancialEvent, stripeFinancialWebhookPolicy } from "./stripe-sandbox-financial-webhook";
import { assessStripeFinancialReview, financialReviewMaxReceipts, type FinancialReviewFlag, type ReviewReceipt } from "./stripe-sandbox-financial-review";

import { assessCheckoutProof, planSettlementRehearsal, rehearsalEffects, type CheckoutProofRow, type RehearsalTotals } from "./stripe-sandbox-settlement-rehearsal";

import {planSandboxCommercialHandoff} from "./stripe-sandbox-commercial-handoff";
import {formatSandboxPaymentQueue} from "./sandbox-queue-export";
import { planSandboxLedgerPosting } from "./stripe-sandbox-ledger";

type Tx=Prisma.TransactionClient;
type LedgerPosting=RehearsalTotals&{id:string;confirmationId:string;actorUserId:string;revisionSha256:string;originalCents:number;deltaCapturedCents:number;deltaRefundedCents:number;deltaDisputedLossCents:number;balanceBeforeCents:number;balanceAfterCents:number;createdAt:Date};
function postingView(row:LedgerPosting){return {id:row.id,receiptNumber:"SBX-"+row.id.toUpperCase(),confirmationId:row.confirmationId,actorUserId:row.actorUserId,originalCents:row.originalCents,capturedCents:row.capturedCents,refundedCents:row.refundedCents,disputedLossCents:row.disputedLossCents,netCents:row.netCents,deltaCapturedCents:row.deltaCapturedCents,deltaRefundedCents:row.deltaRefundedCents,deltaDisputedLossCents:row.deltaDisputedLossCents,balanceBeforeCents:row.balanceBeforeCents,balanceAfterCents:row.balanceAfterCents,createdAt:row.createdAt.toISOString()};}
const postingGrant="billing.sandbox.financial.post";
const reconciliationGrant="billing.sandbox.financial.reconcile";
type Closeout={id:string;postingId:string;attemptId:string;actorUserId:string;revisionSha256:string;createdAt:Date};
const closeoutView=(r:Closeout)=>({...r,createdAt:r.createdAt.toISOString()});
type RehearsalProposal=RehearsalTotals&{id:string;revisionSha256:string;proposerUserId:string;previousId:string|null;effects:unknown;createdAt:Date};
type ConfirmedRehearsal=RehearsalProposal&{actorUserId:string;confirmedAt:Date};
type WorkbenchHistoryKind=typeof workbenchHistoryKinds[number];
type WorkbenchHistoryRow={id:string;at:string;actorUserId:string|null;event:string;detail:string;state?:string;approvalId?:string;collectorUserId?:string;expiresAt?:string;revoked?:boolean;used?:boolean;revokedAt?:string;revocationReason?:string;revokedBy?:string;assigneeUserId?:string;dueAt?:string;revisionSha256?:string};
type Reservation=HostedSandboxReservationRow&{organizationId:string;providerSessionId:string;providerPaymentId:string};
type Attempt={id:string;approvalId:string;actorUserId:string;createdAt:Date;observedAt:Date|null;kind:string|null;holdReason:string|null;evidence:unknown;evidenceSha256:string|null};
type ReceiptRow={id:bigint;eventId:string;kind:string;eventType:string;objectId:string;chargeId:string;paymentIntentId:string;amountCents:number;currency:string;status:string;
  objectCreated:bigint;eventCreated:bigint;createdAt:Date;eventFingerprint:string;rawBodySha256:string;conflict:boolean};
const decisionSchema=z.enum(["KEEP_HELD","ACKNOWLEDGE_MATCHED"]);
const reasonSchema=z.enum(["MATCHED_EVIDENCE","NEEDS_FRESH_LOOKUP","PROVIDER_EVIDENCE_CONFLICT","AWAITING_PROVIDER","FURTHER_REVIEW_REQUIRED"]);
type Decision=z.infer<typeof decisionSchema>;
type Reason=z.infer<typeof reasonSchema>;
type Review={id:string;attemptId:string;revisionSha256:string;reviewerUserId:string;decision:Decision;reason:Reason;createdAt:Date};
type ExceptionAction={id:string;attemptId:string;revisionSha256:string;previousId:string|null;action:"ASSIGN"|"FOLLOW_UP";actorUserId:string;assigneeUserId:string;dueAt:Date;reason:string;createdAt:Date};
const followUpReason=z.enum(["AWAITING_PROVIDER","NEEDS_FRESH_LOOKUP","EVIDENCE_CONFLICT","ESCALATED"]);
const sha=z.string().regex(/^[0-9a-f]{64}$/);
const readGrant="billing.sandbox.financial.review",approveGrant="billing.sandbox.financial.approve";

async function hasGrant(tx:Tx,org:string,user:string,key:string){
  const rows=await tx.$queryRaw<{key:string}[]>`
    SELECT p."key" FROM "UserRole" ur JOIN "RolePermission" rp ON rp."roleId"=ur."roleId" JOIN "Permission" p ON p."id"=rp."permissionId"
    WHERE ur."organizationId"=${org}::uuid AND ur."userId"=${user}::uuid AND ur."scopeType"='ORGANIZATION' AND ur."scopeId" IS NULL AND p."key"=${key}
    FOR SHARE OF ur,rp,p
  `;
  return rows.length>0;
}

async function hasBindingCollision(tx:Tx,target:StripeFinancialTarget,e:StripeFinancialEvidence){
  const [row]=await tx.$queryRaw<{exists:boolean}[]>`
    SELECT EXISTS(
      SELECT 1 FROM "StripeSandboxFinancialObservation" o JOIN "StripeSandboxFinancialAttempt" a ON a."id"=o."attemptId"
      JOIN "HostedSandboxCheckoutReservation" r ON r."id"=a."requestId"
      WHERE r."provider"='stripe' AND r."providerAccountId"=${target.providerAccountId} AND o."kind"='OBSERVED'
      AND ((a."requestId"=${target.requestId}::uuid AND ((o."evidence"->>'chargeId') IS DISTINCT FROM ${e.chargeId} OR (o."evidence"->>'paymentIntentId') IS DISTINCT FROM ${e.paymentIntentId}))
        OR (a."requestId"<>${target.requestId}::uuid AND ((o."evidence"->>'chargeId')=${e.chargeId} OR (o."evidence"->>'paymentIntentId')=${e.paymentIntentId})))
    ) AS "exists"
  `;
  return row.exists;
}
async function relevantReceipts(tx:Tx,target:StripeFinancialTarget,e:StripeFinancialEvidence){
  const ids=JSON.stringify([...e.refunds.map(r=>r.id),...e.disputes.map(d=>d.id)]);
  return tx.$queryRaw<ReceiptRow[]>`
    SELECT r."id",r."eventId",r."kind",r."eventType",r."objectId",r."chargeId",r."paymentIntentId",r."amountCents",r."currency",r."status",
      r."objectCreated",r."eventCreated",r."createdAt",r."eventFingerprint",r."rawBodySha256",
      (EXISTS(SELECT 1 FROM "StripeSandboxFinancialEventReceipt" x WHERE x."providerAccountId"=r."providerAccountId" AND x."eventId"=r."eventId" AND x."isConflict")
        OR EXISTS(SELECT 1 FROM "HostedSandboxWebhookReceipt" c WHERE c."provider"='stripe' AND c."providerAccountId"=r."providerAccountId" AND c."providerEventId"=r."eventId")) AS "conflict"
    FROM "StripeSandboxFinancialEventReceipt" r
    WHERE r."providerAccountId"=${target.providerAccountId} AND (r."chargeId"=${e.chargeId} OR r."paymentIntentId"=${e.paymentIntentId}
      OR r."objectId" IN (SELECT jsonb_array_elements_text(${ids}::jsonb)))
    ORDER BY r."id" LIMIT ${financialReviewMaxReceipts+1}
  `;
}
function asReview(row:Review){return {...row,createdAt:row.createdAt.toISOString()};}
function receiptValue(r:ReceiptRow,merchant:string):ReviewReceipt|null{
  const event=stripeFinancialEvent.safeParse({eventId:r.eventId,kind:r.kind,eventType:r.eventType,objectId:r.objectId,chargeId:r.chargeId,paymentIntentId:r.paymentIntentId,
    amountCents:r.amountCents,currency:r.currency,status:r.status,objectCreated:Number(r.objectCreated),eventCreated:Number(r.eventCreated)});
  if(!event.success)return null;
  return {event:event.data,recordedAt:r.createdAt.toISOString(),conflict:r.conflict,integrity:sha.safeParse(r.rawBodySha256).success&&financialEventFingerprint(merchant,event.data)===r.eventFingerprint};
}

/** Review-only. Current revisions are computed under the merchant and reservation
 * locks. Approval can only acknowledge exact independently observed evidence;
 * permanent ID reuse/cross-binding conflicts cannot be overridden here. */
function actionView(a:ExceptionAction){return {...a,dueAt:a.dueAt.toISOString(),createdAt:a.createdAt.toISOString()};}
async function currentAction(tx:Tx,request:string,revision:string){
  const [a]=await tx.$queryRaw<ExceptionAction[]>`
    SELECT "id","attemptId","revisionSha256","previousId","action","actorUserId","assigneeUserId","dueAt","reason","createdAt"
    FROM "StripeSandboxFinancialExceptionAction" WHERE "requestId"=${request}::uuid AND "revisionSha256"=${revision}
    ORDER BY "ordinal" DESC LIMIT 1
  `;
  return a??null;
}
export function createPostgresStripeFinancialReviewStore(client:PrismaClient,configuration:unknown,authorizedScope:HostedCheckoutScope){
  const policy=stripeFinancialWebhookPolicy(configuration);
  if(!policy)throw new Error("Explicit Stripe sandbox configuration required");
  const scope=Object.freeze({customerAccountId:paymentUuid.parse(authorizedScope.customerAccountId),userId:paymentUuid.parse(authorizedScope.userId)});
  const transaction=<T>(fn:(tx:Tx)=>Promise<T>)=>client.$transaction(async tx=>{await lockStripeFinancialMerchant(tx,policy.providerAccountId);return fn(tx);},hostedSandboxTransactionOptions);
  async function load(tx:Tx,requestId:string){
    const org=await lockHostedSandboxScope(tx,policy!,scope);
    if(!org||!await hasGrant(tx,org,scope.userId,readGrant))return null;
    const [r]=await tx.$queryRaw<Reservation[]>`
      SELECT r.*,s."providerSessionId",s."providerPaymentId" FROM "HostedSandboxCheckoutReservation" r JOIN "HostedSandboxCheckoutSession" s ON s."requestId"=r."id"
      WHERE r."id"=${requestId}::uuid AND r."customerAccountId"=${scope.customerAccountId}::uuid AND r."organizationId"=${org}::uuid
        AND r."provider"='stripe' AND r."providerAccountId"=${policy!.providerAccountId} FOR UPDATE OF r
    `;
    if(!r||r.providerPaymentId!==r.providerSessionId)return null;
    const target=stripeFinancialTarget.safeParse({provider:r.provider,providerAccountId:r.providerAccountId,requestId:r.id,providerIdempotencyKey:r.providerIdempotencyKey,
      providerSessionId:r.providerSessionId,amountCents:r.amountCents,currency:r.currency,reservedAt:r.createdAt.toISOString()});
    return target.success&&target.data.amountCents<=policy!.maxAmountCents?{row:r,target:target.data}:null;
  }
  async function context(tx:Tx,requestId:string,target:StripeFinancialTarget){
    const [a]=await tx.$queryRaw<Attempt[]>`
      SELECT a."id",a."approvalId",a."actorUserId",a."createdAt",o."createdAt" AS "observedAt",o."kind",o."holdReason",o."evidence",o."evidenceSha256"
      FROM "StripeSandboxFinancialAttempt" a LEFT JOIN "StripeSandboxFinancialObservation" o ON o."attemptId"=a."id"
      WHERE a."requestId"=${requestId}::uuid ORDER BY a."ordinal" DESC LIMIT 1
    `;
    if(!a)return null;
    const [clock]=await tx.$queryRaw<{now:Date}[]>`SELECT clock_timestamp() AS "now"`;
    let flags:FinancialReviewFlag[]=a.kind?["OBSERVATION_HELD"]:["OBSERVATION_PENDING"],receipts:ReceiptRow[]=[];
    let visibleEvents:ReviewReceipt[]=[],visibleReceiptCount=0;
    let financialEvidence:StripeFinancialEvidence|null=null;
    let financialSummary:(ReturnType<typeof summarizeStripeFinancialEvidence>&{capturedCents:number;refundedCents:number;currency:string})|null=null;
    if(a.kind){
      const observation=validateStripeFinancialObservation(a.kind==="OBSERVED"?{kind:"OBSERVED",evidence:a.evidence}:{kind:a.kind,reason:a.holdReason},target);
      const integrity=stripeFinancialObservationDigest(a.id,a.approvalId,requestId,observation)===a.evidenceSha256;
      if(!integrity)flags=["INTEGRITY_HOLD"];
      else if(observation.kind==="OBSERVED"&&a.observedAt){
        const bindingConflict=await hasBindingCollision(tx,target,observation.evidence);
        receipts=await relevantReceipts(tx,target,observation.evidence);
        const parsed=receipts.slice(0,financialReviewMaxReceipts).map(r=>receiptValue(r,target.providerAccountId));
        const known=parsed.filter((v):v is ReviewReceipt=>v!==null);
        flags=assessStripeFinancialReview(observation.evidence,known,{startedAt:a.createdAt.toISOString(),observedAt:a.observedAt.toISOString(),now:clock.now.toISOString(),bindingConflict,truncated:receipts.length>financialReviewMaxReceipts}).flags;
        if(known.length!==parsed.length&&!flags.includes("INTEGRITY_HOLD"))flags.push("INTEGRITY_HOLD");
        // A partial or ambiguous binding never reveals other accounts' evidence.
        if(!bindingConflict){
          financialEvidence=observation.evidence;
          financialSummary={...summarizeStripeFinancialEvidence(observation.evidence),capturedCents:observation.evidence.capturedCents,
            refundedCents:observation.evidence.refundedCents,currency:observation.evidence.currency};
          const exact=known.filter(r=>r.integrity&&r.event.chargeId===observation.evidence.chargeId&&r.event.paymentIntentId===observation.evidence.paymentIntentId);
          visibleReceiptCount=exact.length;visibleEvents=exact.slice(-50);
        }
      }
    }
    if(await heldBySandboxRetry(tx,requestId))flags.push("RETRY_ANCESTOR_CONFLICT");
    flags.sort();
    const status=flags.length?"HELD" as const:"MATCHED" as const;
    const revisionSha256=hostedSandboxDigest(JSON.stringify(["stripe-financial-review-v1",target.providerAccountId,requestId,a.id,a.evidenceSha256,
      flags,receipts.map(r=>[r.id.toString(),r.eventFingerprint,r.rawBodySha256,r.conflict])]));
    const [prior]=await tx.$queryRaw<Review[]>`
      SELECT "id","attemptId","revisionSha256","reviewerUserId","decision","reason","createdAt" FROM "StripeSandboxFinancialReview"
      WHERE "requestId"=${requestId}::uuid AND "revisionSha256"=${revisionSha256}
    `;
    return {attempt:a,status,flags,revisionSha256,financialSummary,financialEvidence,now:clock.now,receiptCount:visibleReceiptCount,truncated:receipts.length>financialReviewMaxReceipts,
      events:visibleEvents,review:prior?asReview(prior):null};
  }
  async function rehearsalContext(tx:Tx,found:NonNullable<Awaited<ReturnType<typeof load>>>,current?:Awaited<ReturnType<typeof context>>){
    const request=found.row.id,c=current===undefined?await context(tx,request,found.target):current;
    const [previous]=await tx.$queryRaw<ConfirmedRehearsal[]>`
      SELECT p.*,j."actorUserId",j."createdAt" AS "confirmedAt" FROM "StripeSandboxSettlementConfirmation" j
      JOIN "StripeSandboxSettlementProposal" p ON p."id"=j."proposalId"
      WHERE j."requestId"=${request}::uuid ORDER BY j."ordinal" DESC LIMIT 1
    `;
    const prior=previous?{id:previous.id,capturedCents:previous.capturedCents,refundedCents:previous.refundedCents,disputedLossCents:previous.disputedLossCents,netCents:previous.netCents,confirmedAt:previous.confirmedAt.toISOString(),actorUserId:previous.actorUserId}:null;
    const held=(flags:string[])=>({kind:"HELD" as const,flags,prior});
    if(!c||!c.financialEvidence)return held(c?.flags??["NO_ATTEMPT"]);
    const rows=await tx.$queryRaw<CheckoutProofRow[]>`
      SELECT r."id",r."providerEventId",r."requestId",r."boundRequestId",r."providerPaymentId",r."amountCents",r."currency",r."status",r."decision",r."eventFingerprint",r."rawBodySha256",r."signedAt",r."createdAt",
        (EXISTS(SELECT 1 FROM "HostedSandboxWebhookConflict" x WHERE x."receiptId"=r."id")
         OR EXISTS(SELECT 1 FROM "StripeSandboxFinancialEventReceipt" x WHERE x."providerAccountId"=r."providerAccountId" AND x."eventId"=r."providerEventId")) AS "conflict"
      FROM "HostedSandboxWebhookReceipt" r WHERE r."provider"='stripe' AND r."providerAccountId"=${found.target.providerAccountId}
        AND (r."requestId"=${request}::uuid OR r."boundRequestId"=${request}::uuid OR r."providerPaymentId"=${found.target.providerSessionId})
      ORDER BY r."id" LIMIT 501
    `;
    const [foreign]=await tx.$queryRaw<{conflict:boolean}[]>`
      SELECT EXISTS(SELECT 1 FROM "HostedSandboxWebhookConflict" x JOIN "HostedSandboxWebhookReceipt" r ON r."id"=x."receiptId"
      WHERE r."provider"='stripe' AND r."providerAccountId"=${found.target.providerAccountId}
      AND (x."requestId"=${request}::uuid OR x."providerPaymentId"=${found.target.providerSessionId})) AS "conflict"
    `;
    const flags=[...c.flags.filter(f=>f!=="NO_FINANCIAL_ACTIVITY"),...assessCheckoutProof(found.target,rows,c.attempt.createdAt,foreign.conflict)];
    if(flags.length)return held(flags.sort());
    const plan=planSettlementRehearsal(c.financialEvidence,previous?.effects??[]);
    if(plan.kind==="HELD")return held([plan.reason]);
    const revision=hostedSandboxDigest(JSON.stringify(["stripe-sandbox-settlement-rehearsal-v1",c.revisionSha256,previous?.id??null,rows.map(r=>[r.id.toString(),r.eventFingerprint,r.rawBodySha256]),plan.effects]));
    const [proposal]=await tx.$queryRaw<RehearsalProposal[]>`SELECT * FROM "StripeSandboxSettlementProposal" WHERE "requestId"=${request}::uuid AND "revisionSha256"=${revision}`;
    return {kind:plan.kind,flags:[],prior,revision,attempt:c.attempt,plan,proposal:proposal??null};
  }
  async function rehearsalActor(tx:Tx,found:NonNullable<Awaited<ReturnType<typeof load>>>,actor:string,grant:string){
    return actor!==found.row.userId&&await lockFinancialActor(tx,found.row.organizationId,actor,grant);
  }
  async function postingContext(tx:Tx,found:NonNullable<Awaited<ReturnType<typeof load>>>,current?:Awaited<ReturnType<typeof context>>){
    const request=found.row.id;
    const [posted]=await tx.$queryRaw<(LedgerPosting&{effects:unknown})[]>`
      SELECT j.*,p."effects" FROM "StripeSandboxLedgerPosting" j JOIN "StripeSandboxSettlementProposal" p ON p."id"=j."confirmationId"
      WHERE j."requestId"=${request}::uuid ORDER BY j."ordinal" DESC LIMIT 1
    `;
    const prior=posted?postingView(posted):null;
    const held=(reason:string)=>({kind:"HELD" as const,reason,prior});
    const c=await rehearsalContext(tx,found,current);
    if(c.kind==="HELD")return held("EVIDENCE_HELD");
    if(c.kind!=="NO_CHANGE"||!c.prior)return held("CONFIRM_CURRENT_REHEARSAL");
    const [confirmation]=await tx.$queryRaw<(ConfirmedRehearsal&{collectorUserId:string})[]>`
      SELECT p.*,j."actorUserId",j."createdAt" AS "confirmedAt" FROM "StripeSandboxSettlementConfirmation" j
      JOIN "StripeSandboxSettlementProposal" p ON p."id"=j."proposalId"
      WHERE j."requestId"=${request}::uuid AND j."proposalId"=${c.prior.id}::uuid
    `;
    if(!confirmation)return held("CONFIRM_CURRENT_REHEARSAL");
    const invoice=await lockHostedSandboxInvoiceSnapshot(tx,scope.customerAccountId,found.row.invoiceId);
    if(!invoice||invoice.revision!==found.row.revision||invoice.remainingCents!==String(found.row.amountCents)||invoice.currency!==found.row.currency)return held("INVOICE_CHANGED");
    const plan=planSandboxLedgerPosting(found.row.amountCents,confirmation.effects,confirmation,posted?.effects??[],posted);
    if(plan.kind==="HELD")return held(plan.reason);
    const parsed=rehearsalEffects.safeParse(confirmation.effects);
    if(!parsed.success||JSON.stringify(parsed.data)!==JSON.stringify(c.plan.effects))return held("CONFIRMED_EFFECT_MISMATCH");
    const revision=hostedSandboxDigest(JSON.stringify(["stripe-sandbox-ledger-posting-v1",c.revision,confirmation.id,posted?.id??null,invoice.revision,plan.effects,plan.totals]));
    const independent=![found.row.userId,c.attempt.actorUserId,confirmation.collectorUserId,confirmation.proposerUserId,confirmation.actorUserId].includes(scope.userId);
    return {kind:plan.kind,prior,revision,plan,confirmation,attemptId:c.attempt.id,independent};
  }
  async function reconciliationContext(tx:Tx,found:NonNullable<Awaited<ReturnType<typeof load>>>,current?:Awaited<ReturnType<typeof context>>){
    const request=found.row.id;
    const [last]=await tx.$queryRaw<Closeout[]>`SELECT "id","postingId","attemptId","actorUserId","revisionSha256","createdAt" FROM "StripeSandboxReconciliationCloseout" WHERE "requestId"=${request}::uuid ORDER BY "ordinal" DESC LIMIT 1`;
    const historical=last?closeoutView(last):null;
    const c=await postingContext(tx,found,current);
    const base={mode:"SANDBOX" as const,requestId:request,rootRequestId:found.row.retryOfRequestId??request,currency:found.row.currency,historical,ledger:c.prior};
    if(c.kind==="HELD")return {...base,kind:"HELD" as const,reason:c.reason};
    if(c.kind!=="NO_CHANGE"||!c.prior||c.prior.confirmationId!==c.confirmation.id)return {...base,kind:"HELD" as const,reason:"POST_CURRENT_SYNTHETIC_EFFECTS"};
    // Re-use the existing exact current-evidence, signed receipt, invoice
    // revision and cumulative effects checks. Any changed revision reopens.
    const revision=hostedSandboxDigest(JSON.stringify(["stripe-sandbox-reconciliation-v1",request,base.rootRequestId,c.revision,c.prior.id,c.attemptId]));
    const [actor]=await tx.$queryRaw<{independent:boolean}[]>`SELECT stripe_sandbox_reconciliation_independent(${request}::uuid,${scope.userId}::uuid) AS "independent"`;
    const canClose=actor.independent&&await lockFinancialActor(tx,found.row.organizationId,scope.userId,reconciliationGrant);
    return {...base,kind:last?.revisionSha256===revision?"CLOSED" as const:"READY" as const,revision,postingId:c.prior.id,attemptId:c.attemptId,
      commercialBalanceCents:found.row.amountCents,shadowBalanceCents:c.prior.balanceAfterCents,canClose:last?.revisionSha256!==revision&&canClose};
  }
  async function exceptionView(tx:Tx,request:string,c:NonNullable<Awaited<ReturnType<typeof context>>>){
    const action=c.status==="HELD"?await currentAction(tx,request,c.revisionSha256):null;
    return {status:financialExceptionStatus(c.status,action?.dueAt??null,c.now),assignment:action?actionView(action):null};
  }
  async function appendAction(tx:Tx,request:string,found:NonNullable<Awaited<ReturnType<typeof load>>>,c:NonNullable<Awaited<ReturnType<typeof context>>>,
    previous:string|null,action:"ASSIGN"|"FOLLOW_UP",assignee:string,due:Date,reason:string){
    const [row]=await tx.$queryRaw<{id:string}[]>`
      INSERT INTO "StripeSandboxFinancialExceptionAction" ("requestId","attemptId","customerAccountId","organizationId","ownerUserId","revisionSha256","previousId","action","actorUserId","assigneeUserId","dueAt","reason")
      VALUES (${request}::uuid,${c.attempt.id}::uuid,${scope.customerAccountId}::uuid,${found.row.organizationId}::uuid,${found.row.userId}::uuid,
      ${c.revisionSha256},${previous}::uuid,${action},${scope.userId}::uuid,${assignee}::uuid,${due},${reason}) RETURNING "id"
    `;
    return {kind:"RECORDED",actionId:row.id} as const;
  }
  async function access(tx:Tx){
    const org=await lockHostedSandboxScope(tx,policy!,scope);
    if(!org||!await hasGrant(tx,org,scope.userId,readGrant))return null;
    return {org,actorUserId:scope.userId,
      canAuthorize:await hasGrant(tx,org,scope.userId,"billing.sandbox.financial.authorize"),
      canAssign:await hasGrant(tx,org,scope.userId,"billing.sandbox.financial.assign"),
      canApprove:await hasGrant(tx,org,scope.userId,approveGrant)};
  }
  return {
    async commercialHandoffPreview(requestValue:string){
      const id=paymentUuid.safeParse(requestValue);if(!id.success)return null;
      return transaction(async tx=>{
        const found=await load(tx,id.data);if(!found||!await lockFinancialActor(tx,found.row.organizationId,scope.userId))return null;
        const c=await reconciliationContext(tx,found);
        const held=(reason:string)=>({mode:"SANDBOX" as const,executable:false as const,commercialLedgerChanged:false as const,currency:found.row.currency,kind:"HELD" as const,reason});
        if(c.kind==="HELD")return held(c.reason);
        if(c.kind!=="CLOSED"||!c.historical||!c.ledger)return held("CURRENT_RECONCILIATION_REQUIRED");
        if(!await lockFinancialActor(tx,found.row.organizationId,c.historical.actorUserId,reconciliationGrant))return held("RECONCILIATION_GRANT_CHANGED");
        // Reuse the conservative existing ledger/accounting conflict classifier.
        // Only a cleared invoice is eligible for a capture-only what-if. Never
        // expose the sync job, external identifiers or a commercial write token.
        const [accounting]=await tx.$queryRaw<{disposition:string}[]>`SELECT commercial_invoice_void_disposition(${found.row.invoiceId}::uuid) AS "disposition"`;
        return planSandboxCommercialHandoff({currency:found.row.currency,remainingCents:c.commercialBalanceCents,capturedCents:c.ledger.capturedCents,refundedCents:c.ledger.refundedCents,
          disputedLossCents:c.ledger.disputedLossCents,netCents:c.ledger.netCents,accountingClear:accounting?.disposition==="AVAILABLE"});
      });
    },
    async reconciliationPreview(requestValue:string){
      const id=paymentUuid.safeParse(requestValue);if(!id.success)return null;
      return transaction(async tx=>{
        const found=await load(tx,id.data);if(!found||!await lockFinancialActor(tx,found.row.organizationId,scope.userId))return null;
        return reconciliationContext(tx,found);
      });
    },
    async closeReconciliation(requestValue:string,postingValue:string,revisionValue:string){
      const id=paymentUuid.safeParse(requestValue),posting=paymentUuid.safeParse(postingValue),rev=sha.safeParse(revisionValue);
      if(!id.success||!posting.success||!rev.success)return {kind:"INVALID"} as const;
      return transaction(async tx=>{
        const found=await load(tx,id.data);if(!found||!await lockFinancialActor(tx,found.row.organizationId,scope.userId,reconciliationGrant))return {kind:"DENIED"} as const;
        const c=await reconciliationContext(tx,found);
        if(c.kind==="HELD")return {kind:"HELD"} as const;
        if(c.revision!==rev.data||c.postingId!==posting.data)return {kind:"STALE"} as const;
        if(c.kind==="CLOSED")return {kind:c.historical?.actorUserId===scope.userId?"CLOSED":"CONFLICT"} as const;
        if(!c.canClose)return {kind:"DENIED"} as const;
        await tx.$executeRaw`
          INSERT INTO "StripeSandboxReconciliationCloseout" ("requestId","customerAccountId","organizationId","ownerUserId","actorUserId","postingId","attemptId","revisionSha256")
          VALUES (${id.data}::uuid,${scope.customerAccountId}::uuid,${found.row.organizationId}::uuid,${found.row.userId}::uuid,${scope.userId}::uuid,${posting.data}::uuid,${c.attemptId}::uuid,${rev.data})
        `;
        return {kind:"CLOSED"} as const;
      });
    },
    async reconciliationHistory(requestValue:string,offset=0){
      const id=paymentUuid.safeParse(requestValue);if(!id.success||!Number.isInteger(offset)||offset<0||offset>10000)return null;
      return transaction(async tx=>{
        const found=await load(tx,id.data);if(!found||!await lockFinancialActor(tx,found.row.organizationId,scope.userId))return null;
        const rows=await tx.$queryRaw<Closeout[]>`SELECT "id","postingId","attemptId","actorUserId","revisionSha256","createdAt" FROM "StripeSandboxReconciliationCloseout" WHERE "requestId"=${id.data}::uuid ORDER BY "ordinal" DESC LIMIT 11 OFFSET ${offset}`;
        return {rows:rows.slice(0,10).map(closeoutView),offset,hasMore:rows.length>10};
      });
    },
    async ledgerPreview(requestValue:string){
      const id=paymentUuid.safeParse(requestValue);if(!id.success)return null;
      return transaction(async tx=>{
        const found=await load(tx,id.data);if(!found)return null;
        const c=await postingContext(tx,found);
        if(c.kind==="HELD")return c;
        return {kind:c.kind,prior:c.prior,revision:c.revision,confirmationId:c.confirmation.id,totals:c.plan.totals,delta:c.plan.delta,balanceBeforeCents:c.plan.balanceBeforeCents,balanceAfterCents:c.plan.balanceAfterCents,
          canPost:c.kind==="READY"&&c.independent&&await hasGrant(tx,found.row.organizationId,scope.userId,postingGrant)};
      });
    },
    async postLedger(requestValue:string,confirmationValue:string,revisionValue:string){
      const id=paymentUuid.safeParse(requestValue),confirmationId=paymentUuid.safeParse(confirmationValue),rev=sha.safeParse(revisionValue);
      if(!id.success||!confirmationId.success||!rev.success)return {kind:"INVALID"} as const;
      return transaction(async tx=>{
        const found=await load(tx,id.data);if(!found||!await rehearsalActor(tx,found,scope.userId,postingGrant))return {kind:"DENIED"} as const;
        const [existing]=await tx.$queryRaw<LedgerPosting[]>`SELECT * FROM "StripeSandboxLedgerPosting" WHERE "requestId"=${id.data}::uuid AND "confirmationId"=${confirmationId.data}::uuid`;
        if(existing)return {kind:existing.actorUserId===scope.userId&&existing.revisionSha256===rev.data?"POSTED":"CONFLICT"} as const;
        const c=await postingContext(tx,found);
        if(c.kind==="HELD")return {kind:"HELD"} as const;
        if(c.revision!==rev.data||c.confirmation.id!==confirmationId.data)return {kind:"STALE"} as const;
        if(!c.independent||!await rehearsalActor(tx,found,c.confirmation.proposerUserId,approveGrant)||!await rehearsalActor(tx,found,c.confirmation.actorUserId,"billing.sandbox.financial.rehearse"))return {kind:"DENIED"} as const;
        if(c.kind==="NO_CHANGE")return {kind:"NO_CHANGE"} as const;
        const t=c.plan.totals,d=c.plan.delta;
        await tx.$executeRaw`
          INSERT INTO "StripeSandboxLedgerPosting" ("requestId","confirmationId","attemptId","customerAccountId","organizationId","ownerUserId","actorUserId","previousId","revisionSha256","invoiceRevision","originalCents","capturedCents","refundedCents","disputedLossCents","netCents","deltaCapturedCents","deltaRefundedCents","deltaDisputedLossCents","balanceBeforeCents","balanceAfterCents")
          VALUES (${id.data}::uuid,${confirmationId.data}::uuid,${c.attemptId}::uuid,${scope.customerAccountId}::uuid,${found.row.organizationId}::uuid,${found.row.userId}::uuid,${scope.userId}::uuid,${c.prior?.id??null}::uuid,${c.revision},${found.row.revision},${found.row.amountCents},${t.capturedCents},${t.refundedCents},${t.disputedLossCents},${t.netCents},${d.capturedCents},${d.refundedCents},${d.disputedLossCents},${c.plan.balanceBeforeCents},${c.plan.balanceAfterCents})
        `;
        return {kind:"POSTED"} as const;
      });
    },
    async ledgerHistory(requestValue:string,offset=0){
      const id=paymentUuid.safeParse(requestValue);if(!id.success||!Number.isInteger(offset)||offset<0||offset>10000)return null;
      return transaction(async tx=>{
        if(!await load(tx,id.data))return null;
        const rows=await tx.$queryRaw<LedgerPosting[]>`SELECT * FROM "StripeSandboxLedgerPosting" WHERE "requestId"=${id.data}::uuid ORDER BY "ordinal" DESC LIMIT 11 OFFSET ${offset}`;
        return {rows:rows.slice(0,10).map(postingView),offset,hasMore:rows.length>10};
      });
    },
    async ledgerReceipt(requestValue:string,receiptValue:string){
      const id=paymentUuid.safeParse(requestValue),receipt=paymentUuid.safeParse(receiptValue);if(!id.success||!receipt.success)return null;
      return transaction(async tx=>{
        const found=await load(tx,id.data);if(!found)return null;
        const [row]=await tx.$queryRaw<LedgerPosting[]>`SELECT * FROM "StripeSandboxLedgerPosting" WHERE "requestId"=${id.data}::uuid AND "id"=${receipt.data}::uuid`;
        if(!row)return null;
        const [invoice]=await tx.$queryRaw<{number:string}[]>`SELECT "invoiceNumber"::text AS "number" FROM "CommercialInvoice" WHERE "id"=${found.row.invoiceId}::uuid AND "customerAccountId"=${scope.customerAccountId}::uuid`;
        return invoice?{mode:"SANDBOX" as const,receipt:postingView(row),invoiceNumber:invoice.number,currency:found.row.currency}:null;
      });
    },
    async settlementPreview(requestValue:string){
      const id=paymentUuid.safeParse(requestValue);if(!id.success)return null;
      return transaction(async tx=>{
        const found=await load(tx,id.data);if(!found)return null;
        const c=await rehearsalContext(tx,found);
        if(c.kind==="HELD")return c;
        const independent=c.attempt.actorUserId!==scope.userId&&found.row.userId!==scope.userId;
        return {kind:c.kind,prior:c.prior,revision:c.revision,totals:c.plan.totals,delta:c.plan.delta,
          proposal:c.proposal?{id:c.proposal.id,proposerUserId:c.proposal.proposerUserId,createdAt:c.proposal.createdAt.toISOString()}:null,
          canPropose:independent&&await hasGrant(tx,found.row.organizationId,scope.userId,approveGrant),
          canConfirm:independent&&!!c.proposal&&c.proposal.proposerUserId!==scope.userId&&await hasGrant(tx,found.row.organizationId,scope.userId,"billing.sandbox.financial.rehearse")};
      });
    },
    async proposeSettlement(requestValue:string,revisionValue:string){
      const id=paymentUuid.safeParse(requestValue),rev=sha.safeParse(revisionValue);if(!id.success||!rev.success)return {kind:"INVALID"} as const;
      return transaction(async tx=>{
        const found=await load(tx,id.data);if(!found||!await rehearsalActor(tx,found,scope.userId,approveGrant))return {kind:"DENIED"} as const;
        const c=await rehearsalContext(tx,found);
        if(c.kind==="HELD")return {kind:"HELD"} as const;
        if(c.attempt.actorUserId===scope.userId)return {kind:"DENIED"} as const;
        if(c.revision!==rev.data)return {kind:"STALE"} as const;
        if(c.kind==="NO_CHANGE")return {kind:"NO_CHANGE"} as const;
        if(c.proposal)return {kind:"PROPOSED",proposalId:c.proposal.id} as const;
        const t=c.plan.totals;
        const [p]=await tx.$queryRaw<{id:string}[]>`
          INSERT INTO "StripeSandboxSettlementProposal" ("requestId","attemptId","customerAccountId","organizationId","ownerUserId","collectorUserId","proposerUserId","revisionSha256","previousId","effects","capturedCents","refundedCents","disputedLossCents","netCents")
          VALUES (${id.data}::uuid,${c.attempt.id}::uuid,${scope.customerAccountId}::uuid,${found.row.organizationId}::uuid,${found.row.userId}::uuid,${c.attempt.actorUserId}::uuid,${scope.userId}::uuid,${c.revision},${c.prior?.id??null}::uuid,${JSON.stringify(c.plan.effects)}::jsonb,${t.capturedCents},${t.refundedCents},${t.disputedLossCents},${t.netCents}) RETURNING "id"
        `;
        return {kind:"PROPOSED",proposalId:p.id} as const;
      });
    },
    async confirmSettlement(requestValue:string,proposalValue:string,revisionValue:string){
      const id=paymentUuid.safeParse(requestValue),pid=paymentUuid.safeParse(proposalValue),rev=sha.safeParse(revisionValue);
      if(!id.success||!pid.success||!rev.success)return {kind:"INVALID"} as const;
      return transaction(async tx=>{
        const found=await load(tx,id.data);if(!found||!await rehearsalActor(tx,found,scope.userId,"billing.sandbox.financial.rehearse"))return {kind:"DENIED"} as const;
        const [recorded]=await tx.$queryRaw<{actorUserId:string;revisionSha256:string}[]>`
          SELECT j."actorUserId",p."revisionSha256" FROM "StripeSandboxSettlementConfirmation" j JOIN "StripeSandboxSettlementProposal" p ON p."id"=j."proposalId"
          WHERE j."requestId"=${id.data}::uuid AND j."proposalId"=${pid.data}::uuid
        `;
        if(recorded)return {kind:recorded.actorUserId===scope.userId&&recorded.revisionSha256===rev.data?"CONFIRMED":"CONFLICT"} as const;
        const c=await rehearsalContext(tx,found);
        if(c.kind==="HELD")return {kind:"HELD"} as const;
        if(c.attempt.actorUserId===scope.userId)return {kind:"DENIED"} as const;
        if(c.revision!==rev.data||!c.proposal||c.proposal.id!==pid.data||c.kind!=="READY")return {kind:"STALE"} as const;
        if(c.proposal.proposerUserId===scope.userId||!await rehearsalActor(tx,found,c.proposal.proposerUserId,approveGrant))return {kind:"DENIED"} as const;
        const parsed=rehearsalEffects.safeParse(c.proposal.effects);
        const normalized=parsed.success?parsed.data:null;
        const t=c.plan.totals;
        if(JSON.stringify(normalized)!==JSON.stringify(c.plan.effects)||c.proposal.capturedCents!==t.capturedCents||c.proposal.refundedCents!==t.refundedCents||c.proposal.disputedLossCents!==t.disputedLossCents||c.proposal.netCents!==t.netCents||c.proposal.previousId!==(c.prior?.id??null))return {kind:"CONFLICT"} as const;
        await tx.$executeRaw`INSERT INTO "StripeSandboxSettlementConfirmation" ("proposalId","requestId","previousId","organizationId","actorUserId")
          VALUES (${pid.data}::uuid,${id.data}::uuid,${c.prior?.id??null}::uuid,${found.row.organizationId}::uuid,${scope.userId}::uuid)`;
        return {kind:"CONFIRMED"} as const;
      });
    },
    async settlementHistory(requestValue:string,offset=0){
      const id=paymentUuid.safeParse(requestValue);if(!id.success||!Number.isInteger(offset)||offset<0||offset>10000)return null;
      return transaction(async tx=>{
        if(!await load(tx,id.data))return null;
        const rows=await tx.$queryRaw<(RehearsalTotals&{id:string;proposerUserId:string;actorUserId:string;createdAt:Date;confirmedAt:Date})[]>`
          SELECT p."id",p."proposerUserId",p."createdAt",p."capturedCents",p."refundedCents",p."disputedLossCents",p."netCents",j."actorUserId",j."createdAt" AS "confirmedAt"
          FROM "StripeSandboxSettlementConfirmation" j JOIN "StripeSandboxSettlementProposal" p ON p."id"=j."proposalId" WHERE j."requestId"=${id.data}::uuid
          ORDER BY j."ordinal" DESC LIMIT 11 OFFSET ${offset}
        `;
        return {rows:rows.slice(0,10).map(r=>({...r,createdAt:r.createdAt.toISOString(),confirmedAt:r.confirmedAt.toISOString()})),offset,hasMore:rows.length>10};
      });
    },
    async workbenchAccess(){
      return transaction(async tx=>{const a=await access(tx);return a?{actorUserId:a.actorUserId,canAuthorize:a.canAuthorize,canAssign:a.canAssign,canApprove:a.canApprove}:null;});
    },
    async workbenchPage(offset=0,invoiceId?:string,includeReconciliation=false,exportRequested=false){
      if(!Number.isInteger(offset)||offset<0||offset>10000||invoiceId!==undefined&&!paymentUuid.safeParse(invoiceId).success)return null;
      return transaction(async tx=>{
        const a=await access(tx);if(!a)return null;
        const rows=await tx.$queryRaw<{requestId:string;invoiceId:string;invoiceNumber:string;amountCents:number;currency:string;ownerUserId:string;startedAt:Date;hasSession:boolean;retryChildId:string|null}[]>`
          SELECT r."id" AS "requestId",r."invoiceId",i."invoiceNumber"::text AS "invoiceNumber",r."amountCents",r."currency",r."userId" AS "ownerUserId",r."createdAt" AS "startedAt",
            s."requestId" IS NOT NULL AS "hasSession",child."id" AS "retryChildId"
          FROM "HostedSandboxCheckoutReservation" r
          JOIN "CommercialInvoice" i ON i."id"=r."invoiceId" AND i."customerAccountId"=r."customerAccountId"
          LEFT JOIN "HostedSandboxCheckoutSession" s ON s."requestId"=r."id"
          LEFT JOIN "HostedSandboxCheckoutReservation" child ON child."retryOfRequestId"=r."id"
          WHERE r."customerAccountId"=${scope.customerAccountId}::uuid AND r."organizationId"=${a.org}::uuid AND r."provider"='stripe'
            AND r."providerAccountId"=${policy.providerAccountId} AND r."currency"='USD' AND r."amountCents"<=${policy.maxAmountCents}
            AND (${invoiceId??null}::uuid IS NULL OR r."invoiceId"=${invoiceId??null}::uuid)
            AND (s."requestId" IS NULL OR (s."providerSessionId" ~ '^cs_test_[A-Za-z0-9]{1,180}$' AND s."providerPaymentId"=s."providerSessionId"))
          ORDER BY r."createdAt" DESC,r."id" DESC LIMIT 11 OFFSET ${offset}
        `;
        const result=[];
        for(const row of rows.slice(0,10)){
          const {retryChildId,...visible}=row;
          const base={...visible,startedAt:row.startedAt.toISOString()};
          const bound=row.hasSession?await load(tx,row.requestId):null;
          const c=bound?await context(tx,row.requestId,bound.target):null;
          if(c&&bound){
            const reconciliation=includeReconciliation?await reconciliationContext(tx,bound,c):null;
            result.push({...base,status:c.status,exception:await exceptionView(tx,row.requestId,c),reviewDecision:c.review?.decision??null,observedAt:c.attempt.observedAt?.toISOString()??null,
              ...(reconciliation?{reconciliation:{kind:reconciliation.kind,reason:reconciliation.kind==="HELD"?reconciliation.reason:null,reopened:!!reconciliation.historical&&reconciliation.kind!=="CLOSED",canClose:reconciliation.kind==="READY"&&reconciliation.canClose}}:{})});
          }
          else result.push({...base,hasSession:!!bound,status:retryChildId?(await heldBySandboxRetry(tx,retryChildId)?"RETRY_FENCED" as const:"RETRY_REPLACED" as const):await heldBySandboxRetry(tx,row.requestId)?"RETRY_FENCED" as const:row.hasSession?(bound?"NO_ATTEMPT" as const:"BINDING_UNAVAILABLE" as const):"RECOVERY_REQUIRED" as const,exception:null,reviewDecision:null,observedAt:null});
        }
        const page={rows:result,offset,hasMore:rows.length>10,counts:{
          awaiting:result.filter(r=>r.status==="NO_ATTEMPT"||r.status==="RECOVERY_REQUIRED"||r.status==="BINDING_UNAVAILABLE").length,
          matched:result.filter(r=>r.status==="MATCHED").length,held:result.filter(r=>r.status==="HELD"||r.status==="RETRY_FENCED").length,
          unassigned:result.filter(r=>r.exception?.status==="UNASSIGNED").length,overdue:result.filter(r=>r.exception?.status==="OVERDUE").length}};
        let exportCsv:string|undefined;
        if(exportRequested&&includeReconciliation){
          const [clock]=await tx.$queryRaw<{now:Date}[]>`SELECT clock_timestamp() AS "now"`;
          const observedAt=clock.now.toISOString();
          exportCsv=formatSandboxPaymentQueue(page,observedAt,invoiceId);
          await tx.auditEvent.create({data:{organizationId:a.org,actorUserId:scope.userId,action:"BILLING_SANDBOX_QUEUE_EXPORTED_CSV",entityType:"CustomerAccount",entityId:scope.customerAccountId,
            metadata:{mode:"SANDBOX",queue:"payments",offset,invoiceId:invoiceId??null,rowCount:page.rows.length,hasMore:page.hasMore,observedAt,sha256:hostedSandboxDigest(exportCsv)}}});
        }
        return {...page,...(exportCsv===undefined?{}:{exportCsv})};
      });
    },
    async workbenchDetail(requestValue:string){
      const id=paymentUuid.safeParse(requestValue);if(!id.success)return null;
      return transaction(async tx=>{
        const a=await access(tx);if(!a)return null;
        const found=await load(tx,id.data);if(!found)return null;
        const c=await context(tx,id.data,found.target);
        const [invoice]=await tx.$queryRaw<{number:string}[]>`SELECT "invoiceNumber"::text AS "number" FROM "CommercialInvoice"
          WHERE "id"=${found.row.invoiceId}::uuid AND "customerAccountId"=${scope.customerAccountId}::uuid`;
        if(!invoice)return null;
        const independent=found.row.userId!==scope.userId;
        const canAuthorize=a.canAuthorize&&independent;
        const canApprove=a.canApprove&&independent&&!!c&&c.attempt.actorUserId!==scope.userId;
        const people=canAuthorize||a.canAssign?await tx.$queryRaw<{id:string;name:string}[]>`
          SELECT u."id",concat_ws(' ',u."firstName",u."lastName") AS "name" FROM "User" u
          WHERE u."organizationId"=${a.org}::uuid AND u."status"='ACTIVE' AND stripe_sandbox_financial_can_collect(${a.org}::uuid,u."id")
          ORDER BY u."lastName",u."firstName",u."id" LIMIT 101
        `:[];
        return {requestId:id.data,invoiceId:found.row.invoiceId,invoiceNumber:invoice.number,amountCents:found.row.amountCents,currency:found.row.currency,
          ownerUserId:found.row.userId,actorUserId:scope.userId,canAuthorize,canReadAuthorizations:a.canAuthorize,canAssign:a.canAssign,canApprove,
          people:people.slice(0,100),peopleTruncated:people.length>100,status:c?.status??(await heldBySandboxRetry(tx,id.data)?"RETRY_FENCED" as const:"NO_ATTEMPT" as const),
          current:c?{status:c.status,revision:c.revisionSha256,attemptId:c.attempt.id,collectorUserId:c.attempt.actorUserId,flags:c.flags,
            observedAt:c.attempt.observedAt?.toISOString()??null,receiptCount:c.receiptCount,truncated:c.truncated,financialSummary:c.financialSummary,
            events:c.events.map(e=>({kind:e.event.kind,eventType:e.event.eventType,amountCents:e.event.amountCents,currency:e.event.currency,status:e.event.status,recordedAt:e.recordedAt,conflict:e.conflict})),
            review:c.review,exception:await exceptionView(tx,id.data,c)}:null};
      });
    },
    async workbenchReviewers(requestValue:string,roleValue:unknown,searchValue="",offset=0){
      const id=paymentUuid.safeParse(requestValue),role=workbenchReviewerRole.safeParse(roleValue),search=workbenchReviewerSearch.safeParse(searchValue);
      if(!id.success||!role.success||!search.success||!Number.isInteger(offset)||offset<0||offset>10000)return null;
      return transaction(async tx=>{
        const found=await load(tx,id.data);if(!found)return null;
        const org=found.row.organizationId,collector=role.data==="collector";
        if(!await lockFinancialActor(tx,org,scope.userId,collector?"billing.sandbox.financial.authorize":"billing.sandbox.financial.assign"))return null;
        if(collector?found.row.userId===scope.userId:(await context(tx,id.data,found.target))?.status!=="HELD")return null;
        const rows=await tx.$queryRaw<{id:string;name:string}[]>`
          SELECT u.id,concat_ws(' ',u."firstName",u."lastName") AS name FROM "User" u
          WHERE u."organizationId"=${org}::uuid AND u.status='ACTIVE'
            AND stripe_sandbox_financial_can_collect(${org}::uuid,u.id)
            AND (NOT ${collector} OR u.id<>${scope.userId}::uuid)
            AND (strpos(lower(concat_ws(' ',u."firstName",u."lastName")),lower(${search.data}))>0
              OR strpos(u.id::text,lower(${search.data}))>0)
          ORDER BY u."lastName",u."firstName",u.id LIMIT ${workbenchReviewerPageSize+1} OFFSET ${offset}
        `;
        return {rows:rows.slice(0,workbenchReviewerPageSize),offset,hasMore:rows.length>workbenchReviewerPageSize};
      });
    },
    async workbenchHistory(requestValue:string,kind:WorkbenchHistoryKind,offset=0){
      const id=paymentUuid.safeParse(requestValue);if(!id.success||!Number.isInteger(offset)||offset<0||offset>10000)return null;
      return transaction(async tx=>{
        const a=await access(tx);if(!a)return null;
        const found=await load(tx,id.data);if(!found)return null;
        const limit=11;
        let rows:WorkbenchHistoryRow[]=[];
        if(kind==="authorizations"){
          if(!a.canAuthorize)return null;
          const entries=await tx.$queryRaw<{id:string;collectorUserId:string;issuerUserId:string;issuedAt:Date;expiresAt:Date;used:boolean;revoked:boolean;expired:boolean;revokedAt:Date|null;revocationReason:string|null;revokedBy:string|null}[]>`
            SELECT a."id",a."collectorUserId",a."issuerUserId",a."issuedAt",a."expiresAt",
              EXISTS(SELECT 1 FROM "StripeSandboxFinancialAttempt" f WHERE f."approvalId"=a."id") AS "used",
              v."authorizationId" IS NOT NULL AS "revoked",v."createdAt" AS "revokedAt",v."reason" AS "revocationReason",v."actorUserId" AS "revokedBy",
              a."expiresAt"<=clock_timestamp() AS "expired"
            FROM "StripeSandboxAcceptanceAuthorization" a LEFT JOIN "StripeSandboxAcceptanceRevocation" v ON v."authorizationId"=a."id" WHERE a."requestId"=${id.data}::uuid
            ORDER BY a."issuedAt" DESC,a."id" DESC LIMIT ${limit} OFFSET ${offset}
          `;
          rows=entries.map(e=>({id:e.id,at:e.issuedAt.toISOString(),actorUserId:e.issuerUserId,event:"AUTHORIZATION",detail:"SYNTHETIC_READ_ONLY_ACCEPTANCE",
            state:e.revoked?"REVOKED":e.used?"USED":e.expired?"EXPIRED":"ISSUED",approvalId:e.id,collectorUserId:e.collectorUserId,expiresAt:e.expiresAt.toISOString(),revoked:e.revoked,used:e.used,revokedAt:e.revokedAt?.toISOString(),revocationReason:e.revocationReason??undefined,revokedBy:e.revokedBy??undefined}));
        }else if(kind==="observations"){
          const entries=await tx.$queryRaw<Attempt[]>`
            SELECT a."id",a."approvalId",a."actorUserId",a."createdAt",o."createdAt" AS "observedAt",o."kind",o."holdReason",o."evidence",o."evidenceSha256"
            FROM "StripeSandboxFinancialAttempt" a LEFT JOIN "StripeSandboxFinancialObservation" o ON o."attemptId"=a."id"
            WHERE a."requestId"=${id.data}::uuid ORDER BY a."ordinal" DESC LIMIT ${limit} OFFSET ${offset}
          `;
          rows=await Promise.all(entries.map(async e=>{
            const base={id:e.id,at:(e.observedAt??e.createdAt).toISOString(),actorUserId:e.actorUserId,event:"OBSERVATION"};
            if(!e.kind)return {...base,detail:"PENDING"};
            const observation=validateStripeFinancialObservation(e.kind==="OBSERVED"?{kind:"OBSERVED",evidence:e.evidence}:{kind:e.kind,reason:e.holdReason},found.target);
            if(stripeFinancialObservationDigest(e.id,e.approvalId,id.data,observation)!==e.evidenceSha256)return {...base,detail:"INTEGRITY_HOLD"};
            if(observation.kind==="HELD")return {...base,detail:observation.reason};
            if(await hasBindingCollision(tx,found.target,observation.evidence))return {...base,detail:"BINDING_CONFLICT"};
            const summary=summarizeStripeFinancialEvidence(observation.evidence);
            return {...base,detail:`${summary.payment} · Refund: ${summary.refund} · Dispute: ${summary.dispute}`};
          }));
        }else if(kind==="reviews"){
          const entries=await tx.$queryRaw<Review[]>`SELECT "id","attemptId","revisionSha256","reviewerUserId","decision","reason","createdAt" FROM "StripeSandboxFinancialReview"
            WHERE "requestId"=${id.data}::uuid ORDER BY "createdAt" DESC,"id" DESC LIMIT ${limit} OFFSET ${offset}`;
          rows=entries.map(e=>({id:e.id,at:e.createdAt.toISOString(),actorUserId:e.reviewerUserId,event:e.decision,detail:e.reason,revisionSha256:e.revisionSha256}));
        }else if(kind==="exceptions"){
          const entries=await tx.$queryRaw<ExceptionAction[]>`SELECT "id","attemptId","revisionSha256","previousId","action","actorUserId","assigneeUserId","dueAt","reason","createdAt"
            FROM "StripeSandboxFinancialExceptionAction" WHERE "requestId"=${id.data}::uuid ORDER BY "ordinal" DESC LIMIT ${limit} OFFSET ${offset}`;
          rows=entries.map(e=>({id:e.id,at:e.createdAt.toISOString(),actorUserId:e.actorUserId,event:e.action,detail:e.reason,
            dueAt:e.dueAt.toISOString(),assigneeUserId:e.assigneeUserId,revisionSha256:e.revisionSha256}));
        }else return null;
        return {rows:rows.slice(0,10),hasMore:rows.length>10,offset};
      });
    },
    async assignException(requestValue:string,revisionValue:string,previousValue:string|null,assigneeValue:string,dueValue:string){
      const id=paymentUuid.safeParse(requestValue),revision=sha.safeParse(revisionValue),previous=paymentUuid.nullable().safeParse(previousValue),
        assignee=paymentUuid.safeParse(assigneeValue),due=isoInstant.safeParse(dueValue);
      if(!id.success||!revision.success||!previous.success||!assignee.success||!due.success)return {kind:"INVALID"} as const;
      return transaction(async tx=>{
        const found=await load(tx,id.data);
        if(!found||!await lockFinancialActor(tx,found.row.organizationId,scope.userId,"billing.sandbox.financial.assign")
          ||!await lockFinancialActor(tx,found.row.organizationId,assignee.data))return {kind:"DENIED"} as const;
        const c=await context(tx,id.data,found.target);
        if(!c||c.revisionSha256!==revision.data)return {kind:"STALE"} as const;
        if(c.status!=="HELD")return {kind:"NOT_REQUIRED"} as const;
        const prior=await currentAction(tx,id.data,c.revisionSha256);
        if((prior?.id??null)!==previous.data)return {kind:"STALE"} as const;
        const date=new Date(due.data),delay=date.getTime()-c.now.getTime();
        if(delay<60000||delay>30*86400000)return {kind:"INVALID"} as const;
        return appendAction(tx,id.data,found,c,previous.data,"ASSIGN",assignee.data,date,prior?"REASSIGNMENT":"INITIAL_REVIEW");
      });
    },
    async followUpException(requestValue:string,revisionValue:string,previousValue:string,reasonValue:unknown){
      const id=paymentUuid.safeParse(requestValue),revision=sha.safeParse(revisionValue),previous=paymentUuid.safeParse(previousValue),reason=followUpReason.safeParse(reasonValue);
      if(!id.success||!revision.success||!previous.success||!reason.success)return {kind:"INVALID"} as const;
      return transaction(async tx=>{
        const found=await load(tx,id.data);if(!found)return {kind:"DENIED"} as const;
        const c=await context(tx,id.data,found.target);
        if(!c||c.revisionSha256!==revision.data)return {kind:"STALE"} as const;
        if(c.status!=="HELD")return {kind:"NOT_REQUIRED"} as const;
        const prior=await currentAction(tx,id.data,c.revisionSha256);
        if(!prior||prior.assigneeUserId!==scope.userId)return {kind:"DENIED"} as const;
        if(prior.id!==previous.data)return {kind:"STALE"} as const;
        return appendAction(tx,id.data,found,c,prior.id,"FOLLOW_UP",scope.userId,prior.dueAt,reason.data);
      });
    },
    async exceptionHistory(requestValue:string,limit=25,offset=0){
      const id=paymentUuid.safeParse(requestValue);
      if(!id.success||!Number.isInteger(limit)||limit<1||limit>50||!Number.isInteger(offset)||offset<0||offset>10000)return null;
      return transaction(async tx=>{
        if(!await load(tx,id.data))return null;
        const rows=await tx.$queryRaw<ExceptionAction[]>`
          SELECT "id","attemptId","revisionSha256","previousId","action","actorUserId","assigneeUserId","dueAt","reason","createdAt"
          FROM "StripeSandboxFinancialExceptionAction" WHERE "requestId"=${id.data}::uuid ORDER BY "ordinal" DESC LIMIT ${limit} OFFSET ${offset}
        `;
        return rows.map(actionView);
      });
    },
    async reconciliationReport(limit=10,offset=0){
      if(!Number.isInteger(limit)||limit<1||limit>10||!Number.isInteger(offset)||offset<0||offset>10000)return null;
      return transaction(async tx=>{
        const org=await lockHostedSandboxScope(tx,policy,scope);
        if(!org||!await hasGrant(tx,org,scope.userId,readGrant))return null;
        const cases=await tx.$queryRaw<{requestId:string;invoiceId:string}[]>`
          SELECT r."id" AS "requestId",r."invoiceId" FROM "HostedSandboxCheckoutReservation" r
          WHERE r."customerAccountId"=${scope.customerAccountId}::uuid AND r."organizationId"=${org}::uuid
            AND r."provider"='stripe' AND r."providerAccountId"=${policy.providerAccountId}
            AND EXISTS(SELECT 1 FROM "StripeSandboxFinancialAttempt" a WHERE a."requestId"=r."id")
          ORDER BY r."createdAt" DESC,r."id" DESC LIMIT ${limit+1} OFFSET ${offset}
        `;
        const rows=[];
        for(const item of cases.slice(0,limit)){
          const found=await load(tx,item.requestId);if(!found)continue;
          const c=await context(tx,item.requestId,found.target);if(!c)continue;
          const exception=await exceptionView(tx,item.requestId,c);
          rows.push({...item,attemptId:c.attempt.id,revisionSha256:c.revisionSha256,status:c.status,flags:c.flags,
            observedAt:c.attempt.observedAt?.toISOString()??null,reviewDecision:c.review?.decision??null,exception});
        }
        return {rows,hasMore:cases.length>limit,offset,pageCounts:{matched:rows.filter(r=>r.status==="MATCHED").length,
          held:rows.filter(r=>r.status==="HELD").length,unassigned:rows.filter(r=>r.exception.status==="UNASSIGNED").length,
          overdue:rows.filter(r=>r.exception.status==="OVERDUE").length}};
      });
    },
    async inspect(requestIdValue:string){
      const id=paymentUuid.safeParse(requestIdValue);if(!id.success)return null;
      return transaction(async tx=>{
        const found=await load(tx,id.data);if(!found)return null;
        const c=await context(tx,id.data,found.target);
        if(!c)return {kind:"NO_ATTEMPT"} as const;
        return {kind:"REVIEW",attemptId:c.attempt.id,collectorUserId:c.attempt.actorUserId,observedAt:c.attempt.observedAt?.toISOString()??null,
          status:c.status,flags:c.flags,revisionSha256:c.revisionSha256,receiptCount:c.receiptCount,truncated:c.truncated,events:c.events,review:c.review,exception:await exceptionView(tx,id.data,c)} as const;
      });
    },
    async review(requestIdValue:string,revisionValue:string,decisionValue:unknown,reasonValue:unknown){
      const id=paymentUuid.safeParse(requestIdValue),revision=sha.safeParse(revisionValue),decision=decisionSchema.safeParse(decisionValue),reason=reasonSchema.safeParse(reasonValue);
      if(!id.success||!revision.success||!decision.success||!reason.success||((decision.data==="ACKNOWLEDGE_MATCHED")!==(reason.data==="MATCHED_EVIDENCE")))return "INVALID" as const;
      return transaction(async tx=>{
        const found=await load(tx,id.data);
        if(!found||found.row.userId===scope.userId||!await hasGrant(tx,found.row.organizationId,scope.userId,approveGrant))return "DENIED" as const;
        const c=await context(tx,id.data,found.target);
        if(!c||c.attempt.actorUserId===scope.userId)return "DENIED" as const;
        if(c.revisionSha256!==revision.data)return "STALE" as const;
        if(c.review)return c.review.reviewerUserId===scope.userId&&c.review.decision===decision.data&&c.review.reason===reason.data?"ALREADY_REVIEWED" as const:"CONFLICT" as const;
        if(decision.data==="ACKNOWLEDGE_MATCHED"&&c.status!=="MATCHED")return "HELD" as const;
        await tx.$executeRaw`
          INSERT INTO "StripeSandboxFinancialReview" ("attemptId","requestId","customerAccountId","organizationId","ownerUserId","collectorUserId","reviewerUserId","revisionSha256","decision","reason")
          VALUES (${c.attempt.id}::uuid,${id.data}::uuid,${scope.customerAccountId}::uuid,${found.row.organizationId}::uuid,${found.row.userId}::uuid,${c.attempt.actorUserId}::uuid,${scope.userId}::uuid,${revision.data},${decision.data},${reason.data})
        `;
        return decision.data==="ACKNOWLEDGE_MATCHED"?"ACKNOWLEDGED":"HELD_REVIEW_RECORDED";
      });
    },
    async listCases(limit=25,offset=0){
      if(!Number.isInteger(limit)||limit<1||limit>50||!Number.isInteger(offset)||offset<0||offset>10000)return null;
      return transaction(async tx=>{
        const org=await lockHostedSandboxScope(tx,policy,scope);
        if(!org||!await hasGrant(tx,org,scope.userId,readGrant))return null;
        const rows=await tx.$queryRaw<{requestId:string;attemptId:string;invoiceId:string;collectorUserId:string;startedAt:Date;observedAt:Date|null;observationKind:string|null}[]>`
          SELECT r."id" AS "requestId",r."invoiceId",a."id" AS "attemptId",a."actorUserId" AS "collectorUserId",a."createdAt" AS "startedAt",o."createdAt" AS "observedAt",o."kind" AS "observationKind"
          FROM "HostedSandboxCheckoutReservation" r JOIN LATERAL (
            SELECT * FROM "StripeSandboxFinancialAttempt" a WHERE a."requestId"=r."id" ORDER BY a."ordinal" DESC LIMIT 1
          ) a ON true LEFT JOIN "StripeSandboxFinancialObservation" o ON o."attemptId"=a."id"
          WHERE r."customerAccountId"=${scope.customerAccountId}::uuid AND r."organizationId"=${org}::uuid AND r."provider"='stripe' AND r."providerAccountId"=${policy.providerAccountId}
          ORDER BY a."ordinal" DESC LIMIT ${limit} OFFSET ${offset}
        `;
        // Worklist rows are intentionally not approvals; inspect the exact current revision.
        return rows.map(r=>({...r,startedAt:r.startedAt.toISOString(),observedAt:r.observedAt?.toISOString()??null}));
      });
    },
    async history(requestIdValue:string,limit=25,offset=0){
      const id=paymentUuid.safeParse(requestIdValue);
      if(!id.success||!Number.isInteger(limit)||limit<1||limit>50||!Number.isInteger(offset)||offset<0||offset>10000)return null;
      return transaction(async tx=>{
        if(!await load(tx,id.data))return null;
        const rows=await tx.$queryRaw<Review[]>`
          SELECT "id","attemptId","revisionSha256","reviewerUserId","decision","reason","createdAt" FROM "StripeSandboxFinancialReview"
          WHERE "requestId"=${id.data}::uuid ORDER BY "createdAt" DESC,"id" DESC LIMIT ${limit} OFFSET ${offset}
        `;
        return rows.map(asReview);
      });
    },
  };
}
