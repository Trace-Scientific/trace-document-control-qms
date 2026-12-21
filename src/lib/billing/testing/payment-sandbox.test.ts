import { describe, expect, it } from "vitest";
import { paymentActivation } from "../payment-intent-input";
import { getPaymentProvider, PaymentProviderDisabled } from "../payment-provider";
import { createPaymentSandbox } from "./payment-sandbox";

const invoiceA = "b11d8713-5f75-4d98-a510-01b0d0547974";
const invoiceB = "b11d8713-5f75-4d98-a510-01b0d0547975";
const draftInvoice = "b11d8713-5f75-4d98-a510-01b0d0547976";
const settledInvoice = "b11d8713-5f75-4d98-a510-01b0d0547977";
const firstKey = "32009dc3-8cab-47c0-b198-0842939772b9";
const secondKey = "32009dc3-8cab-47c0-b198-0842939772b8";
const policy = "synthetic-consent-v1";
const firstTime = "2026-12-19T18:00:00.000Z";

function fixtures() {
  let time = new Date(firstTime);
  const sandbox = createPaymentSandbox({
    now: () => time,
    consentVersion: policy,
    actors: [
      { id: "payer-a", customerAccountId: "customer-a", canManagePayments: true, canReadBilling: true },
      { id: "peer-a", customerAccountId: "customer-a", canManagePayments: true, canReadBilling: true },
      { id: "payer-b", customerAccountId: "customer-b", canManagePayments: true, canReadBilling: true },
      { id: "payment-only", customerAccountId: "customer-a", canManagePayments: true, canReadBilling: false },
      { id: "viewer", customerAccountId: "customer-a", canManagePayments: false, canReadBilling: true },
    ],
    invoices: [
      { id: invoiceA, customerAccountId: "customer-a", status: "ISSUED", remainingCents: 14520, currency: "USD" },
      { id: invoiceB, customerAccountId: "customer-b", status: "ISSUED", remainingCents: 3105, currency: "CAD" },
      { id: draftInvoice, customerAccountId: "customer-a", status: "DRAFT", remainingCents: 1000, currency: "USD" },
      { id: settledInvoice, customerAccountId: "customer-a", status: "ISSUED", remainingCents: 0, currency: "USD" },
    ],
  });
  return {
    sandbox, a: sandbox.forActor("payer-a"), b: sandbox.forActor("payer-b"),
    moveTimeTo: (value: string) => { time = new Date(value); },
  };
}

describe("synthetic hosted checkout", () => {
  it("rehearses session creation, pending and settled outcomes using the fixture ledger balance", () => {
    const { a, moveTimeTo } = fixtures();
    const session = a.openCheckout({ invoiceId: invoiceA, idempotencyKey: firstKey });
    expect(new URL(session.checkoutUrl).hostname).toBe("checkout.trace-qms.invalid");
    expect(session).toMatchObject({ expiresAt: "2026-12-19T18:30:00.000Z", replayed: false });
    const pending = { sessionId: session.providerSessionId, status: "PENDING" };
    expect(a.simulateCheckoutOutcome(pending)).toMatchObject({ review: "WAIT", replayed: false });
    expect(a.simulateCheckoutOutcome(pending)).toMatchObject({ review: "WAIT", replayed: true });
    moveTimeTo("2026-12-19T19:45:00Z");
    const settled = { ...pending, status: "SETTLED" };
    expect(a.simulateCheckoutOutcome(settled)).toEqual({
      status: "SETTLED", review: "MATCHED_FOR_REVIEW", replayed: false, amountCents: 14520, currency: "USD",
    });
    expect(a.simulateCheckoutOutcome(settled)).toMatchObject({ replayed: true });
    expect(() => a.simulateCheckoutOutcome(pending)).toThrow("terminal outcome");
  });

  it("reuses one session for an exact retried request and binds the key to its account, actor and invoice", async () => {
    const { a, b, sandbox } = fixtures();
    const command = { invoiceId: invoiceA, idempotencyKey: firstKey };
    const [first, retry] = await Promise.all([
      Promise.resolve().then(() => a.openCheckout(command)),
      Promise.resolve().then(() => a.openCheckout(command)),
    ]);
    expect(retry).toEqual({ ...first, replayed: true });
    expect(a.openCheckout({ invoiceId: invoiceA.toUpperCase(), idempotencyKey: firstKey.toUpperCase() })).toEqual(retry);
    expect(() => a.openCheckout({ ...command, invoiceId: draftInvoice })).toThrow("different request");
    expect(() => sandbox.forActor("peer-a").openCheckout(command)).toThrow("different request");
    expect(b.openCheckout({ ...command, invoiceId: invoiceB }).providerSessionId).not.toBe(first.providerSessionId);
    expect(() => b.simulateCheckoutOutcome({ sessionId: first.providerSessionId, status: "SETTLED" })).toThrow("session unavailable");
  });

  it("reports failed and expired synthetic checkouts", () => {
    const { a, moveTimeTo } = fixtures();
    const failed = a.openCheckout({ invoiceId: invoiceA, idempotencyKey: firstKey });
    expect(a.simulateCheckoutOutcome({ sessionId: failed.providerSessionId, status: "FAILED" })).toMatchObject({ review: "REVIEW" });
    expect(() => a.simulateCheckoutOutcome({ sessionId: failed.providerSessionId, status: "SETTLED" })).toThrow("terminal outcome");
    const unused = a.openCheckout({ invoiceId: invoiceA, idempotencyKey: secondKey });
    moveTimeTo("2026-12-19T18:30:00Z");
    expect(() => a.simulateCheckoutOutcome({ sessionId: unused.providerSessionId, status: "SETTLED" })).toThrow("session expired");
  });

  it("rejects unscoped invoices, unpaid balance overrides and unauthorized actors", () => {
    const { a, sandbox } = fixtures();
    expect(() => a.openCheckout({ invoiceId: invoiceB, idempotencyKey: firstKey })).toThrow("Invoice unavailable");
    expect(() => a.openCheckout({ invoiceId: draftInvoice, idempotencyKey: firstKey })).toThrow("Invoice unavailable");
    expect(() => a.openCheckout({ invoiceId: settledInvoice, idempotencyKey: firstKey })).toThrow("No supported invoice balance");
    expect(() => a.openCheckout({ invoiceId: invoiceA, idempotencyKey: firstKey, amountCents: 1 })).toThrow();
    expect(() => sandbox.forActor("payment-only").openCheckout({ invoiceId: invoiceA, idempotencyKey: firstKey })).toThrow("Billing read required");
    expect(() => sandbox.forActor("viewer")).toThrow("Payment management required");
  });
});

