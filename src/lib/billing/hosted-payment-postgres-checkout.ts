import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { hostedSandboxConnection, isoInstant, paymentUuid, type HostedSandboxConnection } from "./hosted-payment-connection";
import { planHostedSandboxCheckout, validateHostedSandboxSession, type HostedCheckoutInvoice, type HostedCheckoutPlan, type HostedCheckoutScope, type HostedCheckoutStore, type HostedSandboxSession } from "./hosted-payment-checkout";

import {lockStripeFinancialMerchant} from "./stripe-sandbox-financial-lock";
import { hostedSandboxSessionCrypto, type EncryptedHostedSandboxSession, type HostedSandboxKeyInput } from "./hosted-payment-session-crypto";

export const hostedSandboxDigest = (value: string) => createHash("sha256").update(value).digest("hex");
export const hostedSandboxTransactionOptions = { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: 5000, timeout: 15000 } as const;
type Tx = Prisma.TransactionClient;

// These are detached, sandbox-only stores, not a runtime registration or grant.
// A trusted server composition must first authenticate the actor and obtain its scope.
// The database rechecks the account, organization-wide grants and enrollment each time.
export async function lockHostedSandboxScope(tx: Tx, policy: HostedSandboxConnection, scope: HostedCheckoutScope): Promise<string | null> {
  const [account] = await tx.$queryRaw<{ organizationId: string }[]>`
    SELECT ca."organizationId" FROM "CustomerAccount" ca
      JOIN "Organization" o ON o."id"=ca."organizationId"
      JOIN "User" u ON u."organizationId"=o."id" AND u."id"=${scope.userId}::uuid
      WHERE ca."id"=${scope.customerAccountId}::uuid AND ca."status"='ACTIVE' AND o."active"=true AND u."status"='ACTIVE'
      FOR UPDATE OF ca FOR SHARE OF o,u
  `;
  if (!account) return null;
  const enrolled = await tx.$queryRaw<{ customerAccountId: string }[]>`
    SELECT "customerAccountId" FROM "HostedSandboxEnrollment"
    WHERE "provider"=${policy.provider} AND "providerAccountId"=${policy.providerAccountId} AND "customerAccountId"=${scope.customerAccountId}::uuid FOR UPDATE
  `;
  if (!enrolled.length) return null;
  const revoked = await tx.$queryRaw<{ exists: boolean }[]>`
    SELECT EXISTS(SELECT 1 FROM "HostedSandboxEnrollmentRevocation"
      WHERE "provider"=${policy.provider} AND "providerAccountId"=${policy.providerAccountId} AND "customerAccountId"=${scope.customerAccountId}::uuid) AS "exists"
  `;
  if (revoked[0]?.exists) return null;
  const grants = await tx.$queryRaw<{ key: string }[]>`
    SELECT p."key" FROM "UserRole" ur JOIN "RolePermission" rp ON rp."roleId"=ur."roleId"
      JOIN "Permission" p ON p."id"=rp."permissionId"
    WHERE ur."organizationId"=${account.organizationId}::uuid AND ur."userId"=${scope.userId}::uuid
      AND ur."scopeType"='ORGANIZATION' AND ur."scopeId" IS NULL AND p."key" IN ('billing.read','billing.payment.manage')
    FOR SHARE OF ur,rp,p
  `;
  const keys = new Set(grants.map(g => g.key));
  return keys.has("billing.read") && keys.has("billing.payment.manage") ? account.organizationId : null;
}

type InvoiceRow = { id: string; customerAccountId: string; status: string; currency: string; baseAmountCents: number; issuedAt: Date | null; dueAt: Date | null; voidedAt: Date | null };
type SettlementRow = { id: string; amountCents: number; reversalId: string | null };

