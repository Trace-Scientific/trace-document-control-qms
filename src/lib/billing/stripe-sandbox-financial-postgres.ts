import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { hostedSandboxConnection, isoInstant, paymentUuid, stripeSandboxCheckoutOrigin } from "./hosted-payment-connection";
import type { HostedCheckoutScope } from "./hosted-payment-checkout";
import { hostedSandboxDigest, hostedSandboxTransactionOptions, lockHostedSandboxScope, type HostedSandboxReservationRow } from "./hosted-payment-postgres-checkout";
import { lockStripeFinancialMerchant } from "./stripe-sandbox-financial-lock";
import { stripeFinancialTarget, validateStripeFinancialObservation, summarizeStripeFinancialEvidence, type StripeFinancialObservation, type StripeFinancialEvidenceAdapter, type StripeFinancialTarget } from "./stripe-sandbox-financial-evidence";

type Tx=Prisma.TransactionClient;
type BoundRow=HostedSandboxReservationRow&{organizationId:string;providerSessionId:string;providerPaymentId:string};
type Attempt={id:string;approvalId:string;createdAt:Date;approvedUntil:Date;actorUserId:string;kind:string|null};
type HistoryRow=Attempt&{observedAt:Date|null;holdReason:string|null;evidence:unknown;evidenceSha256:string|null};

// A trusted server operator/approval system must issue this exact short-lived
// authorization after independently confirming the dedicated test account and
// synthetic data. It is NOT a client token, signature, or approval authority.
// This detached store has no endpoint or automatic credential loading.
export const stripeSandboxFinancialAuthorization=z.object({
  mode:z.literal("SANDBOX"),purpose:z.literal("READ_ONLY_FINANCIAL_ACCEPTANCE"),approvalId:paymentUuid,
  providerAccountId:z.string().regex(/^acct_[A-Za-z0-9]{1,100}$/),requestId:paymentUuid,customerAccountId:paymentUuid,actorUserId:paymentUuid,
  issuedAt:isoInstant,expiresAt:isoInstant,
}).strict();
const maxApprovalMs=15*60*1000,maxAttemptMs=120*1000;
function permittedWindow(a:z.infer<typeof stripeSandboxFinancialAuthorization>,now:Date) {
  const issued=Date.parse(a.issuedAt),expires=Date.parse(a.expiresAt),t=now.getTime();
  return issued<=t&&expires-issued<=maxApprovalMs&&expires-t>=maxAttemptMs+5000;
}
async function databaseNow(tx:Tx) {
  const [row]=await tx.$queryRaw<{now:Date}[]>`SELECT clock_timestamp() AS "now"`;
  return row.now;
}
async function canCollect(tx:Tx,org:string,actor:string) {
  const grants=await tx.$queryRaw<{key:string}[]>`
    SELECT p."key" FROM "UserRole" ur JOIN "RolePermission" rp ON rp."roleId"=ur."roleId" JOIN "Permission" p ON p."id"=rp."permissionId"
    WHERE ur."organizationId"=${org}::uuid AND ur."userId"=${actor}::uuid AND ur."scopeType"='ORGANIZATION' AND ur."scopeId" IS NULL
      AND p."key"='billing.sandbox.financial.review' FOR SHARE OF ur,rp,p
  `;
  return grants.length>0;
}
function targetOf(row:BoundRow):StripeFinancialTarget|null {
  const p=stripeFinancialTarget.safeParse({provider:row.provider,providerAccountId:row.providerAccountId,requestId:row.id,
    providerSessionId:row.providerSessionId,providerIdempotencyKey:row.providerIdempotencyKey,amountCents:row.amountCents,currency:row.currency,reservedAt:row.createdAt.toISOString()});
  return p.success&&row.providerPaymentId===row.providerSessionId?p.data:null;
}
export function stripeFinancialObservationDigest(attemptId:string,approvalId:string,requestId:string,observation:StripeFinancialObservation) {
  return hostedSandboxDigest(JSON.stringify(["stripe-sandbox-financial-evidence-v1",attemptId,approvalId,requestId,observation]));
}

