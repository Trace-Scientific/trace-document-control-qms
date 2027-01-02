import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { decideVerifiedSettlement, intakeHostedSandboxWebhook, MAX_SANDBOX_WEBHOOK_BYTES, type HostedSandboxWebhookAdapter, type HostedSandboxWebhookStore, type VerifiedSettlementObservation } from "./hosted-payment-webhook";
import type { SettlementEvent } from "./payment-reconciliation";

const now = "2026-12-21T18:00:00.000Z";
const requestId = "123e4567-e89b-42d3-a456-426614174008";
const connection = { mode: "SANDBOX" as const, provider: "synthetic", providerAccountId: "merchant-sandbox", checkoutOrigins: ["https://checkout.example.invalid"], currencies: ["USD"], maxAmountCents: 2000, maxSessionSeconds: 600, maxWebhookAgeSeconds: 300 };
const expected = { provider: "synthetic", providerAccountId: "merchant-sandbox", providerPaymentId: "payment-1", requestId, amountCents: 1200, currency: "USD" };
const event = { providerAccountId: expected.providerAccountId, providerPaymentId: expected.providerPaymentId, requestId, amountCents: 1200, currency: "USD", providerEventId: "event-1", status: "SETTLED" as const };
// Test-only protocol. An actual provider must implement its documented signature algorithm.
const secret = "synthetic-test-fixture-key";
const sign = (raw: Uint8Array, signedAt: string) => createHmac("sha256", secret).update(signedAt).update(".").update(raw).digest("hex");
function delivery(value: unknown = event, signedAt = now) {
  const rawBody = Buffer.from(JSON.stringify(value));
  return { rawBody, signatureHeaders: { "x-fixture-signature": sign(rawBody, signedAt), "x-fixture-timestamp": signedAt } };
}
function fixture() {
  const accepted = new Map<string, VerifiedSettlementObservation>();
  const quarantined: VerifiedSettlementObservation[] = [];
  const priorStates = new Map<string, SettlementEvent["status"]>();
  let binding: typeof expected | null = expected;
  const adapter: HostedSandboxWebhookAdapter = { verifyAndNormalize: vi.fn(async input => {
    const provided = input.signatureHeaders["x-fixture-signature"];
    const signedAt = input.signatureHeaders["x-fixture-timestamp"];
    if (!provided || !/^[0-9a-f]{64}$/.test(provided) || !signedAt) return null;
    if (!timingSafeEqual(Buffer.from(provided, "hex"), Buffer.from(sign(input.rawBody, signedAt), "hex"))) return null;
    return { provider: input.provider, providerAccountId: input.providerAccountId, signedAt, event: JSON.parse(Buffer.from(input.rawBody).toString("utf8")) };
  }) };
  const store: HostedSandboxWebhookStore = { recordVerified: vi.fn(async observation => {
    const key = JSON.stringify([observation.provider, observation.providerAccountId, observation.event.providerEventId]);
    const existing = accepted.get(key) ?? null;
    const paymentKey = JSON.stringify([observation.provider, observation.providerAccountId, observation.event.providerPaymentId]);
    const decision = decideVerifiedSettlement(observation, { existing, expected: binding, previousStatus: priorStates.get(paymentKey) });
    if (decision === "EVENT_CONFLICT") quarantined.push(observation);
    if (!existing) accepted.set(key, observation);
    if (["WAIT", "MATCHED_FOR_REVIEW", "REVIEW"].includes(decision)) priorStates.set(paymentKey, observation.event.status);
    return decision;
  }) };
  const dependencies = { clock: () => new Date(now), adapter, store };
  return { execute: (d = delivery(), config: unknown = connection) => intakeHostedSandboxWebhook(config, d, dependencies), dependencies, accepted, quarantined, setBinding: (b: typeof expected | null) => { binding = b; } };
}