// The existing commercial payment/credit/reversal writers lock the invoice row.
// Read committed with a separate post-lock query sees the committed ledger after a wait.
export async function lockHostedSandboxInvoiceSnapshot(tx: Tx, accountId: string, invoiceId: string): Promise<HostedCheckoutInvoice | null> {
  const [invoice] = await tx.$queryRaw<InvoiceRow[]>`
    SELECT "id","customerAccountId","status","currency","baseAmountCents","issuedAt","dueAt","voidedAt"
    FROM "CommercialInvoice" WHERE "id"=${invoiceId}::uuid AND "customerAccountId"=${accountId}::uuid FOR UPDATE
  `;
  if (!invoice || invoice.status !== "ISSUED" || !invoice.issuedAt || !invoice.dueAt || invoice.voidedAt) return null;
  const payments = await tx.$queryRaw<SettlementRow[]>`
    SELECT p."id", p."amountCents", r."id" AS "reversalId" FROM "CommercialPayment" p
    LEFT JOIN "CommercialPaymentReversal" r ON r."paymentId"=p."id" WHERE p."invoiceId"=${invoiceId}::uuid ORDER BY p."id"
  `;
  const credits = await tx.$queryRaw<SettlementRow[]>`
    SELECT c."id", c."amountCents", r."id" AS "reversalId" FROM "CommercialInvoiceCredit" c
    LEFT JOIN "CommercialCreditReversal" r ON r."creditId"=c."id" WHERE c."invoiceId"=${invoiceId}::uuid ORDER BY c."id"
  `;
  const net = (rows: SettlementRow[]) => rows.reduce((sum, row) => sum + (row.reversalId ? 0n : BigInt(row.amountCents)), 0n);
  const paid = net(payments), credited = net(credits), remaining = BigInt(invoice.baseAmountCents) - paid - credited;
  if (remaining <= 0n) return null;
  // Includes immutable entry and reversal identifiers, not merely the net balance.
  const revision = hostedSandboxDigest(JSON.stringify(["hosted-sandbox-ledger-v1", invoice.id, invoice.customerAccountId, invoice.status, invoice.currency,
    invoice.baseAmountCents, invoice.issuedAt.toISOString(), invoice.dueAt.toISOString(),
    payments.map(p => [p.id, p.amountCents, p.reversalId]), credits.map(c => [c.id, c.amountCents, c.reversalId])]));
  return { id: invoice.id, customerAccountId: invoice.customerAccountId, status: paid + credited > 0n ? "PARTIAL" : "OPEN", revision, remainingCents: remaining.toString(), currency: invoice.currency };
}

export function sameHostedSandboxPlan(a: HostedCheckoutPlan, b: HostedCheckoutPlan) {
  return a.provider === b.provider && a.providerAccountId === b.providerAccountId && a.customerAccountId === b.customerAccountId
    && a.userId === b.userId && a.invoiceId === b.invoiceId && a.revision === b.revision && a.amountCents === b.amountCents
    && a.currency === b.currency && a.idempotencyKey === b.idempotencyKey && a.fingerprint === b.fingerprint && a.providerIdempotencyKey === b.providerIdempotencyKey;
}

export type HostedSandboxReservationRow = HostedCheckoutPlan & { id: string; claimTokenHash: string; createdAt: Date; retryOfRequestId:string|null; retryAuthorizationId:string|null };
export async function heldBySandboxRetry(tx:Tx,requestId:string){
  const [row]=await tx.$queryRaw<{held:boolean}[]>`SELECT stripe_sandbox_retry_held(${requestId}::uuid) AS "held"`;
  return row.held;
}
export async function heldBySandboxWebhook(tx: Tx, plan: HostedCheckoutPlan, requestId: string) {
  const [row] = await tx.$queryRaw<{ held: boolean }[]>`
    SELECT EXISTS(SELECT 1 FROM "HostedSandboxWebhookReceipt" r WHERE r."provider"=${plan.provider} AND r."providerAccountId"=${plan.providerAccountId} AND r."requestId"=${requestId}::uuid)
      OR EXISTS(SELECT 1 FROM "HostedSandboxWebhookConflict" c JOIN "HostedSandboxWebhookReceipt" r ON r."id"=c."receiptId"
        WHERE r."provider"=${plan.provider} AND r."providerAccountId"=${plan.providerAccountId} AND c."requestId"=${requestId}::uuid) AS "held"
  `;
  return row.held;
}

