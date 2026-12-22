import { createHash, randomBytes, randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPostgresHostedSandboxCheckoutStore } from "./hosted-payment-postgres-checkout";
import { createPostgresHostedSandboxWebhookStore } from "./hosted-payment-postgres-webhook";
import { planHostedSandboxCheckout, type CheckoutClaim, type HostedCheckoutPlan, type HostedSandboxSession } from "./hosted-payment-checkout";
import type { SettlementEvent } from "./payment-reconciliation";
import type { VerifiedSettlementObservation } from "./hosted-payment-webhook";
import { paymentActivation } from "./payment-intent-input";
import { getPaymentProvider, PaymentProviderDisabled } from "./payment-provider";

// Registered by the existing commercial billing PostgreSQL integration test so
// CI exercises real migrations in its isolated 5433 service. Never run on deployed data.
const enabled = process.env.RUN_DEMO_FIXTURE_INTEGRATION === "1";
const disposableUrl = "postgresql://trace_qms_test:local_integration_test_only@127.0.0.1:5433/trace_qms_integration_test?schema=public";
const db = new PrismaClient();
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const now = () => new Date().toISOString();
const reason = "Synthetic hosted sandbox integration";
const policy = (merchant = randomUUID()) => ({ mode: "SANDBOX" as const, provider: "synthetic", providerAccountId: merchant, checkoutOrigins: ["https://checkout.example.invalid"], currencies: ["USD"], maxAmountCents: 50000, maxSessionSeconds: 600, maxWebhookAgeSeconds: 300 });

