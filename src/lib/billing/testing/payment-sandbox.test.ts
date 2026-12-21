import { describe, expect, it } from "vitest";
import { paymentActivation } from "../payment-intent-input";
import { getPaymentProvider, PaymentProviderDisabled } from "../payment-provider";
import { createPaymentSandbox } from "./payment-sandbox";

const invoiceA = "b11d8713-5f75-4d98-a510-01b0d0547974";
const invoiceB = "b11d8713-5f75-4d98-a510-01b0d0547975";
const invoiceCadA = "b11d8713-5f75-4d98-a510-01b0d0547978";
const draftInvoice = "b11d8713-5f75-4d98-a510-01b0d0547976";
const settledInvoice = "b11d8713-5f75-4d98-a510-01b0d0547977";
const firstKey = "32009dc3-8cab-47c0-b198-0842939772b9";
const thirdKey = "32009dc3-8cab-47c0-b198-0842939772b7";
const secondKey = "32009dc3-8cab-47c0-b198-0842939772b8";
const policy = "synthetic-consent-v1";
const firstTime = "2026-12-19T18:00:00.000Z";

function fixtures() {
  let time = new Date(firstTime);
  const sandbox = createPaymentSandbox({
    now: () => time,
    consentVersion: policy,
    autopayLimits: { "customer-a": { currency: "USD", maxAmountCents: 15000 } },
    disputeEvidence: [
      { id: "invoice-record", invoiceId: invoiceA, kind: "INVOICE_RECORD" },
      { id: "payment-record", invoiceId: invoiceA, kind: "PAYMENT_RECORD", requestId: firstKey },
      { id: "different-payment", invoiceId: invoiceA, kind: "PAYMENT_RECORD", requestId: secondKey },
      { id: "service-record", invoiceId: invoiceA, kind: "SERVICE_RECORD" },
      { id: "other-invoice", invoiceId: invoiceB, kind: "INVOICE_RECORD" },
    ],
    actors: [
      { id: "payer-a", customerAccountId: "customer-a", canManagePayments: true, canReadBilling: true, canReviewPayments: true },
      { id: "reviewer-a", customerAccountId: "customer-a", canManagePayments: false, canReadBilling: true, canReviewPayments: true },
      { id: "peer-reviewer-a", customerAccountId: "customer-a", canManagePayments: false, canReadBilling: true, canReviewPayments: true },
      { id: "reviewer-b", customerAccountId: "customer-b", canManagePayments: false, canReadBilling: true, canReviewPayments: true },
      { id: "peer-a", customerAccountId: "customer-a", canManagePayments: true, canReadBilling: true },
      { id: "payer-b", customerAccountId: "customer-b", canManagePayments: true, canReadBilling: true },
      { id: "payment-only", customerAccountId: "customer-a", canManagePayments: true, canReadBilling: false },
      { id: "viewer", customerAccountId: "customer-a", canManagePayments: false, canReadBilling: true },
    ],
    invoices: [
      { id: invoiceA, customerAccountId: "customer-a", status: "ISSUED", remainingCents: 14520, currency: "USD" },
      { id: invoiceB, customerAccountId: "customer-b", status: "ISSUED", remainingCents: 3105, currency: "CAD" },
      { id: invoiceCadA, customerAccountId: "customer-a", status: "ISSUED", remainingCents: 2500, currency: "CAD" },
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
    expect(a.simulateCheckoutOutcome(pending)).toMatchObject({ review: "WAIT", replayed: true });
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
    const unused = a.openCheckout({ invoiceId: invoiceA, idempotencyKey: secondKey });
    moveTimeTo("2026-12-19T18:30:00Z");
    expect(() => a.simulateCheckoutOutcome({ sessionId: unused.providerSessionId, status: "SETTLED" })).toThrow("session expired");
    expect(() => a.openCheckout({ invoiceId: invoiceA, idempotencyKey: secondKey })).toThrow("can no longer be opened");
    expect(a.openCheckout({ invoiceId: invoiceA, idempotencyKey: thirdKey }).providerSessionId).not.toBe(unused.providerSessionId);
  });

  it("blocks parallel checkouts and keeps a pending invoice reserved after checkout expiry", () => {
    const { a, sandbox, moveTimeTo } = fixtures();
    const checkout = a.openCheckout({ invoiceId: invoiceA, idempotencyKey: firstKey });
    const peer = sandbox.forActor("peer-a");
    const retry = { invoiceId: invoiceA, idempotencyKey: secondKey };
    expect(() => peer.openCheckout(retry)).toThrow("already has a payment");
    a.simulateCheckoutOutcome({ sessionId: checkout.providerSessionId, status: "PENDING" });
    moveTimeTo("2026-12-19T19:00:00Z");
    expect(() => peer.openCheckout(retry)).toThrow("already has a payment");
    a.simulateCheckoutOutcome({ sessionId: checkout.providerSessionId, status: "FAILED" });
    expect(peer.openCheckout(retry).providerSessionId).not.toBe(checkout.providerSessionId);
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

describe("synthetic payment event review", () => {
  function checkout() {
    const { a, sandbox, moveTimeTo } = fixtures();
    const session = a.openCheckout({ invoiceId: invoiceA, idempotencyKey: firstKey });
    return {
      a, sandbox, moveTimeTo,
      event: {
        providerAccountId: "synthetic:customer-a",
        providerPaymentId: session.providerSessionId,
        providerEventId: "delivery-1",
        requestId: firstKey,
        amountCents: 14520,
        currency: "USD",
        status: "SETTLED",
      },
    };
  }

  it("matches provider events once and quarantines conflicting use of an event ID", () => {
    const { sandbox, event } = checkout();
    expect(sandbox.receiveSettlement(event)).toEqual({ disposition: "MATCHED_FOR_REVIEW", replayed: false });
    expect(sandbox.receiveSettlement(event)).toEqual({ disposition: "MATCHED_FOR_REVIEW", replayed: true });
    expect(sandbox.receiveSettlement({ ...event, amountCents: 1 })).toEqual({
      disposition: "QUARANTINED", reason: "EVENT_ID_CONFLICT", replayed: false,
    });
    expect(sandbox.receiveSettlement({ ...event, providerEventId: "delivery-2" })).toEqual({
      disposition: "UNCHANGED", replayed: false,
    });
  });

  it("quarantines malformed, unbound and mismatched payloads before they affect the payment", () => {
    const { sandbox, event } = checkout();
    expect(sandbox.receiveSettlement({ ...event, status: "PAID" })).toMatchObject({ reason: "MALFORMED_EVENT" });
    expect(sandbox.receiveSettlement({ ...event, providerPaymentId: "unknown" })).toMatchObject({ reason: "UNKNOWN_PAYMENT" });
    const mismatch = { ...event, providerAccountId: "synthetic:customer-b", amountCents: 14521, currency: "CAD" };
    const result = sandbox.receiveSettlement(mismatch);
    expect(result).toEqual({
      disposition: "QUARANTINED", reason: "PAYMENT_MISMATCH",
      fields: ["providerAccountId", "amountCents", "currency"], replayed: false,
    });
    if ("fields" in result) result.fields.pop();
    expect(sandbox.receiveSettlement(mismatch)).toMatchObject({
      fields: ["providerAccountId", "amountCents", "currency"], replayed: true,
    });
    expect(sandbox.receiveSettlement({ ...event, providerEventId: "delivery-2" })).toMatchObject({
      disposition: "MATCHED_FOR_REVIEW",
    });
  });

  it("invalidates the old invoice snapshot even if later adjustments restore its original balance", () => {
    const { a, sandbox, event } = checkout();
    sandbox.updateInvoice(invoiceA, { remainingCents: 12000 });
    sandbox.updateInvoice(invoiceA, { remainingCents: 14520 });
    expect(() => a.openCheckout({ invoiceId: invoiceA, idempotencyKey: firstKey })).toThrow("Refresh the invoice");
    expect(() => a.simulateCheckoutOutcome({ sessionId: event.providerPaymentId, status: "SETTLED" })).toThrow("Refresh the invoice");
    expect(sandbox.receiveSettlement(event)).toEqual({
      disposition: "REVIEW", reason: "INVOICE_CHANGED", replayed: false,
    });
    expect(() => a.openCheckout({ invoiceId: invoiceA, idempotencyKey: secondKey })).toThrow("requires review");
  });

  it("uses the current balance for a fresh checkout and holds a late settlement from the expired session", () => {
    const { a, sandbox, event, moveTimeTo } = checkout();
    moveTimeTo("2026-12-19T19:00:00Z");
    sandbox.updateInvoice(invoiceA, { remainingCents: 12000 });
    const next = a.openCheckout({ invoiceId: invoiceA, idempotencyKey: secondKey });
    expect(a.simulateCheckoutOutcome({ sessionId: next.providerSessionId, status: "PENDING" })).toMatchObject({
      amountCents: 12000, review: "WAIT",
    });
    expect(sandbox.receiveSettlement(event)).toMatchObject({ disposition: "REVIEW", reason: "INVOICE_CHANGED" });
    expect(sandbox.receiveSettlement({
      ...event, providerPaymentId: next.providerSessionId, providerEventId: "delivery-2",
      requestId: secondKey, amountCents: 12000,
    })).toMatchObject({ disposition: "REVIEW", reason: "INVOICE_PAYMENT_IN_REVIEW" });
  });

  it("holds a late payment from a superseded checkout and blocks further handoffs", () => {
    const { a, sandbox, event, moveTimeTo } = checkout();
    moveTimeTo("2026-12-19T19:00:00Z");
    const next = a.openCheckout({ invoiceId: invoiceA, idempotencyKey: secondKey });
    expect(sandbox.receiveSettlement(event)).toMatchObject({ disposition: "REVIEW", reason: "CHECKOUT_SUPERSEDED" });
    expect(() => a.simulateCheckoutOutcome({ sessionId: next.providerSessionId, status: "SETTLED" })).toThrow("Refresh the invoice");
    expect(() => a.openCheckout({ invoiceId: invoiceA, idempotencyKey: thirdKey })).toThrow("requires review");
  });

  it("quarantines settlement after a reported failure and holds the invoice", () => {
    const { a, sandbox, event } = checkout();
    sandbox.receiveSettlement({ ...event, status: "FAILED" });
    expect(sandbox.receiveSettlement({ ...event, providerEventId: "delivery-2" })).toMatchObject({
      disposition: "QUARANTINED", reason: "STATUS_CONFLICT",
    });
    expect(() => a.openCheckout({ invoiceId: invoiceA, idempotencyKey: secondKey })).toThrow("requires review");
  });

  it("holds a reversal received before settlement for manual review and discards later stale statuses", () => {
    const { sandbox, event } = checkout();
    expect(sandbox.receiveSettlement({ ...event, status: "REVERSED" })).toMatchObject({ disposition: "REVIEW" });
    expect(sandbox.receiveSettlement({ ...event, providerEventId: "delivery-2" })).toMatchObject({
      disposition: "OUT_OF_ORDER",
    });
    expect(sandbox.receiveSettlement({ ...event, providerEventId: "delivery-3", status: "PENDING" })).toMatchObject({
      disposition: "OUT_OF_ORDER",
    });
  });

  it("reviews reversals after settlement and preserves historical retry decisions", () => {
    const { sandbox, event } = checkout();
    sandbox.receiveSettlement(event);
    expect(sandbox.receiveSettlement({ ...event, providerEventId: "delivery-2", status: "REVERSED" })).toMatchObject({
      disposition: "REVIEW",
    });
    expect(sandbox.receiveSettlement(event)).toMatchObject({ disposition: "MATCHED_FOR_REVIEW", replayed: true });
    expect(sandbox.receiveSettlement({ ...event, providerEventId: "delivery-3" })).toMatchObject({
      disposition: "OUT_OF_ORDER",
    });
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

describe("synthetic autopay mandate", () => {
  const consent = { expectedVersion: 0, consentVersion: policy, accepted: true, idempotencyKey: firstKey };
  const mandate = {
    customerAccountId: "customer-a",
    providerAccountId: "synthetic:customer-a",
    providerMandateId: "mandate-a",
    acceptanceVersion: 1,
    status: "ACTIVE",
  };

  it("requires explicit consent and binds the mandate to its account and acceptance version", () => {
    const { a, b, sandbox } = fixtures();
    expect(sandbox.receiveMandate(mandate).disposition).toBe("CONSENT_REQUIRED");
    a.acceptAutopayConsent(consent);
    expect(a.readAutopayMandate()).toEqual({ status: "AWAITING_MANDATE", acceptanceVersion: 1 });
    expect(sandbox.receiveMandate({ ...mandate, customerAccountId: "customer-b" }).disposition).toBe("ACCOUNT_MISMATCH");
    expect(sandbox.receiveMandate({ ...mandate, acceptanceVersion: 2 }).disposition).toBe("CONSENT_REQUIRED");
    expect(sandbox.receiveMandate({ ...mandate, paymentDetails: "unexpected" }).disposition).toBe("MALFORMED_EVENT");
    expect(sandbox.receiveMandate(mandate).disposition).toBe("ACTIVE");
    expect(sandbox.receiveMandate(mandate).disposition).toBe("UNCHANGED");
    expect(sandbox.receiveMandate({ ...mandate, providerMandateId: "other" }).disposition).toBe("MANDATE_CONFLICT");
    expect(a.readAutopayMandate()).toEqual({ status: "ACTIVE", acceptanceVersion: 1 });
    expect(b.readAutopayMandate().status).toBe("CONSENT_REQUIRED");
    expect(a.readConsent().autopayEnabled).toBe(false);
  });

  it("requires a fresh mandate after customer revocation and reacceptance", () => {
    const { a, sandbox } = fixtures();
    a.acceptAutopayConsent(consent);
    sandbox.receiveMandate(mandate);
    a.revokeAutopayConsent({ expectedVersion: 1, idempotencyKey: secondKey });
    expect(a.readAutopayMandate().status).toBe("CONSENT_REQUIRED");
    expect(sandbox.receiveMandate({ ...mandate, status: "REVOKED" }).disposition).toBe("REVOKED");
    a.acceptAutopayConsent({ ...consent, expectedVersion: 2, idempotencyKey: thirdKey });
    expect(a.readAutopayMandate()).toEqual({ status: "AWAITING_MANDATE", acceptanceVersion: 3 });
    expect(sandbox.receiveMandate({ ...mandate, acceptanceVersion: 3 }).disposition).toBe("MANDATE_CONFLICT");
    expect(sandbox.receiveMandate({ ...mandate, providerMandateId: "new-mandate", acceptanceVersion: 3 }).disposition).toBe("ACTIVE");
  });

  it("keeps a provider revocation in effect when the activation arrives late", () => {
    const { a, sandbox } = fixtures();
    a.acceptAutopayConsent(consent);
    const revocation = { ...mandate, status: "REVOKED" };
    expect(sandbox.receiveMandate(revocation).disposition).toBe("REVOKED");
    expect(sandbox.receiveMandate(revocation).disposition).toBe("UNCHANGED");
    expect(sandbox.receiveMandate(mandate).disposition).toBe("MANDATE_REVOKED");
    expect(a.readAutopayMandate()).toEqual({ status: "REVOKED", acceptanceVersion: 1 });
    expect(a.readConsent().history).toMatchObject([{ action: "ACCEPTED", version: 1 }]);
  });
});

describe("scheduled autopay rehearsal", () => {
  const dueInvoice = { customerAccountId: "customer-a", invoiceId: invoiceA };
  const firstConsent = { expectedVersion: 0, consentVersion: policy, accepted: true, idempotencyKey: firstKey };
  const activeMandate = {
    customerAccountId: "customer-a", providerAccountId: "synthetic:customer-a",
    providerMandateId: "scheduled-mandate", acceptanceVersion: 1, status: "ACTIVE",
  };

  function enabledFixtures() {
    const fixture = fixtures();
    fixture.sandbox.updateInvoice(invoiceA, { dueDate: "2026-12-20" });
    fixture.a.acceptAutopayConsent(firstConsent);
    fixture.sandbox.receiveMandate(activeMandate);
    return fixture;
  }

  it("checks the UTC due date, snapshots the current invoice balance and records only one attempt", async () => {
    const { sandbox, moveTimeTo } = enabledFixtures();
    moveTimeTo("2026-12-19T23:59:59.999Z");
    expect(sandbox.runScheduledAutopay(dueInvoice).disposition).toBe("NOT_DUE");
    sandbox.updateInvoice(invoiceA, { remainingCents: 12000 });
    moveTimeTo("2026-12-20T00:00:00.000Z");
    const [first, retry] = await Promise.all([
      Promise.resolve().then(() => sandbox.runScheduledAutopay(dueInvoice)),
      Promise.resolve().then(() => sandbox.runScheduledAutopay({ ...dueInvoice, invoiceId: invoiceA.toUpperCase() })),
    ]);
    expect(first).toMatchObject({
      disposition: "ATTEMPT_RECORDED", acceptanceVersion: 1, providerMandateId: "scheduled-mandate",
      expected: { providerAccountId: "synthetic:customer-a", amountCents: 12000, currency: "USD" },
    });
    if (first.disposition !== "ATTEMPT_RECORDED") throw new Error("Missing scheduled attempt.");
    expect(retry).toEqual({ disposition: "ALREADY_ATTEMPTED", status: "PENDING", expected: first.expected });
    expect(sandbox.receiveSettlement({ ...first.expected, providerEventId: "settlement", status: "SETTLED" }))
      .toMatchObject({ disposition: "MATCHED_FOR_REVIEW" });
    expect(sandbox.runScheduledAutopay(dueInvoice)).toMatchObject({ disposition: "ALREADY_ATTEMPTED", status: "SETTLED" });
  });

  it("applies a scheduled settlement through the same review and keeps the one-attempt rule after reversal", () => {
    const { sandbox, moveTimeTo, a } = enabledFixtures();
    moveTimeTo("2026-12-20T00:00:00Z");
    const scheduled = sandbox.runScheduledAutopay(dueInvoice);
    if (scheduled.disposition !== "ATTEMPT_RECORDED") throw new Error("Missing scheduled attempt.");
    const reviewer = sandbox.forReviewer("reviewer-a");
    const event = { ...scheduled.expected, providerEventId: "autopay-settled", status: "SETTLED" };
    sandbox.receiveSettlement(event);
    const approval = {
      invoiceId: invoiceA, providerPaymentId: event.providerPaymentId,
      providerEventId: event.providerEventId, expectedInvoiceRevision: 1,
      decision: "APPLY_SETTLEMENT", rationale: "Matched scheduled settlement", idempotencyKey: firstKey,
    };
    expect(reviewer.resolve(approval)).toMatchObject({ disposition: "RECORDED", record: { remainingBalanceCents: 0 } });

    sandbox.receiveSettlement({ ...event, providerEventId: "autopay-reversal", status: "REVERSED" });
    expect(reviewer.resolve({
      ...approval, providerEventId: "autopay-reversal", expectedInvoiceRevision: 2,
      decision: "RECORD_REVERSAL", rationale: "Matched scheduled reversal", idempotencyKey: secondKey,
    })).toMatchObject({ disposition: "RECORDED", record: { remainingBalanceCents: 14520 } });
    expect(sandbox.runScheduledAutopay(dueInvoice)).toMatchObject({ disposition: "ALREADY_ATTEMPTED", status: "REVERSED" });
    expect(a.openCheckout({ invoiceId: invoiceA, idempotencyKey: thirdKey })).toMatchObject({ replayed: false });
  });

  it("requires a scoped, payable invoice, a valid due date, and an active mandate", () => {
    const { a, sandbox } = fixtures();
    expect(sandbox.runScheduledAutopay({ ...dueInvoice, amountCents: 1 }).disposition).toBe("INVALID_REQUEST");
    expect(sandbox.runScheduledAutopay({ ...dueInvoice, customerAccountId: "customer-b" }).disposition).toBe("INVOICE_UNAVAILABLE");
    expect(sandbox.runScheduledAutopay({ ...dueInvoice, invoiceId: settledInvoice }).disposition).toBe("INVOICE_UNAVAILABLE");
    expect(sandbox.runScheduledAutopay(dueInvoice).disposition).toBe("DUE_DATE_REQUIRED");
    sandbox.updateInvoice(invoiceA, { dueDate: "2026-02-30" });
    expect(sandbox.runScheduledAutopay(dueInvoice).disposition).toBe("DUE_DATE_REQUIRED");
    sandbox.updateInvoice(invoiceA, { dueDate: "2026-12-19" });
    a.acceptAutopayConsent(firstConsent);
    expect(sandbox.runScheduledAutopay(dueInvoice).disposition).toBe("ACTIVE_MANDATE_REQUIRED");
    sandbox.receiveMandate(activeMandate);
    sandbox.receiveMandate({ ...activeMandate, status: "REVOKED" });
    expect(sandbox.runScheduledAutopay(dueInvoice).disposition).toBe("ACTIVE_MANDATE_REQUIRED");
  });

  it("enforces the sandbox currency and amount limit and honors customer revocation before collection", () => {
    const { a, sandbox, moveTimeTo } = enabledFixtures();
    moveTimeTo("2026-12-20T00:00:00Z");
    sandbox.updateInvoice(invoiceA, { currency: "CAD" });
    expect(sandbox.runScheduledAutopay(dueInvoice).disposition).toBe("OUTSIDE_AUTOPAY_LIMITS");
    sandbox.updateInvoice(invoiceA, { currency: "USD", remainingCents: 15001 });
    expect(sandbox.runScheduledAutopay(dueInvoice).disposition).toBe("OUTSIDE_AUTOPAY_LIMITS");
    a.revokeAutopayConsent({ expectedVersion: 1, idempotencyKey: secondKey });
    sandbox.updateInvoice(invoiceA, { remainingCents: 15000 });
    expect(sandbox.runScheduledAutopay(dueInvoice).disposition).toBe("ACTIVE_MANDATE_REQUIRED");
  });

  it("reserves one invoice across both payment paths and permits manual fallback after failure", () => {
    const { a, sandbox, moveTimeTo } = enabledFixtures();
    moveTimeTo("2026-12-19T23:55:00Z");
    a.openCheckout({ invoiceId: invoiceA, idempotencyKey: firstKey });
    moveTimeTo("2026-12-20T00:00:00Z");
    expect(sandbox.runScheduledAutopay(dueInvoice).disposition).toBe("PAYMENT_IN_PROGRESS");
    moveTimeTo("2026-12-20T00:30:00Z");
    const scheduled = sandbox.runScheduledAutopay(dueInvoice);
    if (scheduled.disposition !== "ATTEMPT_RECORDED") throw new Error("Missing scheduled attempt.");
    const checkout = { invoiceId: invoiceA, idempotencyKey: secondKey };
    expect(() => a.openCheckout(checkout)).toThrow("payment in progress");
    expect(sandbox.receiveSettlement({ ...scheduled.expected, providerEventId: "failed", status: "FAILED" }))
      .toMatchObject({ disposition: "REVIEW" });
    expect(sandbox.runScheduledAutopay(dueInvoice)).toMatchObject({ disposition: "ALREADY_ATTEMPTED", status: "FAILED" });
    expect(a.openCheckout(checkout)).toMatchObject({ replayed: false });
  });

  it("still reviews previously initiated payments after mandate revocation and invoice credits", () => {
    const { a, sandbox, moveTimeTo } = enabledFixtures();
    moveTimeTo("2026-12-20T00:00:00Z");
    const scheduled = sandbox.runScheduledAutopay(dueInvoice);
    if (scheduled.disposition !== "ATTEMPT_RECORDED") throw new Error("Missing scheduled attempt.");
    a.revokeAutopayConsent({ expectedVersion: 1, idempotencyKey: secondKey });
    sandbox.updateInvoice(invoiceA, { remainingCents: 10000 });
    expect(sandbox.receiveSettlement({ ...scheduled.expected, providerEventId: "late", status: "SETTLED" }))
      .toMatchObject({ disposition: "REVIEW", reason: "INVOICE_CHANGED" });
    expect(() => a.openCheckout({ invoiceId: invoiceA, idempotencyKey: thirdKey })).toThrow("requires review");
    expect(a.readConsent().autopayEnabled).toBe(false);
  });

  it("skips an invoice already held for manual payment review", () => {
    const { a, sandbox, moveTimeTo } = enabledFixtures();
    moveTimeTo("2026-12-20T00:00:00Z");
    const checkout = a.openCheckout({ invoiceId: invoiceA, idempotencyKey: firstKey });
    a.simulateCheckoutOutcome({ sessionId: checkout.providerSessionId, status: "SETTLED" });
    expect(sandbox.runScheduledAutopay(dueInvoice).disposition).toBe("INVOICE_IN_REVIEW");
  });
});

describe("sandbox payment review and invoice balance", () => {
  function reviewFixture() {
    const { a, sandbox, moveTimeTo } = fixtures();
    const checkout = a.openCheckout({ invoiceId: invoiceA, idempotencyKey: firstKey });
    const providerPaymentId = checkout.providerSessionId;
    const event = {
      providerAccountId: "synthetic:customer-a", providerPaymentId, providerEventId: "settled",
      requestId: firstKey, amountCents: 14520, currency: "USD", status: "SETTLED",
    };
    return {
      a, sandbox, event, moveTimeTo, reviewer: sandbox.forReviewer("reviewer-a"),
      approval: {
        invoiceId: invoiceA, providerPaymentId, providerEventId: "settled", expectedInvoiceRevision: 0,
        decision: "APPLY_SETTLEMENT", rationale: "Matched synthetic settlement", idempotencyKey: secondKey,
      },
    };
  }

  it("applies a settlement once, with account scope, independent review, and immutable evidence", () => {
    const { a, sandbox, event, reviewer, approval } = reviewFixture();
    sandbox.receiveSettlement(event);
    expect(() => sandbox.forReviewer("peer-a")).toThrow("review required");
    expect(sandbox.forReviewer("reviewer-b").queue(invoiceA)).toBeNull();
    expect(sandbox.forReviewer("reviewer-b").resolve(approval).disposition).toBe("INVOICE_UNAVAILABLE");
    expect(sandbox.forReviewer("payer-a").resolve(approval).disposition).toBe("INDEPENDENT_REVIEW_REQUIRED");
    expect(reviewer.resolve({ ...approval, remainingBalanceCents: 1 }).disposition).toBe("INVALID_DECISION");
    expect(reviewer.queue(invoiceA)).toMatchObject({
      invoice: { remainingCents: 14520, revision: 0 },
      open: [{ event: { status: "SETTLED" } }],
      history: [],
    });
    expect(reviewer.resolve(approval)).toMatchObject({
      disposition: "RECORDED", replayed: false,
      record: { reviewerId: "reviewer-a", previousBalanceCents: 14520, remainingBalanceCents: 0 },
    });
    expect(reviewer.resolve(approval)).toMatchObject({ disposition: "RECORDED", replayed: true });
    expect(reviewer.resolve({ ...approval, rationale: "Different rationale" }).disposition).toBe("KEY_CONFLICT");
    expect(reviewer.resolve({ ...approval, idempotencyKey: thirdKey }).disposition).toBe("CASE_UNAVAILABLE");
    const queue = reviewer.queue(invoiceA);
    queue?.history.pop();
    expect(reviewer.queue(invoiceA)).toMatchObject({
      invoice: { remainingCents: 0, revision: 1 }, open: [], history: [{ reviewerId: "reviewer-a" }],
    });
    expect(() => a.openCheckout({ invoiceId: invoiceA, idempotencyKey: thirdKey })).toThrow("No supported invoice balance");
  });

  it("restores a posted payment on reversal and allows a fresh manual checkout", () => {
    const { a, sandbox, event, reviewer, approval } = reviewFixture();
    sandbox.receiveSettlement(event);
    reviewer.resolve(approval);
    const reversed = { ...event, providerEventId: "reversed", status: "REVERSED" };
    expect(sandbox.receiveSettlement(reversed)).toMatchObject({ disposition: "REVIEW" });
    const command = {
      ...approval, decision: "RECORD_REVERSAL", idempotencyKey: thirdKey,
      providerEventId: "reversed", expectedInvoiceRevision: 1, rationale: "Matched full reversal",
    };
    expect(reviewer.resolve(command)).toMatchObject({
      disposition: "RECORDED",
      record: { previousBalanceCents: 0, remainingBalanceCents: 14520 },
    });
    expect(reviewer.resolve(command)).toMatchObject({ disposition: "RECORDED", replayed: true });
    expect(sandbox.receiveSettlement(reversed)).toMatchObject({ replayed: true });
    expect(reviewer.queue(invoiceA)).toMatchObject({ invoice: { remainingCents: 14520 }, open: [] });
    expect(a.openCheckout({ invoiceId: invoiceA, idempotencyKey: thirdKey })).toMatchObject({ replayed: false });
  });

  it("leaves the balance intact if the payment reverses before a reviewer applies it", () => {
    const { sandbox, event, reviewer, approval } = reviewFixture();
    sandbox.receiveSettlement(event);
    sandbox.receiveSettlement({ ...event, providerEventId: "reversed", status: "REVERSED" });
    expect(reviewer.resolve(approval).disposition).toBe("REVIEW_CHANGED");
    expect(reviewer.resolve({ ...approval, decision: "RECORD_REVERSAL", providerEventId: "reversed" })).toMatchObject({
      disposition: "RECORDED", record: { previousBalanceCents: 14520, remainingBalanceCents: 14520 },
    });
    expect(reviewer.queue(invoiceA)).toMatchObject({ invoice: { revision: 0 }, open: [] });
  });

  it("rejects a stale review and holds a captured amount that exceeds the adjusted balance", () => {
    const { a, sandbox, event, reviewer, approval } = reviewFixture();
    sandbox.receiveSettlement(event);
    sandbox.updateInvoice(invoiceA, { remainingCents: 10000 });
    expect(reviewer.resolve(approval).disposition).toBe("REVIEW_CHANGED");
    expect(reviewer.resolve({ ...approval, expectedInvoiceRevision: 1 }).disposition).toBe("FOLLOW_UP_REQUIRED");
    expect(reviewer.queue(invoiceA)).toMatchObject({ invoice: { remainingCents: 10000 }, history: [] });
    expect(() => a.openCheckout({ invoiceId: invoiceA, idempotencyKey: thirdKey })).toThrow("requires review");
  });

  it("closes a failed attempt without a balance change when a superseded payment had entered review", () => {
    const { sandbox, event, moveTimeTo, a, reviewer, approval } = reviewFixture();
    moveTimeTo("2026-12-19T19:00:00Z");
    a.openCheckout({ invoiceId: invoiceA, idempotencyKey: secondKey });
    sandbox.receiveSettlement({ ...event, providerEventId: "pending", status: "PENDING" });
    expect(reviewer.resolve({
      ...approval, providerEventId: "pending", decision: "CLOSE_FAILED_ATTEMPT",
    }).disposition).toBe("FOLLOW_UP_REQUIRED");
    sandbox.receiveSettlement({ ...event, providerEventId: "failed", status: "FAILED" });
    expect(reviewer.resolve({
      ...approval, providerEventId: "failed", decision: "CLOSE_FAILED_ATTEMPT",
    })).toMatchObject({ disposition: "RECORDED", record: { remainingBalanceCents: 14520 } });
    expect(reviewer.queue(invoiceA)).toMatchObject({ open: [] });
  });

  it("does not clear competing settlement cases or apply a quarantined status conflict", () => {
    const { sandbox, event, moveTimeTo, a, reviewer, approval } = reviewFixture();
    moveTimeTo("2026-12-19T19:00:00Z");
    const other = a.openCheckout({ invoiceId: invoiceA, idempotencyKey: secondKey });
    sandbox.receiveSettlement(event);
    sandbox.receiveSettlement({
      ...event, providerPaymentId: other.providerSessionId, providerEventId: "other-settlement", requestId: secondKey,
    });
    expect(reviewer.resolve(approval).disposition).toBe("FOLLOW_UP_REQUIRED");
    expect(reviewer.queue(invoiceA)?.open).toHaveLength(2);

    const conflict = reviewFixture();
    conflict.sandbox.receiveSettlement({ ...conflict.event, status: "FAILED", providerEventId: "failed" });
    conflict.sandbox.receiveSettlement(conflict.event);
    expect(conflict.reviewer.resolve(conflict.approval).disposition).toBe("FOLLOW_UP_REQUIRED");
    expect(conflict.reviewer.queue(invoiceA)).toMatchObject({ open: [{ conflicting: true }], history: [] });
  });
});

describe("sandbox partial refund review", () => {
  function refundFixture() {
    const { a, sandbox } = fixtures();
    const checkout = a.openCheckout({ invoiceId: invoiceA, idempotencyKey: firstKey });
    const reviewer = sandbox.forReviewer("reviewer-a");
    const payment = {
      providerAccountId: "synthetic:customer-a", providerPaymentId: checkout.providerSessionId,
      requestId: firstKey, amountCents: 14520, currency: "USD",
    };
    const refund = { ...payment, providerEventId: "refund-event-1", providerRefundId: "refund-1", amountCents: 3000, status: "REFUNDED" };
    const settle = () => {
      sandbox.receiveSettlement({ ...payment, providerEventId: "settled", status: "SETTLED" });
      return reviewer.resolve({
        invoiceId: invoiceA, providerPaymentId: payment.providerPaymentId, providerEventId: "settled",
        expectedInvoiceRevision: 0, decision: "APPLY_SETTLEMENT", rationale: "Matched settlement", idempotencyKey: firstKey,
      });
    };
    const decision = {
      invoiceId: invoiceA, providerPaymentId: payment.providerPaymentId, providerEventId: refund.providerEventId,
      expectedInvoiceRevision: 1, decision: "RECORD_REFUND", rationale: "Matched confirmed refund", idempotencyKey: secondKey,
    };
    return { a, sandbox, reviewer, payment, refund, settle, decision };
  }

  it("matches a confirmed partial refund and changes the fixture balance once after independent review", () => {
    const { a, sandbox, reviewer, refund, settle, decision } = refundFixture();
    expect(settle().disposition).toBe("RECORDED");
    expect(sandbox.receiveRefund(refund)).toEqual({ disposition: "REFUND_REVIEW_REQUIRED", replayed: false });
    expect(sandbox.receiveRefund(refund)).toEqual({ disposition: "REFUND_REVIEW_REQUIRED", replayed: true });
    expect(sandbox.receiveRefund({ ...refund, providerEventId: "redelivery" })).toMatchObject({ disposition: "ALREADY_RECEIVED" });
    expect(sandbox.forReviewer("reviewer-b").resolve(decision).disposition).toBe("INVOICE_UNAVAILABLE");
    expect(sandbox.forReviewer("payer-a").resolve(decision).disposition).toBe("INDEPENDENT_REVIEW_REQUIRED");
    expect(() => a.openCheckout({ invoiceId: invoiceA, idempotencyKey: thirdKey })).toThrow("requires review");
    expect(reviewer.resolve(decision)).toMatchObject({
      disposition: "RECORDED", replayed: false,
      record: { previousBalanceCents: 0, remainingBalanceCents: 3000, event: { providerRefundId: "refund-1" } },
    });
    expect(reviewer.resolve(decision)).toMatchObject({ disposition: "RECORDED", replayed: true });
    expect(sandbox.receiveRefund({ ...refund, providerEventId: "another-redelivery" })).toMatchObject({ disposition: "ALREADY_RECEIVED" });
    expect(reviewer.queue(invoiceA)).toMatchObject({ invoice: { remainingCents: 3000 }, open: [] });
    const checkout = a.openCheckout({ invoiceId: invoiceA, idempotencyKey: thirdKey });
    expect(a.simulateCheckoutOutcome({ sessionId: checkout.providerSessionId, status: "PENDING" })).toMatchObject({ amountCents: 3000 });
  });

  it("quarantines malformed, unbound and conflicting refund notifications", () => {
    const { sandbox, reviewer, refund, settle } = refundFixture();
    settle();
    expect(sandbox.receiveRefund({ ...refund, amountCents: 0 })).toMatchObject({ reason: "MALFORMED_EVENT" });
    expect(sandbox.receiveRefund({ ...refund, providerAccountId: "synthetic:customer-b" })).toMatchObject({ reason: "PAYMENT_MISMATCH" });
    expect(sandbox.receiveRefund({ ...refund, providerEventId: "wrong-currency", currency: "CAD" })).toMatchObject({ reason: "PAYMENT_MISMATCH" });
    expect(sandbox.receiveRefund({ ...refund, providerEventId: "too-big", amountCents: 14521 })).toMatchObject({ reason: "PAYMENT_MISMATCH" });
    expect(sandbox.receiveRefund({ ...refund, providerEventId: "settled" })).toMatchObject({ reason: "EVENT_ID_CONFLICT" });
    expect(reviewer.queue(invoiceA)?.open).toHaveLength(0);
    sandbox.receiveRefund(refund);
    expect(sandbox.receiveRefund({ ...refund, amountCents: 2000 })).toMatchObject({ reason: "EVENT_ID_CONFLICT" });
    expect(sandbox.receiveRefund({ ...refund, providerEventId: "conflict", amountCents: 2000 })).toMatchObject({ reason: "REFUND_ID_CONFLICT" });
    expect(reviewer.queue(invoiceA)).toMatchObject({ open: [{ event: { amountCents: 3000 } }] });
  });

  it("holds early refunds until the settlement is applied and requires a fresh invoice revision", () => {
    const { sandbox, reviewer, refund, settle, decision } = refundFixture();
    sandbox.receiveRefund(refund);
    expect(reviewer.resolve({ ...decision, expectedInvoiceRevision: 0 }).disposition).toBe("FOLLOW_UP_REQUIRED");
    expect(settle().disposition).toBe("RECORDED");
    expect(reviewer.resolve({ ...decision, expectedInvoiceRevision: 0 }).disposition).toBe("REVIEW_CHANGED");
    expect(reviewer.resolve(decision)).toMatchObject({ disposition: "RECORDED", record: { remainingBalanceCents: 3000 } });
  });

  it("applies multiple partial refunds and holds a refund above the remaining refundable amount", () => {
    const { sandbox, reviewer, refund, settle, decision } = refundFixture();
    settle();
    sandbox.receiveRefund(refund);
    reviewer.resolve(decision);
    sandbox.receiveRefund({ ...refund, providerRefundId: "refund-2", providerEventId: "refund-event-2", amountCents: 10000 });
    expect(reviewer.resolve({
      ...decision, providerEventId: "refund-event-2", expectedInvoiceRevision: 2, idempotencyKey: thirdKey,
    })).toMatchObject({ disposition: "RECORDED", record: { remainingBalanceCents: 13000 } });
    sandbox.receiveRefund({ ...refund, providerRefundId: "refund-3", providerEventId: "refund-event-3", amountCents: 1521 });
    expect(reviewer.resolve({
      ...decision, providerEventId: "refund-event-3", expectedInvoiceRevision: 3, idempotencyKey: crypto.randomUUID(),
    }).disposition).toBe("FOLLOW_UP_REQUIRED");
    expect(reviewer.queue(invoiceA)).toMatchObject({
      invoice: { remainingCents: 13000 }, open: [{ event: { providerRefundId: "refund-3" } }],
    });
  });

  it("restores only the residual settlement when a full reversal follows a partial refund", () => {
    const { sandbox, reviewer, payment, refund, settle, decision } = refundFixture();
    settle();
    sandbox.receiveRefund(refund);
    sandbox.receiveSettlement({ ...payment, providerEventId: "reversal", status: "REVERSED" });
    const reversal = {
      ...decision, providerEventId: "reversal", decision: "RECORD_REVERSAL",
      idempotencyKey: thirdKey, expectedInvoiceRevision: 2,
    };
    expect(reviewer.resolve({ ...reversal, expectedInvoiceRevision: 1 }).disposition).toBe("FOLLOW_UP_REQUIRED");
    reviewer.resolve(decision);
    expect(reviewer.resolve(reversal)).toMatchObject({
      disposition: "RECORDED", record: { previousBalanceCents: 3000, remainingBalanceCents: 14520 },
    });
    sandbox.receiveRefund({ ...refund, providerRefundId: "post-reversal", providerEventId: "post-reversal" });
    expect(reviewer.resolve({
      ...decision, providerEventId: "post-reversal", expectedInvoiceRevision: 3, idempotencyKey: crypto.randomUUID(),
    }).disposition).toBe("FOLLOW_UP_REQUIRED");
    expect(reviewer.queue(invoiceA)?.invoice.remainingCents).toBe(14520);
  });
});

describe("sandbox payment disputes", () => {
  function disputeFixture() {
    const { a, sandbox, moveTimeTo } = fixtures();
    const checkout = a.openCheckout({ invoiceId: invoiceA, idempotencyKey: firstKey });
    const reviewer = sandbox.forReviewer("reviewer-a");
    const payment = {
      providerAccountId: "synthetic:customer-a", providerPaymentId: checkout.providerSessionId,
      requestId: firstKey, amountCents: 14520, currency: "USD",
    };
    const dispute = {
      ...payment, providerDisputeId: "dispute-1", providerEventId: "dispute-open", amountCents: 4000, status: "OPEN",
    };
    const settle = () => {
      sandbox.receiveSettlement({ ...payment, providerEventId: "settled", status: "SETTLED" });
      return reviewer.resolve({
        invoiceId: invoiceA, providerPaymentId: payment.providerPaymentId, providerEventId: "settled",
        expectedInvoiceRevision: 0, decision: "APPLY_SETTLEMENT", rationale: "Matched settlement", idempotencyKey: firstKey,
      });
    };
    const decision = {
      invoiceId: invoiceA, providerPaymentId: payment.providerPaymentId, providerEventId: "dispute-closed",
      expectedInvoiceRevision: 1, decision: "RECORD_DISPUTE_OUTCOME", rationale: "Matched dispute outcome", idempotencyKey: secondKey,
    };
    return { a, sandbox, reviewer, payment, dispute, settle, decision, moveTimeTo };
  }

  it("holds collection while open and requires scoped, independent review to close a win", () => {
    const { a, sandbox, reviewer, dispute, settle, decision } = disputeFixture();
    settle();
    expect(sandbox.receiveDispute(dispute)).toEqual({ disposition: "DISPUTE_REVIEW_REQUIRED", replayed: false });
    expect(sandbox.receiveDispute(dispute)).toEqual({ disposition: "DISPUTE_REVIEW_REQUIRED", replayed: true });
    expect(reviewer.resolve({ ...decision, providerEventId: dispute.providerEventId }).disposition).toBe("FOLLOW_UP_REQUIRED");
    expect(() => a.openCheckout({ invoiceId: invoiceA, idempotencyKey: thirdKey })).toThrow("requires review");
    const won = { ...dispute, status: "WON", providerEventId: decision.providerEventId };
    expect(sandbox.receiveDispute(won)).toMatchObject({ disposition: "DISPUTE_REVIEW_REQUIRED" });
    expect(() => sandbox.forReviewer("peer-a")).toThrow("review required");
    expect(sandbox.forReviewer("reviewer-b").resolve(decision).disposition).toBe("INVOICE_UNAVAILABLE");
    expect(sandbox.forReviewer("payer-a").resolve(decision).disposition).toBe("INDEPENDENT_REVIEW_REQUIRED");
    expect(reviewer.resolve(decision)).toMatchObject({
      disposition: "RECORDED", record: { previousBalanceCents: 0, remainingBalanceCents: 0, event: { status: "WON" } },
    });
    expect(sandbox.receiveDispute({ ...won, providerEventId: "won-retry" })).toMatchObject({ disposition: "ALREADY_RECEIVED" });
    expect(reviewer.queue(invoiceA)).toMatchObject({ invoice: { remainingCents: 0, revision: 1 }, open: [] });
  });

  it("restores a lost dispute amount once and uses the restored balance for a fresh checkout", () => {
    const { a, sandbox, reviewer, dispute, settle, decision } = disputeFixture();
    settle();
    const lost = { ...dispute, status: "LOST", providerEventId: decision.providerEventId };
    expect(sandbox.receiveDispute(lost).disposition).toBe("DISPUTE_REVIEW_REQUIRED");
    expect(sandbox.receiveDispute(dispute).disposition).toBe("OUT_OF_ORDER");
    expect(reviewer.resolve({ ...decision, expectedInvoiceRevision: 0 }).disposition).toBe("REVIEW_CHANGED");
    expect(reviewer.resolve(decision)).toMatchObject({
      disposition: "RECORDED", replayed: false, record: { remainingBalanceCents: 4000 },
    });
    expect(reviewer.resolve(decision)).toMatchObject({ disposition: "RECORDED", replayed: true });
    expect(sandbox.receiveDispute(lost)).toMatchObject({ replayed: true });
    expect(reviewer.queue(invoiceA)).toMatchObject({ invoice: { remainingCents: 4000 }, open: [] });
    const checkout = a.openCheckout({ invoiceId: invoiceA, idempotencyKey: thirdKey });
    expect(a.simulateCheckoutOutcome({ sessionId: checkout.providerSessionId, status: "PENDING" })).toMatchObject({ amountCents: 4000 });
  });

  it("links dispute evidence to the original payment and quarantines conflicting identifiers and outcomes", () => {
    const { sandbox, reviewer, dispute, settle, decision } = disputeFixture();
    settle();
    expect(sandbox.receiveDispute({ ...dispute, status: "PENDING" })).toMatchObject({ reason: "MALFORMED_EVENT" });
    expect(sandbox.receiveDispute({ ...dispute, providerAccountId: "synthetic:customer-b" })).toMatchObject({ reason: "PAYMENT_MISMATCH" });
    expect(sandbox.receiveDispute({ ...dispute, providerEventId: "wrong-request", requestId: thirdKey })).toMatchObject({ reason: "PAYMENT_MISMATCH" });
    expect(sandbox.receiveDispute({ ...dispute, providerEventId: "wrong-currency", currency: "CAD" })).toMatchObject({ reason: "PAYMENT_MISMATCH" });
    expect(sandbox.receiveDispute({ ...dispute, providerEventId: "settled" })).toMatchObject({ reason: "EVENT_ID_CONFLICT" });
    sandbox.receiveDispute(dispute);
    expect(sandbox.receiveDispute({ ...dispute, amountCents: 50 })).toMatchObject({ reason: "EVENT_ID_CONFLICT" });
    expect(sandbox.receiveDispute({ ...dispute, providerEventId: "different-amount", amountCents: 50 })).toMatchObject({ reason: "DISPUTE_ID_CONFLICT" });
    sandbox.receiveDispute({ ...dispute, providerEventId: decision.providerEventId, status: "LOST" });
    expect(sandbox.receiveDispute({ ...dispute, providerEventId: "contradiction", status: "WON" })).toMatchObject({ reason: "DISPUTE_STATUS_CONFLICT" });
    expect(reviewer.resolve(decision).disposition).toBe("FOLLOW_UP_REQUIRED");
    expect(reviewer.queue(invoiceA)).toMatchObject({ invoice: { remainingCents: 0 }, open: [{ conflicting: true }] });
  });

  it("keeps an already recorded balance and opens a new hold for a contradictory late outcome", () => {
    const { a, sandbox, reviewer, dispute, settle, decision } = disputeFixture();
    settle();
    sandbox.receiveDispute({ ...dispute, status: "LOST", providerEventId: decision.providerEventId });
    expect(reviewer.resolve(decision).disposition).toBe("RECORDED");
    expect(sandbox.receiveDispute({ ...dispute, status: "WON", providerEventId: "late-win" }))
      .toMatchObject({ reason: "DISPUTE_STATUS_CONFLICT" });
    expect(reviewer.queue(invoiceA)).toMatchObject({ invoice: { remainingCents: 4000 }, open: [{ conflicting: true }] });
    expect(() => a.openCheckout({ invoiceId: invoiceA, idempotencyKey: thirdKey })).toThrow("requires review");
  });

  it("shares the restoration cap with refunds and restores only the residual on full reversal", () => {
    const { sandbox, reviewer, payment, dispute, settle, decision } = disputeFixture();
    settle();
    sandbox.receiveRefund({
      ...payment, providerEventId: "refund", providerRefundId: "refund-1", amountCents: 3000, status: "REFUNDED",
    });
    expect(reviewer.resolve({
      ...decision, decision: "RECORD_REFUND", providerEventId: "refund",
    })).toMatchObject({ disposition: "RECORDED", record: { remainingBalanceCents: 3000 } });
    sandbox.receiveDispute({ ...dispute, status: "LOST", providerEventId: decision.providerEventId });
    sandbox.receiveSettlement({ ...payment, providerEventId: "reversed", status: "REVERSED" });
    const reversal = {
      ...decision, decision: "RECORD_REVERSAL", providerEventId: "reversed", expectedInvoiceRevision: 2, idempotencyKey: crypto.randomUUID(),
    };
    expect(reviewer.resolve(reversal).disposition).toBe("FOLLOW_UP_REQUIRED");
    expect(reviewer.resolve({ ...decision, expectedInvoiceRevision: 2, idempotencyKey: thirdKey })).toMatchObject({
      disposition: "RECORDED", record: { remainingBalanceCents: 7000 },
    });
    expect(reviewer.resolve({ ...reversal, expectedInvoiceRevision: 3 })).toMatchObject({
      disposition: "RECORDED", record: { previousBalanceCents: 7000, remainingBalanceCents: 14520 },
    });
  });

  it("holds losses above the net amount applied after a refund and blocks scheduled collection", () => {
    const { a, sandbox, reviewer, payment, dispute, settle, decision, moveTimeTo } = disputeFixture();
    settle();
    a.acceptAutopayConsent({ expectedVersion: 0, consentVersion: policy, accepted: true, idempotencyKey: firstKey });
    sandbox.receiveMandate({
      customerAccountId: "customer-a", providerAccountId: "synthetic:customer-a", providerMandateId: "dispute-mandate",
      acceptanceVersion: 1, status: "ACTIVE",
    });
    sandbox.updateInvoice(invoiceA, { dueDate: "2026-12-20" });
    moveTimeTo("2026-12-20T00:00:00Z");
    sandbox.receiveRefund({ ...payment, providerEventId: "refund", providerRefundId: "refund-1", amountCents: 12000, status: "REFUNDED" });
    expect(reviewer.resolve({
      ...decision, decision: "RECORD_REFUND", providerEventId: "refund", expectedInvoiceRevision: 2,
    })).toMatchObject({ disposition: "RECORDED", record: { remainingBalanceCents: 12000 } });
    sandbox.receiveDispute({ ...dispute, status: "LOST", providerEventId: decision.providerEventId });
    expect(reviewer.resolve({ ...decision, expectedInvoiceRevision: 3, idempotencyKey: thirdKey }).disposition).toBe("FOLLOW_UP_REQUIRED");
    expect(reviewer.queue(invoiceA)?.invoice.remainingCents).toBe(12000);
    expect(sandbox.runScheduledAutopay({ invoiceId: invoiceA, customerAccountId: "customer-a" }).disposition).toBe("INVOICE_IN_REVIEW");
  });
});

describe("sandbox dispute evidence and follow-up", () => {
  function evidenceFixture() {
    const { a, sandbox, moveTimeTo } = fixtures();
    const checkout = a.openCheckout({ invoiceId: invoiceA, idempotencyKey: firstKey });
    const event = {
      providerAccountId: "synthetic:customer-a", providerPaymentId: checkout.providerSessionId,
      requestId: firstKey, amountCents: 4000, currency: "USD", providerDisputeId: "dispute-evidence",
      providerEventId: "dispute-open", status: "OPEN",
    };
    sandbox.receiveDispute(event);
    const reviewer = sandbox.forReviewer("reviewer-a").disputes;
    const peer = sandbox.forReviewer("peer-reviewer-a").disputes;
    const prepare = {
      invoiceId: invoiceA, disputeId: event.providerDisputeId, expectedVersion: 0,
      idempotencyKey: firstKey, action: "PREPARE_PACKET", referenceIds: ["invoice-record", "payment-record"],
    };
    const markReady = {
      invoiceId: invoiceA, disputeId: event.providerDisputeId, expectedVersion: 1,
      idempotencyKey: secondKey, action: "MARK_READY", note: "Checked source references",
    };
    const read = () => reviewer.read(invoiceA, event.providerDisputeId);
    return { a, sandbox, reviewer, peer, event, prepare, markReady, read, moveTimeTo };
  }

  it("prepares and independently reviews a versioned packet without a provider submission or balance change", () => {
    const { sandbox, reviewer, peer, event, prepare, markReady, read } = evidenceFixture();
    expect(read()).toMatchObject({ version: 0, status: "UNPREPARED" });
    expect(reviewer.record(prepare)).toMatchObject({ disposition: "RECORDED", replayed: false, entry: { version: 1 } });
    expect(reviewer.record(prepare)).toMatchObject({ disposition: "RECORDED", replayed: true });
    expect(reviewer.record({ ...prepare, referenceIds: [] }).disposition).toBe("KEY_CONFLICT");
    expect(reviewer.record(markReady).disposition).toBe("INDEPENDENT_REVIEW_REQUIRED");
    expect(sandbox.forReviewer("payer-a").disputes.record(markReady).disposition).toBe("INDEPENDENT_REVIEW_REQUIRED");
    expect(peer.record(markReady)).toMatchObject({ disposition: "RECORDED", entry: { version: 2 } });
    expect(read()).toMatchObject({
      status: "READY",
      packet: { preparedBy: "reviewer-a", approvedBy: "peer-reviewer-a", providerPaymentId: event.providerPaymentId },
      history: [{ version: 1, packet: { invoiceRevision: 0 } }, { version: 2, packet: { approvedBy: "peer-reviewer-a" } }],
    });
    const snapshot = read();
    snapshot?.packet?.references.pop();
    expect(read()?.packet?.references).toHaveLength(2);
    expect(sandbox.forReviewer("reviewer-a").queue(invoiceA)).toMatchObject({
      invoice: { remainingCents: 14520 }, open: [{ event: { status: "OPEN" } }], history: [],
    });
  });

  it("validates reference scope and the underlying payment and requires both core evidence records", () => {
    const { sandbox, reviewer, peer, prepare, markReady, event, read } = evidenceFixture();
    expect(sandbox.forReviewer("reviewer-b").disputes.read(invoiceA, event.providerDisputeId)).toBeNull();
    expect(sandbox.forReviewer("reviewer-b").disputes.record(prepare).disposition).toBe("DISPUTE_UNAVAILABLE");
    expect(reviewer.record({ ...prepare, referenceIds: ["invoice-record", "other-invoice"] }).disposition).toBe("REFERENCE_UNAVAILABLE");
    expect(reviewer.record({ ...prepare, referenceIds: ["invoice-record", "different-payment"] }).disposition).toBe("REFERENCE_UNAVAILABLE");
    expect(reviewer.record({ ...prepare, attachments: ["https://example.invalid"] }).disposition).toBe("INVALID_COMMAND");
    expect(reviewer.record({ ...prepare, referenceIds: ["invoice-record", "invoice-record"] }).disposition).toBe("RECORDED");
    expect(peer.record(markReady).disposition).toBe("EVIDENCE_REQUIRED");
    expect(read()?.packet?.references).toHaveLength(1);
  });

  it("tracks overdue follow-up and requires a new readiness review after a follow-up request", () => {
    const { reviewer, peer, prepare, markReady, moveTimeTo, read } = evidenceFixture();
    reviewer.record(prepare);
    peer.record(markReady);
    const followUp = {
      ...markReady, action: "REQUEST_FOLLOW_UP", dueDate: "2026-12-20", note: "Confirm the service record",
      expectedVersion: 2, idempotencyKey: thirdKey,
    };
    expect(reviewer.record({ ...followUp, dueDate: "2026-12-18" }).disposition).toBe("DUE_DATE_PASSED");
    expect(reviewer.record(followUp).disposition).toBe("RECORDED");
    expect(reviewer.record(followUp)).toMatchObject({ disposition: "RECORDED", replayed: true });
    expect(read()).toMatchObject({ status: "DRAFT", followUps: [{ status: "OPEN" }] });
    const reviewAgain = { ...markReady, expectedVersion: 3, idempotencyKey: crypto.randomUUID() };
    expect(peer.record(reviewAgain).disposition).toBe("FOLLOW_UP_REQUIRED");
    moveTimeTo("2026-12-21T00:00:00.000Z");
    expect(read()).toMatchObject({ followUps: [{ status: "OVERDUE" }] });
    const finish = {
      ...markReady, action: "COMPLETE_FOLLOW_UP", expectedVersion: 3, followUpId: thirdKey,
      idempotencyKey: crypto.randomUUID(), note: "Confirmed the synthetic service record",
    };
    expect(peer.record(finish).disposition).toBe("RECORDED");
    expect(peer.record(reviewAgain).disposition).toBe("WORKFLOW_CHANGED");
    expect(peer.record({ ...reviewAgain, expectedVersion: 4 }).disposition).toBe("RECORDED");
    expect(read()).toMatchObject({ status: "READY", followUps: [{ status: "COMPLETED" }] });
  });

  it("makes a packet stale after the invoice changes and preserves historical evidence after the dispute closes", () => {
    const { sandbox, reviewer, peer, event, prepare, markReady, read } = evidenceFixture();
    reviewer.record(prepare);
    sandbox.updateInvoice(invoiceA, { remainingCents: 14000 });
    expect(read()?.status).toBe("STALE");
    expect(peer.record(markReady).disposition).toBe("PACKET_NOT_CURRENT");
    expect(reviewer.record({
      ...prepare, expectedVersion: 1, idempotencyKey: thirdKey, referenceIds: ["invoice-record", "payment-record", "service-record"],
    }).disposition).toBe("RECORDED");
    expect(peer.record({ ...markReady, expectedVersion: 2 }).disposition).toBe("RECORDED");
    sandbox.receiveDispute({ ...event, providerEventId: "won", status: "WON" });
    expect(read()).toMatchObject({ status: "CLOSED", history: [{ packet: { invoiceRevision: 0 } }, { packet: { invoiceRevision: 1 } }, {}] });
    expect(reviewer.record({ ...prepare, expectedVersion: 3, idempotencyKey: crypto.randomUUID() }).disposition).toBe("DISPUTE_NOT_OPEN");
    expect(reviewer.record({
      ...markReady, action: "REQUEST_FOLLOW_UP", dueDate: "2026-12-21", expectedVersion: 3,
      idempotencyKey: crypto.randomUUID(), note: "Confirm the archived outcome",
    }).disposition).toBe("RECORDED");
  });

  it("keeps evidence available for follow-up when provider outcomes conflict", () => {
    const { sandbox, reviewer, event, prepare, markReady, read } = evidenceFixture();
    reviewer.record(prepare);
    sandbox.receiveDispute({ ...event, providerEventId: "won", status: "WON" });
    sandbox.receiveDispute({ ...event, providerEventId: "lost", status: "LOST" });
    expect(read()).toMatchObject({ status: "ON_HOLD", version: 1 });
    expect(reviewer.record(markReady).disposition).toBe("PACKET_NOT_CURRENT");
    expect(reviewer.record({
      ...markReady, action: "REQUEST_FOLLOW_UP", dueDate: "2026-12-21", note: "Confirm the provider outcome",
    }).disposition).toBe("RECORDED");
    expect(read()).toMatchObject({ status: "ON_HOLD", followUps: [{ status: "OPEN" }] });
  });
});

describe("sandbox dispute submission tracking", () => {
  function fixture() {
    const { a, sandbox, moveTimeTo } = fixtures();
    const checkout = a.openCheckout({ invoiceId: invoiceA, idempotencyKey: firstKey });
    const event = {
      providerAccountId: "synthetic:customer-a", providerPaymentId: checkout.providerSessionId,
      requestId: firstKey, amountCents: 4000, currency: "USD", providerDisputeId: "submission-dispute",
      providerEventId: "opened", status: "OPEN",
    };
    sandbox.receiveDispute(event);
    const reviewer = sandbox.forReviewer("reviewer-a").disputes;
    const peer = sandbox.forReviewer("peer-reviewer-a").disputes;
    const setup = { invoiceId: invoiceA, disputeId: event.providerDisputeId };
    const prepare = {
      ...setup, expectedVersion: 0, idempotencyKey: firstKey, action: "PREPARE_PACKET",
      referenceIds: ["invoice-record", "payment-record"],
    };
    const approve = {
      ...setup, expectedVersion: 1, idempotencyKey: secondKey, action: "MARK_READY", note: "Checked the evidence",
    };
    const queue = { ...setup, expectedVersion: 2, idempotencyKey: thirdKey, action: "QUEUE_SUBMISSION" };
    function ready() {
      expect(reviewer.record(prepare).disposition).toBe("RECORDED");
      expect(peer.record(approve).disposition).toBe("RECORDED");
    }
    function enqueue(command = queue) {
      const result = reviewer.record(command);
      if (result.disposition !== "RECORDED" || !result.entry.submissionId) throw new Error("Missing queued submission.");
      return result.entry.submissionId;
    }
    function dispatch(submissionId: string, status: string, eventId: string) {
      const sent = sandbox.dispatchDisputeSubmission(submissionId);
      if (sent.disposition !== "SUBMITTED") throw new Error("Missing synthetic receipt.");
      return {
        disputeId: setup.disputeId, providerAccountId: event.providerAccountId, submissionId,
        receiptId: sent.receiptId, eventId, status,
      };
    }
    return {
      sandbox, reviewer, peer, event, prepare, approve, queue, ready, enqueue, dispatch, moveTimeTo,
      read: () => reviewer.read(invoiceA, event.providerDisputeId),
    };
  }

  it("queues only approved packets and tracks one simulated dispatch and acceptance", () => {
    const { sandbox, reviewer, ready, enqueue, dispatch, queue, read } = fixture();
    expect(reviewer.record({ ...queue, expectedVersion: 0 }).disposition).toBe("PACKET_NOT_CURRENT");
    ready();
    expect(sandbox.forReviewer("reviewer-b").disputes.record(queue).disposition).toBe("DISPUTE_UNAVAILABLE");
    const id = enqueue();
    expect(enqueue()).toBe(id);
    expect(reviewer.record({
      ...queue, expectedVersion: 3, idempotencyKey: crypto.randomUUID(),
    }).disposition).toBe("SUBMISSION_IN_PROGRESS");
    expect(read()).toMatchObject({ submissions: [{ id, status: "QUEUED", approvalVersion: 2 }] });
    const event = dispatch(id, "ACCEPTED", "accepted");
    expect(sandbox.dispatchDisputeSubmission(id)).toEqual({
      disposition: "ALREADY_DISPATCHED", status: "SUBMITTED", receiptId: event.receiptId,
    });
    expect(sandbox.receiveDisputeSubmissionStatus(event)).toEqual({ disposition: "RECORDED", status: "ACCEPTED", replayed: false });
    expect(sandbox.receiveDisputeSubmissionStatus(event)).toEqual({ disposition: "RECORDED", status: "ACCEPTED", replayed: true });
    expect(sandbox.receiveDisputeSubmissionStatus({ ...event, eventId: "redelivery" })).toMatchObject({ disposition: "UNCHANGED" });
    expect(sandbox.receiveDisputeSubmissionStatus({ ...event, eventId: "redelivery", status: "REJECTED" })).toMatchObject({ disposition: "EVENT_ID_CONFLICT" });
    expect(reviewer.record({
      ...queue, expectedVersion: 3, idempotencyKey: crypto.randomUUID(),
    }).disposition).toBe("ALREADY_ACCEPTED");
    expect(read()).toMatchObject({
      submissions: [{ status: "ACCEPTED", history: [{ status: "QUEUED" }, { status: "SUBMITTED" }, { status: "ACCEPTED" }] }],
    });
    expect(sandbox.forReviewer("reviewer-a").queue(invoiceA)).toMatchObject({ invoice: { remainingCents: 14520 } });
  });

  it("checks receipt, account, dispute and terminal status before applying a response", () => {
    const { sandbox, ready, enqueue, dispatch, read } = fixture();
    ready();
    const id = enqueue();
    const event = dispatch(id, "ACCEPTED", "accepted");
    expect(sandbox.receiveDisputeSubmissionStatus({ ...event, receiptId: crypto.randomUUID() }).disposition).toBe("RECEIPT_MISMATCH");
    expect(sandbox.receiveDisputeSubmissionStatus({ ...event, providerAccountId: "synthetic:customer-b" }).disposition).toBe("RECEIPT_MISMATCH");
    expect(sandbox.receiveDisputeSubmissionStatus({ ...event, disputeId: "another-dispute" }).disposition).toBe("RECEIPT_MISMATCH");
    expect(sandbox.receiveDisputeSubmissionStatus({ ...event, extra: true }).disposition).toBe("MALFORMED_STATUS");
    expect(read()).toMatchObject({ submissions: [{ status: "SUBMITTED" }] });
    expect(sandbox.receiveDisputeSubmissionStatus(event).disposition).toBe("RECORDED");
    expect(sandbox.receiveDisputeSubmissionStatus({ ...event, status: "REJECTED", eventId: "contradiction" }).disposition).toBe("STATUS_CONFLICT");
    expect(read()).toMatchObject({ submissions: [{ status: "ACCEPTED" }] });
  });

  it("cancels queued work if the approved invoice changes before dispatch, then allows a freshly approved packet", () => {
    const { sandbox, reviewer, peer, ready, enqueue, prepare, approve, queue, read } = fixture();
    ready();
    const id = enqueue();
    sandbox.updateInvoice(invoiceA, { remainingCents: 13000 });
    expect(read()?.status).toBe("STALE");
    expect(sandbox.dispatchDisputeSubmission(id)).toEqual({ disposition: "CANCELLED" });
    expect(sandbox.dispatchDisputeSubmission(id)).toEqual({ disposition: "CANCELLED" });
    expect(reviewer.record({ ...prepare, expectedVersion: 3, idempotencyKey: crypto.randomUUID() }).disposition).toBe("RECORDED");
    expect(peer.record({ ...approve, expectedVersion: 4, idempotencyKey: crypto.randomUUID() }).disposition).toBe("RECORDED");
    const fresh = enqueue({ ...queue, expectedVersion: 5, idempotencyKey: crypto.randomUUID() });
    expect(fresh).not.toBe(id);
    expect(read()).toMatchObject({
      submissions: [{ status: "CANCELLED", packet: { invoiceRevision: 0 } }, { status: "QUEUED", packet: { invoiceRevision: 1 } }],
    });
  });

  it("allows a retry after a transient failure and requires fresh approval after rejection", () => {
    const { sandbox, reviewer, peer, ready, enqueue, dispatch, prepare, approve, queue, read } = fixture();
    ready();
    const original = enqueue();
    expect(sandbox.receiveDisputeSubmissionStatus(dispatch(original, "RETRYABLE_FAILURE", "retry-later")).disposition).toBe("RECORDED");
    const retry = enqueue({ ...queue, expectedVersion: 3, idempotencyKey: crypto.randomUUID() });
    expect(retry).not.toBe(original);
    expect(sandbox.receiveDisputeSubmissionStatus(dispatch(retry, "REJECTED", "rejected")).disposition).toBe("RECORDED");
    expect(reviewer.record({ ...queue, expectedVersion: 4, idempotencyKey: crypto.randomUUID() }).disposition).toBe("FRESH_APPROVAL_REQUIRED");
    expect(reviewer.record({ ...prepare, expectedVersion: 4, idempotencyKey: crypto.randomUUID() }).disposition).toBe("RECORDED");
    expect(peer.record({ ...approve, expectedVersion: 5, idempotencyKey: crypto.randomUUID() }).disposition).toBe("RECORDED");
    enqueue({ ...queue, expectedVersion: 6, idempotencyKey: crypto.randomUUID() });
    expect(read()).toMatchObject({
      submissions: [{ status: "RETRYABLE_FAILURE" }, { status: "REJECTED" }, { status: "QUEUED", approvalVersion: 6 }],
    });
  });

  it("preserves the receipt and records status after the dispute closes if dispatch has already occurred", () => {
    const { sandbox, event, ready, enqueue, dispatch, read } = fixture();
    ready();
    const id = enqueue();
    const response = dispatch(id, "ACCEPTED", "accepted");
    sandbox.receiveDispute({ ...event, status: "WON", providerEventId: "won" });
    expect(sandbox.receiveDisputeSubmissionStatus(response).disposition).toBe("RECORDED");
    expect(read()).toMatchObject({ status: "CLOSED", submissions: [{ status: "ACCEPTED" }] });
  });
});

describe("sandbox dispute closeout reconciliation", () => {
  function fixture() {
    const { a, sandbox } = fixtures();
    const checkout = a.openCheckout({ invoiceId: invoiceA, idempotencyKey: firstKey });
    const payment = {
      providerAccountId: "synthetic:customer-a", providerPaymentId: checkout.providerSessionId,
      requestId: firstKey, amountCents: 14520, currency: "USD",
    };
    const dispute = {
      ...payment, providerDisputeId: "closeout-dispute", providerEventId: "opened", amountCents: 4000, status: "OPEN",
    };
    const reviewer = sandbox.forReviewer("reviewer-a");
    const peer = sandbox.forReviewer("peer-reviewer-a").disputes;
    sandbox.receiveSettlement({ ...payment, providerEventId: "settled", status: "SETTLED" });
    expect(reviewer.resolve({
      invoiceId: invoiceA, providerPaymentId: payment.providerPaymentId, providerEventId: "settled",
      expectedInvoiceRevision: 0, decision: "APPLY_SETTLEMENT", rationale: "Matched settlement", idempotencyKey: firstKey,
    }).disposition).toBe("RECORDED");
    sandbox.receiveDispute(dispute);
    const workflow = { invoiceId: invoiceA, disputeId: dispute.providerDisputeId };
    const close = {
      ...workflow, action: "RECORD_CLOSEOUT", expectedVersion: 0, idempotencyKey: thirdKey,
      providerEventId: "final", expectedInvoiceRevision: 1, submissionDisposition: "NO_SUBMISSION",
      note: "Compared the reported outcome with the invoice adjustment",
    };
    function outcome(status: "WON" | "LOST") {
      sandbox.receiveDispute({ ...dispute, status, providerEventId: "final" });
    }
    function recordFinancialOutcome() {
      return reviewer.resolve({
        invoiceId: invoiceA, providerPaymentId: payment.providerPaymentId, providerEventId: "final",
        expectedInvoiceRevision: 1, decision: "RECORD_DISPUTE_OUTCOME", rationale: "Matched final dispute record",
        idempotencyKey: secondKey,
      });
    }
    function submit() {
      expect(reviewer.disputes.record({
        ...workflow, action: "PREPARE_PACKET", expectedVersion: 0, idempotencyKey: firstKey,
        referenceIds: ["invoice-record", "payment-record"],
      }).disposition).toBe("RECORDED");
      expect(peer.record({
        ...workflow, action: "MARK_READY", expectedVersion: 1, idempotencyKey: secondKey, note: "Checked packet",
      }).disposition).toBe("RECORDED");
      const queued = reviewer.disputes.record({
        ...workflow, action: "QUEUE_SUBMISSION", expectedVersion: 2, idempotencyKey: thirdKey,
      });
      if (queued.disposition !== "RECORDED" || !queued.entry.submissionId) throw new Error("Missing submission.");
      const submissionId = queued.entry.submissionId;
      const sent = sandbox.dispatchDisputeSubmission(submissionId);
      if (sent.disposition !== "SUBMITTED") throw new Error("Missing synthetic receipt.");
      return {
        submissionId, providerAccountId: dispute.providerAccountId, disputeId: dispute.providerDisputeId,
        receiptId: sent.receiptId, eventId: "response",
      };
    }
    return {
      sandbox, reviewer, peer, payment, dispute, workflow, close, outcome, recordFinancialOutcome, submit,
      read: () => peer.read(invoiceA, dispute.providerDisputeId),
    };
  }

  it("requires the final outcome and matching financial review, records a loss once, and preserves the invoice balance", () => {
    const { sandbox, reviewer, peer, close, outcome, recordFinancialOutcome, read } = fixture();
    expect(read()?.closeout.status).toBe("OUTCOME_PENDING");
    outcome("LOST");
    expect(peer.record(close).disposition).toBe("FINANCIAL_REVIEW_PENDING");
    expect(recordFinancialOutcome()).toMatchObject({ disposition: "RECORDED", record: { remainingBalanceCents: 4000 } });
    const command = { ...close, expectedInvoiceRevision: 2 };
    expect(peer.record(close).disposition).toBe("RECONCILIATION_CHANGED");
    expect(sandbox.forReviewer("reviewer-b").disputes.record(command).disposition).toBe("DISPUTE_UNAVAILABLE");
    expect(reviewer.disputes.record(command).disposition).toBe("INDEPENDENT_REVIEW_REQUIRED");
    expect(sandbox.forReviewer("payer-a").disputes.record(command).disposition).toBe("INDEPENDENT_REVIEW_REQUIRED");
    expect(peer.record(command)).toMatchObject({
      disposition: "RECORDED", replayed: false,
      entry: { closeout: { matchedChangeCents: 4000, submissionDisposition: "NO_SUBMISSION" } },
    });
    expect(peer.record(command)).toMatchObject({ disposition: "RECORDED", replayed: true });
    expect(peer.record({ ...command, note: "Changed rationale" }).disposition).toBe("KEY_CONFLICT");
    expect(read()).toMatchObject({ closeout: { status: "RECONCILED", record: { reviewerId: "peer-reviewer-a" } } });
    expect(reviewer.queue(invoiceA)).toMatchObject({ invoice: { remainingCents: 4000 } });
  });

  it("waits for a dispatched packet and captures acceptance without changing the result of a win", () => {
    const { sandbox, peer, close, outcome, recordFinancialOutcome, submit, read } = fixture();
    const response = submit();
    outcome("WON");
    expect(recordFinancialOutcome()).toMatchObject({ disposition: "RECORDED", record: { remainingBalanceCents: 0 } });
    const command = { ...close, expectedVersion: 3, idempotencyKey: crypto.randomUUID() };
    expect(peer.record(command).disposition).toBe("SUBMISSION_PENDING");
    expect(sandbox.receiveDisputeSubmissionStatus({ ...response, status: "ACCEPTED" }).disposition).toBe("RECORDED");
    expect(peer.record(command).disposition).toBe("SUBMISSION_DISPOSITION_CHANGED");
    expect(peer.record({ ...command, submissionDisposition: "ACCEPTED" })).toMatchObject({
      disposition: "RECORDED", entry: { closeout: { matchedChangeCents: 0, submissionId: response.submissionId } },
    });
    expect(read()).toMatchObject({ closeout: { status: "RECONCILED" }, submissions: [{ status: "ACCEPTED" }] });
  });

  it("records a rejected submission as an explicit unsuccessful closeout disposition", () => {
    const { sandbox, peer, close, outcome, recordFinancialOutcome, submit } = fixture();
    const response = submit();
    sandbox.receiveDisputeSubmissionStatus({ ...response, status: "REJECTED" });
    outcome("WON");
    recordFinancialOutcome();
    expect(peer.record({
      ...close, expectedVersion: 3, idempotencyKey: crypto.randomUUID(), submissionDisposition: "UNSUCCESSFUL",
      note: "Recorded the rejection and reconciled the financial outcome using fixture evidence",
    })).toMatchObject({
      disposition: "RECORDED",
      entry: { closeout: { submissionDisposition: "UNSUCCESSFUL", submissionId: response.submissionId } },
    });
  });

  it("waits for a related refund and new follow-ups without changing the historical dispute adjustment", () => {
    const { sandbox, reviewer, peer, payment, workflow, close, outcome, recordFinancialOutcome, read } = fixture();
    outcome("LOST");
    recordFinancialOutcome();
    sandbox.receiveRefund({
      ...payment, providerEventId: "refund", providerRefundId: "related-refund", amountCents: 1000, status: "REFUNDED",
    });
    expect(read()?.closeout.status).toBe("RELATED_REVIEW_PENDING");
    expect(reviewer.resolve({
      invoiceId: invoiceA, providerPaymentId: payment.providerPaymentId, providerEventId: "refund",
      expectedInvoiceRevision: 2, decision: "RECORD_REFUND", rationale: "Confirmed subsequent refund", idempotencyKey: thirdKey,
    }).disposition).toBe("RECORDED");
    const command = { ...close, expectedInvoiceRevision: 3 };
    expect(peer.record(command)).toMatchObject({ disposition: "RECORDED", entry: { closeout: { matchedChangeCents: 4000 } } });
    const followUpId = crypto.randomUUID();
    expect(peer.record({
      ...workflow, action: "REQUEST_FOLLOW_UP", expectedVersion: 1, idempotencyKey: followUpId,
      dueDate: "2026-12-20", note: "Confirm the final case reference",
    }).disposition).toBe("RECORDED");
    expect(read()?.closeout.status).toBe("FOLLOW_UP_PENDING");
    expect(peer.record(command)).toMatchObject({ disposition: "RECORDED", replayed: true });
    expect(peer.record({
      ...workflow, action: "COMPLETE_FOLLOW_UP", expectedVersion: 2, idempotencyKey: crypto.randomUUID(),
      followUpId, note: "Confirmed",
    }).disposition).toBe("RECORDED");
    expect(peer.record({ ...command, expectedVersion: 3, idempotencyKey: crypto.randomUUID() })).toMatchObject({
      disposition: "RECORDED",
      entry: { closeout: { matchedChangeCents: 4000, completedFollowUpIds: [followUpId] } },
    });
    expect(read()?.history.filter(entry => entry.closeout)).toHaveLength(2);
    expect(reviewer.queue(invoiceA)).toMatchObject({ invoice: { remainingCents: 5000 } });
  });

  it("shows a late contradictory outcome without overwriting the prior closeout", () => {
    const { sandbox, peer, dispute, close, outcome, recordFinancialOutcome, read } = fixture();
    outcome("WON");
    recordFinancialOutcome();
    expect(peer.record(close).disposition).toBe("RECORDED");
    sandbox.receiveDispute({ ...dispute, status: "LOST", providerEventId: "conflicting-outcome" });
    expect(read()).toMatchObject({ closeout: { status: "OUTCOME_CONFLICT" }, history: [{ closeout: { matchedChangeCents: 0 } }] });
    expect(peer.record({ ...close, expectedVersion: 1, idempotencyKey: crypto.randomUUID() }).disposition).toBe("OUTCOME_CONFLICT");
  });
});

describe("sandbox reconciliation reporting and exception follow-up", () => {
  function reportFixture(usdDisputeId = "usd-dispute") {
    const { a, b, sandbox, moveTimeTo } = fixtures();
    const reviewer = sandbox.forReviewer("reviewer-a");
    const peer = sandbox.forReviewer("peer-reviewer-a").disputes;
    const payment = {
      providerAccountId: "synthetic:customer-a",
      providerPaymentId: a.openCheckout({ invoiceId: invoiceA, idempotencyKey: firstKey }).providerSessionId,
      amountCents: 14520, currency: "USD", requestId: firstKey,
    };
    const dispute = {
      ...payment, providerDisputeId: usdDisputeId, providerEventId: "opened", status: "OPEN", amountCents: 4000,
    };
    sandbox.receiveSettlement({ ...payment, providerEventId: "settled", status: "SETTLED" });
    expect(reviewer.resolve({
      invoiceId: invoiceA, providerPaymentId: payment.providerPaymentId, providerEventId: "settled",
      expectedInvoiceRevision: 0, decision: "APPLY_SETTLEMENT", rationale: "Confirmed settlement", idempotencyKey: firstKey,
    }).disposition).toBe("RECORDED");
    sandbox.receiveDispute(dispute);
    sandbox.receiveDispute({
      ...dispute, providerPaymentId: a.openCheckout({ invoiceId: invoiceCadA, idempotencyKey: secondKey }).providerSessionId,
      requestId: secondKey, currency: "CAD", amountCents: 750, providerDisputeId: "cad-dispute", providerEventId: "cad-opened",
    });
    sandbox.receiveDispute({
      ...dispute, providerAccountId: "synthetic:customer-b",
      providerPaymentId: b.openCheckout({ invoiceId: invoiceB, idempotencyKey: firstKey }).providerSessionId,
      currency: "CAD", amountCents: 500, providerDisputeId: "other-account",
    });
    const workflow = { invoiceId: invoiceA, disputeId: dispute.providerDisputeId };
    const request = {
      ...workflow, action: "REQUEST_FOLLOW_UP", expectedVersion: 0, idempotencyKey: thirdKey,
      dueDate: "2026-12-19", note: "Check the synthetic provider record",
    };
    const close = {
      ...workflow, action: "RECORD_CLOSEOUT", expectedVersion: 0, idempotencyKey: secondKey,
      providerEventId: "lost", expectedInvoiceRevision: 2, submissionDisposition: "NO_SUBMISSION",
      note: "Matched amount and provider outcome",
    };
    function resolveLoss() {
      sandbox.receiveDispute({ ...dispute, status: "LOST", providerEventId: "lost" });
      return reviewer.resolve({
        invoiceId: invoiceA, providerPaymentId: payment.providerPaymentId, providerEventId: "lost",
        expectedInvoiceRevision: 1, decision: "RECORD_DISPUTE_OUTCOME", rationale: "Matched loss", idempotencyKey: secondKey,
      });
    }

    return { sandbox, reviewer, peer, dispute, request, close, moveTimeTo, resolveLoss };
  }

  it("lists only account disputes and reports totals by currency and current reconciliation state", () => {
    const { sandbox, reviewer, peer, close, resolveLoss } = reportFixture();
    expect(() => sandbox.forReviewer("viewer")).toThrow("review required");
    expect(reviewer.disputes.report({ customerAccountId: "customer-b" }).disposition).toBe("INVALID_FILTER");
    expect(reviewer.disputes.report()).toMatchObject({
      disposition: "REPORT", asOf: firstTime,
      rows: [{ disputeId: "usd-dispute", status: "OUTCOME_PENDING" }, { disputeId: "cad-dispute", status: "OUTCOME_PENDING" }],
      totals: {
        disputes: 2, reconciled: 0, byStatus: { OUTCOME_PENDING: 2 },
        byCurrency: [
          { currency: "CAD", disputedCents: "750", reconciledCents: "0" },
          { currency: "USD", disputedCents: "4000", reconciledCents: "0" },
        ],
      },
    });
    expect(sandbox.forReviewer("reviewer-b").disputes.report()).toMatchObject({
      rows: [{ disputeId: "other-account" }], totals: { disputes: 1 },
    });
    expect(resolveLoss().disposition).toBe("RECORDED");
    expect(reviewer.disputes.report({ view: "READY" })).toMatchObject({
      rows: [{ disputeId: "usd-dispute", postedChangeCents: 4000, reconciledCents: null }],
      totals: { disputes: 1, reconciled: 0 },
    });
    expect(peer.record(close).disposition).toBe("RECORDED");
    expect(peer.report({ view: "RECONCILED" })).toMatchObject({
      rows: [{ disputeId: "usd-dispute", postedChangeCents: 4000, reconciledCents: 4000 }],
      totals: { reconciled: 1, byCurrency: [{ currency: "USD", disputedCents: "4000", reconciledCents: "4000" }] },
    });
    expect(peer.report({ view: "EXCEPTIONS" })).toMatchObject({ rows: [{ disputeId: "cad-dispute" }] });
  });

  it("assigns overdue follow-up within the account and updates the reviewer's queue after handoff", () => {
    const { reviewer, peer, request, moveTimeTo } = reportFixture();
    expect(reviewer.disputes.record({ ...request, assigneeId: "reviewer-b" }).disposition).toBe("ASSIGNEE_UNAVAILABLE");
    expect(reviewer.disputes.record({ ...request, assigneeId: "viewer" }).disposition).toBe("ASSIGNEE_UNAVAILABLE");
    expect(reviewer.disputes.record({ ...request, assigneeId: "reviewer-a" }).disposition).toBe("RECORDED");
    moveTimeTo("2026-12-20T00:00:00.000Z");
    expect(reviewer.disputes.report({ assignedToMe: true })).toMatchObject({
      rows: [{
        disputeId: "usd-dispute", workflowVersion: 1, nextFollowUpDueDate: "2026-12-19",
        exceptions: ["OUTCOME_PENDING", "OVERDUE_FOLLOW_UP"],
        followUps: [{ id: thirdKey, assigneeId: "reviewer-a", status: "OVERDUE" }],
      }],
      totals: { disputes: 1, overdueFollowUps: 1, byException: { OVERDUE_FOLLOW_UP: 1 } },
    });
    expect(peer.report({ assignedToMe: true })).toMatchObject({ rows: [] });
    const assign = {
      invoiceId: invoiceA, disputeId: "usd-dispute", action: "ASSIGN_FOLLOW_UP", expectedVersion: 1,
      followUpId: thirdKey, assigneeId: "peer-reviewer-a", idempotencyKey: secondKey, note: "Transferred follow-up",
    };
    expect(reviewer.disputes.record(assign)).toMatchObject({ disposition: "RECORDED", replayed: false });
    expect(reviewer.disputes.record(assign)).toMatchObject({ disposition: "RECORDED", replayed: true });
    const complete = {
      invoiceId: invoiceA, disputeId: "usd-dispute", action: "COMPLETE_FOLLOW_UP", expectedVersion: 2,
      followUpId: thirdKey, idempotencyKey: firstKey, note: "Confirmed the fixture record",
    };
    expect(reviewer.disputes.record(complete).disposition).toBe("FOLLOW_UP_ASSIGNED_TO_OTHER_REVIEWER");
    expect(reviewer.disputes.report({ assignedToMe: true })).toMatchObject({ rows: [] });
    expect(peer.report({ assignedToMe: true })).toMatchObject({ rows: [{ disputeId: "usd-dispute", workflowVersion: 2 }] });
    expect(peer.record(complete).disposition).toBe("RECORDED");
    expect(peer.report({ assignedToMe: true })).toMatchObject({ rows: [], totals: { overdueFollowUps: 0 } });
    expect(peer.read(invoiceA, "usd-dispute")).toMatchObject({
      followUps: [{ status: "COMPLETED", completedBy: "peer-reviewer-a" }],
      history: [{ command: { action: "REQUEST_FOLLOW_UP" } }, { command: { action: "ASSIGN_FOLLOW_UP" } }, { command: { action: "COMPLETE_FOLLOW_UP" } }],
    });
  });

  it("reports a reopened exception without double-counting prior closeout snapshots", () => {
    const { reviewer, peer, request, close, resolveLoss } = reportFixture();
    resolveLoss();
    expect(peer.record(close).disposition).toBe("RECORDED");
    expect(reviewer.disputes.record({ ...request, expectedVersion: 1 }).disposition).toBe("RECORDED");
    expect(peer.report({ view: "RECONCILED" })).toMatchObject({ rows: [] });
    expect(peer.report({ view: "EXCEPTIONS" })).toMatchObject({
      rows: [
        { disputeId: "usd-dispute", status: "FOLLOW_UP_PENDING", postedChangeCents: 4000, reconciledCents: null },
        { disputeId: "cad-dispute", status: "OUTCOME_PENDING" },
      ],
    });
    expect(peer.read(invoiceA, "usd-dispute")?.history[0].closeout?.matchedChangeCents).toBe(4000);
  });
  it("uses UTC calendar days and filters aging buckets without treating due today as overdue", () => {
    const { reviewer, request, moveTimeTo } = reportFixture();
    reviewer.disputes.record({ ...request, dueDate: "2026-12-27" });
    moveTimeTo("2026-12-26T23:59:59.999Z");
    expect(reviewer.disputes.report({ agingBucket: "DAYS_0_7" })).toMatchObject({
      rows: [{ exceptionAge: { days: 7, bucket: "DAYS_0_7" } }, { exceptionAge: { days: 7 } }],
      totals: { byExceptionAge: { DAYS_0_7: 2 } },
    });
    moveTimeTo("2026-12-27T00:00:00Z");
    expect(reviewer.disputes.report({ agingBucket: "DAYS_0_7" })).toMatchObject({ rows: [] });
    expect(reviewer.disputes.report({ agingBucket: "DAYS_8_30" })).toMatchObject({
      rows: [{ exceptionAge: { days: 8 }, followUps: [{ status: "OPEN", daysOverdue: 0 }] }, {}],
    });
    moveTimeTo("2027-01-19T00:00:00Z");
    expect(reviewer.disputes.report({ agingBucket: "DAYS_31_60" })).toMatchObject({
      rows: [{ exceptionAge: { days: 31 }, followUps: [{ status: "OVERDUE", daysOverdue: 23 }] }, {}],
    });
    moveTimeTo("2027-02-18T00:00:00Z");
    expect(reviewer.disputes.report({ agingBucket: "DAYS_61_PLUS" })).toMatchObject({
      totals: { byExceptionAge: { DAYS_61_PLUS: 2 }, overdueFollowUps: 1 },
    });
  });

  it("starts a new aging period for a reopened exception and keeps the older unresolved dispute age", () => {
    const { reviewer, peer, request, close, resolveLoss, moveTimeTo } = reportFixture();
    moveTimeTo("2027-01-19T10:00:00Z");
    resolveLoss();
    expect(peer.record(close).disposition).toBe("RECORDED");
    expect(peer.report({ view: "RECONCILED" })).toMatchObject({ rows: [{ exceptionAge: null }] });
    expect(reviewer.disputes.record({
      ...request, expectedVersion: 1, dueDate: "2027-01-21",
    }).disposition).toBe("RECORDED");
    moveTimeTo("2027-01-20T01:00:00Z");
    expect(peer.report({ view: "EXCEPTIONS" })).toMatchObject({
      rows: [
        { disputeId: "usd-dispute", exceptionAge: { since: "2027-01-19T10:00:00.000Z", days: 1 } },
        { disputeId: "cad-dispute", exceptionAge: { since: firstTime, days: 32 } },
      ],
    });
  });

  it("exports the filtered account snapshot with safe CSV cells, and records only an account-scoped receipt", () => {
    const formula = '=HYPERLINK("https://example.invalid")';
    const { sandbox, reviewer, peer, moveTimeTo } = reportFixture(formula);
    const assigned = {
      invoiceId: invoiceA, disputeId: formula, expectedVersion: 0, idempotencyKey: thirdKey,
      action: "REQUEST_FOLLOW_UP", dueDate: "2026-12-19", assigneeId: "reviewer-a", note: "Private sandbox follow-up note",
    };
    expect(reviewer.disputes.record(assigned).disposition).toBe("RECORDED");
    expect(peer.record({
      ...assigned, expectedVersion: 1, idempotencyKey: secondKey, assigneeId: "peer-reviewer-a",
    }).disposition).toBe("RECORDED");
    moveTimeTo("2026-12-20T00:00:00Z");
    const filters = { view: "EXCEPTIONS", agingBucket: "DAYS_0_7", assignedToMe: true };
    const exported = reviewer.disputes.exportReport("DISPUTES", filters);
    if (exported.disposition !== "EXPORTED") throw new Error("Missing reconciliation export.");
    expect(exported.filename).toBe("sandbox-reconciliation-disputes-2026-12-20.csv");
    expect(exported.csv).toContain('"' + "'" + formula.replaceAll('"', '""') + '"');
    expect(exported.csv).not.toContain("other-account");
    expect(exported.csv).not.toContain("cad-dispute");
    expect(exported.csv).not.toContain("Private sandbox follow-up note");
    expect(exported.receipt).toMatchObject({ reviewerId: "reviewer-a", rowCount: 1, filters });

    const tasks = reviewer.disputes.exportReport("FOLLOW_UPS", filters);
    if (tasks.disposition !== "EXPORTED") throw new Error("Missing follow-up export.");
    expect(tasks.receipt.rowCount).toBe(1);
    expect(tasks.csv).toContain('"2026-12-19","OVERDUE","1"');
    expect(tasks.csv).not.toContain("peer-reviewer-a");
    expect(peer.exportHistory()).toEqual([exported.receipt, tasks.receipt]);
    expect(sandbox.forReviewer("reviewer-b").disputes.exportHistory()).toEqual([]);
    expect(peer.exportReport("UNKNOWN").disposition).toBe("INVALID_EXPORT");
    expect(peer.exportReport("DISPUTES", { customerAccountId: "customer-b" }).disposition).toBe("INVALID_EXPORT");
    expect(peer.exportHistory()).toHaveLength(2);
  });

});

describe("sandbox exception escalation and resolution", () => {
  function fixture() {
    const { a, sandbox, moveTimeTo } = fixtures();
    const payment = {
      providerAccountId: "synthetic:customer-a", providerPaymentId: a.openCheckout({
        invoiceId: invoiceA, idempotencyKey: firstKey,
      }).providerSessionId, amountCents: 14520, currency: "USD", requestId: firstKey,
    };
    const reviewer = sandbox.forReviewer("reviewer-a");
    const peer = sandbox.forReviewer("peer-reviewer-a").disputes;
    sandbox.receiveSettlement({ ...payment, providerEventId: "settled", status: "SETTLED" });
    expect(reviewer.resolve({
      invoiceId: invoiceA, providerPaymentId: payment.providerPaymentId, providerEventId: "settled",
      expectedInvoiceRevision: 0, decision: "APPLY_SETTLEMENT", rationale: "Matched settlement", idempotencyKey: firstKey,
    }).disposition).toBe("RECORDED");
    const dispute = {
      ...payment, providerDisputeId: "escalation-dispute", providerEventId: "opened", status: "OPEN", amountCents: 4000,
    };
    sandbox.receiveDispute(dispute);
    const workflow = { invoiceId: invoiceA, disputeId: dispute.providerDisputeId };
    const open = {
      ...workflow, action: "ESCALATE_EXCEPTION", reason: "OUTCOME_PENDING", priority: "URGENT",
      assigneeId: "reviewer-a", dueDate: "2026-12-19", note: "Obtain confirmation of the final outcome",
      idempotencyKey: firstKey, expectedVersion: 0,
    };
    const acknowledge = {
      ...workflow, action: "ACKNOWLEDGE_ESCALATION", escalationId: firstKey,
      note: "I will verify the outcome", idempotencyKey: secondKey, expectedVersion: 1,
    };
    const resolve = {
      ...workflow, action: "RESOLVE_ESCALATION", escalationId: firstKey,
      note: "Confirmed the current outcome", idempotencyKey: thirdKey, expectedVersion: 2,
    };
    function recordWin() {
      sandbox.receiveDispute({ ...dispute, providerEventId: "won", status: "WON" });
      expect(reviewer.resolve({
        invoiceId: invoiceA, providerPaymentId: payment.providerPaymentId, providerEventId: "won",
        expectedInvoiceRevision: 1, decision: "RECORD_DISPUTE_OUTCOME", rationale: "Confirmed win", idempotencyKey: secondKey,
      }).disposition).toBe("RECORDED");
    }
    return {
      sandbox, reviewer, peer, moveTimeTo, workflow, open, acknowledge, resolve, recordWin,
      read: () => peer.read(invoiceA, dispute.providerDisputeId),
    };
  }

  it("deduplicates active escalations, tracks overdue workload, and requires an independent resolution after the blocker clears", () => {
    const { sandbox, reviewer, peer, moveTimeTo, open, acknowledge, resolve, recordWin, read, workflow } = fixture();
    expect(sandbox.forReviewer("reviewer-b").disputes.record(open).disposition).toBe("DISPUTE_UNAVAILABLE");
    expect(reviewer.disputes.record({ ...open, assigneeId: "reviewer-b" }).disposition).toBe("ASSIGNEE_UNAVAILABLE");
    expect(reviewer.disputes.record({ ...open, reason: "OUTCOME_CONFLICT" }).disposition).toBe("EXCEPTION_UNAVAILABLE");
    expect(reviewer.disputes.record(open)).toMatchObject({ disposition: "RECORDED", entry: { escalation: { id: firstKey } } });
    expect(reviewer.disputes.record(open)).toMatchObject({ disposition: "RECORDED", replayed: true });
    expect(reviewer.disputes.record({ ...open, expectedVersion: 1, idempotencyKey: crypto.randomUUID() }).disposition)
      .toBe("ESCALATION_ALREADY_OPEN");
    expect(peer.record({ ...resolve, expectedVersion: 1 }).disposition).toBe("ACKNOWLEDGMENT_REQUIRED");
    expect(peer.record(acknowledge).disposition).toBe("ESCALATION_ASSIGNED_TO_OTHER_REVIEWER");
    expect(reviewer.disputes.record(acknowledge).disposition).toBe("RECORDED");
    expect(peer.record(resolve).disposition).toBe("EXCEPTION_STILL_ACTIVE");
    moveTimeTo("2026-12-20T00:00:00Z");
    expect(reviewer.disputes.report({ assignedToMe: true, escalatedOnly: true })).toMatchObject({
      rows: [{ escalations: [{ status: "ACKNOWLEDGED", overdue: true, ageDays: 1 }] }],
      totals: { openEscalations: 1, urgentEscalations: 1, overdueEscalations: 1 },
    });
    expect(peer.report({ assignedToMe: true })).toMatchObject({ rows: [] });

    recordWin();
    const close = {
      ...workflow, action: "RECORD_CLOSEOUT", providerEventId: "won", expectedInvoiceRevision: 1,
      submissionDisposition: "NO_SUBMISSION", note: "Reconciled zero adjustment",
      expectedVersion: 2, idempotencyKey: crypto.randomUUID(),
    };
    expect(peer.record(close).disposition).toBe("ESCALATION_PENDING");
    expect(reviewer.disputes.record(resolve).disposition).toBe("INDEPENDENT_REVIEW_REQUIRED");
    expect(peer.record(resolve)).toMatchObject({
      disposition: "RECORDED", entry: { escalation: { resolution: "CLEARED", resolvedBy: "peer-reviewer-a" } },
    });
    expect(peer.record(resolve)).toMatchObject({ disposition: "RECORDED", replayed: true });
    expect(peer.record({ ...close, expectedVersion: 3 }).disposition).toBe("RECORDED");
    expect(read()).toMatchObject({ closeout: { status: "RECONCILED" }, escalations: [{ status: "RESOLVED", ageDays: 1 }] });
    expect(peer.report({ escalatedOnly: true })).toMatchObject({ rows: [], totals: { openEscalations: 0 } });
    expect(reviewer.queue(invoiceA)).toMatchObject({ invoice: { remainingCents: 0 } });
  });

  it("requires renewed acknowledgment after handoff and keeps the assignment history", () => {
    const { reviewer, peer, workflow, open, acknowledge, resolve, recordWin, read } = fixture();
    reviewer.disputes.record(open);
    reviewer.disputes.record(acknowledge);
    const assign = {
      ...workflow, action: "ASSIGN_ESCALATION", escalationId: firstKey, assigneeId: "peer-reviewer-a",
      note: "Handed off the exception", expectedVersion: 2, idempotencyKey: thirdKey,
    };
    expect(reviewer.disputes.record({ ...assign, assigneeId: "viewer" }).disposition).toBe("ASSIGNEE_UNAVAILABLE");
    expect(reviewer.disputes.record(assign)).toMatchObject({
      disposition: "RECORDED", entry: { escalation: { assigneeId: "peer-reviewer-a" } },
    });
    expect(read()?.escalations[0]).toMatchObject({ status: "OPEN" });
    expect(reviewer.disputes.report({ assignedToMe: true })).toMatchObject({ rows: [] });
    expect(peer.report({ assignedToMe: true })).toMatchObject({ rows: [{ escalations: [{ assigneeId: "peer-reviewer-a" }] }] });
    recordWin();
    expect(reviewer.disputes.record({ ...resolve, expectedVersion: 3, idempotencyKey: crypto.randomUUID() }).disposition).toBe("ACKNOWLEDGMENT_REQUIRED");
    expect(peer.record({ ...acknowledge, expectedVersion: 3, idempotencyKey: crypto.randomUUID() }).disposition).toBe("RECORDED");
    expect(reviewer.disputes.record({ ...resolve, expectedVersion: 4, idempotencyKey: crypto.randomUUID() }).disposition).toBe("RECORDED");
    expect(read()?.history.map(entry => entry.escalation?.assigneeId))
      .toEqual(["reviewer-a", "reviewer-a", "peer-reviewer-a", "peer-reviewer-a", "peer-reviewer-a"]);
  });

  it("records a rejected submission exception independently after financial review is complete", () => {
    const { sandbox, reviewer, peer, workflow, open, recordWin } = fixture();
    reviewer.disputes.record({
      ...workflow, action: "PREPARE_PACKET", expectedVersion: 0, idempotencyKey: crypto.randomUUID(),
      referenceIds: ["invoice-record", "payment-record"],
    });
    peer.record({
      ...workflow, action: "MARK_READY", expectedVersion: 1, idempotencyKey: crypto.randomUUID(), note: "Checked packet",
    });
    const queue = reviewer.disputes.record({
      ...workflow, action: "QUEUE_SUBMISSION", expectedVersion: 2, idempotencyKey: crypto.randomUUID(),
    });
    if (queue.disposition !== "RECORDED" || !queue.entry.submissionId) throw new Error("Missing submission.");
    const sent = sandbox.dispatchDisputeSubmission(queue.entry.submissionId);
    if (sent.disposition !== "SUBMITTED") throw new Error("Missing receipt.");
    sandbox.receiveDisputeSubmissionStatus({
      submissionId: queue.entry.submissionId, receiptId: sent.receiptId, disputeId: workflow.disputeId,
      providerAccountId: "synthetic:customer-a", eventId: "rejected", status: "REJECTED",
    });
    expect(reviewer.disputes.record({ ...open, expectedVersion: 3, reason: "SUBMISSION_UNSUCCESSFUL" }).disposition).toBe("RECORDED");
    reviewer.disputes.record({
      ...workflow, action: "ACKNOWLEDGE_ESCALATION", expectedVersion: 4,
      escalationId: firstKey, idempotencyKey: secondKey, note: "Reviewed rejection",
    });
    const resolution = {
      ...workflow, action: "RESOLVE_ESCALATION", expectedVersion: 5, escalationId: firstKey,
      idempotencyKey: thirdKey, note: "Recorded rejection as a submission exception", acceptUnsuccessfulSubmission: true,
    };
    expect(peer.record(resolution).disposition).toBe("SUBMISSION_EXCEPTION_UNAVAILABLE");
    recordWin();
    expect(peer.record(resolution)).toMatchObject({
      disposition: "RECORDED", entry: { escalation: { resolution: "SUBMISSION_EXCEPTION_ACCEPTED" } },
    });
    expect(peer.read(invoiceA, workflow.disputeId)).toMatchObject({ submissions: [{ status: "REJECTED" }] });
  });

  it("does not use the submission exception to bypass an unresolved financial blocker", () => {
    const { reviewer, peer, open, acknowledge, resolve, read } = fixture();
    reviewer.disputes.record(open);
    reviewer.disputes.record(acknowledge);
    expect(peer.record({ ...resolve, acceptUnsuccessfulSubmission: true }).disposition).toBe("SUBMISSION_EXCEPTION_UNAVAILABLE");
    expect(read()).toMatchObject({ escalations: [{ status: "ACKNOWLEDGED" }], closeoutBlockedByEscalation: true });
  });
});

describe("sandbox escalation reminders and overdue follow-up", () => {
  function fixture() {
    const { a, sandbox, moveTimeTo } = fixtures();
    const payment = {
      providerAccountId: "synthetic:customer-a",
      providerPaymentId: a.openCheckout({ invoiceId: invoiceA, idempotencyKey: firstKey }).providerSessionId,
      requestId: firstKey, amountCents: 4000, currency: "USD",
    };
    const dispute = { ...payment, providerDisputeId: "reminder-dispute", providerEventId: "opened", status: "OPEN" };
    sandbox.receiveDispute(dispute);
    const reviewer = sandbox.forReviewer("reviewer-a").disputes;
    const peer = sandbox.forReviewer("peer-reviewer-a").disputes;
    const scope = { invoiceId: invoiceA, disputeId: dispute.providerDisputeId };
    const escalate = {
      ...scope, expectedVersion: 0, action: "ESCALATE_EXCEPTION", reason: "OUTCOME_PENDING", priority: "URGENT",
      dueDate: "2026-12-21", assigneeId: "reviewer-a", idempotencyKey: firstKey, note: "Track final dispute outcome",
    };
    const followUp = {
      ...scope, expectedVersion: 1, action: "REQUEST_FOLLOW_UP", dueDate: "2026-12-21",
      assigneeId: "peer-reviewer-a", idempotencyKey: secondKey, note: "Check the synthetic evidence record",
    };
    return {
      sandbox, reviewer, peer, dispute, scope, escalate, followUp, moveTimeTo,
      run: () => sandbox.runDisputeReminders("customer-a"),
    };
  }

  it("uses UTC lead windows and overdue cadence without double-creating reminders", () => {
    const { reviewer, peer, escalate, followUp, run, moveTimeTo } = fixture();
    expect(reviewer.record(escalate).disposition).toBe("RECORDED");
    expect(reviewer.record(followUp).disposition).toBe("RECORDED");
    expect(run()).toMatchObject({ checked: 2, created: [{ stage: "DUE_SOON", target: { kind: "ESCALATION" } }] });
    expect(run().created).toHaveLength(0);
    moveTimeTo("2026-12-20T00:00:00Z");
    expect(run().created).toMatchObject([{ stage: "DUE_SOON", target: { kind: "FOLLOW_UP" } }]);
    moveTimeTo("2026-12-21T23:59:59.999Z");
    expect(run().created).toHaveLength(0);
    moveTimeTo("2026-12-22T00:00:00Z");
    expect(run().created).toMatchObject([{ stage: "OVERDUE", daysOverdue: 1 }, { stage: "OVERDUE", daysOverdue: 1 }]);
    expect(run().created).toHaveLength(0);
    moveTimeTo("2026-12-23T00:00:00Z");
    expect(run().created).toMatchObject([{ target: { kind: "ESCALATION" }, daysOverdue: 2 }]);
    expect(reviewer.reminders.inbox()).toMatchObject([{ status: "UNREAD", stage: "OVERDUE", daysOverdue: 2 }]);
    expect(peer.reminders.inbox()).toMatchObject([{ status: "UNREAD", stage: "OVERDUE", daysOverdue: 1 }]);
    moveTimeTo("2026-12-25T00:00:00Z");
    expect(run().created).toMatchObject([{ target: { kind: "ESCALATION" } }, { target: { kind: "FOLLOW_UP" } }]);
    expect(reviewer.reminders.inbox(true)).toHaveLength(4);
  });

  it("scopes acknowledgment to the recipient and leaves the work item open", () => {
    const { sandbox, reviewer, peer, escalate, scope, run } = fixture();
    reviewer.record(escalate);
    const [reminder] = run().created;
    expect(sandbox.runDisputeReminders("customer-b")).toMatchObject({ checked: 0, created: [] });
    expect(sandbox.forReviewer("reviewer-b").disputes.reminders.inbox(true)).toEqual([]);
    expect(sandbox.forReviewer("reviewer-b").disputes.reminders.acknowledge(reminder.id).disposition).toBe("REMINDER_UNAVAILABLE");
    expect(peer.reminders.acknowledge(reminder.id).disposition).toBe("REMINDER_UNAVAILABLE");
    expect(reviewer.reminders.acknowledge(reminder.id)).toMatchObject({ disposition: "ACKNOWLEDGED", replayed: false });
    expect(reviewer.reminders.acknowledge(reminder.id)).toMatchObject({ disposition: "ACKNOWLEDGED", replayed: true });
    expect(reviewer.reminders.inbox()).toMatchObject([{ status: "ACKNOWLEDGED" }]);
    expect(reviewer.read(scope.invoiceId, scope.disputeId)).toMatchObject({ version: 1, escalations: [{ status: "OPEN" }] });
  });

  it("retires stale reminders at handoff and gives the returning owner a fresh assignment", () => {
    const { reviewer, peer, escalate, scope, run } = fixture();
    reviewer.record(escalate);
    const [original] = run().created;
    const handoff = {
      ...scope, action: "ASSIGN_ESCALATION", escalationId: firstKey, assigneeId: "peer-reviewer-a",
      idempotencyKey: secondKey, expectedVersion: 1, note: "Transferred the case",
    };
    expect(reviewer.record(handoff).disposition).toBe("RECORDED");
    expect(reviewer.reminders.inbox()).toEqual([]);
    expect(reviewer.reminders.acknowledge(original.id).disposition).toBe("REMINDER_INACTIVE");
    expect(run().created).toMatchObject([{ target: { assigneeId: "peer-reviewer-a" } }]);
    expect(peer.record({ ...handoff, assigneeId: "reviewer-a", expectedVersion: 2, idempotencyKey: thirdKey }).disposition).toBe("RECORDED");
    const [returned] = run().created;
    expect(returned.target.assigneeId).toBe("reviewer-a");
    expect(returned.id).not.toBe(original.id);
    expect(peer.reminders.inbox()).toEqual([]);
    expect(reviewer.reminders.inbox()).toMatchObject([{ id: returned.id }]);
  });

  it("stops creating reminders for completed follow-ups and resolved escalations", () => {
    const { sandbox, reviewer, peer, dispute, scope, escalate, followUp, run, moveTimeTo } = fixture();
    reviewer.record(escalate);
    reviewer.record(followUp);
    moveTimeTo("2026-12-22T00:00:00Z");
    expect(run().created).toHaveLength(2);
    const complete = {
      ...scope, action: "COMPLETE_FOLLOW_UP", followUpId: secondKey, expectedVersion: 2,
      idempotencyKey: thirdKey, note: "Confirmed the fixture",
    };
    expect(peer.record(complete).disposition).toBe("RECORDED");
    expect(peer.reminders.inbox()).toEqual([]);
    expect(reviewer.record({
      ...scope, action: "ACKNOWLEDGE_ESCALATION", escalationId: firstKey, expectedVersion: 3,
      idempotencyKey: crypto.randomUUID(), note: "Investigated the case",
    }).disposition).toBe("RECORDED");
    sandbox.receiveDispute({ ...dispute, providerEventId: "win", status: "WON" });
    expect(peer.record({
      ...scope, action: "RESOLVE_ESCALATION", escalationId: firstKey, expectedVersion: 4,
      idempotencyKey: crypto.randomUUID(), note: "Outcome confirmed",
    }).disposition).toBe("RECORDED");
    moveTimeTo("2026-12-26T00:00:00Z");
    expect(run()).toMatchObject({ checked: 0, created: [] });
    expect(reviewer.reminders.inbox()).toEqual([]);
    expect(reviewer.reminders.inbox(true)).toMatchObject([{ status: "INACTIVE" }]);
  });
  it("pages and filters personal reminder history while retaining acknowledgment after a reminder is superseded", () => {
    const { sandbox, reviewer, peer, scope, escalate, followUp, run, moveTimeTo } = fixture();
    reviewer.record(escalate);
    reviewer.record(followUp);
    const [first] = run().created;
    expect(reviewer.reminders.acknowledge(first.id).disposition).toBe("ACKNOWLEDGED");
    moveTimeTo("2026-12-22T00:00:00Z");
    const [overdue] = run().created;
    moveTimeTo("2026-12-23T00:00:00Z");
    const [successor] = run().created;

    expect(reviewer.reminders.history({ invoiceId: invoiceA.toUpperCase(), pageSize: 1, page: 2 })).toMatchObject({
      disposition: "HISTORY", page: 2, pageSize: 1, total: 3,
      rows: [{ id: overdue.id, status: "INACTIVE", inactiveReason: "SUPERSEDED" }],
    });
    expect(reviewer.reminders.history({
      disputeId: scope.disputeId, kind: "ESCALATION", acknowledgment: "ACKNOWLEDGED", through: "2026-12-19",
    })).toMatchObject({
      total: 1, rows: [{ id: first.id, status: "INACTIVE", inactiveReason: "SUPERSEDED", acknowledgedAt: firstTime }],
    });
    expect(reviewer.reminders.history({
      stage: "OVERDUE", acknowledgment: "UNACKNOWLEDGED", from: "2026-12-23", through: "2026-12-23",
    })).toMatchObject({ total: 1, rows: [{ id: successor.id, status: "UNREAD", inactiveReason: null }] });
    expect(peer.reminders.history()).toMatchObject({ total: 1, rows: [{ target: { kind: "FOLLOW_UP" } }] });
    expect(sandbox.forReviewer("reviewer-b").disputes.reminders.history()).toMatchObject({ total: 0, rows: [] });
    expect(reviewer.reminders.history({ from: "2026-12-24", through: "2026-12-23" }).disposition).toBe("INVALID_FILTER");
    expect(reviewer.reminders.history({ reviewerId: "peer-reviewer-a" }).disposition).toBe("INVALID_FILTER");
  });

  it("reports overdue escalations with their current owner's reminder status and exports the same filtered rows", () => {
    const { sandbox, reviewer, peer, scope, escalate, run, moveTimeTo } = fixture();
    reviewer.record(escalate);
    const otherPayment = sandbox.forActor("payer-a").openCheckout({ invoiceId: invoiceCadA, idempotencyKey: secondKey });
    sandbox.receiveDispute({
      providerAccountId: "synthetic:customer-a", providerPaymentId: otherPayment.providerSessionId,
      requestId: secondKey, amountCents: 1000, currency: "CAD", providerDisputeId: "other-reminder-dispute",
      providerEventId: "other-opened", status: "OPEN",
    });
    peer.record({
      ...escalate, invoiceId: invoiceCadA, disputeId: "other-reminder-dispute", priority: "STANDARD",
      dueDate: "2026-12-20", assigneeId: "peer-reviewer-a", idempotencyKey: thirdKey,
    });
    moveTimeTo("2026-12-21T23:59:59.999Z");
    expect(reviewer.overdueEscalations()).toMatchObject({ rows: [{ invoiceId: invoiceCadA, daysOverdue: 1, reminder: null }] });
    moveTimeTo("2026-12-22T00:00:00Z");
    expect(reviewer.overdueEscalations()).toMatchObject({ totals: { overdue: 2, noReminder: 2 } });
    const [urgent] = run().created;
    expect(reviewer.reminders.acknowledge(urgent.id).disposition).toBe("ACKNOWLEDGED");
    expect(reviewer.overdueEscalations()).toMatchObject({
      rows: [
        {
          invoiceId: invoiceA, disputeId: scope.disputeId, priority: "URGENT", daysOverdue: 1,
          reminder: { stage: "OVERDUE", acknowledgedAt: "2026-12-22T00:00:00.000Z", count: 1 },
        },
        { invoiceId: invoiceCadA, priority: "STANDARD", daysOverdue: 2, reminder: { acknowledgedAt: null } },
      ],
      totals: { overdue: 2, urgent: 1, awaitingEscalationAcknowledgment: 2, noReminder: 0, unreadReminder: 1 },
    });
    expect(peer.overdueEscalations({ assignedToMe: true })).toMatchObject({ rows: [{ invoiceId: invoiceCadA }] });
    expect(sandbox.forReviewer("reviewer-b").disputes.overdueEscalations()).toMatchObject({ rows: [] });
    const result = reviewer.exportReport("OVERDUE_ESCALATIONS", { assignedToMe: true });
    if (result.disposition !== "EXPORTED") throw new Error("Missing overdue escalation export.");
    expect(result.receipt).toMatchObject({ rowCount: 1, kind: "OVERDUE_ESCALATIONS" });
    expect(result.csv).toContain('"Latest reminder UTC","Latest reminder stage","Reminder acknowledged UTC","Reminder count"');
    expect(result.csv).toContain('"OVERDUE","2026-12-22T00:00:00.000Z","1"');
    expect(result.csv).not.toContain("other-reminder-dispute");
  });

  it("keeps prior ownership in the reminder archive but removes it from the current overdue row on handoff", () => {
    const { reviewer, peer, scope, escalate, run, moveTimeTo } = fixture();
    reviewer.record(escalate);
    moveTimeTo("2026-12-22T00:00:00Z");
    const [previous] = run().created;
    expect(reviewer.reminders.acknowledge(previous.id).disposition).toBe("ACKNOWLEDGED");
    expect(reviewer.record({
      ...scope, action: "ASSIGN_ESCALATION", escalationId: firstKey, assigneeId: "peer-reviewer-a",
      expectedVersion: 1, idempotencyKey: secondKey, note: "Transfer the overdue escalation",
    }).disposition).toBe("RECORDED");
    expect(reviewer.reminders.history()).toMatchObject({
      rows: [{ id: previous.id, inactiveReason: "ASSIGNMENT_ENDED", acknowledgedAt: "2026-12-22T00:00:00.000Z" }],
    });
    expect(peer.overdueEscalations({ assignedToMe: true })).toMatchObject({
      rows: [{ assigneeId: "peer-reviewer-a", reminder: null }], totals: { noReminder: 1 },
    });
    run();
    expect(peer.overdueEscalations({ assignedToMe: true })).toMatchObject({
      rows: [{ assigneeId: "peer-reviewer-a", reminder: { count: 1, acknowledgedAt: null } }],
    });
  });

});

describe("sandbox overdue follow-up and reviewer workload", () => {
  function fixture() {
    const { a, sandbox, moveTimeTo } = fixtures();
    const payment = {
      providerAccountId: "synthetic:customer-a", providerPaymentId: a.openCheckout({
        invoiceId: invoiceA, idempotencyKey: firstKey,
      }).providerSessionId, amountCents: 4000, currency: "USD", requestId: firstKey,
    };
    const dispute = { ...payment, providerDisputeId: "workload-dispute", providerEventId: "opened", status: "OPEN" };
    sandbox.receiveDispute(dispute);
    const reviewer = sandbox.forReviewer("reviewer-a").disputes;
    const peer = sandbox.forReviewer("peer-reviewer-a").disputes;
    const scope = { invoiceId: invoiceA, disputeId: dispute.providerDisputeId };
    const escalation = {
      ...scope, action: "ESCALATE_EXCEPTION", expectedVersion: 0, idempotencyKey: firstKey,
      reason: "OUTCOME_PENDING", priority: "URGENT", assigneeId: "reviewer-a", dueDate: "2026-12-19",
      note: "Confirm dispute outcome",
    };
    expect(reviewer.record(escalation).disposition).toBe("RECORDED");
    const followUp = {
      ...scope, action: "REQUEST_FOLLOW_UP", expectedVersion: 1, escalationId: firstKey,
      idempotencyKey: secondKey, dueDate: "2026-12-20", note: "Check synthetic provider status",
    };
    return { sandbox, reviewer, peer, dispute, scope, followUp, moveTimeTo };
  }

  it("links one outstanding follow-up to an overdue escalation and shows it in the report and CSV", () => {
    const { sandbox, reviewer, peer, followUp, moveTimeTo } = fixture();
    expect(reviewer.record(followUp).disposition).toBe("OVERDUE_ESCALATION_UNAVAILABLE");
    moveTimeTo("2026-12-20T00:00:00Z");
    expect(reviewer.record({ ...followUp, escalationId: thirdKey }).disposition).toBe("OVERDUE_ESCALATION_UNAVAILABLE");
    expect(reviewer.record({ ...followUp, assigneeId: "reviewer-b" }).disposition).toBe("ASSIGNEE_UNAVAILABLE");
    expect(sandbox.forReviewer("reviewer-b").disputes.record(followUp).disposition).toBe("DISPUTE_UNAVAILABLE");
    expect(reviewer.record(followUp)).toMatchObject({ disposition: "RECORDED", replayed: false });
    expect(reviewer.record(followUp)).toMatchObject({ disposition: "RECORDED", replayed: true });
    expect(peer.record({ ...followUp, expectedVersion: 2, idempotencyKey: thirdKey }).disposition)
      .toBe("ESCALATION_FOLLOW_UP_ALREADY_OPEN");
    expect(peer.overdueEscalations()).toMatchObject({
      rows: [{ escalationId: firstKey, linkedFollowUps: [{ id: secondKey, assigneeId: "reviewer-a", dueDate: "2026-12-20" }] }],
    });
    const exported = reviewer.exportReport("OVERDUE_ESCALATIONS");
    if (exported.disposition !== "EXPORTED") throw new Error("Missing escalation export.");
    expect(exported.csv).toContain('"Open linked follow-ups"');
    expect(exported.csv).not.toContain(followUp.note);
  });

  it("tracks actual owners, unassigned work, and overdue counts through a linked follow-up handoff", () => {
    const { sandbox, reviewer, peer, scope, followUp, moveTimeTo } = fixture();
    moveTimeTo("2026-12-20T00:00:00Z");
    reviewer.record(followUp);
    expect(peer.record({
      ...scope, action: "REQUEST_FOLLOW_UP", expectedVersion: 2, idempotencyKey: thirdKey,
      dueDate: "2026-12-21", note: "Unassigned fixture follow-up",
    }).disposition).toBe("RECORDED");
    expect(reviewer.workload({ scope: "MINE" })).toMatchObject({
      reviewers: [{
        reviewerId: "reviewer-a",
        totals: { openEscalations: 1, openFollowUps: 1, overdue: 1, dueToday: 1, linkedFollowUps: 1 },
      }],
    });
    expect(peer.workload({ scope: "MINE" })).toMatchObject({ reviewers: [] });

    expect(reviewer.record({
      ...scope, action: "ASSIGN_FOLLOW_UP", expectedVersion: 3, idempotencyKey: crypto.randomUUID(),
      followUpId: secondKey, assigneeId: "peer-reviewer-a", note: "Transfer linked follow-up",
    }).disposition).toBe("RECORDED");
    moveTimeTo("2026-12-21T00:00:00Z");
    expect(peer.workload({ scope: "MINE", kind: "FOLLOW_UP", overdueOnly: true })).toMatchObject({
      reviewers: [{
        reviewerId: "peer-reviewer-a", totals: { overdue: 1, linkedFollowUps: 1 },
        items: [{ id: secondKey, escalationId: firstKey }],
      }],
    });
    expect(peer.workload()).toMatchObject({
      reviewers: [
        { reviewerId: null, totals: { openFollowUps: 1, dueToday: 1 } },
        { reviewerId: "peer-reviewer-a", totals: { openFollowUps: 1, openEscalations: 0 } },
        { reviewerId: "reviewer-a", totals: { openFollowUps: 0, openEscalations: 1, overdue: 1 } },
      ],
    });
    expect(sandbox.forReviewer("reviewer-b").disputes.workload()).toMatchObject({ reviewers: [] });
    expect(peer.workload({ customerAccountId: "customer-b" }).disposition).toBe("INVALID_FILTER");
    expect(reviewer.overdueEscalations()).toMatchObject({
      rows: [{ assigneeId: "reviewer-a", linkedFollowUps: [{ assigneeId: "peer-reviewer-a", status: "OVERDUE" }] }],
    });
  });

  it("requires linked work to be completed before resolving the escalation and removes completed work from workload", () => {
    const { sandbox, reviewer, peer, dispute, scope, followUp, moveTimeTo } = fixture();
    moveTimeTo("2026-12-20T00:00:00Z");
    reviewer.record(followUp);
    expect(reviewer.record({
      ...scope, action: "ACKNOWLEDGE_ESCALATION", expectedVersion: 2, idempotencyKey: thirdKey,
      escalationId: firstKey, note: "Acknowledged outcome delay",
    }).disposition).toBe("RECORDED");
    sandbox.receiveDispute({ ...dispute, providerEventId: "won", status: "WON" });
    const resolve = {
      ...scope, action: "RESOLVE_ESCALATION", expectedVersion: 3, idempotencyKey: crypto.randomUUID(),
      escalationId: firstKey, note: "Confirmed the synthetic outcome and completed follow-up",
    };
    expect(peer.record(resolve).disposition).toBe("ESCALATION_FOLLOW_UP_PENDING");
    expect(reviewer.record({
      ...scope, action: "COMPLETE_FOLLOW_UP", expectedVersion: 3, idempotencyKey: crypto.randomUUID(),
      followUpId: secondKey, note: "Verified the fixture",
    }).disposition).toBe("RECORDED");
    expect(peer.record({ ...resolve, expectedVersion: 4 }).disposition).toBe("RECORDED");
    expect(reviewer.workload()).toMatchObject({ reviewers: [] });
    expect(reviewer.read(invoiceA, scope.disputeId)).toMatchObject({
      followUps: [{ escalationId: firstKey, status: "COMPLETED" }],
      escalations: [{ status: "RESOLVED" }],
    });
  });
});

describe("sandbox workload balancing and confirmed reassignment", () => {
  function fixture() {
    const { a, sandbox, moveTimeTo } = fixtures();
    const checkout = a.openCheckout({ invoiceId: invoiceA, idempotencyKey: firstKey });
    const event = {
      providerAccountId: "synthetic:customer-a", providerPaymentId: checkout.providerSessionId,
      requestId: firstKey, amountCents: 4000, currency: "USD", providerDisputeId: "balancing",
      providerEventId: "opened", status: "OPEN",
    };
    sandbox.receiveDispute(event);
    const reviewer = sandbox.forReviewer("reviewer-a").disputes;
    const scope = { invoiceId: invoiceA, disputeId: event.providerDisputeId };
    const followUp = {
      ...scope, action: "REQUEST_FOLLOW_UP", expectedVersion: 0, idempotencyKey: firstKey,
      dueDate: "2026-12-19", note: "Check fixture evidence",
    };
    const escalation = {
      ...scope, action: "ESCALATE_EXCEPTION", expectedVersion: 0, idempotencyKey: firstKey,
      assigneeId: "reviewer-a", dueDate: "2026-12-19", reason: "OUTCOME_PENDING", priority: "URGENT",
      note: "Confirm disputed outcome",
    };
    return { a, sandbox, reviewer, scope, followUp, escalation, moveTimeTo };
  }

  it("previews allocation of unassigned work to an eligible idle reviewer and applies it once", () => {
    const { sandbox, reviewer, scope, followUp } = fixture();
    reviewer.record(followUp);
    const preview = reviewer.previewReassignment({ fromReviewerId: null });
    if (preview.disposition !== "PROPOSED") throw new Error("Missing reassignment proposal.");
    expect(preview.proposal.move).toMatchObject({
      fromReviewerId: null, toReviewerId: "payer-a", workflowVersion: 1,
      sourceOpenBefore: 1, sourceOpenAfter: 0, destinationOpenBefore: 0, destinationOpenAfter: 1,
      item: { kind: "FOLLOW_UP", id: firstKey },
    });
    expect(reviewer.read(invoiceA, scope.disputeId)).toMatchObject({ version: 1, followUps: [{ status: "OPEN" }] });
    expect(reviewer.workload()).toMatchObject({ reviewers: [{ reviewerId: null }] });
    const confirmation = { proposalId: preview.proposal.id, idempotencyKey: secondKey, note: "Assign previously unowned task" };
    expect(sandbox.forReviewer("peer-reviewer-a").disputes.applyReassignment(confirmation).disposition).toBe("PROPOSAL_UNAVAILABLE");
    expect(sandbox.forReviewer("reviewer-b").disputes.applyReassignment(confirmation).disposition).toBe("PROPOSAL_UNAVAILABLE");
    expect(reviewer.applyReassignment(confirmation)).toMatchObject({
      disposition: "APPLIED", replayed: false, entry: { command: { action: "ASSIGN_FOLLOW_UP", assigneeId: "payer-a" } },
    });
    expect(reviewer.applyReassignment(confirmation)).toMatchObject({ disposition: "APPLIED", replayed: true });
    expect(reviewer.applyReassignment({ ...confirmation, idempotencyKey: thirdKey }).disposition).toBe("PROPOSAL_ALREADY_APPLIED");
    expect(reviewer.workload()).toMatchObject({ reviewers: [{ reviewerId: "payer-a", totals: { openFollowUps: 1 } }] });
  });

  it("rebalances an urgent overdue escalation and resets acknowledgment and reminder ownership through the normal handoff", () => {
    const { sandbox, reviewer, scope, escalation, followUp, moveTimeTo } = fixture();
    reviewer.record(escalation);
    reviewer.record({
      ...scope, action: "ACKNOWLEDGE_ESCALATION", expectedVersion: 1, escalationId: firstKey,
      idempotencyKey: secondKey, note: "I own this escalation",
    });
    reviewer.record({ ...followUp, expectedVersion: 2, idempotencyKey: thirdKey, assigneeId: "reviewer-a" });
    moveTimeTo("2026-12-20T00:00:00Z");
    sandbox.runDisputeReminders("customer-a");
    const preview = reviewer.previewReassignment({ fromReviewerId: "reviewer-a" });
    if (preview.disposition !== "PROPOSED") throw new Error("Missing reassignment proposal.");
    expect(preview.proposal.move).toMatchObject({
      toReviewerId: "payer-a", sourceOpenBefore: 2, destinationOpenBefore: 0,
      item: { kind: "ESCALATION", urgent: true, overdue: true },
    });
    expect(reviewer.applyReassignment({
      proposalId: preview.proposal.id, idempotencyKey: crypto.randomUUID(), note: "Rebalance overdue queue",
    })).toMatchObject({
      disposition: "APPLIED", entry: { escalation: { assigneeId: "payer-a" } },
    });
    expect(reviewer.read(invoiceA, scope.disputeId)).toMatchObject({
      escalations: [{ status: "OPEN", assigneeId: "payer-a" }], followUps: [{ assigneeId: "reviewer-a" }],
    });
    expect(reviewer.reminders.history({ kind: "ESCALATION" })).toMatchObject({
      rows: [{ inactiveReason: "ASSIGNMENT_ENDED" }],
    });
    expect(sandbox.forReviewer("payer-a").disputes.overdueEscalations({ assignedToMe: true })).toMatchObject({
      rows: [{ reminder: null, status: "OPEN" }],
    });
    expect(reviewer.previewReassignment({ fromReviewerId: "reviewer-a" }).disposition).toBe("NO_BALANCING_MOVE");
  });

  it("requires a fresh preview if the proposed destination's workload changes on another invoice", () => {
    const { a, sandbox, reviewer, followUp } = fixture();
    reviewer.record(followUp);
    const preview = reviewer.previewReassignment();
    if (preview.disposition !== "PROPOSED") throw new Error("Missing reassignment proposal.");
    const session = a.openCheckout({ invoiceId: invoiceCadA, idempotencyKey: secondKey });
    sandbox.receiveDispute({
      providerAccountId: "synthetic:customer-a", providerPaymentId: session.providerSessionId, requestId: secondKey,
      amountCents: 1000, currency: "CAD", providerDisputeId: "other-workload", providerEventId: "other-opened", status: "OPEN",
    });
    reviewer.record({
      ...followUp, invoiceId: invoiceCadA, disputeId: "other-workload", idempotencyKey: secondKey, assigneeId: "payer-a",
    });
    expect(reviewer.applyReassignment({
      proposalId: preview.proposal.id, idempotencyKey: thirdKey, note: "Prior allocation",
    }).disposition).toBe("WORKLOAD_CHANGED");
    expect(reviewer.previewReassignment()).toMatchObject({
      disposition: "PROPOSED", proposal: { move: { toReviewerId: "peer-reviewer-a" } },
    });
  });

  it("leaves a balanced workload in place and rejects a reviewer outside the account", () => {
    const { reviewer, escalation } = fixture();
    reviewer.record(escalation);
    expect(reviewer.previewReassignment().disposition).toBe("NO_BALANCING_MOVE");
    expect(reviewer.previewReassignment({ fromReviewerId: "reviewer-b" }).disposition).toBe("REVIEWER_UNAVAILABLE");
    expect(reviewer.previewReassignment({ toReviewerId: "reviewer-b" }).disposition).toBe("INVALID_FILTER");
  });
});

describe("sandbox bulk reviewer reassignment", () => {
  function fixture() {
    const { a, sandbox, moveTimeTo } = fixtures();
    const reviewer = sandbox.forReviewer("reviewer-a").disputes;
    function open(invoiceId: string, requestId: string, disputeId: string, currency: string) {
      const checkout = a.openCheckout({ invoiceId, idempotencyKey: requestId });
      sandbox.receiveDispute({
        providerAccountId: "synthetic:customer-a", providerPaymentId: checkout.providerSessionId,
        requestId, currency, amountCents: 1000, providerDisputeId: disputeId, providerEventId: disputeId,
        status: "OPEN",
      });
      return { invoiceId, disputeId };
    }
    const usd = open(invoiceA, firstKey, "bulk-usd", "USD");
    const cad = open(invoiceCadA, secondKey, "bulk-cad", "CAD");
    function task(scope: typeof usd, expectedVersion: number, assigneeId?: string) {
      const idempotencyKey = crypto.randomUUID();
      const result = reviewer.record({
        ...scope, action: "REQUEST_FOLLOW_UP", expectedVersion, idempotencyKey,
        assigneeId, note: "Check synthetic evidence", dueDate: "2026-12-19",
      });
      if (result.disposition !== "RECORDED") throw new Error("Missing follow-up.");
      return idempotencyKey;
    }
    function preview(input: unknown = {}) {
      const result = reviewer.previewBulkReassignment(input);
      if (result.disposition !== "PROPOSED") throw new Error("Missing bulk proposal.");
      return result.proposal;
    }
    return { sandbox, reviewer, usd, cad, task, preview, moveTimeTo };
  }

  it("previews projected loads and applies several moves across and within disputes through one confirmation", () => {
    const { reviewer, sandbox, usd, cad, task, preview, moveTimeTo } = fixture();
    const first = task(usd, 0);
    const second = task(usd, 1);
    const third = task(cad, 0);
    moveTimeTo("2026-12-20T00:00:00Z");
    const proposal = preview({ maxMoves: 3 });
    expect(proposal.plan.moves.map(move => move.item.id).sort()).toEqual([first, second, third].sort());
    expect(proposal.plan.workloads).toMatchObject([
      { reviewerId: null, openBefore: 3, openAfter: 0 },
      { reviewerId: "payer-a", openBefore: 0, openAfter: 1 },
      { reviewerId: "peer-reviewer-a", openBefore: 0, openAfter: 1 },
      { reviewerId: "reviewer-a", openBefore: 0, openAfter: 1 },
    ]);
    expect(reviewer.workload()).toMatchObject({ reviewers: [{ reviewerId: null, totals: { openFollowUps: 3 } }] });
    const confirmation = { proposalId: proposal.id, idempotencyKey: crypto.randomUUID(), note: "Distribute the unassigned queue" };
    expect(sandbox.forReviewer("reviewer-b").disputes.applyBulkReassignment(confirmation).disposition).toBe("PROPOSAL_UNAVAILABLE");
    expect(sandbox.forReviewer("peer-reviewer-a").disputes.applyBulkReassignment(confirmation).disposition).toBe("PROPOSAL_UNAVAILABLE");
    const applied = reviewer.applyBulkReassignment(confirmation);
    if (applied.disposition !== "APPLIED") throw new Error("Missing confirmed batch.");
    expect(applied.replayed).toBe(false);
    expect(applied.entries).toHaveLength(3);
    expect(applied.entries.filter(entry => entry.command.invoiceId === usd.invoiceId).map(entry => entry.version)).toEqual([3, 4]);
    expect(applied.entries.filter(entry => entry.command.invoiceId === cad.invoiceId).map(entry => entry.version)).toEqual([2]);
    expect(reviewer.applyBulkReassignment(confirmation)).toEqual({ ...applied, replayed: true });
    expect(reviewer.applyBulkReassignment({ ...confirmation, note: "Different reason" }).disposition).toBe("PROPOSAL_ALREADY_APPLIED");
    expect(reviewer.workload()).toMatchObject({
      reviewers: [
        { reviewerId: "payer-a", totals: { openFollowUps: 1 } },
        { reviewerId: "peer-reviewer-a", totals: { openFollowUps: 1 } },
        { reviewerId: "reviewer-a", totals: { openFollowUps: 1 } },
      ],
    });
    expect(sandbox.runDisputeReminders("customer-a").created).toHaveLength(3);
  });

  it("rejects the entire stale batch if one planned item is completed, then accepts a fresh preview", () => {
    const { reviewer, usd, cad, task, preview } = fixture();
    const available = task(usd, 0);
    const completed = task(cad, 0);
    const proposal = preview();
    expect(proposal.plan.moves).toHaveLength(2);
    expect(reviewer.record({
      ...cad, action: "COMPLETE_FOLLOW_UP", expectedVersion: 1, idempotencyKey: crypto.randomUUID(),
      followUpId: completed, note: "Completed before confirmation",
    }).disposition).toBe("RECORDED");
    const confirmation = { proposalId: proposal.id, idempotencyKey: crypto.randomUUID(), note: "Distribute workload" };
    expect(reviewer.applyBulkReassignment(confirmation).disposition).toBe("WORKLOAD_CHANGED");
    expect(reviewer.read(usd.invoiceId, usd.disputeId)).toMatchObject({
      version: 1, followUps: [{ id: available, status: "OPEN", assigneeId: undefined }],
    });
    const updated = preview();
    expect(updated.plan.moves.map(move => move.item.id)).toEqual([available]);
    expect(reviewer.applyBulkReassignment({ ...confirmation, proposalId: updated.id })).toMatchObject({
      disposition: "APPLIED", entries: [{ command: { followUpId: available } }],
    });
  });

  it("projects each move once, prioritizes urgent escalations, and hands them off through the usual workflow", () => {
    const { reviewer, sandbox, usd, cad, task, preview, moveTimeTo } = fixture();
    expect(reviewer.record({
      ...usd, action: "ESCALATE_EXCEPTION", expectedVersion: 0, idempotencyKey: firstKey, note: "Track outcome",
      dueDate: "2026-12-19", reason: "OUTCOME_PENDING", priority: "URGENT", assigneeId: "reviewer-a",
    }).disposition).toBe("RECORDED");
    reviewer.record({
      ...usd, action: "ACKNOWLEDGE_ESCALATION", expectedVersion: 1, idempotencyKey: secondKey, escalationId: firstKey, note: "Accepted work",
    });
    task(usd, 2, "reviewer-a");
    task(cad, 0, "reviewer-a");
    task(cad, 1, "reviewer-a");
    moveTimeTo("2026-12-20T00:00:00Z");
    sandbox.runDisputeReminders("customer-a");
    const proposal = preview({ fromReviewerId: "reviewer-a", maxMoves: 2 });
    expect(proposal.plan.moves).toMatchObject([
      { item: { kind: "ESCALATION", urgent: true }, toReviewerId: "payer-a" },
      { item: { kind: "FOLLOW_UP" }, toReviewerId: "peer-reviewer-a" },
    ]);
    expect(new Set(proposal.plan.moves.map(move => move.item.id)).size).toBe(2);
    expect(proposal.plan.workloads).toMatchObject([
      { reviewerId: "payer-a", openBefore: 0, openAfter: 1 },
      { reviewerId: "peer-reviewer-a", openBefore: 0, openAfter: 1 },
      { reviewerId: "reviewer-a", openBefore: 4, openAfter: 2 },
    ]);
    const confirmation = { proposalId: proposal.id, idempotencyKey: crypto.randomUUID(), note: "Balance the urgent queue" };
    expect(reviewer.applyBulkReassignment(confirmation).disposition).toBe("APPLIED");
    expect(reviewer.read(usd.invoiceId, usd.disputeId)).toMatchObject({ escalations: [{ assigneeId: "payer-a", status: "OPEN" }] });
    expect(reviewer.reminders.history({ kind: "ESCALATION" })).toMatchObject({
      rows: [{ inactiveReason: "ASSIGNMENT_ENDED" }],
    });
    expect(reviewer.previewBulkReassignment().disposition).toBe("NO_BALANCING_MOVE");
  });

  it("keeps successful confirmation keys scoped to one bulk proposal and rejects invalid caps or reviewers", () => {
    const { reviewer, usd, task, preview } = fixture();
    task(usd, 0);
    task(usd, 1);
    const first = preview({ maxMoves: 1 });
    const confirmation = { proposalId: first.id, idempotencyKey: crypto.randomUUID(), note: "Assign one follow-up" };
    expect(reviewer.applyBulkReassignment(confirmation).disposition).toBe("APPLIED");
    const second = preview({ maxMoves: 1 });
    expect(reviewer.applyBulkReassignment({ ...confirmation, proposalId: second.id }).disposition).toBe("KEY_CONFLICT");
    expect(reviewer.previewBulkReassignment({ maxMoves: 21 }).disposition).toBe("INVALID_FILTER");
    expect(reviewer.previewBulkReassignment({ fromReviewerId: "reviewer-b" }).disposition).toBe("REVIEWER_UNAVAILABLE");
  });
});

describe("sandbox reassignment history and guarded rollback", () => {
  function fixture() {
    const { a, sandbox, moveTimeTo } = fixtures();
    const reviewer = sandbox.forReviewer("reviewer-a").disputes;
    const peer = sandbox.forReviewer("peer-reviewer-a").disputes;
    function open(invoiceId: string, requestId: string, disputeId: string, currency: string) {
      const checkout = a.openCheckout({ invoiceId, idempotencyKey: requestId });
      sandbox.receiveDispute({
        providerAccountId: "synthetic:customer-a", providerPaymentId: checkout.providerSessionId,
        requestId, currency, amountCents: 1000, providerDisputeId: disputeId, providerEventId: disputeId, status: "OPEN",
      });
      return { invoiceId, disputeId };
    }
    const usd = open(invoiceA, firstKey, "rollback-usd", "USD");
    const cad = open(invoiceCadA, secondKey, "rollback-cad", "CAD");
    function task(scope: typeof usd, expectedVersion: number, assigneeId?: string) {
      const idempotencyKey = crypto.randomUUID();
      expect(reviewer.record({
        ...scope, action: "REQUEST_FOLLOW_UP", expectedVersion, idempotencyKey,
        assigneeId, note: "Check the synthetic invoice", dueDate: "2026-12-19",
      }).disposition).toBe("RECORDED");
      return idempotencyKey;
    }

    function applyBulk() {
      const preview = reviewer.previewBulkReassignment();
      if (preview.disposition !== "PROPOSED") throw new Error("Missing bulk proposal.");
      const confirmed = reviewer.applyBulkReassignment({
        proposalId: preview.proposal.id, idempotencyKey: crypto.randomUUID(), note: "Balance open work",
      });
      if (confirmed.disposition !== "APPLIED") throw new Error("Missing applied batch.");
      return { preview: preview.proposal, entries: confirmed.entries };
    }

    return { sandbox, reviewer, peer, usd, cad, task, applyBulk, moveTimeTo };
  }

  it("preserves original entries and rolls back a complete batch to unassigned through new journal commands", () => {
    const { sandbox, reviewer, peer, usd, cad, task, applyBulk, moveTimeTo } = fixture();
    task(usd, 0);
    task(usd, 1);
    task(cad, 0);
    const { preview, entries } = applyBulk();
    expect(peer.reassignmentHistory()).toMatchObject([{ id: preview.id, kind: "BULK", status: "APPLIED", moves: entries.map(entry => ({ entry })) }]);
    expect(sandbox.forReviewer("reviewer-b").disputes.reassignmentHistory()).toEqual([]);
    expect(sandbox.forReviewer("reviewer-b").disputes.previewRollback(preview.id).disposition).toBe("REASSIGNMENT_UNAVAILABLE");
    moveTimeTo("2026-12-20T00:00:00Z");
    expect(sandbox.runDisputeReminders("customer-a").created).toHaveLength(3);
    const rollback = peer.previewRollback(preview.id);
    if (rollback.disposition !== "PROPOSED") throw new Error("Missing rollback preview.");
    expect(rollback.proposal.moves).toHaveLength(3);
    const command = { proposalId: rollback.proposal.id, idempotencyKey: firstKey, note: "Return batch to the unassigned queue" };
    expect(reviewer.applyRollback(command).disposition).toBe("PROPOSAL_UNAVAILABLE");
    const result = peer.applyRollback(command);
    if (result.disposition !== "ROLLED_BACK") throw new Error("Missing confirmed rollback.");
    expect(result.entries).toHaveLength(3);
    expect(result.entries.every(entry => entry.rollbackOf === preview.id)).toBe(true);
    expect(peer.applyRollback(command)).toEqual({ ...result, replayed: true });
    expect(peer.applyRollback({ ...command, note: "Changed note" }).disposition).toBe("PROPOSAL_ALREADY_APPLIED");
    expect(peer.previewRollback(preview.id).disposition).toBe("ALREADY_ROLLED_BACK");
    expect(peer.reassignmentHistory()).toMatchObject([{ id: preview.id, status: "ROLLED_BACK", rollback: { entries: result.entries } }]);
    expect(peer.workload()).toMatchObject({ reviewers: [{ reviewerId: null, totals: { openFollowUps: 3 } }] });
    expect(sandbox.runDisputeReminders("customer-a")).toMatchObject({ checked: 0, created: [] });
  });

  it("rejects the whole rollback when a later completion arrives after preview", () => {
    const { sandbox, reviewer, peer, usd, cad, task, applyBulk } = fixture();
    const first = task(usd, 0);
    const second = task(cad, 0);
    const applied = applyBulk();
    const rollback = peer.previewRollback(applied.preview.id);
    if (rollback.disposition !== "PROPOSED") throw new Error("Missing rollback preview.");
    const destination = applied.preview.plan.moves.find(move => move.item.id === second)?.toReviewerId;
    if (!destination) throw new Error("Missing follow-up owner.");
    expect(sandbox.forReviewer(destination).disputes.record({
      ...cad, action: "COMPLETE_FOLLOW_UP", followUpId: second, expectedVersion: 2,
      idempotencyKey: crypto.randomUUID(), note: "Completed before rollback confirmation",
    }).disposition).toBe("RECORDED");
    expect(peer.applyRollback({
      proposalId: rollback.proposal.id, idempotencyKey: crypto.randomUUID(), note: "Return original tasks",
    }).disposition).toBe("WORK_ITEM_CLOSED");
    expect(peer.previewRollback(applied.preview.id).disposition).toBe("WORK_ITEM_CLOSED");
    expect(reviewer.read(usd.invoiceId, usd.disputeId)).toMatchObject({ version: 2, followUps: [{ id: first, status: "OPEN" }] });
    expect(peer.reassignmentHistory()).toMatchObject([{ status: "APPLIED" }]);
  });

  it("restores the prior reviewer after a single move and requires a new preview if the workflow changes", () => {
    const { reviewer, peer, usd, cad, task } = fixture();
    task(usd, 0, "reviewer-a");
    task(cad, 0, "reviewer-a");
    const preview = reviewer.previewReassignment({ fromReviewerId: "reviewer-a" });
    if (preview.disposition !== "PROPOSED") throw new Error("Missing single proposal.");
    expect(reviewer.applyReassignment({
      proposalId: preview.proposal.id, idempotencyKey: crypto.randomUUID(), note: "Balance assigned work",
    }).disposition).toBe("APPLIED");
    const firstPreview = peer.previewRollback(preview.proposal.id);
    if (firstPreview.disposition !== "PROPOSED") throw new Error("Missing rollback preview.");
    const item = preview.proposal.move.item;
    task({ invoiceId: item.invoiceId, disputeId: item.disputeId }, 2, "reviewer-a");
    expect(peer.applyRollback({
      proposalId: firstPreview.proposal.id, idempotencyKey: crypto.randomUUID(), note: "Restore prior owner",
    }).disposition).toBe("WORKLOAD_CHANGED");
    const fresh = peer.previewRollback(preview.proposal.id);
    if (fresh.disposition !== "PROPOSED") throw new Error("Missing refreshed preview.");
    expect(peer.applyRollback({
      proposalId: fresh.proposal.id, idempotencyKey: crypto.randomUUID(), note: "Restore prior owner",
    })).toMatchObject({
      disposition: "ROLLED_BACK", entries: [{ rollbackOf: preview.proposal.id, command: { assigneeId: "reviewer-a" } }],
    });
    expect(peer.reassignmentHistory()).toMatchObject([{ kind: "SINGLE", status: "ROLLED_BACK" }]);
  });

  it("blocks rollback when the current escalation owner has already acknowledged the handoff", () => {
    const { sandbox, reviewer, peer, usd, task, applyBulk } = fixture();
    expect(reviewer.record({
      ...usd, action: "ESCALATE_EXCEPTION", expectedVersion: 0, idempotencyKey: firstKey,
      reason: "OUTCOME_PENDING", priority: "URGENT", assigneeId: "reviewer-a",
      note: "Confirm outcome", dueDate: "2026-12-19",
    }).disposition).toBe("RECORDED");
    task(usd, 1, "reviewer-a");
    const { preview } = applyBulk();
    const assigned = preview.plan.moves.find(move => move.item.kind === "ESCALATION");
    if (!assigned) throw new Error("Missing escalation move.");
    expect(sandbox.forReviewer(assigned.toReviewerId).disputes.record({
      ...usd, action: "ACKNOWLEDGE_ESCALATION", escalationId: firstKey,
      expectedVersion: 3, idempotencyKey: secondKey, note: "I accepted the escalation",
    }).disposition).toBe("RECORDED");
    expect(peer.previewRollback(preview.id).disposition).toBe("DOWNSTREAM_WORK_RECORDED");
    expect(peer.reassignmentHistory()).toMatchObject([{ status: "APPLIED" }]);
  });

  it("blocks rollback after a second handoff even if the item is returned to the same reviewer", () => {
    const { reviewer, peer, usd, task, applyBulk } = fixture();
    const item = task(usd, 0);
    const { preview } = applyBulk();
    const destination = preview.plan.moves[0].toReviewerId;
    const handoff = {
      ...usd, action: "ASSIGN_FOLLOW_UP", followUpId: item, note: "Hand off the task",
      assigneeId: "peer-reviewer-a", expectedVersion: 2, idempotencyKey: secondKey,
    };
    expect(reviewer.record(handoff).disposition).toBe("RECORDED");
    expect(reviewer.record({
      ...handoff, assigneeId: destination, expectedVersion: 3, idempotencyKey: thirdKey,
    }).disposition).toBe("RECORDED");
    expect(peer.previewRollback(preview.id).disposition).toBe("ASSIGNMENT_CHANGED");
  });
  it("reports every blocked item in a batch and keeps the otherwise eligible move untouched", () => {
    const { sandbox, reviewer, peer, usd, cad, task, applyBulk } = fixture();
    const closed = task(usd, 0);
    const changed = task(usd, 1);
    const eligible = task(cad, 0);
    const { preview } = applyBulk();
    const rollback = peer.previewRollback(preview.id);
    if (rollback.disposition !== "PROPOSED") throw new Error("Missing original rollback preview.");
    const closedOwner = preview.plan.moves.find(move => move.item.id === closed)?.toReviewerId;
    const changedOwner = preview.plan.moves.find(move => move.item.id === changed)?.toReviewerId;
    if (!closedOwner || !changedOwner) throw new Error("Missing task owner.");
    expect(sandbox.forReviewer(closedOwner).disputes.record({
      ...usd, action: "COMPLETE_FOLLOW_UP", followUpId: closed, expectedVersion: 4,
      idempotencyKey: firstKey, note: "Completed after reassignment",
    }).disposition).toBe("RECORDED");
    expect(reviewer.record({
      ...usd, action: "ASSIGN_FOLLOW_UP", followUpId: changed, expectedVersion: 5,
      idempotencyKey: secondKey, assigneeId: changedOwner === "reviewer-a" ? "peer-reviewer-a" : "reviewer-a",
      note: "Handed off after reassignment",
    }).disposition).toBe("RECORDED");
    const failure = peer.applyRollback({
      proposalId: rollback.proposal.id, idempotencyKey: thirdKey, note: "Attempt rollback",
    });
    expect(failure).toMatchObject({
      eligibleMoveCount: 1,
      conflicts: expect.arrayContaining([
        expect.objectContaining({ itemId: closed, reason: "WORK_ITEM_CLOSED" }),
        expect.objectContaining({ itemId: changed, reason: "ASSIGNMENT_CHANGED" }),
      ]),
    });
    const report = peer.rollbackConflicts({ reassignmentId: preview.id });
    expect(report).toMatchObject({ rows: expect.any(Array), totals: { conflicts: 2 } });
    expect(peer.rollbackConflicts({ reassignmentId: preview.id, reason: "ASSIGNMENT_CHANGED" })).toMatchObject({
      rows: [{ itemId: changed }], totals: { conflicts: 1 },
    });
    expect(reviewer.read(cad.invoiceId, cad.disputeId)).toMatchObject({ version: 2, followUps: [{ id: eligible, status: "OPEN" }] });
    expect(sandbox.forReviewer("reviewer-b").disputes.rollbackConflicts()).toMatchObject({ rows: [], followUps: [] });
  });

  it("tracks overdue conflict follow-up and owner completion without changing the blocked assignment", () => {
    const { sandbox, reviewer, peer, usd, task, applyBulk, moveTimeTo } = fixture();
    const item = task(usd, 0);
    const { preview } = applyBulk();
    const originalOwner = preview.plan.moves[0].toReviewerId;
    expect(reviewer.record({
      ...usd, action: "ASSIGN_FOLLOW_UP", followUpId: item, expectedVersion: 2,
      assigneeId: "reviewer-a", idempotencyKey: secondKey, note: "Former destination handed off",
    }).disposition).toBe("RECORDED");
    const open = {
      action: "OPEN", reassignmentId: preview.id, itemId: item, assigneeId: "peer-reviewer-a",
      idempotencyKey: firstKey, dueDate: "2026-12-19", note: "Confirm new ownership",
    };
    expect(originalOwner).not.toBe("reviewer-a");
    expect(sandbox.forReviewer("reviewer-b").disputes.recordRollbackFollowUp(open).disposition).toBe("CONFLICT_UNAVAILABLE");
    expect(reviewer.recordRollbackFollowUp({ ...open, assigneeId: "reviewer-b" }).disposition).toBe("ASSIGNEE_UNAVAILABLE");
    expect(reviewer.recordRollbackFollowUp(open)).toMatchObject({ disposition: "RECORDED", replayed: false });
    expect(reviewer.recordRollbackFollowUp(open)).toMatchObject({ disposition: "RECORDED", replayed: true });
    expect(reviewer.recordRollbackFollowUp({ ...open, idempotencyKey: thirdKey }).disposition).toBe("FOLLOW_UP_ALREADY_OPEN");
    moveTimeTo("2026-12-20T00:00:00Z");
    expect(peer.rollbackConflicts({ assignedToMe: true })).toMatchObject({
      rows: [{ reason: "ASSIGNMENT_CHANGED", followUps: [{ status: "OVERDUE", daysOverdue: 1 }] }],
      totals: { conflicts: 1, openFollowUps: 1, overdueFollowUps: 1 },
    });
    expect(reviewer.rollbackConflicts({ assignedToMe: true })).toMatchObject({ rows: [] });
    expect(peer.rollbackConflicts({ followUpStatus: "OPEN" })).toMatchObject({ rows: [], followUps: [] });
    expect(peer.rollbackConflicts({ dueFrom: "2026-12-20" })).toMatchObject({ rows: [], followUps: [] });
    expect(peer.rollbackConflicts({ dueFrom: "2026-12-20", dueThrough: "2026-12-19" }).disposition).toBe("INVALID_FILTER");
    const filters = {
      reassignmentId: preview.id, assignedToMe: true, followUpStatus: "OVERDUE",
      dueFrom: "2026-12-19", dueThrough: "2026-12-19",
    };
    const conflicts = peer.exportReport("ROLLBACK_CONFLICTS", filters);
    const followUps = peer.exportReport("ROLLBACK_FOLLOW_UPS", filters);
    if (conflicts.disposition !== "EXPORTED" || followUps.disposition !== "EXPORTED") {
      throw new Error("Missing rollback exports.");
    }
    expect(conflicts.receipt).toMatchObject({ kind: "ROLLBACK_CONFLICTS", reviewerId: "peer-reviewer-a", rowCount: 1, filters });
    expect(conflicts.csv).toContain('"ASSIGNMENT_CHANGED"');
    expect(followUps.receipt.rowCount).toBe(1);
    expect(followUps.csv).toContain('"peer-reviewer-a","2026-12-19","OVERDUE","1"');
    expect(followUps.csv).not.toContain(open.note);
    expect(reviewer.exportReport("ROLLBACK_CONFLICTS", filters)).toMatchObject({ receipt: { rowCount: 0 } });
    const outsider = sandbox.forReviewer("reviewer-b").disputes;
    expect(outsider.exportReport("ROLLBACK_FOLLOW_UPS", filters)).toMatchObject({ receipt: { rowCount: 0 } });
    expect(outsider.exportHistory()).toMatchObject([{ rowCount: 0, customerAccountId: "customer-b" }]);
    expect(peer.exportReport("ROLLBACK_CONFLICTS", { customerAccountId: "customer-b" }).disposition).toBe("INVALID_EXPORT");
    const complete = {
      action: "COMPLETE", followUpId: firstKey, idempotencyKey: thirdKey,
      outcome: "KEEP_CURRENT_ASSIGNMENT", note: "Confirmed the current owner should retain the task",
    };
    expect(reviewer.recordRollbackFollowUp(complete).disposition).toBe("FOLLOW_UP_ASSIGNED_TO_OTHER_REVIEWER");
    expect(peer.recordRollbackFollowUp(complete)).toMatchObject({ disposition: "RECORDED", replayed: false });
    expect(peer.recordRollbackFollowUp(complete)).toMatchObject({ disposition: "RECORDED", replayed: true });
    expect(peer.rollbackConflicts()).toMatchObject({
      rows: [{ followUps: [{ status: "COMPLETED", completion: { outcome: "KEEP_CURRENT_ASSIGNMENT" } }] }],
      totals: { conflicts: 1, openFollowUps: 0, overdueFollowUps: 0 },
    });
    expect(peer.rollbackConflicts({ assignedToMe: true })).toMatchObject({ rows: [] });
    expect(peer.exportReport("ROLLBACK_FOLLOW_UPS", filters)).toMatchObject({ receipt: { rowCount: 0 } });
    expect(peer.rollbackConflicts({ assignedToMe: true, followUpStatus: "COMPLETED" })).toMatchObject({
      totals: { conflicts: 1, openFollowUps: 0 },
      rows: [{ followUps: [{ status: "COMPLETED" }] }],
    });
    expect(peer.previewRollback(preview.id).disposition).toBe("ASSIGNMENT_CHANGED");
    expect(reviewer.read(usd.invoiceId, usd.disputeId)).toMatchObject({
      version: 3, followUps: [{ id: item, assigneeId: "reviewer-a" }],
    });
  });

  it("hands off a rollback follow-up, retains assignment history, and retires the old reminder", () => {
    const { sandbox, reviewer, peer, usd, task, applyBulk, moveTimeTo } = fixture();
    const itemId = task(usd, 0);
    const { preview } = applyBulk();
    reviewer.record({
      ...usd, action: "ASSIGN_FOLLOW_UP", followUpId: itemId, expectedVersion: 2,
      assigneeId: "reviewer-a", idempotencyKey: secondKey, note: "Change the original work assignment",
    });
    const open = {
      action: "OPEN", reassignmentId: preview.id, itemId, assigneeId: "reviewer-a",
      idempotencyKey: firstKey, dueDate: "2026-12-19", note: "Review the conflict",
    };
    expect(reviewer.recordRollbackFollowUp(open)).toMatchObject({ disposition: "RECORDED" });
    moveTimeTo("2026-12-20T00:00:00Z");
    const oldReminder = sandbox.runDisputeReminders("customer-a").created.find(item => item.target.kind === "ROLLBACK_FOLLOW_UP");
    expect(oldReminder).toBeDefined();
    const assign = {
      action: "ASSIGN", followUpId: firstKey, expectedAssignmentKey: firstKey, assigneeId: "peer-reviewer-a",
      idempotencyKey: secondKey, note: "Hand off operational review",
    };
    expect(reviewer.recordRollbackFollowUp({ ...assign, assigneeId: "reviewer-b" }).disposition).toBe("ASSIGNEE_UNAVAILABLE");
    expect(reviewer.recordRollbackFollowUp(assign)).toMatchObject({ disposition: "RECORDED", replayed: false });
    expect(reviewer.recordRollbackFollowUp(assign)).toMatchObject({ disposition: "RECORDED", replayed: true });
    expect(reviewer.recordRollbackFollowUp({ ...assign, idempotencyKey: thirdKey }).disposition).toBe("ASSIGNMENT_CHANGED");
    expect(reviewer.reminders.history({ kind: "ROLLBACK_FOLLOW_UP" })).toMatchObject({
      rows: [{ id: oldReminder?.id, inactiveReason: "ASSIGNMENT_ENDED" }],
    });
    const fresh = sandbox.runDisputeReminders("customer-a").created.find(item => item.target.kind === "ROLLBACK_FOLLOW_UP");
    expect(fresh).toMatchObject({ stage: "OVERDUE", target: { assigneeId: "peer-reviewer-a" } });
    expect(sandbox.runDisputeReminders("customer-a").created).toEqual([]);
    expect(peer.rollbackConflicts({ assignedToMe: true })).toMatchObject({
      rows: [{ followUps: [{
        status: "OVERDUE", reminder: { stage: "OVERDUE", count: 1 },
        assignments: [{ assigneeId: "reviewer-a" }, { previousAssigneeId: "reviewer-a", assigneeId: "peer-reviewer-a" }],
      }] }],
    });
    expect(peer.workload({ scope: "MINE", kind: "ROLLBACK_FOLLOW_UP", overdueOnly: true })).toMatchObject({
      reviewers: [{
        reviewerId: "peer-reviewer-a",
        totals: { openRollbackFollowUps: 1, openFollowUps: 0, overdue: 1 },
        items: [{ id: firstKey, kind: "ROLLBACK_FOLLOW_UP", reassignmentId: preview.id }],
      }],
    });
    expect(reviewer.workload({ scope: "MINE", kind: "ROLLBACK_FOLLOW_UP" })).toMatchObject({ reviewers: [] });
    expect(sandbox.forReviewer("reviewer-b").disputes.workload()).toMatchObject({ reviewers: [] });
    const projected = peer.previewBulkReassignment();
    expect(projected).toMatchObject({
      disposition: "NO_BALANCING_MOVE",
      workloads: expect.arrayContaining([{ reviewerId: "peer-reviewer-a", openBefore: 1, openAfter: 1 }]),
    });
    const complete = {
      action: "COMPLETE", followUpId: firstKey, expectedAssignmentKey: secondKey, idempotencyKey: thirdKey,
      outcome: "KEEP_CURRENT_ASSIGNMENT", note: "Confirmed the outcome",
    };
    expect(reviewer.recordRollbackFollowUp(complete).disposition).toBe("FOLLOW_UP_ASSIGNED_TO_OTHER_REVIEWER");
    expect(peer.recordRollbackFollowUp(complete).disposition).toBe("RECORDED");
    expect(peer.workload({ kind: "ROLLBACK_FOLLOW_UP" })).toMatchObject({ reviewers: [] });
    expect(peer.reminders.inbox()).toEqual([]);
    moveTimeTo("2026-12-23T00:00:00Z");
    expect(sandbox.runDisputeReminders("customer-a").created.every(item => item.target.kind !== "ROLLBACK_FOLLOW_UP")).toBe(true);
    expect(peer.previewRollback(preview.id).disposition).toBe("ASSIGNMENT_CHANGED");
    expect(reviewer.read(usd.invoiceId, usd.disputeId)).toMatchObject({
      version: 3, followUps: [{ id: itemId, assigneeId: "reviewer-a" }],
    });
  });

  it("reschedules a rollback follow-up with its deadline history and a fresh reminder cycle", () => {
    const { sandbox, reviewer, peer, usd, task, applyBulk, moveTimeTo } = fixture();
    const itemId = task(usd, 0);
    const { preview } = applyBulk();
    expect(reviewer.record({
      ...usd, action: "ASSIGN_FOLLOW_UP", followUpId: itemId, expectedVersion: 2,
      assigneeId: "reviewer-a", idempotencyKey: secondKey, note: "Change original assignment",
    }).disposition).toBe("RECORDED");
    expect(reviewer.recordRollbackFollowUp({
      action: "OPEN", reassignmentId: preview.id, itemId, assigneeId: "reviewer-a",
      idempotencyKey: firstKey, dueDate: "2026-12-19", note: "Review the conflict",
    }).disposition).toBe("RECORDED");
    moveTimeTo("2026-12-20T00:00:00Z");
    const prior = sandbox.runDisputeReminders("customer-a").created.find(row => row.target.kind === "ROLLBACK_FOLLOW_UP");
    expect(prior).toMatchObject({ stage: "OVERDUE" });
    const reschedule = {
      action: "RESCHEDULE", followUpId: firstKey, expectedAssignmentKey: firstKey,
      idempotencyKey: secondKey, dueDate: "2026-12-23", note: "Allow time to verify the handoff",
    };
    expect(peer.recordRollbackFollowUp(reschedule).disposition).toBe("FOLLOW_UP_ASSIGNED_TO_OTHER_REVIEWER");
    expect(reviewer.recordRollbackFollowUp({ ...reschedule, dueDate: "2026-12-19" }).disposition).toBe("DUE_DATE_PASSED");
    expect(reviewer.recordRollbackFollowUp(reschedule)).toMatchObject({ disposition: "RECORDED", replayed: false });
    expect(reviewer.recordRollbackFollowUp(reschedule)).toMatchObject({ disposition: "RECORDED", replayed: true });
    expect(reviewer.recordRollbackFollowUp({ ...reschedule, idempotencyKey: thirdKey }).disposition).toBe("ASSIGNMENT_CHANGED");
    expect(reviewer.rollbackConflicts({ followUpStatus: "OVERDUE" })).toMatchObject({ followUps: [] });
    expect(reviewer.rollbackConflicts({ dueFrom: "2026-12-23" })).toMatchObject({
      followUps: [{
        assigneeId: "reviewer-a", dueDate: "2026-12-23", reminder: null,
        deadlineChanges: [{ previousDueDate: "2026-12-19", dueDate: "2026-12-23", reviewerId: "reviewer-a" }],
      }],
    });
    expect(reviewer.reminders.history({ kind: "ROLLBACK_FOLLOW_UP" })).toMatchObject({
      rows: [{ id: prior?.id, status: "INACTIVE" }],
    });
    expect(sandbox.runDisputeReminders("customer-a").created.some(row => row.target.kind === "ROLLBACK_FOLLOW_UP")).toBe(false);
    moveTimeTo("2026-12-22T00:00:00Z");
    expect(sandbox.runDisputeReminders("customer-a").created.find(row => row.target.kind === "ROLLBACK_FOLLOW_UP")).toMatchObject({
      stage: "DUE_SOON", target: { assigneeId: "reviewer-a", dueDate: "2026-12-23" },
    });
    const secondChange = {
      ...reschedule, expectedAssignmentKey: secondKey, idempotencyKey: thirdKey,
      dueDate: "2026-12-24", note: "Updated after a second review",
    };
    expect(reviewer.recordRollbackFollowUp(secondChange).disposition).toBe("RECORDED");
    const filters = { reassignmentId: preview.id, assignedToMe: true, dueFrom: "2026-12-24" };
    const exported = reviewer.exportReport("ROLLBACK_DEADLINE_HISTORY", filters);
    if (exported.disposition !== "EXPORTED") throw new Error("Missing deadline history export.");
    expect(exported.receipt).toMatchObject({ kind: "ROLLBACK_DEADLINE_HISTORY", rowCount: 2, filters });
    expect(exported.csv).toContain('"2026-12-19","2026-12-23","2026-12-20T00:00:00.000Z","reviewer-a"');
    expect(exported.csv).toContain('"2026-12-23","2026-12-24","2026-12-22T00:00:00.000Z","reviewer-a"');
    expect(exported.csv).not.toContain(reschedule.note);
    expect(exported.csv).not.toContain(secondChange.note);
    expect(peer.exportReport("ROLLBACK_DEADLINE_HISTORY", filters)).toMatchObject({ receipt: { rowCount: 0 } });
    expect(sandbox.forReviewer("reviewer-b").disputes.exportReport("ROLLBACK_DEADLINE_HISTORY")).toMatchObject({
      receipt: { rowCount: 0 },
    });
    const changePeriod = { ...filters, changedFrom: "2026-12-20", changedThrough: "2026-12-20" };
    expect(reviewer.rollbackDeadlineHistory()).toMatchObject({
      rows: [{ dueDate: "2026-12-24" }, { dueDate: "2026-12-23" }],
    });
    expect(reviewer.rollbackDeadlineHistory(changePeriod)).toMatchObject({
      rows: [{ previousDueDate: "2026-12-19", dueDate: "2026-12-23", recordedAt: "2026-12-20T00:00:00.000Z" }],
    });
    const periodExport = reviewer.exportReport("ROLLBACK_DEADLINE_HISTORY", changePeriod);
    expect(periodExport).toMatchObject({ receipt: { rowCount: 1, filters: changePeriod } });
    if (periodExport.disposition !== "EXPORTED") throw new Error("Missing filtered export.");
    expect(periodExport.csv).not.toContain("2026-12-22T00:00:00.000Z\",\"reviewer-a");
    expect(reviewer.rollbackDeadlineHistory({ changedFrom: "2026-12-22", changedThrough: "2026-12-20" }).disposition)
      .toBe("INVALID_FILTER");
    expect(sandbox.forReviewer("reviewer-b").disputes.rollbackDeadlineHistory()).toMatchObject({ rows: [] });
    expect(reviewer.rollbackConflicts(filters)).toMatchObject({
      followUps: [{ originalDueDate: "2026-12-19", daysPastOriginalDeadline: 3, daysPastCurrentDeadline: 0 }],
      totals: { timeliness: { rescheduled: 1, openPastOriginalDeadline: 1 } },
    });
    moveTimeTo("2026-12-24T23:59:59Z");
    expect(reviewer.recordRollbackFollowUp({
      action: "COMPLETE", followUpId: firstKey, expectedAssignmentKey: thirdKey,
      idempotencyKey: crypto.randomUUID(), outcome: "KEEP_CURRENT_ASSIGNMENT", note: "Checked before the revised deadline",
    }).disposition).toBe("RECORDED");
    moveTimeTo("2026-12-26T00:00:00Z");
    const completedFilters = { ...filters, followUpStatus: "COMPLETED" };
    expect(reviewer.rollbackConflicts(completedFilters)).toMatchObject({
      followUps: [{ status: "COMPLETED", daysPastOriginalDeadline: 5, daysPastCurrentDeadline: 0 }],
      totals: { timeliness: {
        openPastOriginalDeadline: 0,
        completedLateAgainstOriginalDeadline: 1,
        completedOnTimeAgainstCurrentDeadline: 1,
        completedLateAgainstCurrentDeadline: 0,
      } },
    });
    expect(reviewer.exportReport("ROLLBACK_FOLLOW_UPS", completedFilters)).toMatchObject({
      receipt: { rowCount: 1 },
      csv: expect.stringContaining('"2026-12-19","5","0"'),
    });
    expect(reviewer.recordRollbackFollowUp({
      action: "OPEN", reassignmentId: preview.id, itemId, assigneeId: "peer-reviewer-a",
      idempotencyKey: crypto.randomUUID(), dueDate: "2026-12-26", note: "Independent review requested",
    }).disposition).toBe("RECORDED");
    moveTimeTo("2026-12-27T00:00:00Z");
    expect(reviewer.rollbackConflicts({ reassignmentId: preview.id })).toMatchObject({
      timelinessByReviewer: [
        { reviewerId: "peer-reviewer-a", openFollowUps: 1, overdueFollowUps: 1, openPastOriginalDeadline: 1 },
        { reviewerId: "reviewer-a", openFollowUps: 0, completedLateAgainstOriginalDeadline: 1, completedOnTimeAgainstCurrentDeadline: 1 },
      ],
    });
    const summary = reviewer.exportReport("ROLLBACK_TIMELINESS", { reassignmentId: preview.id, assignedToMe: true });
    if (summary.disposition !== "EXPORTED") throw new Error("Missing reviewer timeliness summary.");
    expect(summary.receipt).toMatchObject({ kind: "ROLLBACK_TIMELINESS", rowCount: 1 });
    expect(summary.csv).toContain('"reviewer-a","1","0","0","1","0","0","1","1","0"');
    expect(summary.csv).not.toContain("peer-reviewer-a");
    expect(sandbox.forReviewer("reviewer-b").disputes.rollbackConflicts()).toMatchObject({ timelinessByReviewer: [] });
    const period = {
      reassignmentId: preview.id, assignedToMe: true, completedFrom: "2026-12-24", completedThrough: "2026-12-24",
      completionOutcome: "KEEP_CURRENT_ASSIGNMENT",
    };
    expect(reviewer.rollbackConflicts(period)).toMatchObject({
      rows: [{ followUps: [{ id: firstKey, status: "COMPLETED" }] }],
      totals: { openFollowUps: 0, overdueFollowUps: 0 },
      timelinessByReviewer: [{ reviewerId: "reviewer-a", completedOnTimeAgainstCurrentDeadline: 1 }],
    });
    expect(reviewer.exportReport("ROLLBACK_TIMELINESS", period)).toMatchObject({ receipt: { rowCount: 1, filters: period } });
    expect(reviewer.exportReport("ROLLBACK_DEADLINE_HISTORY", { ...period, changedFrom: "2026-12-22" })).toMatchObject({
      receipt: { rowCount: 1 },
    });
    expect(reviewer.rollbackConflicts({ completedFrom: "2026-12-25" })).toMatchObject({ followUps: [], rows: [] });
    expect(reviewer.rollbackConflicts({ ...period, completionOutcome: "REFER_FOR_MANUAL_REVIEW" })).toMatchObject({ followUps: [] });
    expect(reviewer.rollbackConflicts({ completedFrom: "2026-12-25", completedThrough: "2026-12-24" }).disposition)
      .toBe("INVALID_FILTER");
    expect(reviewer.previewRollback(preview.id).disposition).toBe("ASSIGNMENT_CHANGED");
  });

  it("keeps referred rollback follow-ups in a separate queue until independent review", () => {
    const { sandbox, reviewer, peer, usd, task, applyBulk, moveTimeTo } = fixture();
    const itemId = task(usd, 0);
    const { preview } = applyBulk();
    expect(reviewer.record({
      ...usd, action: "ASSIGN_FOLLOW_UP", followUpId: itemId, expectedVersion: 2,
      assigneeId: "reviewer-a", idempotencyKey: secondKey, note: "Change the original assignment",
    }).disposition).toBe("RECORDED");
    expect(reviewer.recordRollbackFollowUp({
      action: "OPEN", reassignmentId: preview.id, itemId, assigneeId: "reviewer-a",
      idempotencyKey: firstKey, dueDate: "2026-12-19", note: "Check blocked rollback",
    }).disposition).toBe("RECORDED");
    const decision = {
      action: "REVIEW_REFERRAL", followUpId: firstKey, idempotencyKey: crypto.randomUUID(),
      decision: "RETAIN_ASSIGNMENT", note: "Reviewed evidence for the current assignment",
    };
    expect(peer.recordRollbackFollowUp(decision).disposition).toBe("REFERRAL_UNAVAILABLE");
    expect(reviewer.recordRollbackFollowUp({
      action: "COMPLETE", followUpId: firstKey, idempotencyKey: thirdKey,
      outcome: "REFER_FOR_MANUAL_REVIEW", note: "Request independent review",
    }).disposition).toBe("RECORDED");
    expect(reviewer.rollbackConflicts({ referralStatus: "PENDING" })).toMatchObject({
      rows: [{ followUps: [{ status: "COMPLETED", referralStatus: "PENDING", referralAssigneeId: null }] }],
      totals: { pendingReferrals: 1, openFollowUps: 0 },
    });
    expect(sandbox.forReviewer("reviewer-b").disputes.recordRollbackFollowUp(decision).disposition).toBe("FOLLOW_UP_UNAVAILABLE");
    expect(reviewer.recordRollbackFollowUp(decision).disposition).toBe("INDEPENDENT_REVIEW_REQUIRED");
    expect(reviewer.workload({ kind: "ROLLBACK_REFERRAL" })).toMatchObject({
      reviewers: [{ reviewerId: null, totals: { pendingRollbackReferrals: 1, overdue: 0 }, items: [{ dueDate: null }] }],
    });
    expect(reviewer.workload({ assigneeId: null, withoutDeadline: true })).toMatchObject({
      reviewers: [{ reviewerId: null, items: [{ kind: "ROLLBACK_REFERRAL", dueDate: null }] }],
    });
    expect(reviewer.workload({ assigneeId: null, dueThrough: "2026-12-20" })).toMatchObject({ reviewers: [] });
    expect(reviewer.previewBulkReassignment({ fromReviewerId: null })).toMatchObject({
      disposition: "NO_BALANCING_MOVE", workloads: expect.arrayContaining([{ reviewerId: null, openBefore: 1, openAfter: 1 }]),
    });
    expect(sandbox.forReviewer("reviewer-b").disputes.previewReferralAssignment(firstKey).disposition).toBe("REFERRAL_UNAVAILABLE");
    expect(reviewer.previewReferralAssignment("invalid").disposition).toBe("INVALID_FOLLOW_UP_ID");
    const routing = reviewer.previewReferralAssignment(firstKey);
    expect(routing).toMatchObject({
      disposition: "PROPOSED",
      assignment: { action: "ASSIGN_REFERRAL", followUpId: firstKey, assigneeId: "payer-a", expectedReferralAssignmentKey: null },
      candidates: [
        { reviewerId: "payer-a", openBefore: 0, openAfter: 1 },
        { reviewerId: "peer-reviewer-a", openBefore: 0, openAfter: 1 },
      ],
    });
    if (routing.disposition !== "PROPOSED") throw new Error("Missing referral assignment preview.");
    expect(reviewer.rollbackConflicts({ referralStatus: "PENDING" })).toMatchObject({
      rows: [{ followUps: [{ referralAssigneeId: null }] }],
    });
    const assignment = {
      ...routing.assignment, dueDate: "2026-12-19", idempotencyKey: crypto.randomUUID(), note: "Route independent review",
    };
    expect(reviewer.recordRollbackFollowUp({ ...assignment, assigneeId: "reviewer-a" }).disposition).toBe("INDEPENDENT_REVIEW_REQUIRED");
    expect(reviewer.recordRollbackFollowUp({ ...assignment, assigneeId: "reviewer-b" }).disposition).toBe("ASSIGNEE_UNAVAILABLE");
    expect(reviewer.recordRollbackFollowUp(assignment)).toMatchObject({ disposition: "RECORDED", replayed: false });
    expect(reviewer.recordRollbackFollowUp(assignment)).toMatchObject({ disposition: "RECORDED", replayed: true });
    expect(reviewer.previewReferralAssignment(firstKey).disposition).toBe("REFERRAL_ALREADY_ASSIGNED");
    expect(peer.recordRollbackFollowUp(decision).disposition).toBe("REFERRAL_ASSIGNED_TO_OTHER_REVIEWER");
    expect(reviewer.rollbackConflicts({ overdueReferralsOnly: true })).toMatchObject({ rows: [] });
    moveTimeTo("2026-12-20T00:00:00Z");
    expect(sandbox.runDisputeReminders("customer-a").created.filter(row => row.target.kind === "ROLLBACK_REFERRAL")).toMatchObject([
      { stage: "OVERDUE", target: { kind: "ROLLBACK_REFERRAL", assigneeId: "payer-a" } },
    ]);
    const handoff = { ...assignment, dueDate: undefined, assigneeId: "peer-reviewer-a", idempotencyKey: crypto.randomUUID() };
    expect(reviewer.recordRollbackFollowUp(handoff).disposition).toBe("REFERRAL_ASSIGNMENT_CHANGED");
    expect(reviewer.recordRollbackFollowUp({ ...handoff, expectedReferralAssignmentKey: assignment.idempotencyKey }).disposition).toBe("RECORDED");
    expect(peer.rollbackConflicts({ assignedToMe: true, referralStatus: "PENDING" })).toMatchObject({
      rows: [{ followUps: [{ referralAssigneeId: "peer-reviewer-a", referralAssignments: [
        { assigneeId: "payer-a" }, { assigneeId: "peer-reviewer-a" },
      ] }] }],
    });
    expect(reviewer.rollbackConflicts({ assignedToMe: true, referralStatus: "PENDING" })).toMatchObject({ rows: [] });
    expect(sandbox.forReviewer("payer-a").disputes.reminders.history({ kind: "ROLLBACK_REFERRAL" })).toMatchObject({
      rows: [{ status: "INACTIVE" }],
    });
    expect(peer.rollbackConflicts({ assignedToMe: true, overdueReferralsOnly: true })).toMatchObject({
      rows: [{ followUps: [{ referralDueDate: "2026-12-19", referralOverdue: true }] }], totals: { overdueReferrals: 1 },
    });
    expect(sandbox.runDisputeReminders("customer-a").created.filter(row => row.target.kind === "ROLLBACK_REFERRAL")).toMatchObject([
      { stage: "OVERDUE", target: { kind: "ROLLBACK_REFERRAL", assigneeId: "peer-reviewer-a" } },
    ]);
    expect(peer.workload({ scope: "MINE", kind: "ROLLBACK_REFERRAL", overdueOnly: true })).toMatchObject({
      reviewers: [{
        reviewerId: "peer-reviewer-a", totals: { pendingRollbackReferrals: 1, overdue: 1, openRollbackFollowUps: 0 },
        items: [{ id: firstKey, dueDate: "2026-12-19", reassignmentId: preview.id }],
      }],
    });
    expect(sandbox.forReviewer("payer-a").disputes.workload({ scope: "MINE", kind: "ROLLBACK_REFERRAL" })).toMatchObject({ reviewers: [] });
    const workloadFilters = {
      scope: "MINE", kind: "ROLLBACK_REFERRAL", overdueOnly: true, assigneeId: "peer-reviewer-a",
      dueFrom: "2026-12-19", dueThrough: "2026-12-19",
    };
    const detail = peer.exportReport("REVIEWER_WORKLOAD", workloadFilters);
    const summary = peer.exportReport("REVIEWER_WORKLOAD_SUMMARY", workloadFilters);
    if (detail.disposition !== "EXPORTED" || summary.disposition !== "EXPORTED") throw new Error("Missing workload exports.");
    expect(detail.receipt).toMatchObject({ rowCount: 1, reviewerId: "peer-reviewer-a", filters: workloadFilters });
    expect(detail.csv).toContain('"peer-reviewer-a","ROLLBACK_REFERRAL","' + firstKey + '"');
    expect(detail.csv).not.toContain(handoff.note);
    expect(summary.receipt.rowCount).toBe(1);
    expect(summary.csv).toContain('"peer-reviewer-a","0","0","0","1","1","0","0","0","0"');
    expect(reviewer.exportReport("REVIEWER_WORKLOAD", workloadFilters)).toMatchObject({ receipt: { rowCount: 0 } });
    expect(sandbox.forReviewer("reviewer-b").disputes.exportReport("REVIEWER_WORKLOAD")).toMatchObject({ receipt: { rowCount: 0 } });
    expect(peer.exportReport("REVIEWER_WORKLOAD_SUMMARY", { ...workloadFilters, dueFrom: "2026-12-18", dueThrough: "2026-12-18" }))
      .toMatchObject({ receipt: { rowCount: 0 } });
    expect(peer.workload({ ...workloadFilters, dueFrom: "2026-12-20" }).disposition).toBe("INVALID_FILTER");
    expect(peer.workload({ assigneeId: "reviewer-b" })).toMatchObject({ reviewers: [] });
    expect(peer.exportReport("REVIEWER_WORKLOAD", { customerAccountId: "customer-b" }).disposition).toBe("INVALID_EXPORT");
    expect(peer.recordRollbackFollowUp(decision)).toMatchObject({ disposition: "RECORDED", replayed: false });
    expect(peer.workload({ kind: "ROLLBACK_REFERRAL" })).toMatchObject({ reviewers: [] });
    expect(peer.reminders.inbox()).toEqual([]);
    expect(peer.rollbackConflicts({ overdueReferralsOnly: true })).toMatchObject({ rows: [], totals: { overdueReferrals: 0 } });
    expect(peer.recordRollbackFollowUp(decision)).toMatchObject({ disposition: "RECORDED", replayed: true });
    expect(peer.recordRollbackFollowUp({ ...decision, idempotencyKey: crypto.randomUUID() }).disposition).toBe("REFERRAL_ALREADY_REVIEWED");
    expect(peer.rollbackConflicts({ referralStatus: "PENDING" })).toMatchObject({ rows: [], totals: { pendingReferrals: 0 } });
    expect(peer.rollbackConflicts({ referralStatus: "REVIEWED" })).toMatchObject({
      rows: [{ followUps: [{ completion: { completedBy: "reviewer-a" }, referralReview: { reviewerId: "peer-reviewer-a" } }] }],
    });
    const exported = peer.exportReport("ROLLBACK_FOLLOW_UPS", { referralStatus: "REVIEWED" });
    if (exported.disposition !== "EXPORTED") throw new Error("Missing reviewed referral export.");
    expect(exported.receipt.rowCount).toBe(1);
    expect(exported.csv).toContain('"REVIEWED","peer-reviewer-a","2026-12-20T00:00:00.000Z","RETAIN_ASSIGNMENT"');
    expect(exported.csv).not.toContain(decision.note);
    expect(peer.previewRollback(preview.id).disposition).toBe("ASSIGNMENT_CHANGED");
    expect(reviewer.read(usd.invoiceId, usd.disputeId)).toMatchObject({ version: 3 });
  });

  function bulkReferralFixture() {
    const { reviewer, peer, sandbox, usd, task, applyBulk, moveTimeTo } = fixture();
    const items = [task(usd, 0), task(usd, 1)];
    const { preview } = applyBulk();
    const ids = items.map((itemId, index) => {
      expect(reviewer.record({
        ...usd, action: "ASSIGN_FOLLOW_UP", followUpId: itemId, expectedVersion: 4 + index,
        assigneeId: "reviewer-a", idempotencyKey: crypto.randomUUID(), note: "Return original task to reviewer",
      }).disposition).toBe("RECORDED");
      const followUpId = crypto.randomUUID();
      expect(reviewer.recordRollbackFollowUp({
        action: "OPEN", reassignmentId: preview.id, itemId, assigneeId: "reviewer-a",
        idempotencyKey: followUpId, dueDate: "2026-12-19", note: "Review rollback conflict",
      }).disposition).toBe("RECORDED");
      expect(reviewer.recordRollbackFollowUp({
        action: "COMPLETE", followUpId, idempotencyKey: crypto.randomUUID(),
        outcome: "REFER_FOR_MANUAL_REVIEW", note: "Independent review requested",
      }).disposition).toBe("RECORDED");
      return followUpId;
    });
    return { reviewer, peer, sandbox, ids, moveTimeTo };
  }

  it("previews projected load and confirms an independent referral batch once", () => {
    const { reviewer, peer, sandbox, ids } = bulkReferralFixture();
    const queue = { referralStatus: "PENDING" };
    expect(reviewer.previewBulkReferralAssignment({ followUpIds: [ids[0], ids[0].toUpperCase()] }).disposition).toBe("INVALID_BATCH");
    expect(sandbox.forReviewer("reviewer-b").disputes.previewBulkReferralAssignment({ followUpIds: ids }).disposition)
      .toBe("REFERRAL_UNAVAILABLE");
    const preview = reviewer.previewBulkReferralAssignment({ followUpIds: ids });
    if (preview.disposition !== "PROPOSED") throw new Error("Missing referral batch.");
    expect(preview.moves).toEqual([
      { followUpId: ids[0], assigneeId: "payer-a", openBefore: 0, openAfter: 1 },
      { followUpId: ids[1], assigneeId: "peer-reviewer-a", openBefore: 0, openAfter: 1 },
    ]);
    expect(reviewer.rollbackConflicts(queue)).toMatchObject({ followUps: [{ referralAssigneeId: null }, { referralAssigneeId: null }] });
    const confirmation = { proposalId: preview.proposalId, idempotencyKey: crypto.randomUUID(), note: "Distribute independent review" };
    expect(peer.applyBulkReferralAssignment(confirmation).disposition).toBe("PROPOSAL_UNAVAILABLE");
    expect(reviewer.applyBulkReferralAssignment(confirmation)).toMatchObject({ disposition: "APPLIED", replayed: false, moves: preview.moves });
    expect(reviewer.applyBulkReferralAssignment(confirmation)).toMatchObject({ disposition: "APPLIED", replayed: true });
    expect(reviewer.rollbackConflicts(queue)).toMatchObject({
      followUps: [
        { referralAssigneeId: "payer-a", referralAssignments: [{ note: confirmation.note }] },
        { referralAssigneeId: "peer-reviewer-a", referralAssignments: [{ note: confirmation.note }] },
      ],
    });
  });

  it("leaves the whole referral batch alone when one assignment changes before confirmation", () => {
    const { reviewer, ids } = bulkReferralFixture();
    const preview = reviewer.previewBulkReferralAssignment({ followUpIds: ids });
    if (preview.disposition !== "PROPOSED") throw new Error("Missing referral batch.");
    expect(reviewer.recordRollbackFollowUp({
      action: "ASSIGN_REFERRAL", followUpId: ids[1], assigneeId: "peer-reviewer-a",
      expectedReferralAssignmentKey: null, idempotencyKey: crypto.randomUUID(), note: "Route separately",
    }).disposition).toBe("RECORDED");
    expect(reviewer.applyBulkReferralAssignment({
      proposalId: preview.proposalId, idempotencyKey: crypto.randomUUID(), note: "Try stale preview",
    }).disposition).toBe("WORKLOAD_CHANGED");
    expect(reviewer.rollbackConflicts({ referralStatus: "PENDING" })).toMatchObject({
      followUps: [{ id: ids[0], referralAssigneeId: null }, { id: ids[1], referralAssigneeId: "peer-reviewer-a" }],
    });
  });

  it("records confirmed routing in account history and rolls it back once without losing the original assignments", () => {
    const { reviewer, peer, sandbox, ids } = bulkReferralFixture();
    const preview = reviewer.previewBulkReferralAssignment({ followUpIds: ids });
    if (preview.disposition !== "PROPOSED") throw new Error("Missing referral batch.");
    const batchId = preview.proposalId;
    expect(reviewer.bulkReferralRoutingHistory()).toEqual([]);
    const old = reviewer.previewBulkReferralAssignment({ followUpIds: ids });
    if (old.disposition !== "PROPOSED") throw new Error("Missing concurrent preview.");
    expect(reviewer.applyBulkReferralAssignment({
      proposalId: batchId, idempotencyKey: crypto.randomUUID(), note: "Distribute the referral queue",
    }).disposition).toBe("APPLIED");

    const outsider = sandbox.forReviewer("reviewer-b").disputes;
    expect(outsider.bulkReferralRoutingHistory()).toEqual([]);
    expect(outsider.previewBulkReferralRollback(batchId).disposition).toBe("BATCH_UNAVAILABLE");
    expect(peer.bulkReferralRoutingHistory()).toMatchObject([{ batchId, status: "APPLIED", moves: preview.moves }]);
    expect(peer.previewBulkReferralRollback(batchId)).toMatchObject({ disposition: "READY", moves: preview.moves });
    const rollback = { batchId, idempotencyKey: crypto.randomUUID(), note: "Return the batch to the routing queue" };
    expect(outsider.applyBulkReferralRollback(rollback).disposition).toBe("BATCH_UNAVAILABLE");
    expect(peer.applyBulkReferralRollback(rollback)).toEqual({ disposition: "ROLLED_BACK", replayed: false });
    expect(peer.applyBulkReferralRollback(rollback)).toEqual({ disposition: "ROLLED_BACK", replayed: true });
    expect(peer.previewBulkReferralRollback(batchId).disposition).toBe("ALREADY_ROLLED_BACK");
    expect(peer.bulkReferralRoutingHistory()).toMatchObject([{
      batchId, status: "ROLLED_BACK", confirmation: { receipts: [{ followUpId: ids[0] }, { followUpId: ids[1] }] },
      rollback: { reviewerId: "peer-reviewer-a", receipts: [{ followUpId: ids[0] }, { followUpId: ids[1] }] },
    }]);
    expect(peer.rollbackConflicts({ referralStatus: "PENDING" })).toMatchObject({
      followUps: [
        { referralAssigneeId: null, referralAssignments: [{ assigneeId: "payer-a" }, { assigneeId: null, rollbackOf: batchId }] },
        { referralAssigneeId: null, referralAssignments: [{ assigneeId: "peer-reviewer-a" }, { assigneeId: null, rollbackOf: batchId }] },
      ],
    });
    expect(reviewer.applyBulkReferralAssignment({
      proposalId: old.proposalId, idempotencyKey: crypto.randomUUID(), note: "Try an old preview",
    }).disposition).toBe("WORKLOAD_CHANGED");
    const reroute = reviewer.previewBulkReferralAssignment({ followUpIds: ids });
    if (reroute.disposition !== "PROPOSED") throw new Error("Missing refreshed referral batch.");
    expect(reviewer.applyBulkReferralAssignment({
      proposalId: reroute.proposalId, idempotencyKey: crypto.randomUUID(), note: "Route again after review",
    }).disposition).toBe("APPLIED");
  });

  it("reports every changed referral and blocks the entire rollback", () => {
    const { reviewer, peer, sandbox, ids } = bulkReferralFixture();
    const preview = reviewer.previewBulkReferralAssignment({ followUpIds: ids });
    if (preview.disposition !== "PROPOSED") throw new Error("Missing referral batch.");
    const batchId = preview.proposalId;
    expect(reviewer.applyBulkReferralAssignment({
      proposalId: batchId, idempotencyKey: crypto.randomUUID(), note: "Route the referrals",
    }).disposition).toBe("APPLIED");
    const report = reviewer.rollbackConflicts({ referralStatus: "PENDING" });
    if (report.disposition !== "REPORT") throw new Error("Missing report.");
    const assignmentKey = report.followUps.find(task => task.id === ids[0])?.referralAssignments.at(-1)?.id;
    expect(reviewer.recordRollbackFollowUp({
      action: "ASSIGN_REFERRAL", followUpId: ids[0], expectedReferralAssignmentKey: assignmentKey,
      assigneeId: "peer-reviewer-a", idempotencyKey: crypto.randomUUID(), note: "Handoff before rollback",
    }).disposition).toBe("RECORDED");
    expect(peer.recordRollbackFollowUp({
      action: "REVIEW_REFERRAL", followUpId: ids[1], decision: "RETAIN_ASSIGNMENT",
      idempotencyKey: crypto.randomUUID(), note: "Review finished",
    }).disposition).toBe("RECORDED");
    const blocked = {
      disposition: "ROLLBACK_BLOCKED",
      conflicts: [
        { followUpId: ids[0], reason: "REFERRAL_ASSIGNMENT_CHANGED" },
        { followUpId: ids[1], reason: "REFERRAL_NOT_PENDING" },
      ],
    };
    expect(peer.previewBulkReferralRollback(batchId)).toEqual(blocked);
    const attemptId = crypto.randomUUID();
    expect(peer.applyBulkReferralRollback({
      batchId, idempotencyKey: attemptId, note: "Try rollback after changes",
    })).toEqual({ ...blocked, attemptId });
    expect(peer.bulkReferralRoutingHistory()).toMatchObject([{ batchId, status: "ROLLBACK_BLOCKED", rollback: null }]);
    expect(peer.recordBulkReferralRollbackFollowUp({ batchId, attemptId, note: "Keep both referrals in their current state" }))
      .toEqual({ disposition: "RECORDED", replayed: false });
    const retry = { batchId, retryOf: attemptId };
    const noMoves = { disposition: "NO_ELIGIBLE_REFERRALS", excludedFollowUpIds: ids };
    expect(peer.previewBulkReferralRollbackRetry(retry)).toEqual(noMoves);
    expect(peer.applyBulkReferralRollback({ ...retry, idempotencyKey: crypto.randomUUID(), note: "Retry safe items" })).toEqual(noMoves);
    expect(sandbox.forReviewer("reviewer-a").disputes.rollbackConflicts()).toMatchObject({
      followUps: [{ referralAssigneeId: "peer-reviewer-a" }, { referralStatus: "REVIEWED" }],
    });
  });

  it("records follow-up and retries only referrals that still have their original batch assignment", () => {
    const { reviewer, peer, sandbox, ids } = bulkReferralFixture();
    const preview = reviewer.previewBulkReferralAssignment({ followUpIds: ids });
    if (preview.disposition !== "PROPOSED") throw new Error("Missing referral batch.");
    const batchId = preview.proposalId;
    expect(reviewer.applyBulkReferralAssignment({
      proposalId: batchId, idempotencyKey: crypto.randomUUID(), note: "Route the referrals",
    }).disposition).toBe("APPLIED");
    expect(peer.previewBulkReferralRollback(batchId).disposition).toBe("READY");
    expect(peer.recordRollbackFollowUp({
      action: "REVIEW_REFERRAL", followUpId: ids[1], decision: "RETAIN_ASSIGNMENT",
      idempotencyKey: crypto.randomUUID(), note: "Review completed after the rollback preview",
    }).disposition).toBe("RECORDED");

    const attemptId = crypto.randomUUID();
    const attempt = { batchId, idempotencyKey: attemptId, note: "Try the original rollback" };
    const blocked = { disposition: "ROLLBACK_BLOCKED", attemptId, conflicts: [{ followUpId: ids[1], reason: "REFERRAL_NOT_PENDING" }] };
    expect(peer.applyBulkReferralRollback(attempt)).toEqual(blocked);
    expect(peer.applyBulkReferralRollback({ ...attempt, note: "Different reason" }).disposition).toBe("KEY_CONFLICT");
    expect(reviewer.applyBulkReferralRollback(attempt).disposition).toBe("KEY_CONFLICT");
    expect(peer.applyBulkReferralRollback({ ...attempt, idempotencyKey: crypto.randomUUID() }))
      .toEqual({ disposition: "RETRY_REQUIRED", attemptId });
    const retry = { batchId, retryOf: attemptId };
    expect(peer.previewBulkReferralRollbackRetry(retry)).toEqual({ disposition: "FOLLOW_UP_REQUIRED", attemptId });
    expect(reviewer.rollbackConflicts({ referralStatus: "PENDING" })).toMatchObject({
      followUps: [{ id: ids[0], referralAssigneeId: "payer-a" }],
    });
    const followUp = { batchId, attemptId, note: "Preserve the reviewed referral" };
    const outsider = sandbox.forReviewer("reviewer-b").disputes;
    expect(outsider.recordBulkReferralRollbackFollowUp(followUp).disposition).toBe("BATCH_UNAVAILABLE");
    expect(outsider.previewBulkReferralRollbackRetry(retry).disposition).toBe("BATCH_UNAVAILABLE");
    expect(reviewer.recordBulkReferralRollbackFollowUp(followUp)).toEqual({ disposition: "RECORDED", replayed: false });
    expect(reviewer.recordBulkReferralRollbackFollowUp(followUp)).toEqual({ disposition: "RECORDED", replayed: true });
    expect(peer.recordBulkReferralRollbackFollowUp(followUp).disposition).toBe("FOLLOW_UP_ALREADY_RECORDED");
    expect(peer.previewBulkReferralRollbackRetry(retry)).toEqual({
      disposition: "READY", batchId, moves: [preview.moves[0]], excludedFollowUpIds: [ids[1]],
    });
    const confirmation = { ...retry, idempotencyKey: crypto.randomUUID(), note: "Return the remaining eligible referral" };
    expect(peer.applyBulkReferralRollback(confirmation)).toEqual({ disposition: "PARTIALLY_ROLLED_BACK", replayed: false });
    expect(peer.applyBulkReferralRollback(confirmation)).toEqual({ disposition: "PARTIALLY_ROLLED_BACK", replayed: true });
    expect(peer.applyBulkReferralRollback(attempt)).toEqual(blocked);
    expect(peer.bulkReferralRoutingHistory()).toMatchObject([{
      batchId, status: "PARTIALLY_ROLLED_BACK",
      blockedRollbacks: [{ attemptId, reviewerId: "peer-reviewer-a", followUp: { reviewerId: "reviewer-a", note: followUp.note } }],
      rollback: { retryOf: attemptId, excludedFollowUpIds: [ids[1]], receipts: [{ followUpId: ids[0] }] },
    }]);
    expect(peer.rollbackConflicts()).toMatchObject({ followUps: [
      { id: ids[0], referralAssigneeId: null, referralAssignments: [{ assigneeId: "payer-a" }, { rollbackOf: batchId }] },
      { id: ids[1], referralStatus: "REVIEWED", referralAssignments: [{ assigneeId: "peer-reviewer-a" }] },
    ] });
  });

  it("records fresh blockers at retry confirmation and rejects retries against a superseded attempt", () => {
    const { reviewer, peer, sandbox, ids, moveTimeTo } = bulkReferralFixture();
    const preview = reviewer.previewBulkReferralAssignment({ followUpIds: ids });
    if (preview.disposition !== "PROPOSED") throw new Error("Missing referral batch.");
    const batchId = preview.proposalId;
    expect(reviewer.applyBulkReferralAssignment({
      proposalId: batchId, idempotencyKey: crypto.randomUUID(), note: "Route the referrals",
    }).disposition).toBe("APPLIED");
    const reviewReferral = (index: number) => {
      const move = preview.moves[index];
      expect(sandbox.forReviewer(move.assigneeId).disputes.recordRollbackFollowUp({
        action: "REVIEW_REFERRAL", followUpId: move.followUpId, decision: "RETAIN_ASSIGNMENT",
        idempotencyKey: crypto.randomUUID(), note: "Keep the current assignment",
      }).disposition).toBe("RECORDED");
    };
    reviewReferral(1);
    moveTimeTo("2026-12-19T23:54:00Z");
    const firstAttemptId = crypto.randomUUID();
    expect(peer.applyBulkReferralRollback({ batchId, idempotencyKey: firstAttemptId, note: "Try rollback" }).disposition)
      .toBe("ROLLBACK_BLOCKED");
    moveTimeTo("2026-12-20T00:03:00Z");
    expect(peer.recordBulkReferralRollbackFollowUp({ batchId, attemptId: firstAttemptId, note: "Preserve the completed review" })
      .disposition).toBe("RECORDED");
    const retry = { batchId, retryOf: firstAttemptId };
    expect(peer.previewBulkReferralRollbackRetry(retry)).toMatchObject({ disposition: "READY", moves: [preview.moves[0]] });
    reviewReferral(0);
    const secondAttemptId = crypto.randomUUID();
    expect(peer.applyBulkReferralRollback({ ...retry, idempotencyKey: secondAttemptId, note: "Try current subset" })).toEqual({
      disposition: "ROLLBACK_BLOCKED", attemptId: secondAttemptId,
      conflicts: [{ followUpId: ids[0], reason: "REFERRAL_NOT_PENDING" }],
    });
    expect(peer.previewBulkReferralRollbackRetry(retry).disposition).toBe("RETRY_UNAVAILABLE");
    expect(peer.previewBulkReferralRollbackRetry({ batchId, retryOf: secondAttemptId })).toEqual({
      disposition: "FOLLOW_UP_REQUIRED", attemptId: secondAttemptId,
    });
    expect(peer.bulkReferralRoutingHistory()).toMatchObject([{
      status: "ROLLBACK_BLOCKED", rollback: null,
      blockedRollbacks: [{ attemptId: firstAttemptId }, { attemptId: secondAttemptId, retryOf: firstAttemptId }],
    }]);
    moveTimeTo("2026-12-22T00:00:00Z");
    expect(peer.bulkReferralRollbackConflicts()).toMatchObject({
      rows: [{ attemptId: secondAttemptId, retryOf: firstAttemptId, status: "OPEN", elapsedDays: 2 }],
      totals: { conflicts: 1, attempts: 1, openConflicts: 1 },
    });
    const filters = { batchId: batchId.toUpperCase(), status: "REVIEWED", reason: "REFERRAL_NOT_PENDING" };
    expect(peer.bulkReferralRollbackConflicts(filters)).toMatchObject({
      rows: [{ attemptId: firstAttemptId, followUpId: ids[1], status: "REVIEWED", elapsedDays: 1 }],
      totals: { conflicts: 1, attempts: 1, openConflicts: 0 },
    });
    expect(peer.bulkReferralRollbackConflicts({ ...filters, reason: "REFERRAL_ASSIGNMENT_CHANGED" })).toMatchObject({ rows: [] });
    expect(peer.bulkReferralRollbackConflicts({ customerAccountId: "customer-b" })).toEqual({ disposition: "INVALID_FILTER" });
    const exported = peer.exportReport("REFERRAL_ROLLBACK_CONFLICTS", filters);
    if (exported.disposition !== "EXPORTED") throw new Error("Missing conflict export.");
    expect(exported.receipt).toMatchObject({ rowCount: 1, filters: { ...filters, batchId }, reviewerId: "peer-reviewer-a" });
    expect(exported.csv).toContain(firstAttemptId);
    expect(exported.csv).not.toContain(secondAttemptId);
    expect(exported.csv).not.toContain("Preserve the completed review");
    expect(peer.exportHistory()).toContainEqual(exported.receipt);
    const outsider = sandbox.forReviewer("reviewer-b").disputes;
    expect(outsider.bulkReferralRollbackConflicts(filters)).toMatchObject({ rows: [] });
    expect(outsider.exportHistory()).not.toContainEqual(exported.receipt);
    expect(outsider.exportReport("REFERRAL_ROLLBACK_CONFLICTS", filters)).toMatchObject({ receipt: { rowCount: 0 } });
    expect(peer.rollbackConflicts({ referralStatus: "REVIEWED" })).toMatchObject({ followUps: [
      { id: ids[0], referralAssignments: [{ assigneeId: "payer-a" }] },
      { id: ids[1], referralAssignments: [{ assigneeId: "peer-reviewer-a" }] },
    ] });
  });

  it("tracks ownership, deadlines and safe completion for a blocked bulk referral rollback", () => {
    const { reviewer, peer, sandbox, ids, moveTimeTo } = bulkReferralFixture();
    const preview = reviewer.previewBulkReferralAssignment({ followUpIds: ids });
    if (preview.disposition !== "PROPOSED") throw new Error("Missing referral batch.");
    const batchId = preview.proposalId;
    expect(reviewer.applyBulkReferralAssignment({
      proposalId: batchId, idempotencyKey: crypto.randomUUID(), note: "Route referrals",
    }).disposition).toBe("APPLIED");
    expect(peer.recordRollbackFollowUp({
      action: "REVIEW_REFERRAL", followUpId: ids[1], decision: "RETAIN_ASSIGNMENT",
      idempotencyKey: crypto.randomUUID(), note: "Retain current referral assignment",
    }).disposition).toBe("RECORDED");
    const attemptId = crypto.randomUUID();
    moveTimeTo("2026-12-19T23:59:00Z");
    expect(reviewer.applyBulkReferralRollback({ batchId, idempotencyKey: attemptId, note: "Try rollback" }).disposition)
      .toBe("ROLLBACK_BLOCKED");
    const retry = { batchId, retryOf: attemptId };
    const assignment = {
      batchId, attemptId, assigneeId: "peer-reviewer-a", dueDate: "2026-12-19",
      expectedAssignmentId: null, idempotencyKey: crypto.randomUUID(), note: "Investigate the blocker",
    };
    const outsider = sandbox.forReviewer("reviewer-b").disputes;
    expect(outsider.assignBulkReferralRollbackFollowUp(assignment).disposition).toBe("BATCH_UNAVAILABLE");
    expect(reviewer.assignBulkReferralRollbackFollowUp({ ...assignment, assigneeId: "reviewer-b" }).disposition).toBe("ASSIGNEE_UNAVAILABLE");
    expect(reviewer.assignBulkReferralRollbackFollowUp({ ...assignment, dueDate: "2026-12-18" }).disposition).toBe("DUE_DATE_PASSED");
    expect(reviewer.bulkReferralRollbackConflicts({ ownership: "UNASSIGNED" })).toMatchObject({ rows: [{ attemptId }] });
    expect(reviewer.assignBulkReferralRollbackFollowUp(assignment)).toEqual({
      disposition: "ASSIGNED", replayed: false, assignmentId: assignment.idempotencyKey,
    });
    expect(reviewer.assignBulkReferralRollbackFollowUp(assignment)).toMatchObject({ disposition: "ASSIGNED", replayed: true });
    expect(reviewer.assignBulkReferralRollbackFollowUp({ ...assignment, note: "Different request" }).disposition).toBe("KEY_CONFLICT");
    expect(peer.bulkReferralRollbackConflicts({ ownership: "MINE", overdueOnly: true })).toMatchObject({ rows: [] });
    moveTimeTo("2026-12-20T00:00:00Z");
    expect(peer.bulkReferralRollbackConflicts({ ownership: "MINE", overdueOnly: true })).toMatchObject({
      rows: [{ attemptId, assigneeId: "peer-reviewer-a", dueDate: "2026-12-19", overdue: true }],
      totals: { overdueAttempts: 1 },
    });
    const exported = peer.exportReport("REFERRAL_ROLLBACK_CONFLICTS", { ownership: "MINE", overdueOnly: true });
    if (exported.disposition !== "EXPORTED") throw new Error("Missing conflict export.");
    expect(exported.receipt.rowCount).toBe(1);
    expect(exported.csv).toContain('"peer-reviewer-a","2026-12-19","YES"');
    expect(exported.csv).not.toContain(assignment.note);

    const handoff = { ...assignment, assigneeId: "reviewer-a", idempotencyKey: crypto.randomUUID(), note: "Take over the review" };
    expect(peer.assignBulkReferralRollbackFollowUp(handoff).disposition).toBe("ASSIGNMENT_CHANGED");
    expect(peer.assignBulkReferralRollbackFollowUp({ ...handoff, expectedAssignmentId: assignment.idempotencyKey }))
      .toMatchObject({ disposition: "ASSIGNED", replayed: false });
    expect(peer.bulkReferralRollbackConflicts({ ownership: "MINE" })).toMatchObject({ rows: [] });
    const completion = { batchId, attemptId, expectedAssignmentId: handoff.idempotencyKey, note: "Preserve the reviewed referral" };
    expect(peer.recordBulkReferralRollbackFollowUp({ ...completion, expectedAssignmentId: assignment.idempotencyKey }).disposition)
      .toBe("ASSIGNMENT_CHANGED");
    expect(peer.recordBulkReferralRollbackFollowUp(completion).disposition).toBe("FOLLOW_UP_ASSIGNED_TO_OTHER_REVIEWER");
    expect(reviewer.bulkReferralRollbackConflicts({ ownership: "MINE", overdueOnly: true })).toMatchObject({ rows: [{ attemptId }] });
    const reschedule = {
      ...handoff, expectedAssignmentId: handoff.idempotencyKey, idempotencyKey: crypto.randomUUID(),
      dueDate: "2026-12-21", note: "Allow an extra day for review",
    };
    expect(reviewer.assignBulkReferralRollbackFollowUp(reschedule)).toMatchObject({ disposition: "ASSIGNED", replayed: false });
    expect(reviewer.bulkReferralRollbackConflicts({ ownership: "MINE", overdueOnly: true })).toMatchObject({ rows: [] });
    expect(reviewer.previewBulkReferralRollbackRetry(retry).disposition).toBe("FOLLOW_UP_REQUIRED");
    expect(reviewer.recordBulkReferralRollbackFollowUp(completion).disposition).toBe("ASSIGNMENT_CHANGED");
    const currentCompletion = { ...completion, expectedAssignmentId: reschedule.idempotencyKey };
    expect(reviewer.recordBulkReferralRollbackFollowUp(currentCompletion)).toEqual({ disposition: "RECORDED", replayed: false });
    expect(reviewer.recordBulkReferralRollbackFollowUp(currentCompletion)).toEqual({ disposition: "RECORDED", replayed: true });
    expect(reviewer.assignBulkReferralRollbackFollowUp({ ...handoff, idempotencyKey: crypto.randomUUID() }).disposition)
      .toBe("FOLLOW_UP_ALREADY_RECORDED");
    expect(reviewer.bulkReferralRollbackConflicts({ status: "REVIEWED", ownership: "MINE" })).toMatchObject({
      rows: [{ attemptId, assigneeId: "reviewer-a", reviewedBy: "reviewer-a", overdue: false }],
    });
    expect(reviewer.bulkReferralRoutingHistory()).toMatchObject([{ blockedRollbacks: [{
      followUpAssignments: [
        { id: assignment.idempotencyKey, previousAssignmentId: null, assigneeId: "peer-reviewer-a" },
        { id: handoff.idempotencyKey, previousAssignmentId: assignment.idempotencyKey, assigneeId: "reviewer-a" },
        { id: reschedule.idempotencyKey, previousAssignmentId: handoff.idempotencyKey, dueDate: "2026-12-21" },
      ],
      followUp: { assignmentId: reschedule.idempotencyKey, reviewerId: "reviewer-a" },
    }] }]);
    expect(reviewer.previewBulkReferralRollbackRetry(retry)).toMatchObject({ disposition: "READY", moves: [preview.moves[0]] });
  });

  it("reminds the current rollback conflict owner on the sandbox cadence and keeps reminder history", () => {
    const { reviewer, peer, sandbox, ids, moveTimeTo } = bulkReferralFixture();
    const preview = reviewer.previewBulkReferralAssignment({ followUpIds: ids });
    if (preview.disposition !== "PROPOSED") throw new Error("Missing referral batch.");
    const batchId = preview.proposalId;
    expect(reviewer.applyBulkReferralAssignment({
      proposalId: batchId, idempotencyKey: crypto.randomUUID(), note: "Route referrals",
    }).disposition).toBe("APPLIED");
    expect(peer.recordRollbackFollowUp({
      action: "REVIEW_REFERRAL", followUpId: ids[1], decision: "RETAIN_ASSIGNMENT",
      idempotencyKey: crypto.randomUUID(), note: "Preserve the referral assignment",
    }).disposition).toBe("RECORDED");
    const attemptId = crypto.randomUUID();
    expect(reviewer.applyBulkReferralRollback({ batchId, idempotencyKey: attemptId, note: "Check rollback" }).disposition)
      .toBe("ROLLBACK_BLOCKED");
    const kind = "REFERRAL_ROLLBACK_CONFLICT";
    const run = (accountId = "customer-a") => sandbox.runDisputeReminders(accountId).created.filter(row => row.target.kind === kind);
    moveTimeTo("2026-12-19T00:00:00Z");
    expect(run()).toEqual([]);
    const assignment = {
      batchId, attemptId, assigneeId: "peer-reviewer-a", dueDate: "2026-12-21",
      expectedAssignmentId: null, idempotencyKey: crypto.randomUUID(), note: "Investigate conflict",
    };
    expect(reviewer.assignBulkReferralRollbackFollowUp(assignment).disposition).toBe("ASSIGNED");
    expect(peer.bulkReferralRollbackConflicts({ ownership: "MINE", reminderStatus: "NOT_SENT" })).toMatchObject({ rows: [{ attemptId }] });
    expect(run()).toEqual([]);
    moveTimeTo("2026-12-20T00:00:00Z");
    expect(run("customer-b")).toEqual([]);
    const [dueSoon] = run();
    expect(dueSoon).toMatchObject({ stage: "DUE_SOON", target: { kind, batchId, id: attemptId, assigneeId: "peer-reviewer-a" } });
    expect(run()).toEqual([]);
    expect(reviewer.reminders.acknowledge(dueSoon.id).disposition).toBe("REMINDER_UNAVAILABLE");
    expect(peer.reminders.acknowledge(dueSoon.id).disposition).toBe("ACKNOWLEDGED");
    expect(peer.bulkReferralRollbackConflicts({ reminderStatus: "ACKNOWLEDGED" })).toMatchObject({
      rows: [{ attemptId, reminder: { stage: "DUE_SOON", count: 1 } }],
    });
    expect(peer.previewBulkReferralRollbackRetry({ batchId, retryOf: attemptId }).disposition).toBe("FOLLOW_UP_REQUIRED");

    moveTimeTo("2026-12-22T00:00:00Z");
    expect(run()).toMatchObject([{ stage: "OVERDUE", daysOverdue: 1 }]);
    expect(peer.bulkReferralRollbackConflicts({ overdueOnly: true, reminderStatus: "UNACKNOWLEDGED" })).toMatchObject({
      rows: [{ attemptId, daysPastDue: 1, reminder: { stage: "OVERDUE", count: 2 } }],
    });
    const overdueCsv = peer.exportReport("REFERRAL_ROLLBACK_CONFLICTS", { overdueOnly: true, reminderStatus: "UNACKNOWLEDGED" });
    if (overdueCsv.disposition !== "EXPORTED") throw new Error("Missing overdue report export.");
    expect(overdueCsv.csv).toContain('"YES","1","UNACKNOWLEDGED","OVERDUE"');
    moveTimeTo("2026-12-24T23:59:59Z");
    expect(run()).toEqual([]);
    moveTimeTo("2026-12-25T00:00:00Z");
    const [repeated] = run();
    expect(repeated).toMatchObject({ stage: "OVERDUE", daysOverdue: 4 });
    expect(peer.reminders.history({ kind, batchId: batchId.toUpperCase() })).toMatchObject({ total: 3 });
    expect(sandbox.forReviewer("reviewer-b").disputes.reminders.history({ kind, batchId })).toMatchObject({ total: 0 });

    const handoff = {
      ...assignment, assigneeId: "reviewer-a", expectedAssignmentId: assignment.idempotencyKey,
      idempotencyKey: crypto.randomUUID(), note: "Hand off overdue work",
    };
    expect(peer.assignBulkReferralRollbackFollowUp(handoff).disposition).toBe("ASSIGNED");
    expect(peer.reminders.acknowledge(repeated.id).disposition).toBe("REMINDER_INACTIVE");
    expect(peer.reminders.history({ batchId })).toMatchObject({ rows: [{ inactiveReason: "ASSIGNMENT_ENDED" }, {}, {}] });
    const [handedOff] = run();
    expect(handedOff).toMatchObject({ stage: "OVERDUE", target: { assigneeId: "reviewer-a" } });
    const reschedule = {
      ...handoff, expectedAssignmentId: handoff.idempotencyKey, idempotencyKey: crypto.randomUUID(),
      dueDate: "2026-12-27", note: "Reset deadline for new review",
    };
    expect(reviewer.assignBulkReferralRollbackFollowUp(reschedule).disposition).toBe("ASSIGNED");
    expect(reviewer.reminders.acknowledge(handedOff.id).disposition).toBe("REMINDER_INACTIVE");
    expect(run()).toEqual([]);
    moveTimeTo("2026-12-26T00:00:00Z");
    expect(run()).toMatchObject([{ stage: "DUE_SOON", target: { assigneeId: "reviewer-a", dueDate: "2026-12-27" } }]);
    expect(reviewer.recordBulkReferralRollbackFollowUp({
      batchId, attemptId, expectedAssignmentId: reschedule.idempotencyKey, note: "Keep the reviewed referral",
    }).disposition).toBe("RECORDED");
    moveTimeTo("2026-12-28T00:00:00Z");
    expect(run()).toEqual([]);
    expect(reviewer.reminders.history({ batchId })).toMatchObject({ rows: [{ status: "INACTIVE" }, { status: "INACTIVE" }] });
    expect(reviewer.bulkReferralRollbackConflicts({ status: "REVIEWED" })).toMatchObject({ rows: [{ attemptId, daysPastDue: 0, reminder: null }] });
  });

});