export async function heldByStripeFinancialEvidence(tx: Tx, requestId: string) {
  const [row] = await tx.$queryRaw<{ held: boolean }[]>`
    SELECT EXISTS(SELECT 1 FROM "StripeSandboxFinancialAttempt" WHERE "requestId"=${requestId}::uuid) AS "held"
  `;
  return row.held;
}

export async function heldBySandboxFailedCompletion(tx: Tx, requestId: string) {
  const [row] = await tx.$queryRaw<{ held: boolean }[]>`
    SELECT EXISTS(SELECT 1 FROM "HostedSandboxCheckoutEvidence" WHERE "requestId"=${requestId}::uuid
      AND "kind" IN ('STALE_RESPONSE','CONFLICT_RESPONSE')) AS "held"
  `;
  return row.held;
}

export async function appendHostedSandboxEvidence(tx: Tx, requestId: string, kind: "RESERVED" | "COMPLETED" | "STALE_RESPONSE" | "CONFLICT_RESPONSE", responseHash: string | null) {
  await tx.$executeRaw`INSERT INTO "HostedSandboxCheckoutEvidence" ("requestId","kind","responseSha256") VALUES (${requestId}::uuid,${kind},${responseHash})`;
}

export async function persistHostedSandboxSession(tx: Tx, session: HostedSandboxSession, crypto: ReturnType<typeof hostedSandboxSessionCrypto>) {
  const encrypted = crypto.seal(session);
  const rows = await tx.$queryRaw<{ requestId: string }[]>`
    INSERT INTO "HostedSandboxCheckoutSession" ("requestId","provider","providerAccountId","providerSessionId","providerPaymentId","amountCents","currency","checkoutCiphertext","checkoutNonce","checkoutTag","keyVersion","expiresAt")
    VALUES (${session.requestId}::uuid,${session.provider},${session.providerAccountId},${session.providerSessionId},${session.providerPaymentId},${session.amountCents},${session.currency},${encrypted.ciphertext},${encrypted.nonce},${encrypted.tag},${encrypted.keyVersion},${new Date(session.expiresAt)})
    ON CONFLICT DO NOTHING RETURNING "requestId"
  `;
  return rows.length === 1;
}

export async function heldByRecovery(tx: Tx, requestId: string) {
  const [row] = await tx.$queryRaw<{ held: boolean }[]>`
    SELECT EXISTS(SELECT 1 FROM "HostedSandboxRecoveryCase" c WHERE c."requestId"=${requestId}::uuid
      AND (NOT EXISTS(SELECT 1 FROM "HostedSandboxRecoveryReview" r WHERE r."caseId"=c."id" AND r."decision"='RESUME_EXISTING')
        OR EXISTS(SELECT 1 FROM "HostedSandboxRecoveryReview" r JOIN "HostedSandboxRecoveryLookup" l ON l."caseId"=r."caseId"
          JOIN "HostedSandboxRecoveryObservation" o ON o."lookupId"=l."id"
          WHERE r."caseId"=c."id" AND r."decision"='RESUME_EXISTING' AND o."lookupId"<>r."lookupId" AND o."createdAt">=r."createdAt")
        OR EXISTS(SELECT 1 FROM "HostedSandboxRecoveryOriginalResponse" o JOIN "HostedSandboxCheckoutSession" s ON s."requestId"=c."requestId"
          WHERE o."caseId"=c."id" AND (o."providerSessionId"<>s."providerSessionId" OR o."providerPaymentId"<>s."providerPaymentId")))) AS "held"
  `;
  return row.held;
}

