import { describe, expect, it, vi } from "vitest";
import { createHostedSandboxCheckout, planHostedSandboxCheckout, type CheckoutReservation, type HostedCheckoutPlan, type HostedCheckoutStore, type HostedCheckoutInvoice, type HostedSandboxSession } from "./hosted-payment-checkout";
import { hostedSandboxConnection, checkoutAddressAllowed } from "./hosted-payment-connection";
import { paymentActivation } from "./payment-intent-input";
import { getPaymentProvider, PaymentProviderDisabled } from "./payment-provider";

const account = "123e4567-e89b-42d3-a456-426614174001";
const otherAccount = "123e4567-e89b-42d3-a456-426614174002";
const user = "123e4567-e89b-42d3-a456-426614174003";
const otherUser = "123e4567-e89b-42d3-a456-426614174004";
const invoiceId = "123e4567-e89b-42d3-a456-426614174005";
const key = "123e4567-e89b-42d3-a456-426614174006";
const secondKey = "123e4567-e89b-42d3-a456-426614174007";
const requestId = "123e4567-e89b-42d3-a456-426614174008";
const now = "2026-12-21T18:00:00.000Z";
const connection = { mode: "SANDBOX" as const, provider: "synthetic", providerAccountId: "merchant-sandbox", checkoutOrigins: ["https://checkout.example.invalid"], currencies: ["USD"], maxAmountCents: 2000, maxSessionSeconds: 600, maxWebhookAgeSeconds: 300 };
const invoice: HostedCheckoutInvoice = { id: invoiceId, customerAccountId: account, revision: "revision-1", status: "OPEN", remainingCents: "1200", currency: "USD" };
const scope = { customerAccountId: account, userId: user };
const command = { invoiceId, idempotencyKey: key };
const session: HostedSandboxSession = { requestId, provider: "synthetic", providerAccountId: "merchant-sandbox", providerSessionId: "session-1", providerPaymentId: "payment-1", amountCents: 1200, currency: "USD", checkoutUrl: "https://checkout.example.invalid/session/1", expiresAt: "2026-12-21T18:05:00.000Z" };

// A deliberately isolated fake of the atomic port. No network, database, or ledger calls.
function fixture() {
  let reserved: HostedCheckoutPlan | undefined;
  let saved: HostedSandboxSession | undefined;
  let current: HostedCheckoutInvoice = { ...invoice };
  const store: HostedCheckoutStore = {
    reserve: vi.fn(async (plan: HostedCheckoutPlan): Promise<CheckoutReservation> => {
      if (plan.customerAccountId !== current.customerAccountId || plan.invoiceId !== current.id || plan.revision !== current.revision || plan.amountCents !== Number(current.remainingCents) || plan.currency !== current.currency || !["OPEN", "PARTIAL", "OVERDUE"].includes(current.status)) return { kind: "STALE" };
      if (reserved) {
        if (plan.idempotencyKey === reserved.idempotencyKey && plan.fingerprint !== reserved.fingerprint) return { kind: "CONFLICT" };
        if (plan.idempotencyKey !== reserved.idempotencyKey) return { kind: "HELD" };
        return saved ? { kind: "REPLAY", requestId, session: saved, fingerprint: reserved.fingerprint } : { kind: "BUSY" };
      }
      reserved = plan;
      return { kind: "CLAIMED", claim: { requestId, claimToken: "claim-1" } };
    }),
    complete: vi.fn(async (plan, claim, response) => {
      if (claim.claimToken !== "claim-1" || reserved?.fingerprint !== plan.fingerprint) return "CONFLICT";
      if (current.revision !== plan.revision || Number(current.remainingCents) !== plan.amountCents || current.currency !== plan.currency || !["OPEN", "PARTIAL", "OVERDUE"].includes(current.status)) return "STALE";
      saved = response;
      return "SAVED";
    }),
  };
  const readInvoice = vi.fn(async (accountId: string, id: string) => accountId === current.customerAccountId && id === current.id ? current : null);
  const adapter = { createHostedCheckout: vi.fn(async (): Promise<unknown> => session) };
  const clock = vi.fn(() => new Date(now));
  const deps = { store, readInvoice, adapter, clock };
  return { deps, setInvoice(value: HostedCheckoutInvoice) { current = value; }, execute(input: unknown = command, actor = scope, config: unknown = connection) { return createHostedSandboxCheckout(input, actor, config, deps); } };
}