async function fixture(configuration = policy()) {
  const customerAccountId = randomUUID(), subscriptionId = randomUUID(), productId = randomUUID(), planId = randomUUID(), planVersionId = randomUUID(), invoiceId = randomUUID(), identityId = randomUUID();
  const org = await db.organization.create({ data: { loginCode: `hosted-${customerAccountId}`, legalName: "Synthetic sandbox", displayName: "Synthetic sandbox" } });
  const user = await db.user.create({ data: { organizationId: org.id, email: `${org.id}@example.invalid`, firstName: "Synthetic", lastName: "Sandbox", status: "ACTIVE" } });
  const role = await db.role.create({ data: { organizationId: org.id, name: "Sandbox billing" } });
  const permissions = await Promise.all(["billing.read","billing.payment.manage"].map(key => db.permission.upsert({ where: { key }, create: { key }, update: {} })));
  await db.rolePermission.createMany({ data: permissions.map(p => ({ roleId: role.id, permissionId: p.id })) });
  await db.$executeRaw`INSERT INTO "UserRole" ("organizationId","userId","roleId","scopeType") VALUES (${org.id}::uuid,${user.id}::uuid,${role.id}::uuid,'ORGANIZATION')`;
  await db.$executeRaw`INSERT INTO "CustomerAccount" ("id","organizationId","accountCode","legalName","displayName","status","updatedAt") VALUES (${customerAccountId}::uuid,${org.id}::uuid,${customerAccountId},'Synthetic sandbox','Synthetic sandbox','ACTIVE',now())`;
  await db.$executeRaw`INSERT INTO "Product" ("id","code","name") VALUES (${productId}::uuid,${productId},'Synthetic sandbox')`;
  await db.$executeRaw`INSERT INTO "Plan" ("id","productId","code","name") VALUES (${planId}::uuid,${productId}::uuid,${planId},'Synthetic sandbox')`;
  await db.$executeRaw`INSERT INTO "PlanVersion" ("id","planId","version","status","billingCadence","currency","baseAmountCents","includedFullUsers") VALUES (${planVersionId}::uuid,${planId}::uuid,1,'ACTIVE','MONTHLY','USD',50000,10)`;
  await db.$executeRaw`INSERT INTO "Subscription" ("id","customerAccountId","planVersionId","status","startsAt","endsAt") VALUES (${subscriptionId}::uuid,${customerAccountId}::uuid,${planVersionId}::uuid,'ACTIVE',now()-interval '90 days',now()+interval '180 days')`;
  await db.$executeRaw`INSERT INTO "PlatformIdentity" ("id","sourceUserId","status","updatedAt") VALUES (${identityId}::uuid,${user.id}::uuid,'ACTIVE',now())`;
  await db.$executeRaw`INSERT INTO "CommercialInvoice" ("id","subscriptionId","customerAccountId","periodStartsAt","periodEndsAt","currency","baseAmountCents","createdByIdentityId","reason") VALUES (${invoiceId}::uuid,${subscriptionId}::uuid,${customerAccountId}::uuid,now()-interval '30 days',now(),'USD',1200,${identityId}::uuid,${reason})`;
  await db.$executeRaw`UPDATE "CommercialInvoice" SET "status"='ISSUED',"issuedAt"=now()-interval '1 day',"dueAt"=now()+interval '29 days' WHERE "id"=${invoiceId}::uuid`;
  await db.$executeRaw`INSERT INTO "HostedSandboxEnrollment" ("provider","providerAccountId","customerAccountId") VALUES (${configuration.provider},${configuration.providerAccountId},${customerAccountId}::uuid)`;
  const scope = { customerAccountId, userId: user.id }, key = randomBytes(32);
  const store = createPostgresHostedSandboxCheckoutStore(db, configuration, scope, key);
  const webhook = createPostgresHostedSandboxWebhookStore(db, configuration);
  const restart = (encryptionKey = key) => createPostgresHostedSandboxCheckoutStore(db, configuration, scope, encryptionKey);
  async function plan(idempotencyKey: string = randomUUID()) {
    const invoice = await store.readInvoice(customerAccountId, invoiceId);
    expect(invoice).not.toBeNull();
    const result = planHostedSandboxCheckout(configuration, scope, invoice!, idempotencyKey);
    expect(result).not.toBeNull(); return result!;
  }
  return { scope, org, role, user, invoiceId, identityId, store, webhook, restart, plan, configuration, key, paymentPermissionId: permissions[1].id };
}
async function claim(store: Awaited<ReturnType<typeof fixture>>["store"], plan: HostedCheckoutPlan): Promise<CheckoutClaim> {
  const result = await store.reserve(plan, now());
  expect(result.kind).toBe("CLAIMED"); if (result.kind !== "CLAIMED") throw new Error("Expected claim"); return result.claim;
}
function session(plan: HostedCheckoutPlan, c: CheckoutClaim, overrides: Partial<HostedSandboxSession> = {}): HostedSandboxSession {
  return { requestId: c.requestId, provider: plan.provider, providerAccountId: plan.providerAccountId, providerSessionId: randomUUID(), providerPaymentId: randomUUID(), amountCents: plan.amountCents, currency: plan.currency,
    checkoutUrl: `https://checkout.example.invalid/session/${randomUUID()}`, expiresAt: new Date(Date.now()+300000).toISOString(), ...overrides };
}
function observation(provider: string, event: SettlementEvent, raw = JSON.stringify(event)): VerifiedSettlementObservation {
  const date = now();
  return { provider, providerAccountId: event.providerAccountId, signedAt: date, receivedAt: date, rawBodySha256: hash(raw),
    eventFingerprint: hash(JSON.stringify(["settlement-observation-v1", provider, event.providerAccountId, event.providerPaymentId, event.providerEventId, event.requestId, event.amountCents, event.currency, event.status])), event };
}
function event(s: HostedSandboxSession, status: SettlementEvent["status"] = "SETTLED", providerEventId = randomUUID()): SettlementEvent {
  return { providerAccountId: s.providerAccountId, providerPaymentId: s.providerPaymentId, providerEventId, requestId: s.requestId, amountCents: s.amountCents, currency: s.currency, status };
}
async function countReservation(invoiceId: string) { return (await db.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM "HostedSandboxCheckoutReservation" WHERE "invoiceId"=${invoiceId}::uuid`)[0].n; }
async function countSessions(requestId: string) { return (await db.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM "HostedSandboxCheckoutSession" WHERE "requestId"=${requestId}::uuid`)[0].n; }
async function evidence(requestId: string) { return (await db.$queryRaw<{ kind: string }[]>`SELECT "kind" FROM "HostedSandboxCheckoutEvidence" WHERE "requestId"=${requestId}::uuid ORDER BY "id"`).map(row => row.kind); }
async function ledger(invoiceId: string) { return (await db.$queryRaw<{ remaining: bigint; payments: bigint; clientRequests: bigint }[]>`SELECT commercial_invoice_remaining(${invoiceId}::uuid) AS "remaining", (SELECT count(*) FROM "CommercialPayment" WHERE "invoiceId"=${invoiceId}::uuid) AS "payments", (SELECT count(*) FROM "ClientPaymentRequest" WHERE "invoiceId"=${invoiceId}::uuid) AS "clientRequests"`)[0]; }

