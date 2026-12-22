import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { hostedSandboxConnection, isoInstant, paymentUuid, type HostedSandboxConnection } from "./hosted-payment-connection";
import { planHostedSandboxCheckout, validateHostedSandboxSession, type HostedCheckoutInvoice, type HostedCheckoutPlan, type HostedCheckoutScope, type HostedCheckoutStore, type HostedSandboxSession } from "./hosted-payment-checkout";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const transactionOptions = { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: 5000, timeout: 15000 } as const;
type Tx = Prisma.TransactionClient;

// These are detached, sandbox-only stores, not a runtime registration or grant.
// A trusted server composition must first authenticate the actor and obtain its scope.
// The database rechecks the account, organization-wide grants and enrollment each time.
async function lockScope(tx: Tx, policy: HostedSandboxConnection, scope: HostedCheckoutScope): Promise<string | null> {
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
async function lockInvoiceSnapshot(tx: Tx, accountId: string, invoiceId: string): Promise<HostedCheckoutInvoice | null> {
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
  const revision = digest(JSON.stringify(["hosted-sandbox-ledger-v1", invoice.id, invoice.customerAccountId, invoice.status, invoice.currency,
    invoice.baseAmountCents, invoice.issuedAt.toISOString(), invoice.dueAt.toISOString(),
    payments.map(p => [p.id, p.amountCents, p.reversalId]), credits.map(c => [c.id, c.amountCents, c.reversalId])]));
  return { id: invoice.id, customerAccountId: invoice.customerAccountId, status: paid + credited > 0n ? "PARTIAL" : "OPEN", revision, remainingCents: remaining.toString(), currency: invoice.currency };
}

function samePlan(a: HostedCheckoutPlan, b: HostedCheckoutPlan) {
  return a.provider === b.provider && a.providerAccountId === b.providerAccountId && a.customerAccountId === b.customerAccountId
    && a.userId === b.userId && a.invoiceId === b.invoiceId && a.revision === b.revision && a.amountCents === b.amountCents
    && a.currency === b.currency && a.idempotencyKey === b.idempotencyKey && a.fingerprint === b.fingerprint && a.providerIdempotencyKey === b.providerIdempotencyKey;
}

type ReservationRow = HostedCheckoutPlan & { id: string; claimTokenHash: string };
type SessionRow = Omit<HostedSandboxSession, "checkoutUrl" | "expiresAt"> & { checkoutCiphertext: Uint8Array; checkoutNonce: Uint8Array; checkoutTag: Uint8Array; expiresAt: Date };
function aad(s: Omit<HostedSandboxSession, "checkoutUrl">): Buffer {
  return Buffer.from(JSON.stringify(["hosted-sandbox-url-v1", s.requestId, s.provider, s.providerAccountId, s.providerSessionId, s.providerPaymentId, s.amountCents, s.currency, s.expiresAt]));
}
function seal(key: Buffer, session: HostedSandboxSession) {
  const nonce = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(aad(session));
  const ciphertext = Buffer.concat([cipher.update(session.checkoutUrl, "utf8"), cipher.final()]);
  return { ciphertext, nonce, tag: cipher.getAuthTag() };
}
function unseal(key: Buffer, row: SessionRow): HostedSandboxSession {
  const session = { requestId: row.requestId, provider: row.provider, providerAccountId: row.providerAccountId, providerSessionId: row.providerSessionId,
    providerPaymentId: row.providerPaymentId, amountCents: row.amountCents, currency: row.currency, expiresAt: row.expiresAt.toISOString() };
  const decipher = createDecipheriv("aes-256-gcm", key, row.checkoutNonce);
  decipher.setAAD(aad(session)); decipher.setAuthTag(row.checkoutTag);
  return { ...session, checkoutUrl: Buffer.concat([decipher.update(row.checkoutCiphertext), decipher.final()]).toString("utf8") };
}

async function heldByWebhook(tx: Tx, plan: HostedCheckoutPlan, requestId: string) {
  const [row] = await tx.$queryRaw<{ held: boolean }[]>`
    SELECT EXISTS(SELECT 1 FROM "HostedSandboxWebhookReceipt" r WHERE r."provider"=${plan.provider} AND r."providerAccountId"=${plan.providerAccountId} AND r."requestId"=${requestId}::uuid)
      OR EXISTS(SELECT 1 FROM "HostedSandboxWebhookConflict" c JOIN "HostedSandboxWebhookReceipt" r ON r."id"=c."receiptId"
        WHERE r."provider"=${plan.provider} AND r."providerAccountId"=${plan.providerAccountId} AND c."requestId"=${requestId}::uuid) AS "held"
  `;
  return row.held;
}

async function heldByFailedCompletion(tx: Tx, requestId: string) {
  const [row] = await tx.$queryRaw<{ held: boolean }[]>`
    SELECT EXISTS(SELECT 1 FROM "HostedSandboxCheckoutEvidence" WHERE "requestId"=${requestId}::uuid
      AND "kind" IN ('STALE_RESPONSE','CONFLICT_RESPONSE')) AS "held"
  `;
  return row.held;
}

async function evidence(tx: Tx, requestId: string, kind: "RESERVED" | "COMPLETED" | "STALE_RESPONSE" | "CONFLICT_RESPONSE", responseHash: string | null) {
  await tx.$executeRaw`INSERT INTO "HostedSandboxCheckoutEvidence" ("requestId","kind","responseSha256") VALUES (${requestId}::uuid,${kind},${responseHash})`;
}

export function createPostgresHostedSandboxCheckoutStore(client: PrismaClient, configuration: unknown, authorizedScope: HostedCheckoutScope, urlEncryptionKey: Uint8Array): HostedCheckoutStore & { readInvoice(accountId: string, invoiceId: string): Promise<HostedCheckoutInvoice | null> } {
  const policy = hostedSandboxConnection.parse(configuration);
  const scope = Object.freeze({ customerAccountId: paymentUuid.parse(authorizedScope.customerAccountId), userId: paymentUuid.parse(authorizedScope.userId) });
  if (!(urlEncryptionKey instanceof Uint8Array) || urlEncryptionKey.byteLength !== 32) throw new Error("Sandbox URL encryption requires an explicitly supplied 256-bit key");
  const key = Buffer.from(urlEncryptionKey); // independent copy; no runtime env switch
  const inScope = (plan: HostedCheckoutPlan) => plan.provider === policy.provider && plan.providerAccountId === policy.providerAccountId && plan.customerAccountId === scope.customerAccountId && plan.userId === scope.userId;
  return {
    async readInvoice(accountId, invoiceId) {
      if (accountId !== scope.customerAccountId || !paymentUuid.safeParse(invoiceId).success) return null;
      return client.$transaction(async tx => (await lockScope(tx, policy, scope)) ? lockInvoiceSnapshot(tx, accountId, invoiceId) : null, transactionOptions);
    },
    async reserve(plan, now) {
      if (!inScope(plan) || !isoInstant.safeParse(now).success || !paymentUuid.safeParse(plan.invoiceId).success) return { kind: "STALE" };
      return client.$transaction(async tx => {
        const organizationId = await lockScope(tx, policy, scope);
        if (!organizationId) return { kind: "STALE" };
        const invoice = await lockInvoiceSnapshot(tx, scope.customerAccountId, plan.invoiceId);
        const current = invoice && planHostedSandboxCheckout(policy, scope, invoice, plan.idempotencyKey);
        if (!current || !samePlan(current, plan)) return { kind: "STALE" };
        const [existing] = await tx.$queryRaw<ReservationRow[]>`
          SELECT * FROM "HostedSandboxCheckoutReservation" WHERE "customerAccountId"=${scope.customerAccountId}::uuid
          AND "idempotencyKey"=${plan.idempotencyKey}::uuid FOR UPDATE
        `;
        if (existing) {
          if (!samePlan(existing, plan)) return { kind: "CONFLICT" };
          if (await heldByWebhook(tx, plan, existing.id) || await heldByFailedCompletion(tx, existing.id)) return { kind: "HELD" };
          const [saved] = await tx.$queryRaw<SessionRow[]>`SELECT * FROM "HostedSandboxCheckoutSession" WHERE "requestId"=${existing.id}::uuid`;
          if (!saved) return { kind: "BUSY" };
          try {
            const session = validateHostedSandboxSession(policy, plan, existing.id, unseal(key, saved), now);
            return session ? { kind: "REPLAY", requestId: existing.id, fingerprint: existing.fingerprint, session } : { kind: "HELD" };
          } catch { return { kind: "HELD" }; }
        }
        const requestId = randomUUID(), claimToken = randomBytes(32).toString("hex");
        const rows = await tx.$queryRaw<{ id: string }[]>`
          INSERT INTO "HostedSandboxCheckoutReservation" ("id","provider","providerAccountId","customerAccountId","organizationId","userId","invoiceId","revision","amountCents","currency","idempotencyKey","fingerprint","providerIdempotencyKey","claimTokenHash")
          VALUES (${requestId}::uuid,${plan.provider},${plan.providerAccountId},${scope.customerAccountId}::uuid,${organizationId}::uuid,${scope.userId}::uuid,${plan.invoiceId}::uuid,${plan.revision},${plan.amountCents},${plan.currency},${plan.idempotencyKey}::uuid,${plan.fingerprint},${plan.providerIdempotencyKey},${digest(claimToken)})
          ON CONFLICT DO NOTHING RETURNING "id"
        `;
        if (!rows.length) return { kind: "HELD" };
        await evidence(tx, requestId, "RESERVED", null);
        return { kind: "CLAIMED", claim: { requestId, claimToken } };
      }, transactionOptions);
    },
    async complete(plan, claim, value, now) {
      if (!inScope(plan) || !paymentUuid.safeParse(claim.requestId).success || !paymentUuid.safeParse(plan.invoiceId).success || !/^[0-9a-f]{64}$/.test(claim.claimToken)) return "CONFLICT";
      const session = validateHostedSandboxSession(policy, plan, claim.requestId, value, now);
      if (!session) return "CONFLICT";
      const responseHash = digest(JSON.stringify(session));
      return client.$transaction(async tx => {
        const organizationId = await lockScope(tx, policy, scope);
        const invoice = organizationId && await lockInvoiceSnapshot(tx, scope.customerAccountId, plan.invoiceId);
        const current = invoice && planHostedSandboxCheckout(policy, scope, invoice, plan.idempotencyKey);
        const [reservation] = await tx.$queryRaw<ReservationRow[]>`
          SELECT * FROM "HostedSandboxCheckoutReservation" WHERE "id"=${claim.requestId}::uuid
            AND "customerAccountId"=${scope.customerAccountId}::uuid AND "userId"=${scope.userId}::uuid AND "provider"=${policy.provider} AND "providerAccountId"=${policy.providerAccountId} FOR UPDATE
        `;
        if (!reservation || reservation.claimTokenHash !== digest(claim.claimToken) || !samePlan(reservation, plan)) return "CONFLICT";
        const [saved] = await tx.$queryRaw<{ requestId: string }[]>`SELECT "requestId" FROM "HostedSandboxCheckoutSession" WHERE "requestId"=${reservation.id}::uuid`;
        if (saved) return "CONFLICT";
        if (await heldByFailedCompletion(tx, reservation.id)) return "CONFLICT";
        if (!current || !samePlan(current, plan) || await heldByWebhook(tx, plan, reservation.id)) {
          await evidence(tx, reservation.id, "STALE_RESPONSE", responseHash); return "STALE";
        }
        const encrypted = seal(key, session);
        // Never store or log a raw checkout URL; bind ciphertext to the entire session.
        const rows = await tx.$queryRaw<{ requestId: string }[]>`
          INSERT INTO "HostedSandboxCheckoutSession" ("requestId","provider","providerAccountId","providerSessionId","providerPaymentId","amountCents","currency","checkoutCiphertext","checkoutNonce","checkoutTag","expiresAt")
          VALUES (${session.requestId}::uuid,${session.provider},${session.providerAccountId},${session.providerSessionId},${session.providerPaymentId},${session.amountCents},${session.currency},${encrypted.ciphertext},${encrypted.nonce},${encrypted.tag},${new Date(session.expiresAt)})
          ON CONFLICT DO NOTHING RETURNING "requestId"
        `;
        if (!rows.length) { await evidence(tx, reservation.id, "CONFLICT_RESPONSE", responseHash); return "CONFLICT"; }
        await evidence(tx, reservation.id, "COMPLETED", responseHash); return "SAVED";
      }, transactionOptions);
    },
  };
}