describe("sandbox connection policy", () => {
  it("does not activate the runtime payment provider or autopay", () => {
    expect(paymentActivation).toEqual({ onlinePaymentsAvailable: false, autopayAvailable: false });
    expect(() => getPaymentProvider()).toThrow(PaymentProviderDisabled);
  });
  it.each([
    { mode: "LIVE" }, { checkoutOrigins: ["http://checkout.example.invalid"] }, { checkoutOrigins: ["https://checkout.example.invalid/"] },
    { checkoutOrigins: ["https://user@checkout.example.invalid"] }, { currencies: ["usd"] }, { currencies: ["USD", "USD"] },
    { maxAmountCents: 0 }, { maxSessionSeconds: 86401 }, { maxWebhookAgeSeconds: 901 }, { secret: "not-accepted" },
  ])("rejects unsafe or unrecognized configuration %j", async patch => {
    const x = fixture();
    expect(hostedSandboxConnection.safeParse({ ...connection, ...patch }).success).toBe(false);
    expect(await x.execute(command, scope, { ...connection, ...patch })).toEqual({ kind: "DISABLED" });
    expect(x.deps.readInvoice).not.toHaveBeenCalled();
    expect(x.deps.adapter.createHostedCheckout).not.toHaveBeenCalled();
  });
  it.each(["http://checkout.example.invalid/x", "https://checkout.example.invalid.evil.invalid/x", "https://checkout.example.invalid@evil.invalid/x", "https://evil@checkout.example.invalid/x", "https://checkout.example.invalid:8443/x", "https://checkout.example.invalid/x#foo", "https:checkout.example.invalid", "https://checkout.example.invalid\\@evil.invalid", " https://checkout.example.invalid", "javascript:alert(1)"])("rejects unsafe redirect %s", address => {
    expect(checkoutAddressAllowed(connection, address)).toBe(false);
  });
});

