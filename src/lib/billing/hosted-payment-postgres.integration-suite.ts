import { createHash, randomBytes, randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPostgresHostedSandboxCheckoutStore } from "./hosted-payment-postgres-checkout";
import { createPostgresHostedSandboxRecoveryStore } from "./hosted-payment-postgres-recovery";
import { recoveryTarget, type HostedSandboxLookupTarget } from "./hosted-payment-recovery";
import type { HostedSandboxKeyInput } from "./hosted-payment-session-crypto";
import { createPostgresHostedSandboxWebhookStore } from "./hosted-payment-postgres-webhook";
import { createHostedSandboxCheckout, planHostedSandboxCheckout, type CheckoutClaim, type HostedCheckoutPlan, type HostedSandboxSession } from "./hosted-payment-checkout";
import type { SettlementEvent } from "./payment-reconciliation";
import { intakeHostedSandboxWebhook, type VerifiedSettlementObservation } from "./hosted-payment-webhook";
import { createStripeSandboxApplication } from "./stripe-sandbox-application";
import { stripeSandboxFixture, type StripeFixtureSession } from "./testing/stripe-sandbox-provider.fixture";
import {createPostgresStripeSandboxRetryStore} from "./stripe-sandbox-retry-postgres";
import {createPostgresStripeRecoveryDispositionStore} from "./stripe-sandbox-recovery-disposition-postgres";
import { createPostgresStripeFinancialReviewStore } from "./stripe-sandbox-financial-review-postgres";
import { createPostgresStripeFinancialWebhookStore } from "./stripe-sandbox-financial-webhook-postgres";
import { intakeStripeSandboxFinancialWebhook } from "./stripe-sandbox-financial-webhook";
import { stripeFinancialFixture } from "./testing/stripe-sandbox-financial.fixture";
import { createPostgresStripeSandboxAcceptanceStore, type StripeSandboxAuthorization } from "./stripe-sandbox-acceptance-postgres";
import {createPostgresStripeSandboxAutopayStore} from "./stripe-sandbox-autopay-postgres";
import { createPostgresStripeSandboxFinancialStore } from "./stripe-sandbox-financial-postgres";
import type { StripeFinancialEvidenceAdapter } from "./stripe-sandbox-financial-evidence";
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
const policy = (merchant: string = randomUUID()) => ({ mode: "SANDBOX" as const, provider: "synthetic", providerAccountId: merchant, checkoutOrigins: ["https://checkout.example.invalid"], currencies: ["USD"], maxAmountCents: 50000, maxSessionSeconds: 600, maxWebhookAgeSeconds: 300 });

