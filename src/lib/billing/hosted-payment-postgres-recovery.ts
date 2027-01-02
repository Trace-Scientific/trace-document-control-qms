import { type Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { hostedSandboxConnection, paymentUuid, type HostedSandboxConnection } from "./hosted-payment-connection";
import { planHostedSandboxCheckout, validateHostedSandboxSession, type HostedCheckoutScope } from "./hosted-payment-checkout";
import { appendHostedSandboxEvidence, heldByRecovery, heldBySandboxFailedCompletion, heldBySandboxWebhook, heldBySandboxRetry, heldByStripeFinancialEvidence, hostedSandboxDigest, hostedSandboxTransactionOptions, lockHostedSandboxInvoiceSnapshot, lockHostedSandboxScope, persistHostedSandboxSession, sameHostedSandboxPlan, type HostedSandboxReservationRow } from "./hosted-payment-postgres-checkout";
import { classifyRecoveryLookup, recoveryEvidenceFields, recoveryTarget, type HostedSandboxRecoveryAdapter, type RecoveryDecision, type RecoveryObservation } from "./hosted-payment-recovery";
import { hostedSandboxSessionCrypto, type EncryptedHostedSandboxSession, type HostedSandboxKeyInput } from "./hosted-payment-session-crypto";

type Tx = Prisma.TransactionClient;
type CaseRecord = HostedSandboxReservationRow & { caseId: string; organizationId: string; ownerUserId: string; reason: string };
type Lookup = { id: string; status: RecoveryObservation["status"] | null; evidenceSha256: string | null; decision: RecoveryDecision | null; reviewerUserId: string | null; createdAt: Date; observedAt: Date | null };
type StoredObservation = Omit<EncryptedHostedSandboxSession,"requestId"|"provider"|"providerAccountId"|"amountCents"|"currency"> & {
  lookupId: string; status: RecoveryObservation["status"]; evidenceSha256: string; createdAt: Date;
};
const rationale = z.string().trim().min(1).max(500).refine(s => !/[\u0000-\u001f\u007f]/.test(s));
const decisionSchema = z.enum(["KEEP_HELD","RESUME_EXISTING"]);

async function canReview(tx: Tx, organizationId: string, userId: string) {
  const grants = await tx.$queryRaw<{ key: string }[]>`
    SELECT p."key" FROM "UserRole" ur JOIN "RolePermission" rp ON rp."roleId"=ur."roleId" JOIN "Permission" p ON p."id"=rp."permissionId"
    WHERE ur."organizationId"=${organizationId}::uuid AND ur."userId"=${userId}::uuid AND ur."scopeType"='ORGANIZATION' AND ur."scopeId" IS NULL
      AND p."key"='billing.sandbox.recovery.review' FOR SHARE OF ur,rp,p
  `;
  return grants.length > 0;
}

async function loadCase(tx: Tx, policy: HostedSandboxConnection, scope: HostedCheckoutScope, caseId: string, ownerOnly: boolean): Promise<CaseRecord | null> {
  const org = await lockHostedSandboxScope(tx,policy,scope);
  if (!org) return null;
  const [c] = await tx.$queryRaw<CaseRecord[]>`
    SELECT r.*,c."id" AS "caseId",c."ownerUserId",c."reason" FROM "HostedSandboxRecoveryCase" c JOIN "HostedSandboxCheckoutReservation" r ON r."id"=c."requestId"
    WHERE c."id"=${caseId}::uuid AND c."customerAccountId"=${scope.customerAccountId}::uuid AND c."organizationId"=${org}::uuid
      AND r."provider"=${policy.provider} AND r."providerAccountId"=${policy.providerAccountId} FOR UPDATE OF r
  `;
  if (!c) return null;
  if (c.ownerUserId === scope.userId) return c;
  return !ownerOnly && await canReview(tx,org,scope.userId) ? c : null;
}

async function resumed(tx: Tx, caseId: string) {
  const [row] = await tx.$queryRaw<{ exists: boolean }[]>`SELECT EXISTS(SELECT 1 FROM "HostedSandboxRecoveryReview" WHERE "caseId"=${caseId}::uuid AND "decision"='RESUME_EXISTING') AS "exists"`;
  return row.exists;
}

async function latest(tx: Tx, caseId: string) {
  const [row] = await tx.$queryRaw<Lookup[]>`
    SELECT l."id",l."createdAt",o."createdAt" AS "observedAt",o."status",o."evidenceSha256",r."decision",r."reviewerUserId"
    FROM "HostedSandboxRecoveryLookup" l LEFT JOIN "HostedSandboxRecoveryObservation" o ON o."lookupId"=l."id"
      LEFT JOIN "HostedSandboxRecoveryReview" r ON r."lookupId"=l."id" WHERE l."caseId"=${caseId}::uuid ORDER BY l."ordinal" DESC LIMIT 1
  `;
  return row ?? null;
}
async function databaseNow(tx: Tx) {
  const [row] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS "now"`;
  return row.now.toISOString();
}

async function recordObservation(tx: Tx, c: CaseRecord, lookupId: string, observation: RecoveryObservation, crypto: ReturnType<typeof hostedSandboxSessionCrypto>) {
  const digest = hostedSandboxDigest(recoveryEvidenceFields(recoveryTarget(c,c.id),observation));
  const s = observation.status === "OPEN" ? observation.session : null;
  const e = s ? crypto.seal(s) : null;
  const paymentId = s?.providerPaymentId ?? ("providerPaymentId" in observation ? observation.providerPaymentId : null);
  await tx.$executeRaw`
    INSERT INTO "HostedSandboxRecoveryObservation" ("lookupId","status","evidenceSha256","providerPaymentId","providerSessionId","checkoutCiphertext","checkoutNonce","checkoutTag","keyVersion","expiresAt","terminalUnpaid")
    VALUES (${lookupId}::uuid,${observation.status},${digest},${paymentId},${s?.providerSessionId??null},${e?.ciphertext??null},${e?.nonce??null},${e?.tag??null},${e?.keyVersion??null},${s?new Date(s.expiresAt):null},${observation.status==="EXPIRED"&&observation.terminalUnpaid===true})
  `;
}

/** Detached sandbox-only recovery. No provider mutation, external endpoint or ledger write. */
export function createPostgresHostedSandboxRecoveryStore(client: PrismaClient, configuration: unknown, authorizedScope: HostedCheckoutScope, keyInput: HostedSandboxKeyInput) {
  const policy = hostedSandboxConnection.parse(configuration);
  const scope = Object.freeze({ customerAccountId:paymentUuid.parse(authorizedScope.customerAccountId),userId:paymentUuid.parse(authorizedScope.userId) });
  const crypto = hostedSandboxSessionCrypto(keyInput);
  const transaction = <T>(fn:(tx:Tx)=>Promise<T>) => client.$transaction(fn,hostedSandboxTransactionOptions);
  return {
    async open(requestIdValue: string, reasonValue: string) {
      const requestId = paymentUuid.safeParse(requestIdValue), reason = rationale.safeParse(reasonValue);
      if (!requestId.success||!reason.success) return {kind:"INVALID"} as const;
      return transaction(async tx => {
        const org = await lockHostedSandboxScope(tx,policy,scope);
        if (!org) return {kind:"DENIED"} as const;
        const [reservation] = await tx.$queryRaw<HostedSandboxReservationRow[]>`
          SELECT * FROM "HostedSandboxCheckoutReservation" WHERE "id"=${requestId.data}::uuid AND "customerAccountId"=${scope.customerAccountId}::uuid AND "userId"=${scope.userId}::uuid
            AND "organizationId"=${org}::uuid AND "provider"=${policy.provider} AND "providerAccountId"=${policy.providerAccountId} FOR UPDATE
        `;
        if (!reservation) return {kind:"DENIED"} as const;
        const [existing] = await tx.$queryRaw<{id:string;reason:string}[]>`SELECT "id","reason" FROM "HostedSandboxRecoveryCase" WHERE "requestId"=${reservation.id}::uuid`;
        if (existing) return existing.reason===reason.data ? {kind:"OPENED",caseId:existing.id} as const : {kind:"CONFLICT"} as const;
        const [stored] = await tx.$queryRaw<{ requestId:string }[]>`SELECT "requestId" FROM "HostedSandboxCheckoutSession" WHERE "requestId"=${reservation.id}::uuid`;
        if (stored) return {kind:"ALREADY_BOUND"} as const;
        const [created] = await tx.$queryRaw<{id:string}[]>`
          INSERT INTO "HostedSandboxRecoveryCase" ("requestId","customerAccountId","organizationId","ownerUserId","reason")
          VALUES (${reservation.id}::uuid,${scope.customerAccountId}::uuid,${org}::uuid,${scope.userId}::uuid,${reason.data}) RETURNING "id"
        `;
        return {kind:"OPENED",caseId:created.id} as const;
      });
    },
    async inspect(caseIdValue:string) {
      const id = paymentUuid.safeParse(caseIdValue);
      if (!id.success) return null;
      return transaction(async tx => {
        const c = await loadCase(tx,policy,scope,id.data,false);
        if (!c) return null;
        const lookup = await latest(tx,c.caseId);
        const completed = await resumed(tx,c.caseId);
        return {caseId:c.caseId,requestId:c.id,invoiceId:c.invoiceId,ownerUserId:c.ownerUserId,amountCents:c.amountCents,currency:c.currency,reason:c.reason,completed,reviewHold:await heldBySandboxRetry(tx,c.id)||await heldByRecovery(tx,c.id)||await heldBySandboxWebhook(tx,c,c.id)||await heldBySandboxFailedCompletion(tx,c.id)||await heldByStripeFinancialEvidence(tx,c.id),
          latest:lookup && {lookupId:lookup.id,createdAt:lookup.createdAt.toISOString(),observedAt:lookup.observedAt?.toISOString()??null,status:lookup.status,evidenceSha256:lookup.evidenceSha256,decision:lookup.decision,reviewerUserId:lookup.reviewerUserId}};
      });
    },
    async listCases(limit=50,offset=0) {
      if (!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(offset)||offset<0||offset>10000) return null;
      return transaction(async tx => {
        const org=await lockHostedSandboxScope(tx,policy,scope);
        if (!org) return null;
        const reviewer=await canReview(tx,org,scope.userId);
        const rows=await tx.$queryRaw<{caseId:string;requestId:string;invoiceId:string;ownerUserId:string;createdAt:Date;amountCents:number;currency:string;latestStatus:RecoveryObservation["status"]|null;latestDecision:RecoveryDecision|null}[]>`
          SELECT c."id" AS "caseId",c."requestId",r."invoiceId",c."ownerUserId",c."createdAt",r."amountCents",r."currency",latest."status" AS "latestStatus",latest."decision" AS "latestDecision"
          FROM "HostedSandboxRecoveryCase" c JOIN "HostedSandboxCheckoutReservation" r ON r."id"=c."requestId"
          LEFT JOIN LATERAL (SELECT o."status",v."decision" FROM "HostedSandboxRecoveryLookup" l LEFT JOIN "HostedSandboxRecoveryObservation" o ON o."lookupId"=l."id"
            LEFT JOIN "HostedSandboxRecoveryReview" v ON v."lookupId"=l."id" WHERE l."caseId"=c."id" ORDER BY l."ordinal" DESC LIMIT 1) latest ON true
          WHERE c."customerAccountId"=${scope.customerAccountId}::uuid AND c."organizationId"=${org}::uuid AND r."provider"=${policy.provider} AND r."providerAccountId"=${policy.providerAccountId}
            AND (${reviewer} OR c."ownerUserId"=${scope.userId}::uuid) ORDER BY c."createdAt" DESC,c."id" DESC LIMIT ${limit} OFFSET ${offset}
        `;
        return rows.map(row=>({...row,createdAt:row.createdAt.toISOString()}));
      });
    },
    async history(caseIdValue:string,limit=50,offset=0) {
      const id=paymentUuid.safeParse(caseIdValue);
      if (!id.success||!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(offset)||offset<0||offset>10000) return null;
      return transaction(async tx=>{
        const c=await loadCase(tx,policy,scope,id.data,false);
        if(!c)return null;
        const rows=await tx.$queryRaw<{lookupId:string;createdAt:Date;observedAt:Date|null;status:RecoveryObservation["status"]|null;evidenceSha256:string|null;decision:RecoveryDecision|null;reviewerUserId:string|null;reviewReason:string|null;reviewedAt:Date|null}[]>`
          SELECT l."id" AS "lookupId",l."createdAt",o."createdAt" AS "observedAt",o."status",o."evidenceSha256",v."decision",v."reviewerUserId",v."reason" AS "reviewReason",v."createdAt" AS "reviewedAt"
          FROM "HostedSandboxRecoveryLookup" l LEFT JOIN "HostedSandboxRecoveryObservation" o ON o."lookupId"=l."id"
            LEFT JOIN "HostedSandboxRecoveryReview" v ON v."lookupId"=l."id" WHERE l."caseId"=${c.caseId}::uuid ORDER BY l."ordinal" DESC LIMIT ${limit} OFFSET ${offset}
        `;
        return rows.map(row=>({...row,createdAt:row.createdAt.toISOString(),observedAt:row.observedAt?.toISOString()??null,reviewedAt:row.reviewedAt?.toISOString()??null}));
      });
    },
    async reconcile(caseIdValue:string, adapter:HostedSandboxRecoveryAdapter) {
      const id = paymentUuid.safeParse(caseIdValue);
      if (!id.success) return {kind:"INVALID"} as const;
      // Commit the attempt before external I/O; abandoned lookups can be superseded.
      const start = await transaction(async tx => {
        const c = await loadCase(tx,policy,scope,id.data,true);
        if (!c || await resumed(tx,c.caseId)) return null;
        const [lookup] = await tx.$queryRaw<{id:string}[]>`INSERT INTO "HostedSandboxRecoveryLookup" ("caseId") VALUES (${c.caseId}::uuid) RETURNING "id"`;
        return {c,lookupId:lookup.id};
      });
      if (!start) return {kind:"DENIED"} as const;
      let value:unknown, failed = false;
      try { value = await adapter.lookupExisting(recoveryTarget(start.c,start.c.id),start.c.createdAt.toISOString()); } catch { failed=true; }
      return transaction(async tx => {
        const c = await loadCase(tx,policy,scope,id.data,true);
        if (!c) return {kind:"STALE"} as const;
        const observation:RecoveryObservation = failed ? {status:"UNAVAILABLE"} : classifyRecoveryLookup(policy,c,c.id,value,await databaseNow(tx));
        await recordObservation(tx,c,start.lookupId,observation,crypto);
        const current = await latest(tx,c.caseId);
        return {kind:current?.id===start.lookupId && !await resumed(tx,c.caseId) ? "RECORDED" : "SUPERSEDED",lookupId:start.lookupId,status:observation.status} as const;
      });
    },
    async review(caseIdValue:string, lookupIdValue:string, decisionValue:RecoveryDecision, reasonValue:string) {
      const id=paymentUuid.safeParse(caseIdValue), lookupId=paymentUuid.safeParse(lookupIdValue), decision=decisionSchema.safeParse(decisionValue), reason=rationale.safeParse(reasonValue);
      if (!id.success||!lookupId.success||!decision.success||!reason.success) return "INVALID" as const;
      return transaction(async tx => {
        const c=await loadCase(tx,policy,scope,id.data,false);
        if (!c||c.ownerUserId===scope.userId||!await canReview(tx,c.organizationId,scope.userId)) return "DENIED" as const;
        const [prior]=await tx.$queryRaw<{decision:RecoveryDecision;reviewerUserId:string;reason:string}[]>`
          SELECT "decision","reviewerUserId","reason" FROM "HostedSandboxRecoveryReview" WHERE "caseId"=${c.caseId}::uuid AND "lookupId"=${lookupId.data}::uuid
        `;
        if (prior) return prior.reviewerUserId===scope.userId&&prior.decision===decision.data&&prior.reason===reason.data ? "ALREADY_REVIEWED" as const : "CONFLICT" as const;
        const current=await latest(tx,c.caseId);
        if (!current||current.id!==lookupId.data||!current.status||await resumed(tx,c.caseId)) return "STALE" as const;
        if (decision.data==="RESUME_EXISTING") {
          if (current.status!=="OPEN"||!current.observedAt||await heldBySandboxRetry(tx,c.id)) return "HELD" as const;
          // Owner must still be authorized, and current invoice must match original immutable plan.
          const owner={customerAccountId:scope.customerAccountId,userId:c.ownerUserId};
          if (!await lockHostedSandboxScope(tx,policy,owner)) return "HELD" as const;
          const invoice=await lockHostedSandboxInvoiceSnapshot(tx,scope.customerAccountId,c.invoiceId);
          const plan=invoice&&planHostedSandboxCheckout(policy,owner,invoice,c.idempotencyKey);
          if (!plan||!sameHostedSandboxPlan(plan,c)||await heldBySandboxWebhook(tx,c,c.id)||await heldBySandboxFailedCompletion(tx,c.id)) return "HELD" as const;
          const currentTime=await databaseNow(tx);
          // Freshness is measured from lookup START, not a delayed completion.
          const age=Date.parse(currentTime)-current.createdAt.getTime();
          if (age<0||age>120000) return "STALE" as const;
          const [stored]=await tx.$queryRaw<StoredObservation[]>`SELECT * FROM "HostedSandboxRecoveryObservation" WHERE "lookupId"=${lookupId.data}::uuid`;
          let session;
          try { session=validateHostedSandboxSession(policy,c,c.id,crypto.unseal({...stored,requestId:c.id,provider:c.provider,providerAccountId:c.providerAccountId,amountCents:c.amountCents,currency:c.currency}),currentTime); } catch { return "HELD" as const; }
          if (!session||hostedSandboxDigest(recoveryEvidenceFields(recoveryTarget(c,c.id),{status:"OPEN",session}))!==stored.evidenceSha256) return "HELD" as const;
          const [contradiction]=await tx.$queryRaw<{held:boolean}[]>`
            SELECT EXISTS(SELECT 1 FROM "HostedSandboxRecoveryLookup" l JOIN "HostedSandboxRecoveryObservation" o ON o."lookupId"=l."id"
              WHERE l."caseId"=${c.caseId}::uuid AND (o."status" IN ('EXPIRED','PENDING','SETTLED','FAILED','REVERSED')
              OR (o."status"='OPEN' AND (o."providerPaymentId"<>${session.providerPaymentId} OR o."providerSessionId"<>${session.providerSessionId}))))
              OR EXISTS(SELECT 1 FROM "HostedSandboxRecoveryOriginalResponse" o WHERE o."caseId"=${c.caseId}::uuid
                AND (o."providerPaymentId"<>${session.providerPaymentId} OR o."providerSessionId"<>${session.providerSessionId})) AS "held"
          `;
          if (contradiction.held||!await persistHostedSandboxSession(tx,session,crypto)) return "HELD" as const;
          await appendHostedSandboxEvidence(tx,c.id,"COMPLETED",hostedSandboxDigest(JSON.stringify(session)));
        }
        await tx.$executeRaw`
          INSERT INTO "HostedSandboxRecoveryReview" ("caseId","lookupId","organizationId","ownerUserId","reviewerUserId","decision","reason")
          VALUES (${c.caseId}::uuid,${lookupId.data}::uuid,${c.organizationId}::uuid,${c.ownerUserId}::uuid,${scope.userId}::uuid,${decision.data},${reason.data})
        `;
        return decision.data==="RESUME_EXISTING" ? "RESUMED" as const : "HELD_REVIEWED" as const;
      });
    },
  };
}