describe("sandbox webhook authentication and intake", () => {
  it("does not invoke verification or persistence in live mode", async () => {
    const x = fixture(); expect(await x.execute(delivery(), { ...connection, mode: "LIVE" })).toEqual({ kind: "DISABLED" });
    expect(x.dependencies.adapter.verifyAndNormalize).not.toHaveBeenCalled(); expect(x.dependencies.store.recordVerified).not.toHaveBeenCalled();
  });
  it("authenticates exact bytes and matching merchant before storing normalized evidence", async () => {
    const x = fixture(); const d = delivery();
    expect(await x.execute(d)).toEqual({ kind: "RECORDED", decision: "MATCHED_FOR_REVIEW" });
    const obs = [...x.accepted.values()][0];
    expect(obs.rawBodySha256).toBe(createHash("sha256").update(d.rawBody).digest("hex"));
    expect(obs.event).toEqual(event); expect(obs.provider).toBe(connection.provider);
    expect(Object.keys(obs).sort()).toEqual(["event", "eventFingerprint", "provider", "providerAccountId", "rawBodySha256", "receivedAt", "signedAt"].sort());
    expect(JSON.stringify(obs)).not.toContain(d.signatureHeaders["x-fixture-signature"]);
    expect(JSON.stringify(obs)).not.toContain(secret);
  });
  it("rejects a body changed after signing and never persists unauthenticated content", async () => {
    const x = fixture(); const d = delivery();
    expect(await x.execute({ ...d, rawBody: Buffer.from(JSON.stringify({ ...event, amountCents: 1 })) })).toEqual({ kind: "UNAUTHENTICATED" });
    expect(x.dependencies.store.recordVerified).not.toHaveBeenCalled();
  });
  it.each(["2026-12-21T17:54:59.999Z", "2026-12-21T18:00:30.001Z"])("rejects stale or excessively future timestamps (%s)", async timestamp => {
    const x = fixture(); expect(await x.execute(delivery(event, timestamp))).toEqual({ kind: "UNAUTHENTICATED" }); expect(x.dependencies.store.recordVerified).not.toHaveBeenCalled();
  });
  it("rejects verified deliveries for a different provider merchant", async () => {
    const x = fixture(); expect(await x.execute(delivery({ ...event, providerAccountId: "other-merchant" }))).toEqual({ kind: "UNAUTHENTICATED" });
    vi.mocked(x.dependencies.adapter.verifyAndNormalize).mockResolvedValue({ provider: "other", providerAccountId: connection.providerAccountId, signedAt: now, event });
    expect(await x.execute()).toEqual({ kind: "UNAUTHENTICATED" }); expect(x.dependencies.store.recordVerified).not.toHaveBeenCalled();
  });
  it.each([{ amountCents: 0 }, { status: "SUCCESS" }, { requestId: "bad-id" }, { providerEventId: "  " }, { providerPaymentId: "bad\nidentifier" }, { browserVerified: true }, { cardNumber: "never" }])("rejects malformed normalized events %j", async patch => {
    const x = fixture(); expect(await x.execute(delivery({ ...event, ...patch }))).toEqual({ kind: "INVALID_EVENT" }); expect(x.dependencies.store.recordVerified).not.toHaveBeenCalled();
  });
  it("caps raw bytes and signature headers before verifier", async () => {
    const x = fixture(); const d = delivery();
    for (const bad of [{ ...d, rawBody: Buffer.alloc(MAX_SANDBOX_WEBHOOK_BYTES+1) }, { ...d, rawBody: Buffer.alloc(0) }, { ...d, signatureHeaders: {} }, { ...d, signatureHeaders: { ...d.signatureHeaders, "X-Fixture-Signature": "ambiguous" } }, { ...d, signatureHeaders: { ...d.signatureHeaders, "x-injected": "bad\u0000value" } }, { ...d, signatureHeaders: { ...d.signatureHeaders, "x-too-long": "a".repeat(4097) } }]) expect(await x.execute(bad as typeof d)).toEqual({ kind: "INVALID_DELIVERY" });
    expect(x.dependencies.adapter.verifyAndNormalize).not.toHaveBeenCalled();
  });
  it("passes an immutable header copy and isolated body and rejects adapter mutation", async () => {
    const x = fixture(); const d = delivery(); const copy = Buffer.from(d.rawBody);
    vi.mocked(x.dependencies.adapter.verifyAndNormalize).mockImplementation(async input => { expect(Object.isFrozen(input.signatureHeaders)).toBe(true); input.rawBody[0] = 0; return { provider: connection.provider, providerAccountId: connection.providerAccountId, signedAt: now, event }; });
    expect(await x.execute(d)).toEqual({ kind: "UNAUTHENTICATED" }); expect(d.rawBody).toEqual(copy); expect(x.dependencies.store.recordVerified).not.toHaveBeenCalled();
  });
  it("returns retry required if the verifier or durable store is unavailable", async () => {
    const x = fixture(); vi.mocked(x.dependencies.adapter.verifyAndNormalize).mockRejectedValueOnce(new Error("internal error"));
    expect(await x.execute()).toEqual({ kind: "RETRY_REQUIRED" }); expect(x.dependencies.store.recordVerified).not.toHaveBeenCalled();
    vi.mocked(x.dependencies.store.recordVerified).mockRejectedValueOnce(new Error("db unavailable"));
    expect(await x.execute()).toEqual({ kind: "RETRY_REQUIRED" });
  });
});