describe("synthetic automatic payment consent", () => {
  it("records explicit acceptance and revocation as append-only evidence without enabling autopay", () => {
    const { a, b } = fixtures();
    const command = { expectedVersion: 0, consentVersion: policy, accepted: true, idempotencyKey: firstKey };
    const accepted = a.acceptAutopayConsent(command);
    expect(accepted).toMatchObject({
      actorId: "payer-a", customerAccountId: "customer-a", action: "ACCEPTED", consentVersion: policy,
      version: 1, recordedAt: firstTime, replayed: false,
    });
    expect(a.acceptAutopayConsent(command)).toEqual({ ...accepted, replayed: true });
    const revoke = { expectedVersion: 1, idempotencyKey: secondKey };
    expect(a.revokeAutopayConsent(revoke)).toMatchObject({ action: "REVOKED", version: 2, consentVersion: policy });
    expect(a.revokeAutopayConsent(revoke)).toMatchObject({ replayed: true });
    expect(a.readConsent()).toMatchObject({ autopayEnabled: false, version: 2, history: [
      { action: "ACCEPTED", version: 1 }, { action: "REVOKED", version: 2 },
    ] });
    expect(b.readConsent()).toEqual({ autopayEnabled: false, version: 0, history: [] });
    a.readConsent().history[0].action = "REVOKED";
    expect(a.readConsent().history[0].action).toBe("ACCEPTED");
    expect(a.acceptAutopayConsent({
      ...command, expectedVersion: 2, idempotencyKey: "32009dc3-8cab-47c0-b198-0842939772b7",
    })).toMatchObject({ action: "ACCEPTED", version: 3, replayed: false });
    expect(a.acceptAutopayConsent(command)).toEqual({ ...accepted, replayed: true });
    expect(a.readConsent().version).toBe(3);
  });

  it("rejects unchecked, stale, conflicting or repeated consent", () => {
    const { a, sandbox } = fixtures();
    const command = { expectedVersion: 0, consentVersion: policy, accepted: true, idempotencyKey: firstKey };
    expect(() => a.acceptAutopayConsent({ ...command, accepted: false })).toThrow();
    expect(() => a.acceptAutopayConsent({ ...command, consentVersion: "old-terms" })).toThrow("current consent terms");
    expect(() => a.revokeAutopayConsent({ expectedVersion: 0, idempotencyKey: secondKey })).toThrow("No active consent");
    a.acceptAutopayConsent(command);
    expect(() => a.acceptAutopayConsent({ ...command, idempotencyKey: secondKey })).toThrow("version changed");
    expect(() => a.acceptAutopayConsent({ ...command, idempotencyKey: secondKey, expectedVersion: 1 })).toThrow("already recorded");
    expect(() => sandbox.forActor("peer-a").acceptAutopayConsent(command)).toThrow("different request");
    expect(() => a.revokeAutopayConsent({ expectedVersion: 1, idempotencyKey: firstKey })).toThrow("different request");
  });

  it("leaves the live provider and payment activation flags disabled after rehearsal", () => {
    const { a } = fixtures();
    a.acceptAutopayConsent({ expectedVersion: 0, consentVersion: policy, accepted: true, idempotencyKey: firstKey });
    expect(a.readConsent().autopayEnabled).toBe(false);
    expect(paymentActivation).toEqual({ onlinePaymentsAvailable: false, autopayAvailable: false });
    expect(() => getPaymentProvider()).toThrow(PaymentProviderDisabled);
  });
});