describe("provider-neutral hosted checkout", () => {
  it("does not contact the provider or release a claim when the pre-dispatch fence holds",async()=>{
    const x=fixture();x.deps.store.beforeCreate=vi.fn(async()=>false);
    expect(await x.execute()).toEqual({kind:"HELD"});
    expect(x.deps.store.beforeCreate).toHaveBeenCalledOnce();
    expect(x.deps.adapter.createHostedCheckout).not.toHaveBeenCalled();
    expect(x.deps.store.complete).not.toHaveBeenCalled();
    expect(await x.execute({...command,idempotencyKey:secondKey})).toEqual({kind:"HELD"});
  });
  it("derives payment details and returns only the persisted handoff", async () => {
    const x = fixture();
    const result = await x.execute();
    expect(result).toEqual({ kind: "READY", requestId, checkoutUrl: session.checkoutUrl, expiresAt: session.expiresAt, replayed: false });
    expect(x.deps.readInvoice).toHaveBeenCalledWith(account, invoiceId);
    const plan = planHostedSandboxCheckout(connection, scope, invoice, key)!;
    expect(x.deps.adapter.createHostedCheckout).toHaveBeenCalledWith({ provider: connection.provider, providerAccountId: connection.providerAccountId, requestId, amountCents: 1200, currency: "USD", providerIdempotencyKey: plan.providerIdempotencyKey });
    expect(x.deps.store.complete).toHaveBeenCalledOnce();
    expect(JSON.stringify(result)).not.toContain("payment-1");
    expect(JSON.stringify(result)).not.toContain("claim-1");
  });
  it("accepts only invoice and key from the customer", async () => {
    const x = fixture();
    for (const extra of [{ amountCents: 1 }, { currency: "USD" }, { customerAccountId: account }, { checkoutUrl: "https://evil.invalid" }, { cardNumber: "never" }]) expect(await x.execute({ ...command, ...extra })).toEqual({ kind: "INVALID_INPUT" });
    expect(x.deps.readInvoice).not.toHaveBeenCalled();
  });
  it.each([{ customerAccountId: otherAccount }, { status: "VOIDED" }, { status: "PAID" }, { remainingCents: "0" }, { remainingCents: "2001" }, { remainingCents: "2147483648" }, { remainingCents: "01" }, { remainingCents: "12.5" }, { currency: "EUR" }] as Partial<HostedCheckoutInvoice>[])("rejects non-payable or mismatched invoice %j", async patch => {
    const x = fixture(); x.setInvoice({ ...invoice, ...patch });
    expect(await x.execute()).toEqual({ kind: "NOT_PAYABLE" });
    expect(x.deps.store.reserve).not.toHaveBeenCalled();
    expect(x.deps.adapter.createHostedCheckout).not.toHaveBeenCalled();
  });
  it("never trusts an invoice reader that returns an unrelated record", async () => {
    const x = fixture(); x.deps.readInvoice.mockResolvedValue({ ...invoice, id: otherAccount });
    expect(await x.execute()).toEqual({ kind: "NOT_PAYABLE" });
  });
  it("replays exact requests without a second provider call", async () => {
    const x = fixture(); await x.execute();
    expect(await x.execute()).toMatchObject({ kind: "READY", replayed: true });
    expect(x.deps.adapter.createHostedCheckout).toHaveBeenCalledOnce();
  });
  it("binds the request fingerprint to actor, invoice revision and amount, but keeps the provider key stable", async () => {
    const a = planHostedSandboxCheckout(connection, scope, invoice, key)!;
    const b = planHostedSandboxCheckout(connection, { ...scope, userId: otherUser }, { ...invoice, revision: "revision-2", remainingCents: "1100" }, key)!;
    expect(a.fingerprint).not.toBe(b.fingerprint);
    expect(a.providerIdempotencyKey).toBe(b.providerIdempotencyKey);
    const other = planHostedSandboxCheckout(connection, { ...scope, customerAccountId: otherAccount }, { ...invoice, customerAccountId: otherAccount }, key)!;
    expect(a.providerIdempotencyKey).not.toBe(other.providerIdempotencyKey);
    const x = fixture(); await x.execute();
    expect(await x.execute(command, { ...scope, userId: otherUser })).toEqual({ kind: "CONFLICT" });
    x.setInvoice({ ...invoice, remainingCents: "1100", revision: "revision-2" });
    expect(await x.execute()).toEqual({ kind: "CONFLICT" });
    expect(x.deps.adapter.createHostedCheckout).toHaveBeenCalledOnce();
  });
  it("holds an invoice against different simultaneous keys and exact in-flight retries", async () => {
    const x = fixture(); let resolve!: (value: unknown) => void;
    x.deps.adapter.createHostedCheckout.mockImplementation(() => new Promise(r => { resolve = r; }));
    const first = x.execute(); await vi.waitFor(() => expect(x.deps.adapter.createHostedCheckout).toHaveBeenCalledOnce());
    expect(await x.execute()).toEqual({ kind: "BUSY" });
    expect(await x.execute({ ...command, idempotencyKey: secondKey })).toEqual({ kind: "HELD" });
    resolve(session); expect(await first).toMatchObject({ kind: "READY" });
  });
  it.each([{ provider: "another" }, { providerAccountId: "other" }, { requestId: otherAccount }, { amountCents: 1199 }, { currency: "CAD" }, { checkoutUrl: "https://evil.invalid" }, { expiresAt: now }, { expiresAt: "2026-12-21T18:11:00.000Z" }, { expiresAt: "2026-12-21T18:05:00Z" }, { providerPaymentId: "" }, { unexpected: "sensitive" }])("quarantines invalid provider responses %j", async patch => {
    const x = fixture(); x.deps.adapter.createHostedCheckout.mockResolvedValue({ ...session, ...patch });
    expect(await x.execute()).toEqual({ kind: "REVIEW_REQUIRED" });
    expect(x.deps.store.complete).not.toHaveBeenCalled();
    expect(await x.execute()).toEqual({ kind: "BUSY" });
  });
  it("stops before contacting the provider if the atomic reservation detects stale ledger state", async () => {
    const x = fixture(); vi.mocked(x.deps.store.reserve).mockResolvedValue({ kind: "STALE" });
    expect(await x.execute()).toEqual({ kind: "STALE" });
    expect(x.deps.adapter.createHostedCheckout).not.toHaveBeenCalled();
  });
  it("rejects a replay whose stored fingerprint does not match the current request", async () => {
    const x = fixture(); vi.mocked(x.deps.store.reserve).mockResolvedValue({ kind: "REPLAY", requestId, session, fingerprint: "different" });
    expect(await x.execute()).toEqual({ kind: "CONFLICT" });
    expect(x.deps.adapter.createHostedCheckout).not.toHaveBeenCalled();
  });
  it("does not expose a session that expires during durable completion", async () => {
    const x = fixture(); vi.mocked(x.deps.store.complete).mockImplementation(async () => {
      x.deps.clock.mockReturnValue(new Date(session.expiresAt)); return "SAVED";
    });
    expect(await x.execute()).toEqual({ kind: "REVIEW_REQUIRED" });
  });
  it("does not expose a checkout when the ledger changes during provider call", async () => {
    const x = fixture(); x.deps.adapter.createHostedCheckout.mockImplementation(async () => { x.setInvoice({ ...invoice, revision: "revision-2", remainingCents: "1000" }); return session; });
    expect(await x.execute()).toEqual({ kind: "STALE" });
    expect(await x.execute()).toEqual({ kind: "CONFLICT" });
  });
  it("does not expose an expired replay or silently create a second session", async () => {
    const x = fixture(); await x.execute(); x.deps.clock.mockReturnValue(new Date(session.expiresAt));
    expect(await x.execute()).toEqual({ kind: "REVIEW_REQUIRED" });
    expect(x.deps.adapter.createHostedCheckout).toHaveBeenCalledOnce();
  });
  it("keeps an ambiguous provider error reserved and never leaks exception details", async () => {
    const x = fixture(); x.deps.adapter.createHostedCheckout.mockRejectedValue(new Error("provider secret"));
    expect(await x.execute()).toEqual({ kind: "REVIEW_REQUIRED" });
    expect(await x.execute()).toEqual({ kind: "BUSY" });
    expect(x.deps.store.complete).not.toHaveBeenCalled();
  });
  it("does not return a URL if durable completion failed", async () => {
    const x = fixture(); vi.mocked(x.deps.store.complete).mockRejectedValue(new Error("persistence unavailable"));
    expect(await x.execute()).toEqual({ kind: "REVIEW_REQUIRED" });
    expect(await x.execute()).toEqual({ kind: "BUSY" });
  });
});