export function createPostgresHostedSandboxCheckoutStore(client: PrismaClient, configuration: unknown, authorizedScope: HostedCheckoutScope, urlEncryptionKey: HostedSandboxKeyInput): HostedCheckoutStore & { readInvoice(accountId: string, invoiceId: string): Promise<HostedCheckoutInvoice | null> } {
  const policy = hostedSandboxConnection.parse(configuration);
  const scope = Object.freeze({ customerAccountId: paymentUuid.parse(authorizedScope.customerAccountId), userId: paymentUuid.parse(authorizedScope.userId) });
  const crypto = hostedSandboxSessionCrypto(urlEncryptionKey);
  const inScope = (plan: HostedCheckoutPlan) => plan.provider === policy.provider && plan.providerAccountId === policy.providerAccountId && plan.customerAccountId === scope.customerAccountId && plan.userId === scope.userId;
  return {
    async readInvoice(accountId, invoiceId) {
      if (accountId !== scope.customerAccountId || !paymentUuid.safeParse(invoiceId).success) return null;
      return client.$transaction(async tx => (await lockHostedSandboxScope(tx, policy, scope)) ? lockHostedSandboxInvoiceSnapshot(tx, accountId, invoiceId) : null, hostedSandboxTransactionOptions);
    },
    async reserve(plan, now) {
      if (!inScope(plan) || !isoInstant.safeParse(now).success || !paymentUuid.safeParse(plan.invoiceId).success) return { kind: "STALE" };
      return client.$transaction(async tx => {
        if(policy.provider==="stripe")await lockStripeFinancialMerchant(tx,policy.providerAccountId);
        const organizationId = await lockHostedSandboxScope(tx, policy, scope);
        if (!organizationId) return { kind: "STALE" };
        const invoice = await lockHostedSandboxInvoiceSnapshot(tx, scope.customerAccountId, plan.invoiceId);
        const current = invoice && planHostedSandboxCheckout(policy, scope, invoice, plan.idempotencyKey);
        if (!current || !sameHostedSandboxPlan(current, plan)) return { kind: "STALE" };
        const [existing] = await tx.$queryRaw<HostedSandboxReservationRow[]>`
          SELECT * FROM "HostedSandboxCheckoutReservation" WHERE "customerAccountId"=${scope.customerAccountId}::uuid
          AND "idempotencyKey"=${plan.idempotencyKey}::uuid FOR UPDATE
        `;
        if (existing) {
          if (!sameHostedSandboxPlan(existing, plan)) return { kind: "CONFLICT" };
          if (await heldBySandboxRetry(tx,existing.id) || await heldBySandboxWebhook(tx, plan, existing.id) || await heldBySandboxFailedCompletion(tx, existing.id) || await heldByRecovery(tx,existing.id) || await heldByStripeFinancialEvidence(tx,existing.id)) return { kind: "HELD" };
          const [saved] = await tx.$queryRaw<EncryptedHostedSandboxSession[]>`SELECT * FROM "HostedSandboxCheckoutSession" WHERE "requestId"=${existing.id}::uuid`;
          if (!saved) return { kind: "BUSY" };
          try {
            const session = validateHostedSandboxSession(policy, plan, existing.id, crypto.unseal(saved), now);
            return session ? { kind: "REPLAY", requestId: existing.id, fingerprint: existing.fingerprint, session } : { kind: "HELD" };
          } catch { return { kind: "HELD" }; }
        }
        // A replacement must be bound to the exact independently authorized key.
        // No deletion, generic retry, alternate merchant, or new root is allowed.
        const [root]=await tx.$queryRaw<(HostedSandboxReservationRow&{organizationId:string})[]>`
          SELECT * FROM "HostedSandboxCheckoutReservation" WHERE "invoiceId"=${plan.invoiceId}::uuid AND "retryOfRequestId" IS NULL FOR UPDATE
        `;
        let retryAuthorizationId:string|null=null;
        if(root){
          if(policy.provider!=="stripe"||root.provider!==policy.provider||root.providerAccountId!==policy.providerAccountId||root.customerAccountId!==scope.customerAccountId||
            root.userId!==scope.userId||root.organizationId!==organizationId||root.revision!==plan.revision||root.amountCents!==plan.amountCents||root.currency!==plan.currency||await heldBySandboxRetry(tx,root.id))return {kind:"HELD"};
          const [authorization]=await tx.$queryRaw<{id:string;key:string;valid:boolean}[]>`
            SELECT "id","retryIdempotencyKey" AS "key",stripe_sandbox_retry_authorization_current("id",true) AS "valid"
            FROM "StripeSandboxRetryAuthorization" WHERE "requestId"=${root.id}::uuid ORDER BY "ordinal" DESC LIMIT 1
          `;
          if(!authorization?.valid||authorization.key!==plan.idempotencyKey)return {kind:"HELD"};
          retryAuthorizationId=authorization.id;
        }
        const requestId = randomUUID(), claimToken = randomBytes(32).toString("hex");
        const rows = await tx.$queryRaw<{ id: string; createdAt: Date }[]>`
          INSERT INTO "HostedSandboxCheckoutReservation" ("id","provider","providerAccountId","customerAccountId","organizationId","userId","invoiceId","revision","amountCents","currency","idempotencyKey","fingerprint","providerIdempotencyKey","claimTokenHash","retryOfRequestId","retryAuthorizationId")
          VALUES (${requestId}::uuid,${plan.provider},${plan.providerAccountId},${scope.customerAccountId}::uuid,${organizationId}::uuid,${scope.userId}::uuid,${plan.invoiceId}::uuid,${plan.revision},${plan.amountCents},${plan.currency},${plan.idempotencyKey}::uuid,${plan.fingerprint},${plan.providerIdempotencyKey},${hostedSandboxDigest(claimToken)},${root?.id??null}::uuid,${retryAuthorizationId}::uuid)
          ON CONFLICT DO NOTHING RETURNING "id","createdAt"
        `;
        if (!rows.length) return { kind: "HELD" };
        await appendHostedSandboxEvidence(tx, requestId, "RESERVED", null);
        return { kind: "CLAIMED", claim: { requestId, claimToken, reservedAt: rows[0].createdAt.toISOString() } };
      }, hostedSandboxTransactionOptions);
    },
    async beforeCreate(plan,claim,now){
      if(!inScope(plan)||!isoInstant.safeParse(now).success||!paymentUuid.safeParse(claim.requestId).success||!/^[0-9a-f]{64}$/.test(claim.claimToken))return false;
      return client.$transaction(async tx=>{
        if(policy.provider==="stripe")await lockStripeFinancialMerchant(tx,policy.providerAccountId);
        const organizationId=await lockHostedSandboxScope(tx,policy,scope);
        if(!organizationId)return false;
        const invoice=await lockHostedSandboxInvoiceSnapshot(tx,scope.customerAccountId,plan.invoiceId);
        const current=invoice&&planHostedSandboxCheckout(policy,scope,invoice,plan.idempotencyKey);
        if(!current||!sameHostedSandboxPlan(current,plan))return false;
        const [r]=await tx.$queryRaw<HostedSandboxReservationRow[]>`SELECT * FROM "HostedSandboxCheckoutReservation" WHERE "id"=${claim.requestId}::uuid AND "customerAccountId"=${scope.customerAccountId}::uuid FOR UPDATE`;
        if(!r||!sameHostedSandboxPlan(r,plan)||r.claimTokenHash!==hostedSandboxDigest(claim.claimToken)||await heldBySandboxRetry(tx,r.id)||
          await heldBySandboxWebhook(tx,plan,r.id)||await heldBySandboxFailedCompletion(tx,r.id)||await heldByRecovery(tx,r.id)||await heldByStripeFinancialEvidence(tx,r.id))return false;
        if(r.retryAuthorizationId){
          const [valid]=await tx.$queryRaw<{valid:boolean}[]>`SELECT stripe_sandbox_retry_authorization_current(${r.retryAuthorizationId}::uuid,true) AS "valid"`;
          if(!valid.valid)return false;
        }
        const [bound]=await tx.$queryRaw<{exists:boolean}[]>`SELECT EXISTS(SELECT 1 FROM "HostedSandboxCheckoutSession" WHERE "requestId"=${r.id}::uuid) AS "exists"`;
        return !bound.exists;
      },hostedSandboxTransactionOptions);
    },
    async complete(plan, claim, value, now) {
      if (!inScope(plan) || !paymentUuid.safeParse(claim.requestId).success || !paymentUuid.safeParse(plan.invoiceId).success || !/^[0-9a-f]{64}$/.test(claim.claimToken)) return "CONFLICT";
      const session = validateHostedSandboxSession(policy, plan, claim.requestId, value, now);
      if (!session) return "CONFLICT";
      const responseHash = hostedSandboxDigest(JSON.stringify(session));
      return client.$transaction(async tx => {
        if(policy.provider==="stripe")await lockStripeFinancialMerchant(tx,policy.providerAccountId);
        const organizationId = await lockHostedSandboxScope(tx, policy, scope);
        const invoice = organizationId && await lockHostedSandboxInvoiceSnapshot(tx, scope.customerAccountId, plan.invoiceId);
        const current = invoice && planHostedSandboxCheckout(policy, scope, invoice, plan.idempotencyKey);
        const [reservation] = await tx.$queryRaw<HostedSandboxReservationRow[]>`
          SELECT * FROM "HostedSandboxCheckoutReservation" WHERE "id"=${claim.requestId}::uuid
            AND "customerAccountId"=${scope.customerAccountId}::uuid AND "userId"=${scope.userId}::uuid AND "provider"=${policy.provider} AND "providerAccountId"=${policy.providerAccountId} FOR UPDATE
        `;
        if (!reservation || reservation.claimTokenHash !== hostedSandboxDigest(claim.claimToken) || !sameHostedSandboxPlan(reservation, plan)) return "CONFLICT";
        const recovery = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "HostedSandboxRecoveryCase" WHERE "requestId"=${reservation.id}::uuid`;
        if (recovery.length) {
          // Recovery owns the fence. Preserve a late authenticated original response
          // as binding evidence; it cannot complete the session itself.
          await tx.$executeRaw`INSERT INTO "HostedSandboxRecoveryOriginalResponse" ("caseId","responseSha256","providerSessionId","providerPaymentId")
            VALUES (${recovery[0].id}::uuid,${responseHash},${session.providerSessionId},${session.providerPaymentId}) ON CONFLICT DO NOTHING`;
          return "CONFLICT";
        }
        const [saved] = await tx.$queryRaw<{ requestId: string }[]>`SELECT "requestId" FROM "HostedSandboxCheckoutSession" WHERE "requestId"=${reservation.id}::uuid`;
        if (saved) return "CONFLICT";
        if (await heldBySandboxFailedCompletion(tx, reservation.id)) return "CONFLICT";
        if(await heldBySandboxRetry(tx,reservation.id)){await appendHostedSandboxEvidence(tx,reservation.id,"STALE_RESPONSE",responseHash);return "STALE";}
        if (!current || !sameHostedSandboxPlan(current, plan) || await heldBySandboxWebhook(tx, plan, reservation.id)) {
          await appendHostedSandboxEvidence(tx, reservation.id, "STALE_RESPONSE", responseHash); return "STALE";
        }
        const savedSession = await persistHostedSandboxSession(tx,session,crypto);
        if (!savedSession) { await appendHostedSandboxEvidence(tx, reservation.id, "CONFLICT_RESPONSE", responseHash); return "CONFLICT"; }
        await appendHostedSandboxEvidence(tx, reservation.id, "COMPLETED", responseHash); return "SAVED";
      }, hostedSandboxTransactionOptions);
    },
  };
}