export function registerHostedSandboxPersistenceTests() {
  describe.skipIf(!enabled)("hosted sandbox payment PostgreSQL persistence", () => {
    beforeAll(async () => {
      expect(process.env.DATABASE_URL).toBe(disposableUrl);
      expect((await db.$queryRaw<{ name: string; username: string }[]>`SELECT current_database() AS name,current_user AS username`)[0]).toEqual({ name: "trace_qms_integration_test", username: "trace_qms_test" });
    });
    afterAll(() => db.$disconnect());

    it("requires explicit enrollment and both grants and rejects cross-tenant access", async () => {
      const x = await fixture(), y = await fixture();
      expect(await x.store.readInvoice(y.scope.customerAccountId, y.invoiceId)).toBeNull();
      expect(await x.store.readInvoice(x.scope.customerAccountId, y.invoiceId)).toBeNull();
      const unregistered = createPostgresHostedSandboxCheckoutStore(db, policy(), x.scope, x.key);
      expect(await unregistered.readInvoice(x.scope.customerAccountId, x.invoiceId)).toBeNull();
      const p = await x.plan();
      expect(await y.store.reserve(p, now())).toEqual({ kind: "STALE" });
      await db.rolePermission.delete({ where: { roleId_permissionId: { roleId: x.role.id, permissionId: x.paymentPermissionId } } });
      expect(await x.store.reserve(p, now())).toEqual({ kind: "STALE" });
      expect(await countReservation(x.invoiceId)).toBe(0n);
      expect(() => createPostgresHostedSandboxCheckoutStore(db, { ...x.configuration, mode: "LIVE" }, x.scope, x.key)).toThrow();
    });
    it("serializes identical and competing keys, survives store restart, encrypts the exact session and never posts money", async () => {
      const x = await fixture(); const p = await x.plan();
      const replies = await Promise.all([x.store.reserve(p, now()), x.restart().reserve(p, now())]);
      expect(replies.map(r => r.kind).sort()).toEqual(["BUSY","CLAIMED"]);
      const first = replies.find(r => r.kind === "CLAIMED"); if (!first || first.kind !== "CLAIMED") throw new Error("No claim");
      expect(await x.restart().reserve(p, now())).toEqual({ kind: "BUSY" });
      expect(await x.store.reserve(await x.plan(), now())).toEqual({ kind: "HELD" });
      const s = session(p, first.claim);
      expect(await x.store.complete(p, first.claim, s, now())).toBe("SAVED");
      expect(await x.restart().reserve(p, now())).toEqual({ kind: "REPLAY", fingerprint: p.fingerprint, requestId: s.requestId, session: s });
      expect(await x.restart(randomBytes(32)).reserve(p, now())).toEqual({ kind: "HELD" });
      const rows = await db.$queryRaw<{ claimTokenHash: string; checkoutCiphertext: Uint8Array }[]>`SELECT r."claimTokenHash",s."checkoutCiphertext" FROM "HostedSandboxCheckoutReservation" r JOIN "HostedSandboxCheckoutSession" s ON s."requestId"=r."id" WHERE r."id"=${s.requestId}::uuid`;
      expect(rows[0].claimTokenHash).toBe(hash(first.claim.claimToken)); expect(Buffer.from(rows[0].checkoutCiphertext).includes(Buffer.from(s.checkoutUrl))).toBe(false);
      expect(await countReservation(x.invoiceId)).toBe(1n); expect(await evidence(s.requestId)).toEqual(["RESERVED","COMPLETED"]);
      expect(await ledger(x.invoiceId)).toEqual({ remaining: 1200n, payments: 0n, clientRequests: 0n });
      expect(paymentActivation).toEqual({ onlinePaymentsAvailable: false, autopayAvailable: false }); expect(() => getPaymentProvider()).toThrow(PaymentProviderDisabled);
      expect(await x.store.reserve(p, s.expiresAt)).toEqual({ kind: "HELD" });
      expect(await x.store.reserve(await x.plan(), now())).toEqual({ kind: "HELD" });
    });
    it("allows only one of two concurrent distinct keys", async () => {
      const x = await fixture(), one = await x.plan(), two = await x.plan();
      expect((await Promise.all([x.store.reserve(one, now()), x.store.reserve(two, now())])).map(r => r.kind).sort()).toEqual(["CLAIMED","HELD"]);
      expect(await countReservation(x.invoiceId)).toBe(1n);
    });
    it("does not hand out a session after a payment and reversal restore the same invoice balance", async () => {
      const x = await fixture(), p = await x.plan(), c = await claim(x.store, p);
      const paymentId = randomUUID();
      await db.$executeRaw`INSERT INTO "CommercialPayment" ("id","invoiceId","amountCents","receivedAt","method","reference","reason","createdByIdentityId") VALUES (${paymentId}::uuid,${x.invoiceId}::uuid,100,now()-interval '1 minute','ACH',${randomUUID()},${reason},${x.identityId}::uuid)`;
      await db.$executeRaw`INSERT INTO "CommercialPaymentReversal" ("paymentId","reason","createdByIdentityId") VALUES (${paymentId}::uuid,${reason},${x.identityId}::uuid)`;
      expect((await ledger(x.invoiceId)).remaining).toBe(1200n); expect((await x.plan(p.idempotencyKey)).revision).not.toBe(p.revision);
      expect(await x.store.complete(p,c,session(p,c),now())).toBe("STALE");
      expect(await countSessions(c.requestId)).toBe(0n); expect(await evidence(c.requestId)).toEqual(["RESERVED","STALE_RESPONSE"]);
    });
    it("rechecks revoked grants and enrollment before durable completion", async () => {
      const x = await fixture(), p = await x.plan(), c = await claim(x.store,p);
      await db.rolePermission.delete({ where: { roleId_permissionId: { roleId: x.role.id, permissionId: x.paymentPermissionId } } });
      expect(await x.store.complete(p,c,session(p,c),now())).toBe("STALE"); expect(await countSessions(c.requestId)).toBe(0n);
      await db.rolePermission.create({ data: { roleId: x.role.id, permissionId: x.paymentPermissionId } });
      expect(await x.store.complete(p,c,session(p,c),now())).toBe("CONFLICT");
      expect(await x.store.reserve(p,now())).toEqual({ kind: "HELD" });
      const y = await fixture(), q = await y.plan(), d = await claim(y.store,q);
      await db.$executeRaw`INSERT INTO "HostedSandboxEnrollmentRevocation" ("provider","providerAccountId","customerAccountId","reason") VALUES (${q.provider},${q.providerAccountId},${q.customerAccountId}::uuid,${reason})`;
      expect(await y.store.readInvoice(y.scope.customerAccountId,y.invoiceId)).toBeNull(); expect(await y.store.complete(q,d,session(q,d),now())).toBe("STALE");
      const s = session(q,d); expect(await y.webhook.recordVerified(observation(q.provider,event(s)))).toBe("UNBOUND");
    });
    it("rejects a wrong claim token and holds a provider payment collision between requests", async () => {
      const configuration = policy(), x = await fixture(configuration), y = await fixture(configuration);
      const p = await x.plan(), c = await claim(x.store,p), q = await y.plan(), d = await claim(y.store,q);
      const s = session(p,c);
      expect(await x.store.complete(p,{...c, claimToken: randomBytes(32).toString("hex")},s,now())).toBe("CONFLICT");
      expect(await x.store.complete(p,c,s,now())).toBe("SAVED");
      expect(await y.store.complete(q,d,session(q,d,{ providerPaymentId: s.providerPaymentId }),now())).toBe("CONFLICT");
      expect(await evidence(d.requestId)).toEqual(["RESERVED","CONFLICT_RESPONSE"]); expect(await countSessions(d.requestId)).toBe(0n);
      expect(await y.store.complete(q,d,session(q,d),now())).toBe("CONFLICT");
      expect(await y.store.reserve(q,now())).toEqual({ kind: "HELD" });
    });
    it("atomically deduplicates concurrent verified deliveries, preserves conflicting receipts and terminal ordering", async () => {
      const x = await fixture(), p = await x.plan(), c = await claim(x.store,p), s = session(p,c);
      expect(await x.store.complete(p,c,s,now())).toBe("SAVED");
      const pending = event(s,"PENDING"), input = observation(p.provider,pending);
      expect((await Promise.all([x.webhook.recordVerified(input),x.webhook.recordVerified(input),x.webhook.recordVerified(input)])).sort()).toEqual(["DUPLICATE","DUPLICATE","WAIT"]);
      const changed = observation(p.provider,{...pending,amountCents:1199});
      expect(await x.webhook.recordVerified(changed)).toBe("EVENT_CONFLICT"); expect(await x.webhook.recordVerified(changed)).toBe("EVENT_CONFLICT");
      const receipts = await db.$queryRaw<{ status: string; amountCents: number; conflicts: bigint }[]>`SELECT r."status",r."amountCents",(SELECT count(*) FROM "HostedSandboxWebhookConflict" c WHERE c."receiptId"=r."id") AS conflicts FROM "HostedSandboxWebhookReceipt" r WHERE r."provider"=${p.provider} AND r."providerAccountId"=${p.providerAccountId} AND r."providerEventId"=${pending.providerEventId}`;
      expect(receipts).toEqual([{ status:"PENDING",amountCents:1200,conflicts:1n }]);
      expect(await x.webhook.recordVerified(observation(p.provider,event(s,"SETTLED")))).toBe("MATCHED_FOR_REVIEW");
      expect(await x.webhook.recordVerified(observation(p.provider,event(s,"PENDING")))).toBe("OUT_OF_ORDER");
      expect(await x.webhook.recordVerified(observation(p.provider,event(s,"FAILED")))).toBe("STATE_CONFLICT");
      expect(await x.webhook.recordVerified(observation(p.provider,event(s,"REVERSED")))).toBe("REVIEW");
      expect(await x.webhook.recordVerified(observation(p.provider,event(s,"SETTLED")))).toBe("OUT_OF_ORDER");
      expect(await x.restart().reserve(p,now())).toEqual({kind:"HELD"}); expect(await ledger(x.invoiceId)).toEqual({remaining:1200n,payments:0n,clientRequests:0n});
      await expect(db.$executeRaw`UPDATE "HostedSandboxWebhookReceipt" SET "status"='FAILED' WHERE "providerAccountId"=${p.providerAccountId}`).rejects.toThrow();
      await expect(db.$executeRaw`DELETE FROM "HostedSandboxCheckoutSession" WHERE "requestId"=${s.requestId}::uuid`).rejects.toThrow();
    });
    it("holds authenticated early and mismatched events without creating a financial binding", async () => {
      const x = await fixture(), p = await x.plan(), c = await claim(x.store,p), s = session(p,c);
      expect(await x.webhook.recordVerified(observation(p.provider,event(s)))).toBe("UNBOUND");
      expect(await x.store.complete(p,c,s,now())).toBe("STALE"); expect(await countSessions(c.requestId)).toBe(0n);
      const y = await fixture(), q = await y.plan(), d = await claim(y.store,q), t = session(q,d);
      expect(await y.store.complete(q,d,t,now())).toBe("SAVED");
      expect(await y.webhook.recordVerified(observation(q.provider,{...event(t),providerPaymentId:randomUUID()}))).toBe("BINDING_MISMATCH");
      expect(await y.webhook.recordVerified(observation(q.provider,event(t,"PENDING")))).toBe("WAIT");
      await expect(x.webhook.recordVerified(observation(q.provider,event(t)))).rejects.toThrow();
      expect(await ledger(y.invoiceId)).toEqual({remaining:1200n,payments:0n,clientRequests:0n});
    });
    it("does not acknowledge failed webhook persistence and allows the verified event to be retried", async () => {
      const x = await fixture(), p = await x.plan(), c = await claim(x.store,p), s = session(p,c);
      expect(await x.store.complete(p,c,s,now())).toBe("SAVED");
      const input = observation(p.provider,event(s));
      await db.$executeRaw`CREATE FUNCTION hosted_sandbox_test_reject_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic receipt insert failure'; END; $$`;
      try {
        await db.$executeRaw`CREATE TRIGGER hosted_sandbox_test_receipt BEFORE INSERT ON "HostedSandboxWebhookReceipt" FOR EACH ROW EXECUTE FUNCTION hosted_sandbox_test_reject_receipt()`;
        await expect(x.webhook.recordVerified(input)).rejects.toThrow();
        expect(await x.store.reserve(p,now())).toMatchObject({ kind: "REPLAY" });
        await db.$executeRaw`DROP TRIGGER hosted_sandbox_test_receipt ON "HostedSandboxWebhookReceipt"`;
        expect(await x.webhook.recordVerified(input)).toBe("MATCHED_FOR_REVIEW");
        expect(await x.webhook.recordVerified(input)).toBe("DUPLICATE");
        expect(await x.store.reserve(p,now())).toEqual({ kind: "HELD" });
        expect(await ledger(x.invoiceId)).toEqual({remaining:1200n,payments:0n,clientRequests:0n});
      } finally {
        await db.$executeRaw`DROP TRIGGER IF EXISTS hosted_sandbox_test_receipt ON "HostedSandboxWebhookReceipt"`;
        await db.$executeRaw`DROP FUNCTION hosted_sandbox_test_reject_receipt()`;
      }
    });
    it("rolls back the reservation and session when append-only evidence persistence fails", async () => {
      const x = await fixture(), p = await x.plan();
      // Disposable DB failure injection: test transaction atomicity, not a runtime hook.
      await db.$executeRaw`CREATE FUNCTION hosted_sandbox_test_reject_evidence() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic evidence insert failure'; END; $$`;
      try {
        await db.$executeRaw`CREATE TRIGGER hosted_sandbox_test_evidence BEFORE INSERT ON "HostedSandboxCheckoutEvidence" FOR EACH ROW EXECUTE FUNCTION hosted_sandbox_test_reject_evidence()`;
        await expect(x.store.reserve(p,now())).rejects.toThrow(); expect(await countReservation(x.invoiceId)).toBe(0n);
        await db.$executeRaw`DROP TRIGGER hosted_sandbox_test_evidence ON "HostedSandboxCheckoutEvidence"`;
        const c = await claim(x.store,p), s = session(p,c);
        await db.$executeRaw`CREATE TRIGGER hosted_sandbox_test_evidence BEFORE INSERT ON "HostedSandboxCheckoutEvidence" FOR EACH ROW EXECUTE FUNCTION hosted_sandbox_test_reject_evidence()`;
        await expect(x.store.complete(p,c,s,now())).rejects.toThrow(); expect(await countSessions(c.requestId)).toBe(0n);
        expect(await evidence(c.requestId)).toEqual(["RESERVED"]);
        await db.$executeRaw`DROP TRIGGER hosted_sandbox_test_evidence ON "HostedSandboxCheckoutEvidence"`;
        expect(await x.store.complete(p,c,s,now())).toBe("SAVED"); expect(await evidence(c.requestId)).toEqual(["RESERVED","COMPLETED"]);
      } finally {
        await db.$executeRaw`DROP TRIGGER IF EXISTS hosted_sandbox_test_evidence ON "HostedSandboxCheckoutEvidence"`;
        await db.$executeRaw`DROP FUNCTION hosted_sandbox_test_reject_evidence()`;
      }
    });
  });
}