/** A guarded acceptance runner backed by append-only evidence. Never create or
 * charge, refund, cancel, post, approve, release or submit a dispute. */
export function createPostgresStripeSandboxFinancialStore(client:PrismaClient,configuration:unknown,authorizedScope:HostedCheckoutScope,adapter:StripeFinancialEvidenceAdapter){
  const policy=hostedSandboxConnection.parse(configuration);
  if(policy.provider!=="stripe"||!/^acct_[A-Za-z0-9]{1,100}$/.test(policy.providerAccountId)||policy.currencies.length!==1||policy.currencies[0]!=="USD"
    ||policy.checkoutOrigins.length!==1||policy.checkoutOrigins[0]!==stripeSandboxCheckoutOrigin)throw new Error("Explicit Stripe sandbox configuration required");
  const scope=Object.freeze({customerAccountId:paymentUuid.parse(authorizedScope.customerAccountId),userId:paymentUuid.parse(authorizedScope.userId)});
  const transaction=<T>(fn:(tx:Tx)=>Promise<T>)=>client.$transaction(fn,hostedSandboxTransactionOptions);
  async function load(tx:Tx,requestId:string){
    const org=await lockHostedSandboxScope(tx,policy,scope);
    if(!org||!await canCollect(tx,org,scope.userId))return null;
    // The session identifier and immutable original request binding come from the
    // authorized durable reservation, not provider event data or user input.
    const [row]=await tx.$queryRaw<BoundRow[]>`
      SELECT r.*,s."providerSessionId",s."providerPaymentId" FROM "HostedSandboxCheckoutReservation" r
      JOIN "HostedSandboxCheckoutSession" s ON s."requestId"=r."id"
      WHERE r."id"=${requestId}::uuid AND r."customerAccountId"=${scope.customerAccountId}::uuid AND r."organizationId"=${org}::uuid
        AND r."provider"='stripe' AND r."providerAccountId"=${policy.providerAccountId} FOR UPDATE OF r
    `;
    if(!row)return null;
    const target=targetOf(row);
    return target&&target.amountCents<=policy.maxAmountCents?{row,target}:null;
  }
  async function latest(tx:Tx,requestId:string){
    const [row]=await tx.$queryRaw<Attempt[]>`
      SELECT a."id",a."createdAt",a."approvedUntil",a."approvalId",a."actorUserId",o."kind"
      FROM "StripeSandboxFinancialAttempt" a LEFT JOIN "StripeSandboxFinancialObservation" o ON o."attemptId"=a."id"
      WHERE a."requestId"=${requestId}::uuid ORDER BY a."ordinal" DESC LIMIT 1
    `;
    return row??null;
  }
  return {
    async reconcile(requestIdValue:string,trustedApproval:unknown) {
      const id=paymentUuid.safeParse(requestIdValue),a=stripeSandboxFinancialAuthorization.safeParse(trustedApproval);
      if(!id.success||!a.success)return {kind:"INVALID"} as const;
      const approval=a.data;
      if(approval.requestId!==id.data||approval.providerAccountId!==policy.providerAccountId||approval.customerAccountId!==scope.customerAccountId
        ||approval.actorUserId!==scope.userId)return {kind:"DENIED"} as const;
      const start=await transaction(async tx=>{
        await lockStripeFinancialMerchant(tx,policy.providerAccountId);
        const found=await load(tx,id.data);
        if(!found)return {kind:"DENIED"} as const;
        const now=await databaseNow(tx);
        if(!permittedWindow(approval,now))return {kind:"EXPIRED_AUTHORIZATION"} as const;
        const prior=await latest(tx,id.data);
        if(prior&&!prior.kind&&now.getTime()-prior.createdAt.getTime()<maxAttemptMs)return {kind:"BUSY"} as const;
        // One read-only attempt per approval reference. ON CONFLICT prevents
        // concurrent reuse across requests/accounts without exposing another scope.
        const [attempt]=await tx.$queryRaw<{id:string;createdAt:Date}[]>`
          INSERT INTO "StripeSandboxFinancialAttempt" ("requestId","customerAccountId","organizationId","ownerUserId","actorUserId","approvalId","approvedUntil")
          VALUES (${id.data}::uuid,${scope.customerAccountId}::uuid,${found.row.organizationId}::uuid,${found.row.userId}::uuid,${scope.userId}::uuid,${approval.approvalId}::uuid,${new Date(approval.expiresAt)})
          ON CONFLICT ("approvalId") DO NOTHING RETURNING "id","createdAt"
        `;
        return attempt?{kind:"STARTED",target:found.target,attempt} as const:{kind:"AUTHORIZATION_USED"} as const;
      });
      if(start.kind!=="STARTED")return start;
      // Commit intent and fence checkout replay BEFORE remote I/O; do not keep
      // DB transaction/locks open while making read-only provider calls.
      let observation:StripeFinancialObservation;
      try{observation=validateStripeFinancialObservation(await adapter.observe(Object.freeze({...start.target})),start.target);}
      catch{observation={kind:"HELD",reason:"UNAVAILABLE"};}
      return transaction(async tx=>{
        await lockStripeFinancialMerchant(tx,policy.providerAccountId);
        const found=await load(tx,id.data);
        if(!found)return {kind:"STALE"} as const;
        const now=await databaseNow(tx);
        if(JSON.stringify(found.target)!==JSON.stringify(start.target)||now.getTime()-start.attempt.createdAt.getTime()>maxAttemptMs||now.getTime()>Date.parse(approval.expiresAt))
          observation={kind:"HELD",reason:"STALE"};
        const hash=stripeFinancialObservationDigest(start.attempt.id,approval.approvalId,id.data,observation);
        await tx.$executeRaw`
          INSERT INTO "StripeSandboxFinancialObservation" ("attemptId","kind","holdReason","evidence","evidenceSha256")
          VALUES (${start.attempt.id}::uuid,${observation.kind},${observation.kind==="HELD"?observation.reason:null},${observation.kind==="OBSERVED"?JSON.stringify(observation.evidence):null}::jsonb,${hash})
        `;
        const current=await latest(tx,id.data);
        if(current?.id!==start.attempt.id)return {kind:"SUPERSEDED",attemptId:start.attempt.id} as const;
        return {kind:"RECORDED",attemptId:start.attempt.id,outcome:observation.kind,
          ...(observation.kind==="OBSERVED"?{summary:summarizeStripeFinancialEvidence(observation.evidence)}:{holdReason:observation.reason}),evidenceSha256:hash} as const;
      });
    },
    async history(requestIdValue:string,limit=25,offset=0){
      const id=paymentUuid.safeParse(requestIdValue);
      if(!id.success||!Number.isInteger(limit)||limit<1||limit>50||!Number.isInteger(offset)||offset<0||offset>10000)return null;
      return transaction(async tx=>{
        const found=await load(tx,id.data);if(!found)return null;
        const rows=await tx.$queryRaw<HistoryRow[]>`
          SELECT a."id",a."approvalId",a."createdAt",a."approvedUntil",a."actorUserId",o."kind",o."holdReason",o."evidence",o."evidenceSha256",o."createdAt" AS "observedAt"
          FROM "StripeSandboxFinancialAttempt" a LEFT JOIN "StripeSandboxFinancialObservation" o ON o."attemptId"=a."id"
          WHERE a."requestId"=${id.data}::uuid ORDER BY a."ordinal" DESC LIMIT ${limit} OFFSET ${offset}
        `;
        return rows.map(row=>{
          const base={attemptId:row.id,approvalId:row.approvalId,actorUserId:row.actorUserId,startedAt:row.createdAt.toISOString(),observedAt:row.observedAt?.toISOString()??null};
          if(!row.kind)return {...base,kind:"PENDING" as const};
          const observation=validateStripeFinancialObservation(row.kind==="OBSERVED"?{kind:"OBSERVED",evidence:row.evidence}:{kind:row.kind,reason:row.holdReason},found.target);
          if(stripeFinancialObservationDigest(row.id,row.approvalId,id.data,observation)!==row.evidenceSha256)return {...base,kind:"INTEGRITY_HOLD" as const};
          return {...base,...observation,evidenceSha256:row.evidenceSha256};
        });
      });
    },
  };
}