describe("verified settlement intake decisions", () => {
  it("deduplicates exact deliveries and quarantines a reused event ID with altered payload", async () => {
    const x = fixture(); await x.execute();
    expect(await x.execute()).toEqual({ kind: "RECORDED", decision: "DUPLICATE" });
    expect(await x.execute(delivery({ ...event, status: "FAILED" }))).toEqual({ kind: "RECORDED", decision: "EVENT_CONFLICT" });
    expect(x.accepted.size).toBe(1); expect(x.quarantined).toHaveLength(1);
    expect([...x.accepted.values()][0].event.status).toBe("SETTLED");
  });
  it("treats a changed raw delivery with the same normalized event as a conflict", async () => {
    const x = fixture(); await x.execute();
    const rawBody = Buffer.from(JSON.stringify(event, null, 2));
    const d = { rawBody, signatureHeaders: { "x-fixture-signature": sign(rawBody, now), "x-fixture-timestamp": now } };
    expect(await x.execute(d)).toEqual({ kind: "RECORDED", decision: "EVENT_CONFLICT" });
    expect(x.quarantined).toHaveLength(1);
  });
  it("makes concurrent exact deliveries one recorded observation plus duplicates in the atomic fake", async () => {
    const x = fixture();
    const results = await Promise.all([x.execute(), x.execute(), x.execute()]);
    expect(results).toEqual([{ kind:"RECORDED", decision:"MATCHED_FOR_REVIEW" }, { kind:"RECORDED", decision:"DUPLICATE" }, { kind:"RECORDED", decision:"DUPLICATE" }]);
    expect(x.accepted.size).toBe(1);
  });
  it("scopes event IDs independently to each provider merchant", async () => {
    const x = fixture(); await x.execute();
    const second = { ...connection, providerAccountId:"second-sandbox" };
    x.setBinding({ ...expected, providerAccountId:second.providerAccountId });
    expect(await x.execute(delivery({ ...event, providerAccountId:second.providerAccountId }), second)).toEqual({ kind:"RECORDED", decision:"MATCHED_FOR_REVIEW" });
    expect(x.accepted.size).toBe(2);
  });
  it.each([{ providerPaymentId: "other-payment" }, { amountCents: 1199 }, { currency: "CAD" }, { requestId: "123e4567-e89b-42d3-a456-426614174099" }])("quarantines a verified mismatched binding %j", async patch => {
    const x = fixture(); expect(await x.execute(delivery({ ...event, ...patch }))).toEqual({ kind: "RECORDED", decision: "BINDING_MISMATCH" });
  });
  it("quarantines unknown requests and never authorizes settlement posting", async () => {
    const x = fixture(); x.setBinding(null); expect(await x.execute()).toEqual({ kind: "RECORDED", decision: "UNBOUND" });
  });
  it("handles pending, settled, repeat status, and reversed, preserving out-of-order and conflict decisions", async () => {
    const x = fixture();
    for (const [i, status, decision] of [[1,"PENDING","WAIT"],[2,"SETTLED","MATCHED_FOR_REVIEW"],[3,"SETTLED","UNCHANGED"],[4,"PENDING","OUT_OF_ORDER"],[5,"FAILED","STATE_CONFLICT"],[6,"REVERSED","REVIEW"],[7,"SETTLED","OUT_OF_ORDER"]] as const) {
      expect(await x.execute(delivery({ ...event, providerEventId: `event-${i}`, status }))).toEqual({ kind: "RECORDED", decision });
    }
  });
  it("does not allow a late success to replace a failure", async () => {
    const x = fixture(); expect(await x.execute(delivery({ ...event, status: "FAILED" }))).toEqual({ kind: "RECORDED", decision: "REVIEW" });
    expect(await x.execute(delivery({ ...event, providerEventId: "event-2" }))).toEqual({ kind: "RECORDED", decision: "STATE_CONFLICT" });
  });
});