async function fixture(configuration = policy(),dueInPast=false) {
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
  await db.$executeRaw`UPDATE "CommercialInvoice" SET "status"='ISSUED',"issuedAt"=now()-interval '1 day',"dueAt"=CASE WHEN ${dueInPast} THEN now()-interval '1 hour' ELSE now()+interval '29 days' END WHERE "id"=${invoiceId}::uuid`;
  await db.$executeRaw`INSERT INTO "HostedSandboxEnrollment" ("provider","providerAccountId","customerAccountId") VALUES (${configuration.provider},${configuration.providerAccountId},${customerAccountId}::uuid)`;
  const scope = { customerAccountId, userId: user.id }, key = randomBytes(32);
  const store = createPostgresHostedSandboxCheckoutStore(db, configuration, scope, key);
  const webhook = createPostgresHostedSandboxWebhookStore(db, configuration);
  const restart = (encryptionKey: HostedSandboxKeyInput = key) => createPostgresHostedSandboxCheckoutStore(db, configuration, scope, encryptionKey);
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

type Fixture = Awaited<ReturnType<typeof fixture>>;
async function recoveryReviewer(x:Fixture, grant=true, input:HostedSandboxKeyInput=x.key) {
  const user=await db.user.create({data:{organizationId:x.org.id,email:`${randomUUID()}@example.invalid`,firstName:"Synthetic",lastName:"Reviewer",status:"ACTIVE"}});
  const role=await db.role.create({data:{organizationId:x.org.id,name:`Recovery ${randomUUID()}`}});
  const permissions=await db.permission.findMany({where:{key:{in:["billing.read","billing.payment.manage",...(grant?["billing.sandbox.recovery.review"]:[])]}}});
  await db.rolePermission.createMany({data:permissions.map(p=>({roleId:role.id,permissionId:p.id}))});
  await db.$executeRaw`INSERT INTO "UserRole" ("organizationId","userId","roleId","scopeType") VALUES (${x.org.id}::uuid,${user.id}::uuid,${role.id}::uuid,'ORGANIZATION')`;
  const scope={customerAccountId:x.scope.customerAccountId,userId:user.id};
  return {user,role,scope,store:createPostgresHostedSandboxRecoveryStore(db,x.configuration,scope,input)};
}
function ownerRecovery(x:Fixture,input:HostedSandboxKeyInput=x.key) {
  return createPostgresHostedSandboxRecoveryStore(db,x.configuration,x.scope,input);
}
async function recoveryFixture(x:Fixture,input:HostedSandboxKeyInput=x.key) {
  const p=await x.plan(), c=await claim(x.store,p), s=session(p,c), owner=ownerRecovery(x,input);
  const result=await owner.open(c.requestId,reason);
  if(result.kind!=="OPENED")throw new Error("Expected recovery case");
  const id=result.caseId, target=recoveryTarget(p,c.requestId);
  const lookupOpen={lookupExisting:async (actual:HostedSandboxLookupTarget)=>{expect(actual).toEqual(target);return {...actual,status:"OPEN",session:s};}};
  return {p,c,s,owner,id,target,lookupOpen};
}

export function registerHostedSandboxPersistenceTests() {
  describe.skipIf(!enabled)("hosted sandbox payment PostgreSQL persistence", () => {
    beforeAll(async () => {
      expect(process.env.DATABASE_URL).toBe(disposableUrl);
      expect((await db.$queryRaw<{ name: string; username: string }[]>`SELECT current_database() AS name,current_user AS username`)[0]).toEqual({ name: "trace_qms_integration_test", username: "trace_qms_test" });
    });
    afterAll(() => db.$disconnect());

    it("rejects synthetic commercial settlement posting in the normal application integration database",async()=>{
      expect(await db.$queryRaw`SELECT commercial_rehearsal_database() AS "allowed"`).toEqual([{allowed:false}]);
      const x=await fixture();
      expect(await db.$queryRaw`SELECT * FROM commercial_rehearsal_closeout_snapshot(${randomUUID()}::uuid,${x.scope.customerAccountId}::uuid,${x.invoiceId}::uuid)`).toEqual([]);
      expect(await db.$queryRaw`SELECT * FROM commercial_rehearsal_correction_snapshot(${randomUUID()}::uuid,${x.scope.customerAccountId}::uuid,${x.invoiceId}::uuid)`).toEqual([]);
      expect(await db.$queryRaw`SELECT p."key" FROM "PlatformPermission" p JOIN "PlatformRolePermission" rp ON rp."permissionId"=p."id" WHERE p."key" LIKE 'platform.billing.settlement.rehearse.correction.%' OR p."key"='platform.billing.settlement.rehearse.report'`).toEqual([]);
      expect(await db.$queryRaw`SELECT p."key" FROM "PlatformPermission" p JOIN "PlatformRolePermission" rp ON rp."permissionId"=p."id" WHERE p."key"='platform.billing.settlement.rehearse.closeout'`).toEqual([]);
      await expect(db.$executeRaw`INSERT INTO "CommercialPayment" ("invoiceId","amountCents","receivedAt","method","reference","reason","createdByIdentityId") VALUES (${x.invoiceId}::uuid,1200,now()-interval '1 minute','CARD',${"synthetic-online-settlement:"+randomUUID()},'Synthetic commercial settlement rehearsal',${x.identityId}::uuid)`).rejects.toThrow();
      expect(await db.$queryRaw`SELECT synthetic_adjustment_scope(${x.scope.customerAccountId}::uuid,${x.invoiceId}::uuid) AS "allowed"`).toEqual([{allowed:false}]);
      expect(await db.$queryRaw`SELECT * FROM synthetic_adjustment_recovery_snapshot(${randomUUID()}::uuid,${x.scope.customerAccountId}::uuid,${x.invoiceId}::uuid,${randomUUID()}::uuid,${randomUUID()}::uuid,${randomUUID()}::uuid,${"a".repeat(64)},${randomUUID()}::uuid,${randomUUID()}::uuid)`).toEqual([]);
      expect(await db.$queryRaw`SELECT p."key" FROM "PlatformPermission" p JOIN "PlatformRolePermission" rp ON rp."permissionId"=p."id" WHERE p."key" LIKE 'platform.billing.adjustment.rehearse.%'`).toEqual([]);
      await expect(db.$executeRaw`INSERT INTO "CommercialPayment" ("invoiceId","amountCents","receivedAt","method","reference","reason","createdByIdentityId") VALUES (${x.invoiceId}::uuid,100,CURRENT_TIMESTAMP,'OTHER',${"synthetic-local-adjustment:"+randomUUID()+":original"},'Synthetic local accounting adjustment',${x.identityId}::uuid)`).rejects.toThrow();
      expect(await ledger(x.invoiceId)).toEqual({remaining:1200n,payments:0n,clientRequests:0n});
    });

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
    describe("Stripe sandbox REST and webhook contract through durable storage",()=>{
      it("creates exactly one hosted checkout, persists encrypted replay and deduplicates signed Checkout events",async()=>{
        const provider=stripeSandboxFixture(),x=await fixture(provider.configuration),adapter=provider.adapter();
        const command={invoiceId:x.invoiceId,idempotencyKey:randomUUID()};
        const execute=()=>createHostedSandboxCheckout(command,x.scope,x.configuration,{readInvoice:x.store.readInvoice,clock:provider.clock,store:x.store,adapter:adapter.checkout});
        const first=await execute();if(first.kind!=="READY")throw new Error("Expected persisted Stripe fixture checkout");
        expect(first.replayed).toBe(false);expect(first.checkoutUrl).toContain("#fid");
        expect(await execute()).toEqual({...first,replayed:true});expect(provider.calls.filter(c=>c.method==="POST")).toHaveLength(1);
        expect(await countReservation(x.invoiceId)).toBe(1n);expect(await countSessions(first.requestId)).toBe(1n);
        const session=[...provider.sessions.values()][0];
        const paid:StripeFixtureSession={...session,status:"complete",payment_status:"paid",payment_intent:"pi_syntheticPaid",url:null};
        const canonical=provider.event(paid),delivery=provider.sign(canonical);
        const ingest=(value:typeof delivery)=>intakeHostedSandboxWebhook(x.configuration,value,{clock:provider.clock,adapter:adapter.webhook,store:x.webhook});
        expect(await ingest(delivery)).toEqual({kind:"RECORDED",decision:"MATCHED_FOR_REVIEW"});
        expect(await ingest(provider.sign(canonical,Math.floor(provider.clock().getTime()/1000)+1))).toEqual({kind:"RECORDED",decision:"DUPLICATE"});
        expect(await ingest(provider.sign({...canonical,data:{object:{...paid,amount_total:1199}}}))).toEqual({kind:"RECORDED",decision:"EVENT_CONFLICT"});
        expect(await execute()).toEqual({kind:"HELD"});expect(await ledger(x.invoiceId)).toEqual({remaining:1200n,payments:0n,clientRequests:0n});
        expect(paymentActivation).toEqual({onlinePaymentsAvailable:false,autopayAvailable:false});
      });
      it("recovers a lost POST response via authenticated read-only listing and independent reviewer, with no second POST",async()=>{
        const provider=stripeSandboxFixture(),x=await fixture(provider.configuration),reviewer=await recoveryReviewer(x);
        const app=createStripeSandboxApplication(db,provider.configuration,provider.credentials,{clock:provider.clock,fetch:provider.fetcher,keys:x.key});
        const scoped=app.forScope(x.scope),command={invoiceId:x.invoiceId,idempotencyKey:randomUUID()};
        const execute=()=>scoped.checkout(command);
        provider.loseNextCreate();expect(await execute()).toEqual({kind:"REVIEW_REQUIRED"});
        expect(provider.sessions.size).toBe(1);expect(await execute()).toEqual({kind:"BUSY"});
        const session=[...provider.sessions.values()][0],owner=scoped.recovery,opened=await owner.open(session.client_reference_id,reason);
        if(opened.kind!=="OPENED")throw new Error("Expected recovery case");
        const result=await owner.reconcile(opened.caseId);
        if(result.kind!=="RECORDED")throw new Error("Expected Stripe recovery evidence");
        expect(result.status).toBe("OPEN");expect(await countSessions(session.client_reference_id)).toBe(0n);
        expect(await reviewer.store.review(opened.caseId,result.lookupId,"RESUME_EXISTING",reason)).toBe("RESUMED");
        expect(await execute()).toMatchObject({kind:"READY",requestId:session.client_reference_id,checkoutUrl:session.url,replayed:true});
        expect(provider.calls.filter(c=>c.method==="POST")).toHaveLength(1);
        expect(await x.store.reserve(await x.plan(),now())).toEqual({kind:"HELD"});
        expect(await ledger(x.invoiceId)).toEqual({remaining:1200n,payments:0n,clientRequests:0n});
      });
      it("quarantines mismatched signed Checkout evidence and rejects signed live mode and cross-account delivery",async()=>{
        const provider=stripeSandboxFixture(),x=await fixture(provider.configuration),adapter=provider.adapter();
        const result=await createHostedSandboxCheckout({invoiceId:x.invoiceId,idempotencyKey:randomUUID()},x.scope,x.configuration,{readInvoice:x.store.readInvoice,clock:provider.clock,store:x.store,adapter:adapter.checkout});
        if(result.kind!=="READY")throw new Error("Expected sandbox checkout");
        const session=[...provider.sessions.values()][0],paid:StripeFixtureSession={...session,status:"complete",payment_status:"paid",payment_intent:"pi_syntheticPaid",url:null,amount_total:1199};
        const event=provider.event(paid),ingest=(value:unknown)=>intakeHostedSandboxWebhook(x.configuration,provider.sign(value),{clock:provider.clock,adapter:adapter.webhook,store:x.webhook});
        expect(await ingest({...event,livemode:true})).toEqual({kind:"INVALID_EVENT"});
        expect(await ingest({...event,account:"acct_other"})).toEqual({kind:"INVALID_EVENT"});
        expect(await ingest(event)).toEqual({kind:"RECORDED",decision:"BINDING_MISMATCH"});
        expect(await x.store.reserve(await x.plan(),now())).toEqual({kind:"HELD"});
        expect(await ledger(x.invoiceId)).toEqual({remaining:1200n,payments:0n,clientRequests:0n});
      });
    });
    describe("guarded Stripe financial evidence acceptance",()=>{
      async function setup(grant=true,provider=stripeSandboxFixture()){
        const x=await fixture(provider.configuration),adapter=provider.adapter();
        const command={invoiceId:x.invoiceId,idempotencyKey:randomUUID()};
        const checkout=()=>createHostedSandboxCheckout(command,x.scope,x.configuration,{readInvoice:x.store.readInvoice,clock:provider.clock,store:x.store,adapter:adapter.checkout});
        const first=await checkout();if(first.kind!=="READY")throw new Error("Expected synthetic saved session");
        const records=stripeFinancialFixture(provider,[...provider.sessions.keys()].at(-1)!);
        const permission=await db.permission.findUniqueOrThrow({where:{key:"billing.sandbox.financial.review"}});
        if(grant)await db.rolePermission.create({data:{roleId:x.role.id,permissionId:permission.id}});
        const build=(a:StripeFinancialEvidenceAdapter=adapter.financialEvidence)=>createPostgresStripeSandboxFinancialStore(db,x.configuration,x.scope,a);
        const issuer=await financialActor(x,["billing.sandbox.financial.authorize"]);
        const acceptance=createPostgresStripeSandboxAcceptanceStore(db,x.configuration,issuer.scope);
        const forged=():StripeSandboxAuthorization=>({mode:"SANDBOX",purpose:"READ_ONLY_FINANCIAL_ACCEPTANCE",approvalId:randomUUID(),requestId:first.requestId,
          providerAccountId:x.configuration.providerAccountId,customerAccountId:x.scope.customerAccountId,actorUserId:x.scope.userId,
          issuedAt:now(),expiresAt:new Date(Date.now()+300000).toISOString()});
        const approval=async()=>{
          if(!grant)return forged();
          const result=await acceptance.issue(first.requestId,x.scope.userId,"SYNTHETIC_READ_ONLY_ACCEPTANCE");
          if(result.kind!=="ISSUED")throw new Error("Expected independent sandbox authorization");
          return result.authorization;
        };
        provider.calls.length=0;
        return {provider,x,adapter,checkout,first,records,approval,forged,build,permission,issuer,acceptance};
      }
      async function financialActor(x:Awaited<ReturnType<typeof fixture>>,extra:string[]){
        const user=await db.user.create({data:{organizationId:x.org.id,email:`${randomUUID()}@example.invalid`,firstName:"Synthetic",lastName:"Financial reviewer",status:"ACTIVE"}});
        const role=await db.role.create({data:{organizationId:x.org.id,name:`Financial review ${randomUUID()}`}});
        const permissions=await db.permission.findMany({where:{key:{in:["billing.read","billing.payment.manage","billing.sandbox.financial.review",...extra]}}});
        await db.rolePermission.createMany({data:permissions.map(p=>({roleId:role.id,permissionId:p.id}))});
        await db.$executeRaw`INSERT INTO "UserRole" ("organizationId","userId","roleId","scopeType") VALUES (${x.org.id}::uuid,${user.id}::uuid,${role.id}::uuid,'ORGANIZATION')`;
        const scope={customerAccountId:x.scope.customerAccountId,userId:user.id};
        return {user,role,scope,store:createPostgresStripeFinancialReviewStore(db,x.configuration,scope)};
      }
      async function autopayFixture(due=true){
        const provider=stripeSandboxFixture(),x=await fixture(provider.configuration,due);
        const actor=async(extra:string[])=>{
          const a=await financialActor(x,extra);
          return {...a,autopay:createPostgresStripeSandboxAutopayStore(db,provider.configuration,a.scope)};
        };
        const owner=await actor(["billing.sandbox.autopay.consent","billing.sandbox.autopay.mandate"]);
        const mandate=await actor(["billing.sandbox.autopay.mandate"]);
        const scheduler=await actor(["billing.sandbox.autopay.schedule","billing.sandbox.autopay.rehearse","billing.sandbox.autopay.followup"]);
        const rehearser=await actor(["billing.sandbox.autopay.rehearse","billing.sandbox.autopay.followup"]);
        const noticeWriter=await actor(["billing.sandbox.autopay.notice"]);
        const followup=await actor(["billing.sandbox.autopay.followup"]);
        const denied=await actor([]);
        const initialize=async()=>{
          const consentId=randomUUID();
          expect(await owner.autopay.recordConsent(consentId,null,"ACCEPTED")).toBe("RECORDED");
          expect(await mandate.autopay.approveMandate(consentId)).toBe("RECORDED");
          const row=(await scheduler.autopay.page())!.rows.find(r=>r.invoiceId===x.invoiceId)!;
          expect(row.status).toBe("AVAILABLE");
          expect(await scheduler.autopay.scheduleInvoice(x.invoiceId,consentId,row.revision!)).toBe("RECORDED");
          return {consentId,schedule:(await scheduler.autopay.page())!.rows[0].schedule!};
        };
        return {provider,x,owner,mandate,scheduler,rehearser,denied,noticeWriter,followup,initialize};
      }
      it("rehearses durable synthetic autopay failure and manual fallback, independent mandate and exact concurrent commands",async()=>{
        const f=await autopayFixture(),{x,owner,mandate,scheduler,rehearser,denied}=f,consentId=randomUUID();
        expect(await denied.autopay.recordConsent(consentId,null,"ACCEPTED")).toBe("DENIED");
        expect((await scheduler.autopay.page())?.rows[0].status).toBe("CONSENT_OR_MANDATE_HELD");
        expect(await Promise.all([owner.autopay.recordConsent(consentId,null,"ACCEPTED"),owner.autopay.recordConsent(consentId,null,"ACCEPTED")])).toEqual(["RECORDED","RECORDED"]);
        expect(await owner.autopay.recordConsent(randomUUID(),null,"ACCEPTED")).toBe("STALE");
        expect(await owner.autopay.approveMandate(consentId)).toBe("DENIED");
        expect(await Promise.all([mandate.autopay.approveMandate(consentId),mandate.autopay.approveMandate(consentId)])).toEqual(["RECORDED","RECORDED"]);
        const row=(await scheduler.autopay.page())!.rows[0];
        expect(row).toMatchObject({status:"AVAILABLE",amountCents:1200,canSchedule:true});
        expect(await scheduler.autopay.scheduleInvoice(x.invoiceId,consentId,"a".repeat(64))).toBe("STALE");
        expect(await Promise.all([scheduler.autopay.scheduleInvoice(x.invoiceId,consentId,row.revision!),scheduler.autopay.scheduleInvoice(x.invoiceId,consentId,row.revision!)])).toEqual(["RECORDED","RECORDED"]);
        const scheduled=(await rehearser.autopay.page())!.rows[0];
        expect(scheduled).toMatchObject({status:"DUE",canRehearse:true});
        const sid=scheduled.schedule!.id;
        const dueNotice=(await f.noticeWriter.autopay.page())!.rows[0].notice!;
        expect(dueNotice).toMatchObject({kind:"DUE",canRecord:true,recorded:false});
        expect(dueNotice.text).toContain("NOT SENT / NO CHARGE");
        expect(await denied.autopay.recordNotice(sid,"DUE",dueNotice.revision!)).toBe("DENIED");
        expect(await f.noticeWriter.autopay.recordNotice(sid,"DUE","a".repeat(64))).toBe("STALE");
        expect(await Promise.all([f.noticeWriter.autopay.recordNotice(sid,"DUE",dueNotice.revision!),f.noticeWriter.autopay.recordNotice(sid,"DUE",dueNotice.revision!)])).toEqual(["RECORDED","RECORDED"]);
        expect((await f.noticeWriter.autopay.page())!.rows[0].notice).toMatchObject({recorded:true,canRecord:false,history:[{kind:"DUE"}]});
        expect(await db.$queryRaw`SELECT s."dueAt"=i."dueAt" AS "exact" FROM "StripeSandboxAutopaySchedule" s JOIN "CommercialInvoice" i ON i."id"=s."invoiceId" WHERE s."id"=${sid}::uuid`).toEqual([{exact:true}]);
        expect(await scheduler.autopay.recordOutcome(sid,"SIMULATED_SUCCESS")).toBe("DENIED");
        await expect(db.$executeRaw`INSERT INTO "StripeSandboxAutopayOutcome" ("scheduleId","organizationId","actorUserId","outcome") VALUES (${sid}::uuid,${x.org.id}::uuid,${scheduler.scope.userId}::uuid,'SIMULATED_SUCCESS')`).rejects.toThrow();
        const other=await fixture(f.provider.configuration,true),otherActor=await financialActor(other,["billing.sandbox.autopay.rehearse","billing.sandbox.autopay.notice","billing.sandbox.autopay.followup"]);
        const scopedOther=createPostgresStripeSandboxAutopayStore(db,f.provider.configuration,otherActor.scope);
        expect((await scopedOther.page())?.rows.map(r=>r.invoiceId)).toEqual([other.invoiceId]);
        expect((await scopedOther.page(0,0,{invoiceId:x.invoiceId,filter:"all"}))?.rows).toEqual([]);
        expect((await scheduler.autopay.page(0,0,{invoiceId:x.invoiceId,filter:"scheduled"}))?.rows).toHaveLength(1);
        expect((await scheduler.autopay.page(0,0,{filter:"failed"}))?.rows).toEqual([]);
        expect(await scopedOther.recordOutcome(sid,"FAILED_MANUAL_FALLBACK")).toBe("DENIED");
        expect(await scopedOther.recordNotice(sid,"DUE",dueNotice.revision!)).toBe("DENIED");
        expect(await Promise.all([rehearser.autopay.recordOutcome(sid,"FAILED_MANUAL_FALLBACK"),rehearser.autopay.recordOutcome(sid,"FAILED_MANUAL_FALLBACK")])).toEqual(["RECORDED","RECORDED"]);
        expect(await rehearser.autopay.recordOutcome(sid,"SIMULATED_SUCCESS")).toBe("CONFLICT");
        const failedNotice=(await f.noticeWriter.autopay.page())!.rows[0].notice!;
        expect(failedNotice).toMatchObject({kind:"FAILED",canRecord:true,history:[{kind:"DUE"}]});
        expect(await f.noticeWriter.autopay.recordNotice(sid,"DUE",dueNotice.revision!)).toBe("STALE");
        expect(await f.noticeWriter.autopay.recordNotice(sid,"FAILED",failedNotice.revision!)).toBe("RECORDED");
        // Simulate a v1 acknowledgement retained from before this additive migration.
        await db.$executeRaw`INSERT INTO "StripeSandboxAutopayFailureFollowup" ("scheduleId","organizationId","actorUserId","invoiceState","revisionSha256") VALUES (${sid}::uuid,${x.org.id}::uuid,${f.followup.scope.userId}::uuid,'UNCHANGED_BALANCE',${"0".repeat(64)})`;
        expect((await scheduler.autopay.page(0,0,{filter:"scheduled"}))?.rows).toEqual([]);
        const failedQueue=await scheduler.autopay.page(0,0,{filter:"failed",invoiceId:x.invoiceId});
        expect(failedQueue?.rows).toHaveLength(1);
        expect(JSON.stringify(failedQueue)).not.toMatch(/providerAccountId|customerAccountId|organizationId|client_secret|cs_test_/);
        const exported=await scheduler.autopay.page(0,0,{filter:"failed",invoiceId:x.invoiceId,exportRequested:true});
        expect(exported?.exportCsv).toContain("SANDBOX ONLY");
        expect(exported?.exportCsv).toContain("FAILED_MANUAL_FALLBACK");
        expect(exported?.exportCsv).not.toMatch(/providerAccountId|client_secret|cs_test_|example.invalid/);
        expect(await db.auditEvent.findMany({where:{organizationId:x.org.id,action:"BILLING_SANDBOX_QUEUE_EXPORTED_CSV"}})).toMatchObject([{actorUserId:scheduler.scope.userId,metadata:{queue:"autopay",offset:0,filter:"failed",rowCount:1}}]);
        const followup=(await f.followup.autopay.page())!.rows[0].failure!;
        expect(followup).toMatchObject({canReview:true,invoiceState:"UNCHANGED_BALANCE",independent:true,prior:null,history:[{revisionSha256:"0".repeat(64)}]});
        await expect(db.$executeRaw`INSERT INTO "StripeSandboxAutopayFailureFollowupRevision" ("scheduleId","organizationId","actorUserId","invoiceState","revisionSha256") VALUES (${sid}::uuid,${x.org.id}::uuid,${f.followup.scope.userId}::uuid,'UNCHANGED_BALANCE',${"a".repeat(64)})`).rejects.toThrow();
        expect(await scheduler.autopay.reviewFailure(sid,followup.revision)).toBe("DENIED");
        expect(await rehearser.autopay.reviewFailure(sid,followup.revision)).toBe("DENIED");
        expect(await scopedOther.reviewFailure(sid,followup.revision)).toBe("DENIED");
        expect(await f.followup.autopay.reviewFailure(sid,"a".repeat(64))).toBe("STALE");
        expect(await Promise.all([f.followup.autopay.reviewFailure(sid,followup.revision),f.followup.autopay.reviewFailure(sid,followup.revision)])).toEqual(["RECORDED","RECORDED"]);
        expect((await f.followup.autopay.page())!.rows[0].failure).toMatchObject({canReview:false,prior:{invoiceState:"UNCHANGED_BALANCE"}});
        await expect(db.$executeRaw`DELETE FROM "StripeSandboxAutopayNotice" WHERE "scheduleId"=${sid}::uuid`).rejects.toThrow();
        await expect(db.$executeRaw`DELETE FROM "StripeSandboxAutopayFailureFollowup" WHERE "scheduleId"=${sid}::uuid`).rejects.toThrow();
        await expect(db.$executeRaw`DELETE FROM "StripeSandboxAutopayFailureFollowupRevision" WHERE "scheduleId"=${sid}::uuid`).rejects.toThrow();
        expect((await scheduler.autopay.page())?.rows[0]).toMatchObject({status:"FAILED_MANUAL_FALLBACK",canSchedule:false,canCancel:false,canRehearse:false});
        await expect(db.$executeRaw`DELETE FROM "StripeSandboxAutopayOutcome" WHERE "scheduleId"=${sid}::uuid`).rejects.toThrow();
        expect(await ledger(x.invoiceId)).toEqual({remaining:1200n,payments:0n,clientRequests:0n});
        // A real manual ledger entry in the disposable database changes the
        // revision without re-executing the simulated outcome or notice.
        await db.$executeRaw`INSERT INTO "CommercialPayment" ("id","invoiceId","amountCents","receivedAt","method","reference","reason","createdByIdentityId") VALUES (${randomUUID()}::uuid,${x.invoiceId}::uuid,100,now()-interval '1 minute','ACH',${randomUUID()},${reason},${x.identityId}::uuid)`;
        const changed=(await f.followup.autopay.page(0,0,{filter:"failed"}))!.rows[0].failure!;
        expect(changed).toMatchObject({invoiceState:"INVOICE_CHANGED_OR_HELD",prior:null,canReview:true,history:expect.arrayContaining([expect.objectContaining({revisionSha256:followup.revision})])});
        expect(changed.revision).not.toBe(followup.revision);
        expect(await f.followup.autopay.reviewFailure(sid,followup.revision)).toBe("STALE");
        expect(await f.followup.autopay.reviewFailure(sid,changed.revision)).toBe("RECORDED");
        // Generate more than one page of real immutable synthetic-fixture
        // acknowledgement revisions, rather than bypassing the insertion guard.
        const expectedRevisions=[followup.revision,changed.revision];
        for(let i=0;i<10;i++){
          await db.$executeRaw`INSERT INTO "CommercialPayment" ("id","invoiceId","amountCents","receivedAt","method","reference","reason","createdByIdentityId") VALUES (${randomUUID()}::uuid,${x.invoiceId}::uuid,1,now()-interval '1 minute','ACH',${randomUUID()},${reason},${x.identityId}::uuid)`;
          const next=(await f.followup.autopay.page(0,0,{filter:"failed",invoiceId:x.invoiceId}))!.rows[0].failure!;
          expect(next.prior).toBeNull();
          expect(await f.followup.autopay.reviewFailure(sid,next.revision)).toBe("RECORDED");
          expectedRevisions.push(next.revision);
        }
        // A fully paid invoice remains visible and a further financial change is a new revision.
        await db.$executeRaw`INSERT INTO "CommercialPayment" ("id","invoiceId","amountCents","receivedAt","method","reference","reason","createdByIdentityId") VALUES (${randomUUID()}::uuid,${x.invoiceId}::uuid,1090,now()-interval '1 minute','ACH',${randomUUID()},${reason},${x.identityId}::uuid)`;
        const paid=(await f.followup.autopay.page(0,0,{filter:"failed",invoiceId:x.invoiceId}))!.rows[0].failure!;
        expect(paid).toMatchObject({invoiceState:"INVOICE_CHANGED_OR_HELD",prior:null,canReview:true});
        expect(paid.revision).not.toBe(changed.revision);
        expect(await f.followup.autopay.reviewFailure(sid,changed.revision)).toBe("STALE");
        expect(await f.followup.autopay.reviewFailure(sid,paid.revision)).toBe("RECORDED");
        expectedRevisions.push(paid.revision);
        expect(await ledger(x.invoiceId)).toEqual({remaining:0n,payments:12n,clientRequests:0n});
        const latest=(await scheduler.autopay.page(0,0,{invoiceId:x.invoiceId,filter:"failed"}))!.rows[0].failure!;
        const first=await scheduler.autopay.failureHistory(sid),cursor=first!.nextBefore!;
        expect(first?.history).toHaveLength(10);
        expect(first?.history).toEqual(latest.history);
        expect(latest.nextBefore).toBe(cursor);
        expect(latest.historyTruncated).toBe(true);
        const older=await scheduler.autopay.failureHistory(sid,cursor);
        expect(older?.history).toHaveLength(4);
        expect(older?.nextBefore).toBeNull();
        const all=[...first!.history,...older!.history];
        expect(new Set(all.map(r=>r.version+":"+r.revisionSha256)).size).toBe(14);
        expect(all.filter(r=>r.version==="v2").map(r=>r.revisionSha256).sort()).toEqual(expectedRevisions.sort());
        expect(all.filter(r=>r.version==="v1")).toMatchObject([{revisionSha256:"0".repeat(64)}]);
        expect(await scopedOther.failureHistory(sid)).toBeNull();
        expect(await scheduler.autopay.failureHistory(sid,"v2:"+"0".repeat(64))).toBeNull();
        expect(await scheduler.autopay.failureHistory(sid,"malformed")).toBeNull();
        expect(await ledger(x.invoiceId)).toEqual({remaining:0n,payments:12n,clientRequests:0n});
        expect(f.provider.calls).toHaveLength(0);
        expect(paymentActivation).toEqual({onlinePaymentsAvailable:false,autopayAvailable:false});
      });
      it("holds future rehearsal and revoked consent, allows cancellation and prevents re-enrollment from duplicating the schedule",async()=>{
        const f=await autopayFixture(false),{owner,mandate,scheduler,rehearser,x}=f,{consentId,schedule}=await f.initialize();
        expect((await rehearser.autopay.page())?.rows[0].status).toBe("SCHEDULED");
        expect(await rehearser.autopay.recordOutcome(schedule.id,"SIMULATED_SUCCESS")).toBe("HELD");
        const revoked=randomUUID();expect(await owner.autopay.recordConsent(revoked,consentId,"REVOKED")).toBe("RECORDED");
        expect((await scheduler.autopay.page())?.rows[0].status).toBe("CONSENT_OR_MANDATE_HELD");
        expect(await mandate.autopay.approveMandate(consentId)).toBe("STALE");
        expect(await scheduler.autopay.recordOutcome(schedule.id,"CANCELLED")).toBe("RECORDED");
        expect(await scheduler.autopay.recordOutcome(schedule.id,"CANCELLED")).toBe("RECORDED");
        const replacement=randomUUID();
        expect(await owner.autopay.recordConsent(replacement,revoked,"ACCEPTED")).toBe("RECORDED");
        expect(await mandate.autopay.approveMandate(replacement)).toBe("RECORDED");
        expect(await scheduler.autopay.scheduleInvoice(x.invoiceId,replacement,schedule.invoiceRevision)).toBe("CONFLICT");
        expect((await owner.autopay.page())?.consentHistory.map(c=>c.action)).toEqual(["ACCEPTED","REVOKED","ACCEPTED"]);
        expect(await ledger(x.invoiceId)).toEqual({remaining:1200n,payments:0n,clientRequests:0n});
      });
      it("records simulated success without a commercial payment and holds a changed or checkout-reserved invoice",async()=>{
        const f=await autopayFixture(),{schedule}=await f.initialize();
        expect(await f.rehearser.autopay.recordOutcome(schedule.id,"SIMULATED_SUCCESS")).toBe("RECORDED");
        expect((await f.rehearser.autopay.page())?.rows[0].status).toBe("SIMULATED_SUCCESS");
        const success=(await f.noticeWriter.autopay.page())!.rows[0].notice!;
        expect(success).toMatchObject({kind:"SUCCESS",canRecord:true});
        expect(success.text).toContain("not a payment receipt");
        expect(await f.noticeWriter.autopay.recordNotice(schedule.id,"SUCCESS",success.revision!)).toBe("RECORDED");
        expect(await f.followup.autopay.reviewFailure(schedule.id,"a".repeat(64))).toBe("NOT_REQUIRED");
        expect(await f.followup.autopay.failureHistory(schedule.id)).toBeNull();
        expect(await ledger(f.x.invoiceId)).toEqual({remaining:1200n,payments:0n,clientRequests:0n});
        const held=await autopayFixture(),planned=await held.initialize();
        await claim(held.x.store,await held.x.plan());
        expect((await held.rehearser.autopay.page())?.rows[0].status).toBe("INVOICE_OR_CHECKOUT_HELD");
        expect(await held.rehearser.autopay.recordOutcome(planned.schedule.id,"SIMULATED_SUCCESS")).toBe("HELD");
        const changed=await autopayFixture(),pending=await changed.initialize();
        await db.$executeRaw`INSERT INTO "CommercialPayment" ("id","invoiceId","amountCents","receivedAt","method","reference","reason","createdByIdentityId") VALUES (${randomUUID()}::uuid,${changed.x.invoiceId}::uuid,100,now()-interval '1 minute','ACH',${randomUUID()},${reason},${changed.x.identityId}::uuid)`;
        expect((await changed.rehearser.autopay.page())?.rows[0]).toMatchObject({status:"INVOICE_OR_CHECKOUT_HELD",amountCents:1200});
        expect(await changed.rehearser.autopay.recordOutcome(pending.schedule.id,"FAILED_MANUAL_FALLBACK")).toBe("HELD");
        expect(await changed.scheduler.autopay.recordOutcome(pending.schedule.id,"CANCELLED")).toBe("RECORDED");
        expect(await ledger(changed.x.invoiceId)).toEqual({remaining:1100n,payments:1n,clientRequests:0n});
      });
      async function financialReviewer(f:Awaited<ReturnType<typeof setup>>,grant=true){
        return financialActor(f.x,grant?["billing.sandbox.financial.approve"]:[]);
      }
      function signedFinancial(f:Awaited<ReturnType<typeof setup>>){
        const stored=createPostgresStripeFinancialWebhookStore(db,f.provider.configuration);
        const event=(type:string,object:unknown)=>f.provider.event([...f.provider.sessions.values()][0],type,{data:{object}});
        const ingest=(value:unknown,timestamp?:number)=>intakeStripeSandboxFinancialWebhook(f.provider.configuration,f.provider.sign(value,timestamp),{
          clock:f.provider.clock,adapter:f.adapter.financialWebhook,store:stored});
        return {stored,event,ingest};
      }
      const reviewView=async(store:ReturnType<typeof createPostgresStripeFinancialReviewStore>,id:string)=>{
        const result=await store.inspect(id);if(result?.kind!=="REVIEW")throw new Error("Expected current review evidence");return result;
      };
      async function paidRefund(f:Awaited<ReturnType<typeof setup>>,signed=true){
        const s=signedFinancial(f),r=f.records.refund(200),d=f.records.dispute(600);
        f.records.refunds.push(r);f.records.charge.amount_refunded=200;f.records.disputes.push(d);f.records.charge.disputed=true;
        const refundEvent=s.event("refund.created",r),disputeEvent=s.event("charge.dispute.created",d);
        if(signed){
          expect(await s.ingest(refundEvent)).toMatchObject({decision:"RECORDED_FOR_REVIEW"});
          expect(await s.ingest(disputeEvent)).toMatchObject({decision:"RECORDED_FOR_REVIEW"});
        }
        return {...s,r,d,refundEvent,disputeEvent};
      }
      it("composes both signed rails, independently rehearses capture and later refund, and never changes the ledger",async()=>{
        const f=await setup(),id=f.first.requestId,proposer=await financialReviewer(f),confirmer=await financialActor(f.x,["billing.sandbox.financial.rehearse"]),poster=await financialActor(f.x,["billing.sandbox.financial.post","billing.sandbox.financial.reconcile"]),closer=await financialActor(f.x,["billing.sandbox.financial.reconcile"]),otherCloser=await financialActor(f.x,["billing.sandbox.financial.reconcile"]),denied=await financialActor(f.x,[]);
        const app=createStripeSandboxApplication(db,f.provider.configuration,f.provider.credentials,{clock:f.provider.clock,fetch:f.provider.fetcher,keys:f.x.key});
        const scoped=app.forScope(f.x.scope);
        const deliver=async(value:unknown,duplicateHeader=false)=>{
          const signed=f.provider.sign(value);
          const rawHeaders:[string,string][]=[["Stripe-Signature",signed.signatureHeaders["stripe-signature"]]];
          if(duplicateHeader)rawHeaders.push(["stripe-signature",signed.signatureHeaders["stripe-signature"]]);
          return app.intake({rawHeaders,body:(async function*(){yield signed.rawBody.subarray(0,11);yield signed.rawBody.subarray(11);})()});
        };
        const checkout=f.provider.event([...f.provider.sessions.values()][0]);
        expect(await deliver(checkout,true)).toEqual({kind:"INVALID_DELIVERY"});
        expect(await deliver(checkout)).toMatchObject({kind:"RECORDED",rail:"CHECKOUT",decision:"MATCHED_FOR_REVIEW"});
        expect(await deliver(checkout)).toMatchObject({rail:"CHECKOUT",decision:"DUPLICATE"});
        expect(await scoped.financial.reconcile(id,await f.approval())).toMatchObject({outcome:"OBSERVED"});
        const initial=await proposer.store.settlementPreview(id);
        expect(initial).toMatchObject({kind:"READY",totals:{capturedCents:1200,netCents:1200},canPropose:true,canConfirm:false});
        if(!initial||initial.kind==="HELD")throw new Error("Expected ready settlement");
        expect(await denied.store.proposeSettlement(id,initial.revision)).toEqual({kind:"DENIED"});
        const other=await fixture(stripeSandboxFixture().configuration);
        expect(await createPostgresStripeFinancialReviewStore(db,f.x.configuration,other.scope).settlementPreview(id)).toBeNull();
        const proposal=await proposer.store.proposeSettlement(id,initial.revision);
        if(proposal.kind!=="PROPOSED")throw new Error("Expected proposed settlement");
        expect(await proposer.store.confirmSettlement(id,proposal.proposalId,initial.revision)).toEqual({kind:"DENIED"});
        expect(await Promise.all([confirmer.store.confirmSettlement(id,proposal.proposalId,initial.revision),
          confirmer.store.confirmSettlement(id,proposal.proposalId,initial.revision)])).toEqual([{kind:"CONFIRMED"},{kind:"CONFIRMED"}]);
        expect(await confirmer.store.settlementPreview(id)).toMatchObject({kind:"NO_CHANGE",prior:{netCents:1200}});
        const capturePosting=await poster.store.ledgerPreview(id);
        expect(capturePosting).toMatchObject({kind:"READY",canPost:true,balanceBeforeCents:1200,balanceAfterCents:0});
        if(!capturePosting||capturePosting.kind==="HELD")throw new Error("Expected ready posting");
        expect(await denied.store.postLedger(id,capturePosting.confirmationId,capturePosting.revision)).toEqual({kind:"DENIED"});
        expect(await Promise.all([poster.store.postLedger(id,capturePosting.confirmationId,capturePosting.revision),poster.store.postLedger(id,capturePosting.confirmationId,capturePosting.revision)])).toEqual([{kind:"POSTED"},{kind:"POSTED"}]);
        expect(await poster.store.ledgerPreview(id)).toMatchObject({kind:"NO_CHANGE",balanceAfterCents:0});
        const captureHistory=await poster.store.ledgerHistory(id);
        expect(captureHistory?.rows).toHaveLength(1);
        const receiptId=captureHistory!.rows[0].id;
        expect(await poster.store.ledgerReceipt(id,receiptId)).toMatchObject({mode:"SANDBOX",receipt:{balanceAfterCents:0}});
        expect(await createPostgresStripeFinancialReviewStore(db,f.x.configuration,other.scope).ledgerReceipt(id,receiptId)).toBeNull();
        const closeout=await closer.store.reconciliationPreview(id);
        expect(await closer.store.commercialHandoffPreview(id)).toMatchObject({kind:"HELD",executable:false,reason:"CURRENT_RECONCILIATION_REQUIRED"});
        expect(closeout).toMatchObject({kind:"READY",canClose:true,commercialBalanceCents:1200,shadowBalanceCents:0});
        if(!closeout||closeout.kind==="HELD")throw new Error("Expected reconciliation");
        expect(await createPostgresStripeFinancialReviewStore(db,f.x.configuration,other.scope).reconciliationPreview(id)).toBeNull();
        expect(await denied.store.closeReconciliation(id,closeout.postingId,closeout.revision)).toEqual({kind:"DENIED"});
        expect(await poster.store.closeReconciliation(id,closeout.postingId,closeout.revision)).toEqual({kind:"DENIED"});
        expect(await closer.store.closeReconciliation(id,closeout.postingId,"a".repeat(64))).toEqual({kind:"STALE"});
        expect(await Promise.all([closer.store.closeReconciliation(id,closeout.postingId,closeout.revision),closer.store.closeReconciliation(id,closeout.postingId,closeout.revision)])).toEqual([{kind:"CLOSED"},{kind:"CLOSED"}]);
        expect(await otherCloser.store.closeReconciliation(id,closeout.postingId,closeout.revision)).toEqual({kind:"CONFLICT"});
        expect(await closer.store.reconciliationPreview(id)).toMatchObject({kind:"CLOSED",canClose:false});
        expect(await closer.store.commercialHandoffPreview(id)).toMatchObject({kind:"PROJECTION_ONLY",executable:false,commercialLedgerChanged:false,commercialBalanceCents:1200,projectedPaymentCents:1200,hypotheticalBalanceCents:0});
        expect(await createPostgresStripeFinancialReviewStore(db,f.x.configuration,other.scope).commercialHandoffPreview(id)).toBeNull();
        // Bypassing the service cannot allow a prior poster to self-close.
        await expect(db.$executeRaw`
          INSERT INTO "StripeSandboxReconciliationCloseout" ("requestId","customerAccountId","organizationId","ownerUserId","actorUserId","postingId","attemptId","revisionSha256")
          VALUES (${id}::uuid,${f.x.scope.customerAccountId}::uuid,${f.x.org.id}::uuid,${f.x.scope.userId}::uuid,${poster.scope.userId}::uuid,${closeout.postingId}::uuid,${closeout.attemptId}::uuid,${"b".repeat(64)})
        `).rejects.toThrow();
        const history=await closer.store.reconciliationHistory(id);
        expect(history?.rows).toHaveLength(1);
        await expect(db.$executeRaw`DELETE FROM "StripeSandboxReconciliationCloseout" WHERE "id"=${history!.rows[0].id}::uuid`).rejects.toThrow();
        const r=f.records.refund(200);f.records.refunds.push(r);f.records.charge.amount_refunded=200;
        const event=signedFinancial(f).event("refund.created",r);
        expect(await deliver(event)).toMatchObject({rail:"FINANCIAL",decision:"RECORDED_FOR_REVIEW"});
        expect(await deliver(event)).toMatchObject({rail:"FINANCIAL",decision:"DUPLICATE"});
        expect(await confirmer.store.settlementPreview(id)).toMatchObject({kind:"HELD"});
        expect(await closer.store.reconciliationPreview(id)).toMatchObject({kind:"HELD",historical:{postingId:closeout.postingId}});
        expect(await closer.store.commercialHandoffPreview(id)).toMatchObject({kind:"HELD",executable:false});
        expect(await closer.store.closeReconciliation(id,closeout.postingId,closeout.revision)).toEqual({kind:"HELD"});
        expect(await scoped.financial.reconcile(id,await f.approval())).toMatchObject({outcome:"OBSERVED"});
        const updated=await proposer.store.settlementPreview(id);
        expect(updated).toMatchObject({kind:"READY",totals:{netCents:1000,refundedCents:200},delta:{netCents:-200}});
        if(!updated||updated.kind==="HELD")throw new Error("Expected ready refund");
        const next=await proposer.store.proposeSettlement(id,updated.revision);
        if(next.kind!=="PROPOSED")throw new Error("Expected proposed refund");
        expect(await confirmer.store.confirmSettlement(id,next.proposalId,initial.revision)).toEqual({kind:"STALE"});
        expect(await confirmer.store.confirmSettlement(id,next.proposalId,updated.revision)).toEqual({kind:"CONFIRMED"});
        expect(await confirmer.store.settlementHistory(id)).toMatchObject({rows:[{netCents:1000},{netCents:1200}]});
        const refundPosting=await poster.store.ledgerPreview(id);
        expect(refundPosting).toMatchObject({kind:"READY",canPost:true,balanceBeforeCents:0,balanceAfterCents:200,delta:{refundedCents:200,capturedCents:0}});
        if(!refundPosting||refundPosting.kind==="HELD")throw new Error("Expected refund posting");
        expect(await poster.store.postLedger(id,refundPosting.confirmationId,"f".repeat(64))).toEqual({kind:"STALE"});
        expect(await poster.store.postLedger(id,refundPosting.confirmationId,refundPosting.revision)).toEqual({kind:"POSTED"});
        expect(await poster.store.ledgerHistory(id)).toMatchObject({rows:[{balanceAfterCents:200},{balanceAfterCents:0}]});
        const refundCloseout=await closer.store.reconciliationPreview(id);
        expect(refundCloseout).toMatchObject({kind:"READY",commercialBalanceCents:1200,shadowBalanceCents:200,historical:{postingId:closeout.postingId}});
        if(!refundCloseout||refundCloseout.kind==="HELD")throw new Error("Expected refund reconciliation");
        expect(await closer.store.closeReconciliation(id,closeout.postingId,closeout.revision)).toEqual({kind:"STALE"});
        expect(await closer.store.closeReconciliation(id,refundCloseout.postingId,refundCloseout.revision)).toEqual({kind:"CLOSED"});
        expect(await closer.store.commercialHandoffPreview(id)).toMatchObject({kind:"HELD",reason:"REFUND_OR_DISPUTE_CORRECTION_REQUIRED"});
        expect(await closer.store.reconciliationHistory(id)).toMatchObject({rows:[{postingId:refundCloseout.postingId},{postingId:closeout.postingId}]});
        await expect(db.$executeRaw`DELETE FROM "StripeSandboxLedgerPosting" WHERE "id"=${receiptId}::uuid`).rejects.toThrow();
        await expect(db.$executeRaw`UPDATE "StripeSandboxSettlementConfirmation" SET "createdAt"=clock_timestamp() WHERE "proposalId"=${next.proposalId}::uuid`).rejects.toThrow();
        expect(await ledger(f.x.invoiceId)).toEqual({remaining:1200n,payments:0n,clientRequests:0n});
      });
      it("posts a terminal dispute loss independently and holds new postings after any commercial invoice change",async()=>{
        const f=await setup(),id=f.first.requestId,proposer=await financialActor(f.x,["billing.sandbox.financial.approve","billing.sandbox.financial.post"]),confirmer=await financialActor(f.x,["billing.sandbox.financial.rehearse"]),poster=await financialActor(f.x,["billing.sandbox.financial.post"]);
        const checkout=f.provider.sign(f.provider.event([...f.provider.sessions.values()][0]));
        expect(await intakeHostedSandboxWebhook(f.provider.configuration,checkout,{clock:f.provider.clock,adapter:f.adapter.webhook,store:f.x.webhook})).toMatchObject({decision:"MATCHED_FOR_REVIEW"});
        const d=f.records.dispute(500,"lost");f.records.disputes.push(d);f.records.charge.disputed=true;
        const signed=signedFinancial(f);
        expect(await signed.ingest(signed.event("charge.dispute.closed",d))).toMatchObject({decision:"RECORDED_FOR_REVIEW"});
        expect(await f.build().reconcile(id,await f.approval())).toMatchObject({outcome:"OBSERVED"});
        const proposed=await proposer.store.settlementPreview(id);
        if(!proposed||proposed.kind==="HELD")throw new Error("Expected dispute rehearsal");
        const proposal=await proposer.store.proposeSettlement(id,proposed.revision);
        if(proposal.kind!=="PROPOSED")throw new Error("Expected proposal");
        expect(await confirmer.store.confirmSettlement(id,proposal.proposalId,proposed.revision)).toEqual({kind:"CONFIRMED"});
        const ready=await poster.store.ledgerPreview(id);
        expect(ready).toMatchObject({kind:"READY",canPost:true,balanceBeforeCents:1200,balanceAfterCents:500,delta:{capturedCents:1200,disputedLossCents:500}});
        if(!ready||ready.kind==="HELD")throw new Error("Expected terminal dispute posting");
        expect(await proposer.store.postLedger(id,ready.confirmationId,ready.revision)).toEqual({kind:"DENIED"});
        expect(await poster.store.postLedger(id,ready.confirmationId,ready.revision)).toEqual({kind:"POSTED"});
        expect(await ledger(f.x.invoiceId)).toEqual({remaining:1200n,payments:0n,clientRequests:0n});
        const closer=await financialActor(f.x,["billing.sandbox.financial.reconcile"]);
        const closeout=await closer.store.reconciliationPreview(id);
        expect(closeout).toMatchObject({kind:"READY",shadowBalanceCents:500,commercialBalanceCents:1200});
        const queue=await closer.store.workbenchPage(0,f.x.invoiceId,true);
        const exported=await closer.store.workbenchPage(0,f.x.invoiceId,true,true);
        expect(exported?.exportCsv).toContain("SANDBOX ONLY");
        expect(exported?.exportCsv).toContain('"READY"');
        expect(exported?.exportCsv).not.toMatch(/cs_test_|client_secret|providerIdempotencyKey|checkoutCiphertext|example.invalid/);
        expect(await db.auditEvent.findMany({where:{organizationId:f.x.org.id,action:"BILLING_SANDBOX_QUEUE_EXPORTED_CSV"}})).toMatchObject([{actorUserId:closer.scope.userId,metadata:{queue:"payments",rowCount:1,offset:0}}]);
        expect(queue).toMatchObject({rows:[{requestId:id,reconciliation:{kind:"READY",canClose:true,reopened:false,reason:null}}]});
        expect(JSON.stringify(queue)).not.toMatch(/cs_test_|client_secret|providerIdempotencyKey|checkoutCiphertext/);
        expect((await closer.store.workbenchPage(0,randomUUID(),true))?.rows).toEqual([]);
        if(!closeout||closeout.kind==="HELD")throw new Error("Expected dispute reconciliation");
        expect(await closer.store.closeReconciliation(id,closeout.postingId,closeout.revision)).toEqual({kind:"CLOSED"});
        expect(await closer.store.workbenchPage(0,f.x.invoiceId,true)).toMatchObject({rows:[{reconciliation:{kind:"CLOSED",reopened:false,canClose:false}}]});
        const paymentId=randomUUID();
        await db.$executeRaw`INSERT INTO "CommercialPayment" ("id","invoiceId","amountCents","receivedAt","method","reference","reason","createdByIdentityId") VALUES (${paymentId}::uuid,${f.x.invoiceId}::uuid,100,now()-interval '1 minute','ACH',${randomUUID()},${reason},${f.x.identityId}::uuid)`;
        expect(await poster.store.ledgerPreview(id)).toMatchObject({kind:"HELD",reason:"INVOICE_CHANGED"});
        expect(await poster.store.ledgerHistory(id)).toMatchObject({rows:[{balanceAfterCents:500}]});
        expect(await closer.store.reconciliationPreview(id)).toMatchObject({kind:"HELD",reason:"INVOICE_CHANGED",historical:{postingId:closeout.postingId}});
        expect(await closer.store.workbenchPage(0,f.x.invoiceId,true)).toMatchObject({rows:[{reconciliation:{kind:"HELD",reason:"INVOICE_CHANGED",reopened:true,canClose:false}}]});
        expect(await closer.store.closeReconciliation(id,closeout.postingId,closeout.revision)).toEqual({kind:"HELD"});
      });
      it("records independent terminal recovery readiness once, retains the invoice fence and holds late signed evidence",async()=>{
        let offset=0;
        const provider=stripeSandboxFixture(()=>new Date(Date.now()+offset)),x=await fixture(provider.configuration);
        const app=createStripeSandboxApplication(db,provider.configuration,provider.credentials,{clock:provider.clock,fetch:provider.fetcher,keys:x.key});
        const owner=app.forScope(x.scope),command={invoiceId:x.invoiceId,idempotencyKey:randomUUID()};
        const reviewer=await financialActor(x,["billing.sandbox.recovery.disposition"]),denied=await financialActor(x,[]);
        const store=createPostgresStripeRecoveryDispositionStore(db,provider.configuration,reviewer.scope),ungranted=createPostgresStripeRecoveryDispositionStore(db,provider.configuration,denied.scope);
        provider.loseNextCreate();expect(await owner.checkout(command)).toEqual({kind:"REVIEW_REQUIRED"});
        const session=[...provider.sessions.values()][0],id=session.client_reference_id;
        expect(await store.preview(id)).toMatchObject({kind:"HELD",reason:"LOOKUP_REQUIRED"});
        const opened=await owner.recovery.open(id,reason);if(opened.kind!=="OPENED")throw new Error("Expected recovery case");
        const expired:StripeFixtureSession={...session,status:"expired",payment_status:"unpaid",payment_intent:null,url:null};
        provider.sessions.set(session.id,expired);offset=(provider.configuration.maxSessionSeconds+60)*1000;
        expect(await owner.recovery.reconcile(opened.caseId)).toMatchObject({kind:"RECORDED",status:"EXPIRED"});
        const ready=await store.preview(id);expect(ready).toMatchObject({kind:"READY",canRecord:true,reservationRetained:true});
        if(!ready||ready.kind!=="READY")throw new Error("Expected terminal readiness");
        expect(await ungranted.record(id,ready.lookupId,ready.revision)).toEqual({kind:"DENIED"});
        expect(await Promise.all([store.record(id,ready.lookupId,ready.revision),store.record(id,ready.lookupId,ready.revision)])).toEqual([{kind:"RECORDED"},{kind:"RECORDED"}]);
        expect(await store.history(id)).toMatchObject({rows:[{decision:"RELEASE_READINESS_ONLY"}]});
        const authorizer=await financialActor(x,["billing.sandbox.recovery.retry"]),retry=createPostgresStripeSandboxRetryStore(db,provider.configuration,authorizer.scope);
        const authorization=await retry.preview(id);if(!authorization||authorization.kind!=="READY")throw new Error("Expected authorization");
        expect(await retry.authorize(id,authorization.dispositionId,authorization.revision)).toEqual({kind:"AUTHORIZED"});
        expect(await x.store.reserve(await x.plan(),now())).toEqual({kind:"HELD"});
        const signed=provider.sign(provider.event(expired,"checkout.session.expired"));
        expect(await app.intake({rawHeaders:[["Stripe-Signature",signed.signatureHeaders["stripe-signature"]]],body:(async function*(){yield signed.rawBody;})()})).toMatchObject({kind:"RECORDED",rail:"CHECKOUT"});
        expect(await store.preview(id)).toMatchObject({kind:"HELD",reason:"CONTRADICTORY_EVIDENCE",reservationRetained:true});
        expect(await owner.retryCheckout(id)).toEqual({kind:"HELD"});
        expect(await retry.preview(id)).toMatchObject({kind:"HELD"});
        expect(provider.calls.filter(c=>c.method==="POST")).toHaveLength(1);
        expect(await x.store.reserve(await x.plan(),now())).toEqual({kind:"HELD"});
        expect(await ledger(x.invoiceId)).toEqual({remaining:1200n,payments:0n,clientRequests:0n});
      });
      it("authorizes exactly one sandbox replacement, preserves the original, and fences replay and reconciled posting after late evidence",async()=>{
        let offset=0;
        const provider=stripeSandboxFixture(()=>new Date(Date.now()+offset)),x=await fixture(provider.configuration);
        const app=createStripeSandboxApplication(db,provider.configuration,provider.credentials,{clock:provider.clock,fetch:provider.fetcher,keys:x.key});
        const owner=app.forScope(x.scope),command={invoiceId:x.invoiceId,idempotencyKey:randomUUID()};
        const readinessReviewer=await financialActor(x,["billing.sandbox.recovery.disposition","billing.sandbox.recovery.retry"]),authorizer=await financialActor(x,["billing.sandbox.recovery.retry"]),denied=await financialActor(x,[]);
        const readiness=createPostgresStripeRecoveryDispositionStore(db,provider.configuration,readinessReviewer.scope);
        const retry=createPostgresStripeSandboxRetryStore(db,provider.configuration,authorizer.scope);
        const self=createPostgresStripeSandboxRetryStore(db,provider.configuration,readinessReviewer.scope);
        const noGrant=createPostgresStripeSandboxRetryStore(db,provider.configuration,denied.scope);
        provider.loseNextCreate();expect(await owner.checkout(command)).toEqual({kind:"REVIEW_REQUIRED"});
        const root=[...provider.sessions.values()][0],id=root.client_reference_id;
        expect(await owner.retryCheckout(id)).toEqual({kind:"HELD"});
        expect(await owner.checkout({invoiceId:x.invoiceId,idempotencyKey:randomUUID()})).toEqual({kind:"HELD"});
        const opened=await owner.recovery.open(id,reason);if(opened.kind!=="OPENED")throw new Error("Expected recovery case");
        const expired:StripeFixtureSession={...root,status:"expired",payment_status:"unpaid",payment_intent:null,url:null};
        provider.sessions.set(root.id,expired);offset=(provider.configuration.maxSessionSeconds+60)*1000;
        expect(await owner.recovery.reconcile(opened.caseId)).toMatchObject({kind:"RECORDED",status:"EXPIRED"});
        const ready=await readiness.preview(id);if(!ready||ready.kind!=="READY")throw new Error("Expected terminal readiness");
        expect(await readiness.record(id,ready.lookupId,ready.revision)).toEqual({kind:"RECORDED"});
        const authorization=await retry.preview(id);expect(authorization).toMatchObject({kind:"READY",canAuthorize:true,originalRetained:true});
        if(!authorization||authorization.kind!=="READY")throw new Error("Expected retry authorization");
        const other=await fixture(stripeSandboxFixture().configuration);
        expect(await createPostgresStripeSandboxRetryStore(db,provider.configuration,other.scope).preview(id)).toBeNull();
        expect(await self.authorize(id,authorization.dispositionId,authorization.revision)).toEqual({kind:"DENIED"});
        expect(await noGrant.authorize(id,authorization.dispositionId,authorization.revision)).toEqual({kind:"DENIED"});
        expect(await retry.authorize(id,authorization.dispositionId,"a".repeat(64))).toEqual({kind:"STALE"});
        expect(await Promise.all([retry.authorize(id,authorization.dispositionId,authorization.revision),retry.authorize(id,authorization.dispositionId,authorization.revision)])).toEqual([{kind:"AUTHORIZED"},{kind:"AUTHORIZED"}]);
        expect(await retry.preview(id)).toMatchObject({kind:"AUTHORIZED"});
        expect(JSON.stringify(await retry.preview(id))).not.toContain("retryIdempotencyKey");
        expect(await app.forScope(authorizer.scope).retryCheckout(id)).toEqual({kind:"HELD"});
        // The in-process provider clock was accelerated only to model the old
        // session's terminal expiry; new claims use the database/current clock.
        offset=0;
        const result=await Promise.all([owner.retryCheckout(id),owner.retryCheckout(id)]);
        const replacement=result.find(r=>r.kind==="READY");
        if(!replacement||replacement.kind!=="READY")throw new Error("Expected one replacement");
        const replacementId=replacement.requestId;
        expect(replacementId).not.toBe(id);
        expect(result.every(r=>r.kind==="READY"||r.kind==="BUSY")).toBe(true);
        expect(await countReservation(x.invoiceId)).toBe(2n);
        expect(await owner.retryCheckout(id)).toMatchObject({kind:"READY",requestId:replacementId,replayed:true});
        expect(await owner.retryCheckout(replacementId)).toEqual({kind:"HELD"});
        expect(await owner.checkout(command)).toEqual({kind:"HELD"});
        expect(await owner.checkout({invoiceId:x.invoiceId,idempotencyKey:randomUUID()})).toEqual({kind:"HELD"});
        expect(await retry.preview(id)).toMatchObject({kind:"CONSUMED",replacementRequestId:replacementId});
        expect(await retry.history(id)).toMatchObject({rows:[{replacementRequestId:replacementId,actorUserId:authorizer.user.id}]});
        expect(JSON.stringify(await retry.history(id))).not.toContain("retryIdempotencyKey");
        expect(await authorizer.store.workbenchPage()).toMatchObject({rows:expect.arrayContaining([expect.objectContaining({requestId:id,status:"RETRY_REPLACED"})])});
        expect(provider.calls.filter(c=>c.method==="POST")).toHaveLength(2);
        // Complete the synthetic replacement and independently confirm its
        // settlement, then introduce late signed evidence for the old checkout.
        const replacementSession=[...provider.sessions.values()].find(s=>s.client_reference_id===replacementId)!;
        stripeFinancialFixture(provider,replacementSession.id);
        const deliver=async(value:unknown)=>{const signed=provider.sign(value);return app.intake({rawHeaders:[["Stripe-Signature",signed.signatureHeaders["stripe-signature"]]],body:(async function*(){yield signed.rawBody;})()});};
        expect(await deliver(provider.event(provider.sessions.get(replacementSession.id)!))).toMatchObject({kind:"RECORDED",rail:"CHECKOUT",decision:"MATCHED_FOR_REVIEW"});
        const ownerPermission=await db.permission.findUniqueOrThrow({where:{key:"billing.sandbox.financial.review"}});
        await db.rolePermission.create({data:{roleId:x.role.id,permissionId:ownerPermission.id}});
        const issuer=await financialActor(x,["billing.sandbox.financial.authorize"]),proposer=await financialActor(x,["billing.sandbox.financial.approve"]),confirmer=await financialActor(x,["billing.sandbox.financial.rehearse"]),poster=await financialActor(x,["billing.sandbox.financial.post"]);
        const acceptance=createPostgresStripeSandboxAcceptanceStore(db,provider.configuration,issuer.scope);
        const approved=await acceptance.issue(replacementId,x.scope.userId,"SYNTHETIC_READ_ONLY_ACCEPTANCE");
        if(approved.kind!=="ISSUED")throw new Error("Expected read-only acceptance");
        expect(await owner.financial.reconcile(replacementId,approved.authorization)).toMatchObject({outcome:"OBSERVED"});
        const settlement=await proposer.store.settlementPreview(replacementId);if(!settlement||settlement.kind==="HELD")throw new Error("Expected settlement rehearsal");
        const proposed=await proposer.store.proposeSettlement(replacementId,settlement.revision);if(proposed.kind!=="PROPOSED")throw new Error("Expected proposal");
        expect(await confirmer.store.confirmSettlement(replacementId,proposed.proposalId,settlement.revision)).toEqual({kind:"CONFIRMED"});
        const posting=await poster.store.ledgerPreview(replacementId);if(!posting||posting.kind==="HELD")throw new Error("Expected ready posting");
        expect(await deliver(provider.event(expired,"checkout.session.expired"))).toMatchObject({kind:"RECORDED",rail:"CHECKOUT"});
        expect(await retry.preview(id)).toMatchObject({kind:"HELD",reason:"RETRY_CONTRADICTORY_EVIDENCE"});
        expect(await owner.retryCheckout(id)).toEqual({kind:"HELD"});
        expect(await reviewView(poster.store,replacementId)).toMatchObject({status:"HELD",flags:expect.arrayContaining(["RETRY_ANCESTOR_CONFLICT"])});
        expect(await poster.store.postLedger(replacementId,posting.confirmationId,posting.revision)).toEqual({kind:"HELD"});
        expect(await poster.store.ledgerHistory(replacementId)).toMatchObject({rows:[]});
        await expect(db.$executeRaw`DELETE FROM "StripeSandboxRetryAuthorization" WHERE "requestId"=${id}::uuid`).rejects.toThrow();
        expect(await countReservation(x.invoiceId)).toBe(2n);expect(provider.calls.filter(c=>c.method==="POST")).toHaveLength(2);
        expect(await ledger(x.invoiceId)).toEqual({remaining:1200n,payments:0n,clientRequests:0n});
        expect(paymentActivation).toEqual({onlinePaymentsAvailable:false,autopayAvailable:false});
      });
      it("retains early signed events, deduplicates concurrent retries, matches later independent evidence, and acknowledges only by a different granted reviewer",async()=>{
        const f=await setup(),id=f.first.requestId,s=await paidRefund(f),reviewer=await financialReviewer(f),other=await financialReviewer(f,false);
        expect(await reviewer.store.inspect(id)).toEqual({kind:"NO_ATTEMPT"});
        expect(await Promise.all([s.ingest(s.refundEvent),s.ingest(s.refundEvent)])).toEqual([{kind:"RECORDED",decision:"DUPLICATE"},{kind:"RECORDED",decision:"DUPLICATE"}]);
        expect(await f.build().reconcile(id,await f.approval())).toMatchObject({outcome:"OBSERVED"});
        const view=await reviewView(reviewer.store,id);
        expect(view).toMatchObject({status:"MATCHED",flags:[],receiptCount:2,review:null});expect(view.events.map(e=>e.event.kind)).toEqual(["REFUND","DISPUTE"]);
        const owner=createPostgresStripeFinancialReviewStore(db,f.x.configuration,f.x.scope);
        expect(await owner.review(id,view.revisionSha256,"ACKNOWLEDGE_MATCHED","MATCHED_EVIDENCE")).toBe("DENIED");
        expect(await other.store.review(id,view.revisionSha256,"ACKNOWLEDGE_MATCHED","MATCHED_EVIDENCE")).toBe("DENIED");
        expect(await reviewer.store.review(id,view.revisionSha256,"ACKNOWLEDGE_MATCHED","MATCHED_EVIDENCE")).toBe("ACKNOWLEDGED");
        expect(await reviewer.store.review(id,view.revisionSha256,"ACKNOWLEDGE_MATCHED","MATCHED_EVIDENCE")).toBe("ALREADY_REVIEWED");
        expect(await reviewer.store.listCases()).toMatchObject([{requestId:id,observationKind:"OBSERVED"}]);
        expect((await reviewView(reviewer.store,id)).review).toMatchObject({decision:"ACKNOWLEDGE_MATCHED",reviewerUserId:reviewer.user.id});
        expect(await f.checkout()).toEqual({kind:"HELD"});expect(await ledger(f.x.invoiceId)).toEqual({remaining:1200n,payments:0n,clientRequests:0n});
        await expect(db.$executeRaw`UPDATE "StripeSandboxFinancialReview" SET "reason"="reason" WHERE "requestId"=${id}::uuid`).rejects.toThrow();
        await expect(db.$executeRaw`DELETE FROM "StripeSandboxFinancialEventReceipt" WHERE "providerAccountId"=${f.provider.configuration.providerAccountId}`).rejects.toThrow();
      });
      it("records missing-event follow-up and requires fresh lookup after a later signed delivery before independent acknowledgement",async()=>{
        const f=await setup(),id=f.first.requestId,s=await paidRefund(f,false),reviewer=await financialReviewer(f);
        expect(await f.build().reconcile(id,await f.approval())).toMatchObject({outcome:"OBSERVED"});
        const first=await reviewView(reviewer.store,id);expect(first).toMatchObject({status:"HELD",flags:expect.arrayContaining(["MISSING_EVENT"])});
        expect(await reviewer.store.review(id,first.revisionSha256,"ACKNOWLEDGE_MATCHED","MATCHED_EVIDENCE")).toBe("HELD");
        expect(await reviewer.store.review(id,first.revisionSha256,"KEEP_HELD","AWAITING_PROVIDER")).toBe("HELD_REVIEW_RECORDED");
        await s.ingest(s.refundEvent);await s.ingest(s.disputeEvent);
        const late=await reviewView(reviewer.store,id);expect(late.flags).toContain("NEW_EVENT");expect(late.review).toBeNull();
        expect(await reviewer.store.review(id,first.revisionSha256,"ACKNOWLEDGE_MATCHED","MATCHED_EVIDENCE")).toBe("STALE");
        expect(await f.build().reconcile(id,await f.approval())).toMatchObject({outcome:"OBSERVED"});
        const fresh=await reviewView(reviewer.store,id);expect(fresh.status).toBe("MATCHED");
        expect(await reviewer.store.review(id,fresh.revisionSha256,"ACKNOWLEDGE_MATCHED","MATCHED_EVIDENCE")).toBe("ACKNOWLEDGED");
        expect(await reviewer.store.history(id)).toHaveLength(2);expect(await f.checkout()).toEqual({kind:"HELD"});
      });
      it("invalidates acknowledged revisions on new signed events and permanently holds a conflicting reused ID",async()=>{
        const f=await setup(),id=f.first.requestId,s=await paidRefund(f),reviewer=await financialReviewer(f);
        await f.build().reconcile(id,await f.approval());const start=await reviewView(reviewer.store,id);
        expect(await reviewer.store.review(id,start.revisionSha256,"ACKNOWLEDGE_MATCHED","MATCHED_EVIDENCE")).toBe("ACKNOWLEDGED");
        expect(await s.ingest(s.refundEvent,Math.floor(Date.now()/1000)+1)).toMatchObject({decision:"DUPLICATE"});
        expect((await reviewView(reviewer.store,id)).revisionSha256).toBe(start.revisionSha256);
        const changed={...s.refundEvent,data:{object:{...s.r,amount:201}}};
        expect(await s.ingest(changed)).toMatchObject({decision:"EVENT_CONFLICT"});expect(await s.ingest(changed)).toMatchObject({decision:"EVENT_CONFLICT"});
        expect(await reviewer.store.review(id,start.revisionSha256,"ACKNOWLEDGE_MATCHED","MATCHED_EVIDENCE")).toBe("STALE");
        await f.build().reconcile(id,await f.approval());const current=await reviewView(reviewer.store,id);expect(current.flags).toContain("EVENT_CONFLICT");
        expect(await reviewer.store.review(id,current.revisionSha256,"ACKNOWLEDGE_MATCHED","MATCHED_EVIDENCE")).toBe("HELD");
        expect(await reviewer.store.review(id,current.revisionSha256,"KEEP_HELD","PROVIDER_EVIDENCE_CONFLICT")).toBe("HELD_REVIEW_RECORDED");
        expect(await db.$queryRaw`SELECT count(*)::int AS n FROM "StripeSandboxFinancialEventReceipt" WHERE "providerAccountId"=${f.provider.configuration.providerAccountId}`).toEqual([{n:3}]);
      });
      it("quarantines event ID reuse across Checkout and financial receipt types",async()=>{
        const f=await setup(),id=f.first.requestId,s=await paidRefund(f),reviewer=await financialReviewer(f);
        const session=[...f.provider.sessions.values()][0],checkoutEvent=f.provider.event(session,"checkout.session.completed",{id:s.refundEvent.id});
        expect(await intakeHostedSandboxWebhook(f.x.configuration,f.provider.sign(checkoutEvent),{clock:f.provider.clock,adapter:f.adapter.webhook,store:f.x.webhook})).toEqual({kind:"RECORDED",decision:"EVENT_CONFLICT"});
        await f.build().reconcile(id,await f.approval());const view=await reviewView(reviewer.store,id);
        expect(view.flags).toContain("EVENT_CONFLICT");expect(await reviewer.store.review(id,view.revisionSha256,"ACKNOWLEDGE_MATCHED","MATCHED_EVIDENCE")).toBe("HELD");
      });
      it("hides partially matched or duplicate cross-tenant binding evidence and never trusts event metadata",async()=>{
        const f=await setup(),id=f.first.requestId,s=await paidRefund(f),reviewer=await financialReviewer(f);
        await f.build().reconcile(id,await f.approval());
        const foreign=await setup(true,stripeSandboxFixture(()=>new Date(),f.provider.configuration.providerAccountId));
        const wrong=s.event("refund.updated",{...s.r,charge:"ch_otherTenant",metadata:{requestId:foreign.first.requestId}});
        await s.ingest(wrong);await f.build().reconcile(id,await f.approval());
        const partial=await reviewView(reviewer.store,id);
        expect(partial.flags).toContain("EVENT_MISMATCH");expect(JSON.stringify(partial.events)).not.toContain("ch_otherTenant");
        const foreignReview=await financialReviewer(foreign);
        expect(await foreignReview.store.inspect(id)).toBeNull();expect(await foreignReview.store.history(id)).toBeNull();
        expect(await foreignReview.store.listCases()).toEqual([]);
        // A second independently injected (synthetic) observation reusing one
        // merchant-scoped correlation ID must hold both, not disclose the other.
        const injected=foreign.build({async observe(target){
          const v=await foreign.adapter.financialEvidence.observe(target) as {kind:"OBSERVED";evidence:Record<string,unknown>};
          return {kind:"OBSERVED",evidence:{...v.evidence,chargeId:f.records.charge.id}};
        }});
        expect(await injected.reconcile(foreign.first.requestId,await foreign.approval())).toMatchObject({outcome:"OBSERVED"});
        const collision=await reviewView(reviewer.store,id);expect(collision.flags).toContain("BINDING_CONFLICT");expect(collision.events).toEqual([]);
        expect((await reviewView(foreignReview.store,foreign.first.requestId)).flags).toContain("BINDING_CONFLICT");
        expect(await reviewer.store.review(id,collision.revisionSha256,"ACKNOWLEDGE_MATCHED","MATCHED_EVIDENCE")).toBe("HELD");
      });
      it("serializes competing independent reviewers and rechecks the reviewer grant and enrollment",async()=>{
        const f=await setup(),id=f.first.requestId;await paidRefund(f);await f.build().reconcile(id,await f.approval());
        const a=await financialReviewer(f),b=await financialReviewer(f),view=await reviewView(a.store,id);
        const result=await Promise.all([a.store.review(id,view.revisionSha256,"ACKNOWLEDGE_MATCHED","MATCHED_EVIDENCE"),b.store.review(id,view.revisionSha256,"KEEP_HELD","FURTHER_REVIEW_REQUIRED")]);
        expect(result).toContain("CONFLICT");expect(await a.store.history(id)).toHaveLength(1);
        const perm=await db.permission.findUniqueOrThrow({where:{key:"billing.sandbox.financial.approve"}});
        await db.rolePermission.delete({where:{roleId_permissionId:{roleId:a.role.id,permissionId:perm.id}}});
        expect(await a.store.review(id,view.revisionSha256,"ACKNOWLEDGE_MATCHED","MATCHED_EVIDENCE")).toBe("DENIED");
        await db.$executeRaw`INSERT INTO "HostedSandboxEnrollmentRevocation" ("provider","providerAccountId","customerAccountId","reason") VALUES ('stripe',${f.x.configuration.providerAccountId},${f.x.scope.customerAccountId}::uuid,${reason})`;
        expect(await b.store.inspect(id)).toBeNull();expect(await b.store.review(id,view.revisionSha256,"ACKNOWLEDGE_MATCHED","MATCHED_EVIDENCE")).toBe("DENIED");
        expect(await ledger(f.x.invoiceId)).toEqual({remaining:1200n,payments:0n,clientRequests:0n});
      });
      it("persists a matched capture, partial refund and open dispute with sanitized immutable evidence, and fences replay",async()=>{
        const f=await setup(),store=f.build(),a=await f.approval(),id=f.first.requestId;
        f.records.charge.amount_refunded=300;f.records.charge.disputed=true;
        f.records.refunds.push(f.records.refund(300),f.records.refund(100,"pending"));f.records.disputes.push(f.records.dispute(600));
        const result=await store.reconcile(id,a);
        expect(result).toMatchObject({kind:"RECORDED",outcome:"OBSERVED",summary:{payment:"CAPTURED_FOR_REVIEW",refund:"PARTIAL",refundActivity:"PENDING",dispute:"OPEN"}});
        const history=await f.build().history(id);
        expect(history).toHaveLength(1);expect(history?.[0]).toMatchObject({kind:"OBSERVED",approvalId:a.approvalId,
          evidence:{requestId:id,chargeId:f.records.charge.id,capturedCents:1200,refundedCents:300,refunds:expect.any(Array),disputes:expect.any(Array)}});
        expect(JSON.stringify(history)).not.toMatch(/client_secret|checkoutUrl|private@example|providerIdempotencyKey|last4/);
        expect(await f.checkout()).toEqual({kind:"HELD"});expect(await f.x.store.reserve(await f.x.plan(),now())).toEqual({kind:"HELD"});
        expect(f.provider.calls.every(c=>c.method==="GET")).toBe(true);expect(await ledger(f.x.invoiceId)).toEqual({remaining:1200n,payments:0n,clientRequests:0n});
        expect(paymentActivation).toEqual({onlinePaymentsAvailable:false,autopayAvailable:false});
        await expect(db.$executeRaw`UPDATE "StripeSandboxFinancialAttempt" SET "approvedUntil"="approvedUntil" WHERE "requestId"=${id}::uuid`).rejects.toThrow();
        await expect(db.$executeRaw`DELETE FROM "StripeSandboxFinancialObservation" WHERE "attemptId" IN (SELECT "id" FROM "StripeSandboxFinancialAttempt" WHERE "requestId"=${id}::uuid)`).rejects.toThrow();
      });
      it("denies absent grant, wrong merchant and actor, expired/overlong approval and cross-tenant access before provider calls",async()=>{
        const f=await setup(false),id=f.first.requestId,a=await f.approval(),store=f.build();
        expect(await store.reconcile(id,a)).toEqual({kind:"DENIED"});expect(await store.history(id)).toBeNull();
        await db.rolePermission.create({data:{roleId:f.x.role.id,permissionId:f.permission.id}});
        expect(await store.reconcile(id,a)).toEqual({kind:"DENIED"});
        expect(await store.reconcile(id,{...a,mode:"LIVE"})).toEqual({kind:"INVALID"});
        expect(await store.reconcile(id,{...a,providerAccountId:"acct_other"})).toEqual({kind:"DENIED"});
        expect(await store.reconcile(id,{...a,actorUserId:randomUUID()})).toEqual({kind:"DENIED"});
        expect(await store.reconcile(id,{...a,expiresAt:new Date(Date.now()-1000).toISOString()})).toEqual({kind:"EXPIRED_AUTHORIZATION"});
        expect(await store.reconcile(id,{...a,expiresAt:new Date(Date.now()+3600000).toISOString()})).toEqual({kind:"EXPIRED_AUTHORIZATION"});
        const other=await fixture(f.provider.configuration);await db.rolePermission.create({data:{roleId:other.role.id,permissionId:f.permission.id}});
        const foreign=createPostgresStripeSandboxFinancialStore(db,f.provider.configuration,other.scope,f.adapter.financialEvidence);
        expect(await foreign.reconcile(id,{...a,customerAccountId:other.scope.customerAccountId,actorUserId:other.scope.userId})).toEqual({kind:"DENIED"});
        expect(await foreign.history(id)).toBeNull();expect(f.provider.calls).toHaveLength(0);expect(await store.history(id)).toEqual([]);
      });
      it("consumes one approval reference, appends fresh evidence without rewriting prior amounts, and records held mismatches",async()=>{
        const f=await setup(),store=f.build(),id=f.first.requestId,a=await f.approval();
        expect(await store.reconcile(id,a)).toMatchObject({kind:"RECORDED",outcome:"OBSERVED"});
        const priorCalls=f.provider.calls.length;expect(await store.reconcile(id,a)).toEqual({kind:"AUTHORIZATION_USED"});expect(f.provider.calls).toHaveLength(priorCalls);
        f.records.charge.amount_refunded=1200;f.records.charge.refunded=true;f.records.refunds.push(f.records.refund(1200));
        expect(await store.reconcile(id,await f.approval())).toMatchObject({kind:"RECORDED",summary:{refund:"FULL"}});
        f.records.charge.payment_intent="pi_other";
        expect(await store.reconcile(id,await f.approval())).toMatchObject({kind:"RECORDED",outcome:"HELD",holdReason:"BINDING_MISMATCH"});
        const history=await store.history(id);expect(history).toHaveLength(3);
        expect(history?.map(h=>h.kind)).toEqual(["HELD","OBSERVED","OBSERVED"]);
        expect(history?.[1]).toMatchObject({evidence:{refundedCents:1200}});expect(history?.[2]).toMatchObject({evidence:{refundedCents:0}});
        expect(await ledger(f.x.invoiceId)).toEqual({remaining:1200n,payments:0n,clientRequests:0n});
      });
      it("commits the attempt before remote I/O, prevents concurrent attempts, and rechecks authorization before storing evidence",async()=>{
        const f=await setup(),id=f.first.requestId;
        let entered!:()=>void,release!:()=>void;
        const wait=new Promise<void>(resolve=>{release=resolve;}),started=new Promise<void>(resolve=>{entered=resolve;});
        const store=f.build({async observe(target){entered();await wait;return f.adapter.financialEvidence.observe(target);}});
        const task=store.reconcile(id,await f.approval());await started;
        expect(await store.history(id)).toMatchObject([{kind:"PENDING"}]);expect(await f.checkout()).toEqual({kind:"HELD"});
        expect(await f.build().reconcile(id,await f.approval())).toEqual({kind:"BUSY"});
        await db.rolePermission.delete({where:{roleId_permissionId:{roleId:f.x.role.id,permissionId:f.permission.id}}});
        release();expect(await task).toEqual({kind:"STALE"});expect(await store.history(id)).toBeNull();
        await db.rolePermission.create({data:{roleId:f.x.role.id,permissionId:f.permission.id}});
        expect(await store.history(id)).toMatchObject([{kind:"PENDING"}]);expect(await f.checkout()).toEqual({kind:"HELD"});
      });
      it("retains hold after unavailable provider and rejects an injected malformed normalized observation",async()=>{
        const f=await setup(),id=f.first.requestId;
        const unavailable=f.build({observe:async()=>{throw new Error("secret provider failure");}});
        expect(await unavailable.reconcile(id,await f.approval())).toMatchObject({kind:"RECORDED",outcome:"HELD",holdReason:"UNAVAILABLE"});
        const malformed=f.build({observe:async()=>({kind:"OBSERVED",evidence:{requestId:id,refundedCents:1200,raw:"not acceptable"}})});
        expect(await malformed.reconcile(id,await f.approval())).toMatchObject({kind:"RECORDED",outcome:"HELD",holdReason:"INVALID"});
        const history=await malformed.history(id);expect(history).toHaveLength(2);expect(JSON.stringify(history)).not.toMatch(/secret provider|not acceptable/);
        expect(await f.checkout()).toEqual({kind:"HELD"});
      });
      it("requires durable independent issuance, denies forged or altered manifests, and preserves scoped revocation history",async()=>{
        const f=await setup(),id=f.first.requestId,store=f.build(),a=await f.approval();
        const owner=createPostgresStripeSandboxAcceptanceStore(db,f.x.configuration,f.x.scope);
        const grant=await db.permission.findUniqueOrThrow({where:{key:"billing.sandbox.financial.authorize"}});
        await db.rolePermission.create({data:{roleId:f.x.role.id,permissionId:grant.id}});
        expect(await owner.issue(id,f.x.scope.userId,"SYNTHETIC_READ_ONLY_ACCEPTANCE")).toEqual({kind:"DENIED"});
        expect(await f.acceptance.issue(id,f.issuer.user.id,"SYNTHETIC_READ_ONLY_ACCEPTANCE")).toEqual({kind:"DENIED"});
        expect(await f.acceptance.issue(id,f.x.scope.userId,"LIVE")).toEqual({kind:"INVALID"});
        expect(await store.reconcile(id,f.forged())).toEqual({kind:"DENIED"});
        await expect(db.$executeRaw`INSERT INTO "StripeSandboxFinancialAttempt" ("requestId","customerAccountId","organizationId","ownerUserId","actorUserId","approvalId","approvedUntil")
          VALUES (${id}::uuid,${f.x.scope.customerAccountId}::uuid,${f.x.org.id}::uuid,${f.x.scope.userId}::uuid,${f.x.scope.userId}::uuid,${randomUUID()}::uuid,${new Date(Date.now()+300000)})`).rejects.toThrow();
        expect(await store.reconcile(id,{...a,expiresAt:new Date(Date.parse(a.expiresAt)+1000).toISOString()})).toEqual({kind:"DENIED"});
        expect(await f.acceptance.revoke(id,a.approvalId,"OPERATOR_WITHDRAWN")).toBe("REVOKED");
        expect(await f.acceptance.revoke(id,a.approvalId,"OPERATOR_WITHDRAWN")).toBe("ALREADY_REVOKED");
        expect(await store.reconcile(id,a)).toEqual({kind:"DENIED"});
        expect(await f.acceptance.history(id)).toMatchObject([{id:a.approvalId,revoked:true,used:false}]);
        expect(f.provider.calls).toHaveLength(0);
        const other=await setup(true,f.provider);
        expect(await other.acceptance.history(id)).toBeNull();
        expect(await other.acceptance.revoke(id,a.approvalId,"OPERATOR_WITHDRAWN")).toBe("DENIED");
        await expect(db.$executeRaw`UPDATE "StripeSandboxAcceptanceAuthorization" SET "purpose"="purpose" WHERE "id"=${a.approvalId}::uuid`).rejects.toThrow();
        await expect(db.$executeRaw`DELETE FROM "StripeSandboxAcceptanceRevocation" WHERE "authorizationId"=${a.approvalId}::uuid`).rejects.toThrow();
      });
      it("fences a revoked or no-longer-granted issuer before evidence storage",async()=>{
        const f=await setup(),id=f.first.requestId,a=await f.approval();
        let enter!:()=>void,release!:()=>void;
        const started=new Promise<void>(r=>{enter=r;}),wait=new Promise<void>(r=>{release=r;});
        const store=f.build({async observe(target){enter();await wait;return f.adapter.financialEvidence.observe(target);}});
        const task=store.reconcile(id,a);await started;
        expect(await f.acceptance.revoke(id,a.approvalId,"FURTHER_REVIEW_REQUIRED")).toBe("REVOKED");
        release();expect(await task).toEqual({kind:"STALE"});
        expect(await store.history(id)).toMatchObject([{kind:"PENDING"}]);
        const a2=await f.approval();
        const grant=await db.permission.findUniqueOrThrow({where:{key:"billing.sandbox.financial.authorize"}});
        await db.rolePermission.delete({where:{roleId_permissionId:{roleId:f.issuer.role.id,permissionId:grant.id}}});
        expect(await store.reconcile(id,a2)).toEqual({kind:"DENIED"});
        expect(await f.checkout()).toEqual({kind:"HELD"});
      });
      it("assigns only current held exceptions, fences competing edits, and reports revision-scoped follow-up without ledger changes",async()=>{
        const f=await setup(),id=f.first.requestId,s=await paidRefund(f,false);
        expect(await f.build().reconcile(id,await f.approval())).toMatchObject({outcome:"OBSERVED"});
        const manager=await financialActor(f.x,["billing.sandbox.financial.assign"]),assignee=await financialReviewer(f,false),other=await financialReviewer(f,false);
        const view=await reviewView(manager.store,id),rev=view.revisionSha256,due=new Date(Date.now()+3600000).toISOString();
        expect(view.exception).toEqual({status:"UNASSIGNED",assignment:null});
        expect(await other.store.assignException(id,rev,null,assignee.user.id,due)).toEqual({kind:"DENIED"});
        expect(await manager.store.assignException(id,rev,null,randomUUID(),due)).toEqual({kind:"DENIED"});
        expect(await manager.store.assignException(id,rev,null,assignee.user.id,new Date(Date.now()-1000).toISOString())).toEqual({kind:"INVALID"});
        const results=await Promise.all([manager.store.assignException(id,rev,null,assignee.user.id,due),manager.store.assignException(id,rev,null,assignee.user.id,due)]);
        expect(results.map(r=>r.kind).sort()).toEqual(["RECORDED","STALE"]);
        const initial=(await reviewView(manager.store,id)).exception.assignment!;
        expect(initial).toMatchObject({assigneeUserId:assignee.user.id,dueAt:due});
        expect(await other.store.followUpException(id,rev,initial.id,"AWAITING_PROVIDER")).toEqual({kind:"DENIED"});
        expect(await assignee.store.followUpException(id,rev,initial.id,"AWAITING_PROVIDER")).toMatchObject({kind:"RECORDED"});
        expect(await assignee.store.followUpException(id,rev,initial.id,"ESCALATED")).toEqual({kind:"STALE"});
        const report=await manager.store.reconciliationReport();
        expect(report).toMatchObject({pageCounts:{held:1,matched:0,unassigned:0,overdue:0},rows:[{requestId:id,exception:{status:"ASSIGNED",assignment:{dueAt:due,action:"FOLLOW_UP"}}}]});
        const active=(await reviewView(manager.store,id)).exception.assignment!;
        expect(await manager.store.assignException(id,rev,active.id,other.user.id,due)).toMatchObject({kind:"RECORDED"});
        expect(await assignee.store.followUpException(id,rev,active.id,"ESCALATED")).toEqual({kind:"DENIED"});
        await s.ingest(s.refundEvent);await s.ingest(s.disputeEvent);
        const late=await reviewView(manager.store,id);expect(late.exception).toEqual({status:"UNASSIGNED",assignment:null});
        expect(await manager.store.assignException(id,rev,active.id,other.user.id,due)).toEqual({kind:"STALE"});
        await f.build().reconcile(id,await f.approval());
        const matched=await reviewView(manager.store,id);expect(matched.exception).toEqual({status:"NOT_REQUIRED",assignment:null});
        expect(await manager.store.assignException(id,matched.revisionSha256,null,other.user.id,due)).toEqual({kind:"NOT_REQUIRED"});
        expect(await manager.store.exceptionHistory(id)).toHaveLength(3);
        expect(await manager.store.reconciliationReport()).toMatchObject({pageCounts:{matched:1,held:0}});
        const foreign=await setup(true,f.provider),foreignManager=await financialActor(foreign.x,["billing.sandbox.financial.assign"]);
        expect(await foreignManager.store.exceptionHistory(id)).toBeNull();
        expect(await foreignManager.store.reconciliationReport()).toMatchObject({rows:[]});
        await expect(db.$executeRaw`DELETE FROM "StripeSandboxFinancialExceptionAction" WHERE "requestId"=${id}::uuid`).rejects.toThrow();
        expect(await ledger(f.x.invoiceId)).toEqual({remaining:1200n,payments:0n,clientRequests:0n});
        expect(await f.checkout()).toEqual({kind:"HELD"});
      });
      it("integrates the scoped sandbox workbench, exact issuance retries and sanitized current/history views without external operations",async()=>{
        const f=await setup(),id=f.first.requestId,manager=await financialActor(f.x,["billing.sandbox.financial.assign"]),issuerView=f.issuer.store;
        // A large eligible directory must not truncate actionable reviewer selection.
        const directory="ZZZZ Synthetic Directory";
        await db.user.createMany({data:Array.from({length:111},(_,i)=>({
          organizationId:f.x.org.id,email:`${randomUUID()}@example.invalid`,firstName:`Page reviewer ${String(i).padStart(3,"0")}`,lastName:directory,status:i===110?"INACTIVE":"ACTIVE"
        }))});
        await db.$executeRaw`INSERT INTO "UserRole" ("organizationId","userId","roleId","scopeType")
          SELECT u."organizationId",u.id,${manager.role.id}::uuid,'ORGANIZATION' FROM "User" u
          WHERE u."organizationId"=${f.x.org.id}::uuid AND u."lastName"=${directory}`;
        const unlicensed=await db.user.create({data:{organizationId:f.x.org.id,email:`${randomUUID()}@example.invalid`,firstName:"Unlicensed",lastName:directory,status:"ACTIVE"}});
        const last=await db.user.findFirstOrThrow({where:{organizationId:f.x.org.id,firstName:"Page reviewer 109",lastName:directory}});
        const firstPage=await issuerView.workbenchReviewers(id,"collector",directory,0);
        const secondPage=await issuerView.workbenchReviewers(id,"collector",directory,50);
        const thirdPage=await issuerView.workbenchReviewers(id,"collector",directory,100);
        expect(firstPage).toMatchObject({offset:0,hasMore:true});expect(firstPage?.rows).toHaveLength(50);
        expect(secondPage).toMatchObject({offset:50,hasMore:true});expect(secondPage?.rows).toHaveLength(50);
        expect(thirdPage).toMatchObject({offset:100,hasMore:false});expect(thirdPage?.rows).toHaveLength(10);
        const combined=[...firstPage!.rows,...secondPage!.rows,...thirdPage!.rows];
        expect(new Set(combined.map(p=>p.id)).size).toBe(110);
        expect(combined).not.toEqual(expect.arrayContaining([expect.objectContaining({id:unlicensed.id})]));
        expect(await issuerView.workbenchReviewers(id,"collector","Page reviewer 110")).toMatchObject({rows:[]});
        expect(await issuerView.workbenchReviewers(id,"collector",last.id)).toEqual({rows:[{id:last.id,name:"Page reviewer 109 "+directory}],offset:0,hasMore:false});
        expect(await issuerView.workbenchReviewers(id,"collector",f.issuer.user.id)).toMatchObject({rows:[]});
        expect(await issuerView.workbenchReviewers(id,"collector","%")).toMatchObject({rows:[]});
        expect(await issuerView.workbenchReviewers(id,"collector","",10001)).toBeNull();
        expect(await manager.store.workbenchReviewers(id,"assignee")).toBeNull();
        expect(await manager.store.workbenchReviewers(id,"collector")).toBeNull();
        const noAttempt=await issuerView.workbenchPage();
        expect(noAttempt).toMatchObject({counts:{awaiting:1,held:0,overdue:0},rows:[{requestId:id,status:"NO_ATTEMPT",amountCents:1200,hasSession:true}]});
        const detail=await issuerView.workbenchDetail(id);
        expect(detail).toMatchObject({canAuthorize:true,canReadAuthorizations:true,canApprove:false,status:"NO_ATTEMPT",current:null});
        expect(detail?.people).toEqual(expect.arrayContaining([expect.objectContaining({id:f.x.scope.userId})]));
        expect(detail).toMatchObject({peopleTruncated:true});expect(detail?.people).toHaveLength(100);
        expect(detail?.people.some(p=>p.id===last.id)).toBe(false);
        const owner=createPostgresStripeFinancialReviewStore(db,f.x.configuration,f.x.scope);
        expect(await owner.workbenchDetail(id)).toMatchObject({canAuthorize:false,canReadAuthorizations:false,canAssign:false,canApprove:false});
        expect(await owner.workbenchHistory(id,"authorizations")).toBeNull();
        expect(await owner.workbenchReviewers(id,"collector")).toBeNull();
        const key=randomUUID(),first=await f.acceptance.issue(id,f.x.scope.userId,"SYNTHETIC_READ_ONLY_ACCEPTANCE",5,key);
        expect(first).toMatchObject({kind:"ISSUED",authorization:{approvalId:key}});
        const retry=await f.acceptance.issue(id,f.x.scope.userId,"SYNTHETIC_READ_ONLY_ACCEPTANCE",5,key);
        if(first.kind!=="ISSUED")throw new Error("Expected authorization");
        expect(retry).toEqual({kind:"ALREADY_ISSUED",authorization:first.authorization});
        expect(await f.acceptance.issue(id,f.x.scope.userId,"SYNTHETIC_READ_ONLY_ACCEPTANCE",10,key)).toEqual({kind:"CONFLICT"});
        expect(await issuerView.workbenchHistory(id,"authorizations")).toMatchObject({rows:[{id:key,state:"ISSUED",used:false}]});
        expect(await f.acceptance.revoke(id,key,"OPERATOR_WITHDRAWN")).toBe("REVOKED");
        expect(await issuerView.workbenchHistory(id,"authorizations")).toMatchObject({rows:[{state:"REVOKED",revocationReason:"OPERATOR_WITHDRAWN",revokedBy:f.issuer.user.id}]});
        expect(f.provider.calls).toHaveLength(0);
        await paidRefund(f,false);expect(await f.build().reconcile(id,await f.approval())).toMatchObject({outcome:"OBSERVED"});
        const held=await manager.store.workbenchDetail(id);expect(held).toMatchObject({canAssign:true,current:{status:"HELD",exception:{status:"UNASSIGNED"}}});
        expect(await manager.store.workbenchPage()).toMatchObject({counts:{held:1,unassigned:1}});
        expect(await manager.store.workbenchReviewers(id,"assignee",last.id)).toEqual({rows:[{id:last.id,name:"Page reviewer 109 "+directory}],offset:0,hasMore:false});
        expect(await manager.store.workbenchReviewers(id,"assignee",manager.user.id)).toMatchObject({rows:[{id:manager.user.id}]});
        const current=held?.current;if(!current)throw new Error("Expected held evidence");
        expect(await manager.store.assignException(id,current.revision,null,manager.user.id,new Date(Date.now()+3600000).toISOString())).toMatchObject({kind:"RECORDED"});
        expect(await manager.store.workbenchHistory(id,"exceptions")).toMatchObject({rows:[{event:"ASSIGN",assigneeUserId:manager.user.id}]});
        const history=await manager.store.workbenchHistory(id,"observations");
        expect(history).toMatchObject({rows:[{event:"OBSERVATION",detail:expect.stringContaining("CAPTURED_FOR_REVIEW")}]});
        expect(JSON.stringify([held,history,await manager.store.workbenchPage()])).not.toMatch(/cs_test_|client_secret|providerIdempotencyKey|checkoutCiphertext|private@example/);
        const foreign=await setup(true,stripeSandboxFixture(undefined,f.provider.configuration.providerAccountId));
        expect(await foreign.issuer.store.workbenchDetail(id)).toBeNull();expect(await foreign.issuer.store.workbenchHistory(id,"observations")).toBeNull();
        expect(await foreign.issuer.store.workbenchReviewers(id,"collector",directory)).toBeNull();
        const restricted=await setup(false);
        const denied=createPostgresStripeFinancialReviewStore(db,restricted.x.configuration,restricted.x.scope);
        expect(await denied.workbenchAccess()).toBeNull();expect(await denied.workbenchPage()).toBeNull();
        const permission=await db.permission.findUniqueOrThrow({where:{key:"billing.sandbox.financial.review"}});
        await db.rolePermission.delete({where:{roleId_permissionId:{roleId:manager.role.id,permissionId:permission.id}}});
        expect(await manager.store.workbenchDetail(id)).toBeNull();
        expect(await manager.store.workbenchReviewers(id,"assignee",directory)).toBeNull();
        expect(await ledger(f.x.invoiceId)).toEqual({remaining:1200n,payments:0n,clientRequests:0n});
        expect(paymentActivation).toEqual({onlinePaymentsAvailable:false,autopayAvailable:false});
      });
      it("requires a persisted test Checkout Session and explicit sandbox enrollment",async()=>{
        const f=await setup(),id=f.first.requestId,store=f.build(),approval=await f.approval();
        expect(()=>createPostgresStripeSandboxFinancialStore(db,{...f.x.configuration,mode:"LIVE"},f.x.scope,f.adapter.financialEvidence)).toThrow();
        expect(await store.reconcile(randomUUID(),{...f.forged(),requestId:randomUUID()})).toEqual({kind:"DENIED"});
        await db.$executeRaw`INSERT INTO "HostedSandboxEnrollmentRevocation" ("provider","providerAccountId","customerAccountId","reason") VALUES ('stripe',${f.x.configuration.providerAccountId},${f.x.scope.customerAccountId}::uuid,${reason})`;
        expect(await store.reconcile(id,approval)).toEqual({kind:"DENIED"});expect(await store.history(id)).toBeNull();expect(f.provider.calls).toHaveLength(0);
      });
    });
    describe("interrupted sandbox recovery",()=>{
      it("fences the original claim, keeps the invoice reserved, and requires independent review before exact replay",async()=>{
        const x=await fixture(), r=await recoveryFixture(x), reviewer=await recoveryReviewer(x), other=await recoveryReviewer(x,false);
        expect(await r.owner.open(r.c.requestId,reason)).toEqual({kind:"OPENED",caseId:r.id});
        expect(await r.owner.open(r.c.requestId,"changed reason")).toEqual({kind:"CONFLICT"});
        expect(await x.store.complete(r.p,r.c,r.s,now())).toBe("CONFLICT");
        expect(await x.store.reserve(r.p,now())).toEqual({kind:"HELD"});
        const lookup=await r.owner.reconcile(r.id,r.lookupOpen);
        if(lookup.kind!=="RECORDED")throw new Error("Expected lookup");
        expect(lookup.status).toBe("OPEN");
        const view=await reviewer.store.inspect(r.id);
        expect(view?.latest?.status).toBe("OPEN"); expect(JSON.stringify(view)).not.toContain(r.s.checkoutUrl); expect(JSON.stringify(view)).not.toContain(r.p.providerIdempotencyKey);
        expect(await other.store.inspect(r.id)).toBeNull();
        expect(await other.store.listCases()).toEqual([]);
        expect(await other.store.history(r.id)).toBeNull();
        expect(await reviewer.store.listCases()).toMatchObject([{caseId:r.id,latestStatus:"OPEN"}]);
        expect(await reviewer.store.history(r.id)).toMatchObject([{lookupId:lookup.lookupId,status:"OPEN",decision:null}]);
        expect(await other.store.review(r.id,lookup.lookupId,"RESUME_EXISTING",reason)).toBe("DENIED");
        expect(await r.owner.review(r.id,lookup.lookupId,"RESUME_EXISTING",reason)).toBe("DENIED");
        expect(await countSessions(r.c.requestId)).toBe(0n);
        const outcomes=await Promise.all([reviewer.store.review(r.id,lookup.lookupId,"RESUME_EXISTING",reason),reviewer.store.review(r.id,lookup.lookupId,"RESUME_EXISTING",reason)]);
        expect(outcomes.sort()).toEqual(["ALREADY_REVIEWED","RESUMED"]);
        expect(await x.store.reserve(r.p,now())).toMatchObject({kind:"REPLAY",session:r.s});
        expect(await x.store.reserve(await x.plan(),now())).toEqual({kind:"HELD"});
        expect(await countReservation(x.invoiceId)).toBe(1n); expect(await countSessions(r.c.requestId)).toBe(1n);
        expect(await reviewer.store.history(r.id)).toMatchObject([{lookupId:lookup.lookupId,status:"OPEN",decision:"RESUME_EXISTING",reviewerUserId:reviewer.user.id}]);
        expect(await ledger(x.invoiceId)).toEqual({remaining:1200n,payments:0n,clientRequests:0n});
        expect(await r.owner.reconcile(r.id,r.lookupOpen)).toEqual({kind:"DENIED"});
        await expect(db.$executeRaw`DELETE FROM "HostedSandboxRecoveryReview" WHERE "caseId"=${r.id}::uuid`).rejects.toThrow();
      });
      it("holds absence and unavailable or invalid lookups; a new read-only lookup can be reviewed",async()=>{
        const x=await fixture(), r=await recoveryFixture(x), reviewer=await recoveryReviewer(x);
        const missing=await r.owner.reconcile(r.id,{lookupExisting:async t=>({...t,status:"NOT_FOUND"})});
        if(missing.kind!=="RECORDED")throw new Error("Expected lookup");
        expect(missing.status).toBe("NOT_FOUND");expect(await reviewer.store.review(r.id,missing.lookupId,"RESUME_EXISTING",reason)).toBe("HELD");
        expect(await reviewer.store.review(r.id,missing.lookupId,"KEEP_HELD",reason)).toBe("HELD_REVIEWED");
        expect(await x.store.reserve(r.p,now())).toEqual({kind:"HELD"});
        expect(await r.owner.reconcile(r.id,{lookupExisting:async()=>{throw new Error("Do not persist raw error");}})).toMatchObject({kind:"RECORDED",status:"UNAVAILABLE"});
        expect(await r.owner.reconcile(r.id,{lookupExisting:async t=>({...t,status:"OPEN",providerAccountId:randomUUID(),session:r.s})})).toMatchObject({kind:"RECORDED",status:"INVALID"});
        const lookup=await r.owner.reconcile(r.id,r.lookupOpen); if(lookup.kind!=="RECORDED")throw new Error("Expected lookup");
        expect(await reviewer.store.review(r.id,lookup.lookupId,"RESUME_EXISTING",reason)).toBe("RESUMED");
        expect(await countReservation(x.invoiceId)).toBe(1n);
      });
      it("rejects cross-tenant recovery and rechecks revoked reviewer grants",async()=>{
        const x=await fixture(), y=await fixture(), r=await recoveryFixture(x), reviewer=await recoveryReviewer(x), outsider=await recoveryReviewer(y);
        expect(await outsider.store.inspect(r.id)).toBeNull(); expect(await ownerRecovery(y).open(r.c.requestId,reason)).toEqual({kind:"DENIED"});
        const lookup=await r.owner.reconcile(r.id,r.lookupOpen);if(lookup.kind!=="RECORDED")throw new Error("Expected lookup");
        expect(await outsider.store.review(r.id,lookup.lookupId,"RESUME_EXISTING",reason)).toBe("DENIED");
        const permission=await db.permission.findUniqueOrThrow({where:{key:"billing.sandbox.recovery.review"}});
        await db.rolePermission.delete({where:{roleId_permissionId:{roleId:reviewer.role.id,permissionId:permission.id}}});
        expect(await reviewer.store.review(r.id,lookup.lookupId,"RESUME_EXISTING",reason)).toBe("DENIED");
        expect(await countSessions(r.c.requestId)).toBe(0n);
      });
      it("holds a late superseded lookup even when the newer lookup already resumed",async()=>{
        const x=await fixture(),r=await recoveryFixture(x),reviewer=await recoveryReviewer(x);
        let release!:(value:unknown)=>void, started!:()=>void;
        const gate=new Promise<unknown>(resolve=>{release=resolve;}), entered=new Promise<void>(resolve=>{started=resolve;});
        const pending=r.owner.reconcile(r.id,{lookupExisting:async()=>{started();return gate;}});
        await entered;
        const current=await r.owner.reconcile(r.id,r.lookupOpen);if(current.kind!=="RECORDED")throw new Error("Expected lookup");
        expect(await reviewer.store.review(r.id,current.lookupId,"RESUME_EXISTING",reason)).toBe("RESUMED");
        expect(await x.store.reserve(r.p,now())).toMatchObject({kind:"REPLAY"});
        release({...r.target,status:"SETTLED",providerPaymentId:r.s.providerPaymentId});
        expect(await pending).toMatchObject({kind:"SUPERSEDED",status:"SETTLED"});
        expect(await x.store.reserve(r.p,now())).toEqual({kind:"HELD"});
        expect(await ledger(x.invoiceId)).toEqual({remaining:1200n,payments:0n,clientRequests:0n});
      });
      it("records a late original response and holds conflicting provider session bindings before or after review",async()=>{
        const x=await fixture(),r=await recoveryFixture(x),reviewer=await recoveryReviewer(x);
        expect(await x.store.complete(r.p,r.c,{...r.s,providerPaymentId:randomUUID()},now())).toBe("CONFLICT");
        const lookup=await r.owner.reconcile(r.id,r.lookupOpen);if(lookup.kind!=="RECORDED")throw new Error("Expected lookup");
        expect(await reviewer.store.review(r.id,lookup.lookupId,"RESUME_EXISTING",reason)).toBe("HELD");
        const y=await fixture(),q=await recoveryFixture(y),other=await recoveryReviewer(y);
        const second=await q.owner.reconcile(q.id,q.lookupOpen);if(second.kind!=="RECORDED")throw new Error("Expected lookup");
        expect(await other.store.review(q.id,second.lookupId,"RESUME_EXISTING",reason)).toBe("RESUMED");
        expect(await y.store.complete(q.p,q.c,{...q.s,providerSessionId:randomUUID()},now())).toBe("CONFLICT");
        expect(await y.store.reserve(q.p,now())).toEqual({kind:"HELD"});
        expect((await q.owner.inspect(q.id))?.reviewHold).toBe(true);
      });
      it("holds previous contradictory provider evidence and intervening webhooks",async()=>{
        const x=await fixture(),r=await recoveryFixture(x),reviewer=await recoveryReviewer(x);
        expect(await r.owner.reconcile(r.id,{lookupExisting:async t=>({...t,status:"SETTLED",providerPaymentId:r.s.providerPaymentId})})).toMatchObject({status:"SETTLED"});
        const lookup=await r.owner.reconcile(r.id,r.lookupOpen);if(lookup.kind!=="RECORDED")throw new Error("Expected lookup");
        expect(await reviewer.store.review(r.id,lookup.lookupId,"RESUME_EXISTING",reason)).toBe("HELD");
        const y=await fixture(),q=await recoveryFixture(y),other=await recoveryReviewer(y);
        const second=await q.owner.reconcile(q.id,q.lookupOpen);if(second.kind!=="RECORDED")throw new Error("Expected lookup");
        expect(await y.webhook.recordVerified(observation(q.p.provider,event(q.s)))).toBe("UNBOUND");
        expect(await other.store.review(q.id,second.lookupId,"RESUME_EXISTING",reason)).toBe("HELD");
        expect(await countSessions(q.c.requestId)).toBe(0n);
      });
      it("rechecks the original owner's grant and unchanged ledger revision",async()=>{
        const x=await fixture(),r=await recoveryFixture(x),reviewer=await recoveryReviewer(x);
        const lookup=await r.owner.reconcile(r.id,r.lookupOpen);if(lookup.kind!=="RECORDED")throw new Error("Expected lookup");
        await db.rolePermission.delete({where:{roleId_permissionId:{roleId:x.role.id,permissionId:x.paymentPermissionId}}});
        expect(await reviewer.store.review(r.id,lookup.lookupId,"RESUME_EXISTING",reason)).toBe("HELD");
        await db.rolePermission.create({data:{roleId:x.role.id,permissionId:x.paymentPermissionId}});
        const paymentId=randomUUID();
        await db.$executeRaw`INSERT INTO "CommercialPayment" ("id","invoiceId","amountCents","receivedAt","method","reference","reason","createdByIdentityId") VALUES (${paymentId}::uuid,${x.invoiceId}::uuid,100,now()-interval '1 minute','ACH',${randomUUID()},${reason},${x.identityId}::uuid)`;
        await db.$executeRaw`INSERT INTO "CommercialPaymentReversal" ("paymentId","reason","createdByIdentityId") VALUES (${paymentId}::uuid,${reason},${x.identityId}::uuid)`;
        expect((await ledger(x.invoiceId)).remaining).toBe(1200n);
        expect(await reviewer.store.review(r.id,lookup.lookupId,"RESUME_EXISTING",reason)).toBe("HELD");
        expect(await countSessions(r.c.requestId)).toBe(0n);
      });
      it("rotates candidate encryption into the current session key without rewriting history",async()=>{
        const x=await fixture(),keyA=randomBytes(32),keyB=randomBytes(32);
        const r=await recoveryFixture(x,{activeKeyId:"candidate-v1",keys:{"candidate-v1":keyA}});
        const ring={activeKeyId:"session-v2",keys:{"candidate-v1":keyA,"session-v2":keyB}};
        const reviewer=await recoveryReviewer(x,true,ring);
        const lookup=await r.owner.reconcile(r.id,r.lookupOpen);if(lookup.kind!=="RECORDED")throw new Error("Expected lookup");
        expect(await reviewer.store.review(r.id,lookup.lookupId,"RESUME_EXISTING",reason)).toBe("RESUMED");
        const rows=await db.$queryRaw<{candidate:string;session:string;ciphertext:Uint8Array}[]>`SELECT o."keyVersion" AS candidate,s."keyVersion" AS session,o."checkoutCiphertext" AS ciphertext FROM "HostedSandboxRecoveryObservation" o JOIN "HostedSandboxCheckoutSession" s ON s."requestId"=${r.c.requestId}::uuid WHERE o."lookupId"=${lookup.lookupId}::uuid`;
        expect(rows[0].candidate).toBe("candidate-v1");expect(rows[0].session).toBe("session-v2");expect(Buffer.from(rows[0].ciphertext).includes(Buffer.from(r.s.checkoutUrl))).toBe(false);
        expect(await x.restart({activeKeyId:"session-v2",keys:{"session-v2":keyB}}).reserve(r.p,now())).toMatchObject({kind:"REPLAY",session:r.s});
        expect(await x.restart({activeKeyId:"candidate-v1",keys:{"candidate-v1":keyA}}).reserve(r.p,now())).toEqual({kind:"HELD"});
      });
      it("rolls back recovered session and completion evidence when review append fails",async()=>{
        const x=await fixture(),r=await recoveryFixture(x),reviewer=await recoveryReviewer(x);
        const lookup=await r.owner.reconcile(r.id,r.lookupOpen);if(lookup.kind!=="RECORDED")throw new Error("Expected lookup");
        await db.$executeRaw`CREATE FUNCTION hosted_sandbox_test_reject_recovery_review() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic review insert failure'; END; $$`;
        try {
          await db.$executeRaw`CREATE TRIGGER hosted_sandbox_test_review BEFORE INSERT ON "HostedSandboxRecoveryReview" FOR EACH ROW EXECUTE FUNCTION hosted_sandbox_test_reject_recovery_review()`;
          await expect(reviewer.store.review(r.id,lookup.lookupId,"RESUME_EXISTING",reason)).rejects.toThrow();
          expect(await countSessions(r.c.requestId)).toBe(0n);expect(await evidence(r.c.requestId)).toEqual(["RESERVED"]);
          await db.$executeRaw`DROP TRIGGER hosted_sandbox_test_review ON "HostedSandboxRecoveryReview"`;
          expect(await reviewer.store.review(r.id,lookup.lookupId,"RESUME_EXISTING",reason)).toBe("RESUMED");
        } finally {
          await db.$executeRaw`DROP TRIGGER IF EXISTS hosted_sandbox_test_review ON "HostedSandboxRecoveryReview"`;
          await db.$executeRaw`DROP FUNCTION hosted_sandbox_test_reject_recovery_review()`;
        }
      });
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
