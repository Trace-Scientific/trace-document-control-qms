import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { intakeHostedSandboxWebhookStream } from "./hosted-payment-webhook-stream";
import { MAX_SANDBOX_WEBHOOK_BYTES } from "./hosted-payment-webhook";

const now = "2026-12-21T18:00:00.000Z";
const connection = { mode: "SANDBOX", provider: "synthetic", providerAccountId: "merchant-sandbox", checkoutOrigins: ["https://checkout.example.invalid"], currencies: ["USD"], maxAmountCents: 2000, maxSessionSeconds: 600, maxWebhookAgeSeconds: 300 };
const rawHeaders = [["X-Fixture-Signature", "signature,value"], ["X-Fixture-Timestamp", now], ["Authorization", "not-forwarded"]] as const;
const raw = new Uint8Array([0, 1, 128, 255, 10]);
const event = { providerAccountId: "merchant-sandbox", providerPaymentId: "payment-1", providerEventId: "event-1", requestId: "123e4567-e89b-42d3-a456-426614174008", amountCents: 1200, currency: "USD", status: "SETTLED" };
async function* stream(...chunks: Uint8Array[]) { yield* chunks; }
function fixture() {
  const adapter = { verifyAndNormalize: vi.fn(async () => ({ provider: connection.provider, providerAccountId: connection.providerAccountId, signedAt: now, event })) };
  const store = { recordVerified: vi.fn(async () => "MATCHED_FOR_REVIEW" as const) };
  const dependencies = { requiredSignatureHeaders: ["x-fixture-signature", "x-fixture-timestamp"], clock: () => new Date(now), adapter, store };
  return { adapter, store, dependencies, run: (body: AsyncIterable<Uint8Array>, headers: readonly (readonly [string, string])[] = rawHeaders, config: unknown = connection) => intakeHostedSandboxWebhookStream(config, { body, rawHeaders: headers }, dependencies) };
}

describe("hosted sandbox raw webhook transport", () => {
  it("passes exact concatenated bytes and only required headers to verification", async () => {
    const x = fixture();
    expect(await x.run(stream(raw.subarray(0, 2), raw.subarray(2)))).toEqual({ kind: "RECORDED", decision: "MATCHED_FOR_REVIEW" });
    expect(x.adapter.verifyAndNormalize).toHaveBeenCalledWith(expect.objectContaining({ rawBody: raw, signatureHeaders: { "x-fixture-signature": "signature,value", "x-fixture-timestamp": now } }));
    expect(x.store.recordVerified).toHaveBeenCalledWith(expect.objectContaining({ rawBodySha256: createHash("sha256").update(raw).digest("hex") }));
  });
  it("copies chunks immediately even when the underlying buffer is reused", async () => {
    const x = fixture();
    async function* reuse() { const buffer = new Uint8Array([1]); yield buffer; buffer[0] = 2; yield buffer; buffer[0] = 3; }
    expect(await x.run(reuse())).toEqual({ kind: "RECORDED", decision: "MATCHED_FOR_REVIEW" });
    expect(x.adapter.verifyAndNormalize).toHaveBeenCalledWith(expect.objectContaining({ rawBody: new Uint8Array([1, 2]) }));
  });
  it("does not read the body or call the verifier when the configuration is disabled", async () => {
    const x = fixture(); const read = vi.fn();
    async function* unavailable() { read(); yield raw; }
    expect(await x.run(unavailable(), rawHeaders, { ...connection, mode: "LIVE" })).toEqual({ kind: "DISABLED" });
    expect(read).not.toHaveBeenCalled(); expect(x.adapter.verifyAndNormalize).not.toHaveBeenCalled(); expect(x.store.recordVerified).not.toHaveBeenCalled();
  });
  it.each([
    [["X-FIXTURE-SIGNATURE", "other"], ...rawHeaders],
    [rawHeaders[0]],
    [["X-Fixture-Signature", "bad\rvalue"], rawHeaders[1]],
    [["X-Fixture-Signature", "a".repeat(4097)], rawHeaders[1]],
  ] as const)("rejects ambiguous, missing or oversized signature headers before reading bytes", async (...args) => {
    // Vitest expands each row; each argument is one raw header pair.
    const x = fixture(); const read = vi.fn();
    async function* unavailable() { read(); yield raw; }
    expect(await x.run(unavailable(), args)).toEqual({ kind: "INVALID_DELIVERY" });
    expect(read).not.toHaveBeenCalled(); expect(x.adapter.verifyAndNormalize).not.toHaveBeenCalled();
  });
  it("rejects malformed trusted header configuration", async () => {
    const x = fixture(); x.dependencies.requiredSignatureHeaders.push("x-fixture-signature");
    expect(await x.run(stream(raw))).toEqual({ kind: "INVALID_DELIVERY" });
    expect(x.adapter.verifyAndNormalize).not.toHaveBeenCalled();
  });
  it("accepts the exact byte limit but closes the iterator immediately when overflow is observed", async () => {
    const x = fixture();
    expect(await x.run(stream(new Uint8Array(MAX_SANDBOX_WEBHOOK_BYTES)))).toEqual({ kind: "RECORDED", decision: "MATCHED_FOR_REVIEW" });
    x.adapter.verifyAndNormalize.mockClear(); x.store.recordVerified.mockClear();
    const drained = vi.fn(); const closed = vi.fn();
    async function* oversized() { try { yield new Uint8Array(MAX_SANDBOX_WEBHOOK_BYTES); yield new Uint8Array([1]); drained(); yield raw; } finally { closed(); } }
    expect(await x.run(oversized())).toEqual({ kind: "INVALID_DELIVERY" });
    expect(closed).toHaveBeenCalledOnce(); expect(drained).not.toHaveBeenCalled(); expect(x.adapter.verifyAndNormalize).not.toHaveBeenCalled(); expect(x.store.recordVerified).not.toHaveBeenCalled();
  });
  it("rejects an empty body, and retries interrupted reads without accepting partial evidence", async () => {
    const x = fixture();
    expect(await x.run(stream())).toEqual({ kind: "INVALID_DELIVERY" });
    async function* interrupted() { yield raw; throw new Error("connection lost"); }
    expect(await x.run(interrupted())).toEqual({ kind: "RETRY_REQUIRED" });
    expect(x.adapter.verifyAndNormalize).not.toHaveBeenCalled(); expect(x.store.recordVerified).not.toHaveBeenCalled();
  });
});
