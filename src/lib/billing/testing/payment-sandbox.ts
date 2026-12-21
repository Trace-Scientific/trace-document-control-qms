import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createAutopayMandateSandbox, syntheticProviderAccount } from "./autopay-mandate-sandbox";
import { autopayConsentInput, paymentIntentInput } from "../payment-intent-input";
import type { HostedPaymentInput, HostedPaymentSession } from "../payment-provider";
import {
  assessSettlement, settlementEvent, settlementMismatches, settlementTransition,
  type ExpectedSettlement, type SettlementEvent,
} from "../payment-reconciliation";

const idempotencyKey = z.string().uuid();
const acceptConsent = autopayConsentInput.extend({ accepted: z.literal(true), idempotencyKey });
const revokeConsent = z.object({ expectedVersion: z.number().int().nonnegative(), idempotencyKey }).strict();
const checkoutOutcome = z.object({ sessionId: z.string().uuid(), status: settlementEvent.shape.status }).strict();

type ReviewDecision =
  | { disposition: "QUARANTINED"; reason: "MALFORMED_EVENT" | "EVENT_ID_CONFLICT" | "UNKNOWN_PAYMENT" | "STATUS_CONFLICT" }
  | { disposition: "REVIEW"; reason: "INVOICE_CHANGED" | "CHECKOUT_SUPERSEDED" | "INVOICE_PAYMENT_IN_REVIEW" }
  | { disposition: "QUARANTINED"; reason: "PAYMENT_MISMATCH"; fields: ReturnType<typeof settlementMismatches> }
  | { disposition: "OUT_OF_ORDER" | "UNCHANGED" | "WAIT" | "MATCHED_FOR_REVIEW" | "REVIEW" };

type FixtureInvoice = {
  id: string;
  customerAccountId: string;
  status: "DRAFT" | "ISSUED" | "VOIDED";
  remainingCents: number;
  currency: string;
};
type FixtureActor = { id: string; customerAccountId: string; canManagePayments: boolean; canReadBilling: boolean };
type Checkout = {
  actorId: string;
  invoiceRevision: number;
  request: HostedPaymentInput;
  session: HostedPaymentSession;
  expected: ExpectedSettlement;
};
type ConsentEvidence = {
  actorId: string;
  customerAccountId: string;
  action: "ACCEPTED" | "REVOKED";
  consentVersion: string;
  version: number;
  idempotencyKey: string;
  recordedAt: string;
};

export class SandboxPaymentError extends Error {}

// A test-only rehearsal with process-local fixtures and a deterministic session lifetime.
// The synthetic checkout URL is evidence of the handoff contract. Outcomes are injected by the test runner.
export function createPaymentSandbox(fixtures: {
  actors: readonly FixtureActor[];
  invoices: readonly FixtureInvoice[];
  consentVersion: string;
  now: () => Date;
}) {
  const actors = new Map(fixtures.actors.map(actor => [actor.id, { ...actor }]));
  const invoices = new Map(fixtures.invoices.map(invoice => [invoice.id, { ...invoice, revision: 0 }]));
  const byRequest = new Map<string, Checkout>();
  const bySession = new Map<string, Checkout>();
  const latestCheckout = new Map<string, Checkout>();
  const invoiceReviewHolds = new Set<string>();
  const outcomes = new Map<string, SettlementEvent["status"]>();
  const deliveries = new Map<string, { event: SettlementEvent; decision: ReviewDecision }>();
  const evidence = new Map<string, ConsentEvidence[]>();
  const mandates = createAutopayMandateSandbox(accountId => evidence.get(accountId)?.at(-1));

  // Test-runner entry point, with synthetic events supplied after the simulated provider handoff.
  function receiveSettlement(input: unknown): ReviewDecision & { replayed: boolean } {
    const parsed = settlementEvent.safeParse(input);
    if (!parsed.success) return { disposition: "QUARANTINED", reason: "MALFORMED_EVENT", replayed: false };

    const event = parsed.data;
    const key = JSON.stringify([event.providerAccountId, event.providerEventId]);
    const prior = deliveries.get(key);
    if (prior) {
      if (prior.event.status === event.status && settlementMismatches(prior.event, event).length === 0) {
        return { ...structuredClone(prior.decision), replayed: true };
      }
      return { disposition: "QUARANTINED", reason: "EVENT_ID_CONFLICT", replayed: false };
    }

    const decision = reviewDelivery(event);
    deliveries.set(key, { event, decision });
    return { ...structuredClone(decision), replayed: false };
  }

  function reviewDelivery(event: SettlementEvent): ReviewDecision {
    const checkout = bySession.get(event.providerPaymentId);
    if (!checkout) return { disposition: "QUARANTINED", reason: "UNKNOWN_PAYMENT" };
    const fields = settlementMismatches(checkout.expected, event);
    if (fields.length) return { disposition: "QUARANTINED", reason: "PAYMENT_MISMATCH", fields };

    const paymentId = event.providerPaymentId;
    const transition = settlementTransition(outcomes.get(paymentId), event.status);
    if (transition === "CONFLICT") {
      if (event.status === "SETTLED" || event.status === "REVERSED") {
        invoiceReviewHolds.add(checkout.request.invoiceId);
      }
      return { disposition: "QUARANTINED", reason: "STATUS_CONFLICT" };
    }
    if (transition !== "ADVANCE") return { disposition: transition };

    outcomes.set(paymentId, event.status);
    const invoiceId = checkout.request.invoiceId;
    const alreadyHeld = invoiceReviewHolds.has(invoiceId);
    if (event.status === "SETTLED" || event.status === "REVERSED") invoiceReviewHolds.add(invoiceId);
    if (event.status !== "FAILED" && invoices.get(invoiceId)?.revision !== checkout.invoiceRevision) {
      invoiceReviewHolds.add(invoiceId);
      return { disposition: "REVIEW", reason: "INVOICE_CHANGED" };
    }
    if (event.status !== "FAILED" && latestCheckout.get(invoiceId) !== checkout) {
      invoiceReviewHolds.add(invoiceId);
      return { disposition: "REVIEW", reason: "CHECKOUT_SUPERSEDED" };
    }
    if (event.status === "SETTLED" && alreadyHeld) {
      return { disposition: "REVIEW", reason: "INVOICE_PAYMENT_IN_REVIEW" };
    }
    return { disposition: assessSettlement(checkout.expected, event) };
  }

  // The runner can simulate subsequent invoices being paid, credited, or voided.
  function updateInvoice(invoiceId: string, changes: Partial<Pick<FixtureInvoice, "status" | "remainingCents" | "currency">>) {
    const invoice = invoices.get(invoiceId);
    if (!invoice) throw new SandboxPaymentError("Invoice unavailable.");
    const next = { ...invoice, ...changes };
    if (next.remainingCents !== invoice.remainingCents || next.status !== invoice.status || next.currency !== invoice.currency) {
      invoices.set(invoiceId, { ...next, revision: invoice.revision + 1 });
    }
  }

  function isExpired(checkout: Checkout) {
    return fixtures.now().getTime() >= Date.parse(checkout.session.expiresAt);
  }

  function forActor(actorId: string) {
    const candidate = actors.get(actorId);
    if (!candidate?.canManagePayments) throw new SandboxPaymentError("Payment management required.");
    const actor = candidate;
    const keyFor = (key: string) => actor.customerAccountId + ":" + key;
    const events = () => evidence.get(actor.customerAccountId) ?? [];

    function openCheckout(input: unknown) {
      if (!actor.canReadBilling) throw new SandboxPaymentError("Billing read required.");
      const command = paymentIntentInput.parse(input);
      const invoiceId = command.invoiceId.toLowerCase();
      const requestId = command.idempotencyKey.toLowerCase();
      const key = keyFor(requestId);
      const prior = byRequest.get(key);
      if (prior) {
        if (prior.actorId !== actor.id || prior.request.invoiceId !== invoiceId) {
          throw new SandboxPaymentError("Checkout key already used for a different request.");
        }
        const current = invoices.get(invoiceId);
        if (current?.revision !== prior.invoiceRevision || latestCheckout.get(invoiceId) !== prior ||
            invoiceReviewHolds.has(invoiceId) || outcomes.has(prior.session.providerSessionId) || isExpired(prior)) {
          throw new SandboxPaymentError("Checkout can no longer be opened. Refresh the invoice.");
        }
        return { ...prior.session, replayed: true };
      }

      const invoice = invoices.get(invoiceId);
      if (!invoice || invoice.customerAccountId !== actor.customerAccountId || invoice.status !== "ISSUED") {
        throw new SandboxPaymentError("Invoice unavailable.");
      }
      if (!Number.isSafeInteger(invoice.remainingCents) || invoice.remainingCents <= 0 ||
          invoice.remainingCents > 2147483647 || !/^[A-Z]{3}$/.test(invoice.currency)) {
        throw new SandboxPaymentError("No supported invoice balance to collect.");
      }

      if (invoiceReviewHolds.has(invoiceId)) throw new SandboxPaymentError("Invoice payment requires review.");
      const latest = latestCheckout.get(invoiceId);
      if (latest) {
        const status = outcomes.get(latest.session.providerSessionId);
        if (status === "PENDING" || (!status && !isExpired(latest))) {
          throw new SandboxPaymentError("Invoice already has a checkout in progress.");
        }
      }

      const request = {
        invoiceId, idempotencyKey: requestId, customerAccountId: actor.customerAccountId,
        amountCents: invoice.remainingCents, currency: invoice.currency,
      };
      const providerSessionId = randomUUID();
      const session = {
        providerSessionId, checkoutUrl: `https://checkout.trace-qms.invalid/${providerSessionId}`,
        expiresAt: new Date(fixtures.now().getTime() + 30 * 60 * 1000).toISOString(),
      };
      const checkout = {
        actorId: actor.id, invoiceRevision: invoice.revision, request, session,
        expected: {
          providerAccountId: syntheticProviderAccount(actor.customerAccountId), providerPaymentId: providerSessionId,
          requestId, amountCents: request.amountCents, currency: request.currency,
        },
      };
      byRequest.set(key, checkout);
      bySession.set(providerSessionId, checkout);
      latestCheckout.set(invoiceId, checkout);
      return { ...session, replayed: false };
    }

    function simulateCheckoutOutcome(input: unknown) {
      if (!actor.canReadBilling) throw new SandboxPaymentError("Billing read required.");
      const outcome = checkoutOutcome.parse(input);
      const sessionId = outcome.sessionId.toLowerCase();
      const { status } = outcome;
      const checkout = bySession.get(sessionId);
      if (!checkout || checkout.actorId !== actor.id) throw new SandboxPaymentError("Checkout session unavailable.");
      const previous = outcomes.get(sessionId);
      if (!previous && isExpired(checkout)) throw new SandboxPaymentError("Checkout session expired.");
      if (!previous && (invoices.get(checkout.request.invoiceId)?.revision !== checkout.invoiceRevision ||
          invoiceReviewHolds.has(checkout.request.invoiceId))) {
        throw new SandboxPaymentError("Checkout can no longer be opened. Refresh the invoice.");
      }

      const result = receiveSettlement({
        ...checkout.expected, providerEventId: sessionId + ":" + status, status,
      });
      return {
        status, review: result.disposition, replayed: result.replayed,
        amountCents: checkout.request.amountCents, currency: checkout.request.currency,
      };
    }

    function recordConsent(input: unknown, action: ConsentEvidence["action"]) {
      const acceptance = action === "ACCEPTED" ? acceptConsent.parse(input) : null;
      const command = acceptance ?? revokeConsent.parse(input);
      const history = events();
      const current = history.at(-1);
      const consentVersion = acceptance?.consentVersion ?? current?.consentVersion;
      const requestId = command.idempotencyKey.toLowerCase();
      const prior = history.find(record => record.idempotencyKey === requestId);
      if (prior) {
        if (prior.actorId !== actor.id || prior.action !== action || prior.version !== command.expectedVersion + 1 ||
            (action === "ACCEPTED" && prior.consentVersion !== consentVersion)) {
          throw new SandboxPaymentError("Consent key already used for a different request.");
        }
        return { ...prior, replayed: true };
      }
      if ((current?.version ?? 0) !== command.expectedVersion) throw new SandboxPaymentError("Consent version changed.");
      if (action === "ACCEPTED" && consentVersion !== fixtures.consentVersion) {
        throw new SandboxPaymentError("Review the current consent terms.");
      }
      if (action === "ACCEPTED" && current?.action === "ACCEPTED" && current.consentVersion === consentVersion) {
        throw new SandboxPaymentError("Consent already recorded.");
      }
      if (action === "REVOKED" && current?.action !== "ACCEPTED") throw new SandboxPaymentError("No active consent to revoke.");
      if (!consentVersion) throw new SandboxPaymentError("Consent terms required.");

      const recorded: ConsentEvidence = {
        actorId: actor.id, customerAccountId: actor.customerAccountId, action, consentVersion,
        version: command.expectedVersion + 1, idempotencyKey: requestId, recordedAt: fixtures.now().toISOString(),
      };
      evidence.set(actor.customerAccountId, [...history, recorded]);
      return { ...recorded, replayed: false };
    }

    return {
      openCheckout, simulateCheckoutOutcome,
      readAutopayMandate: () => mandates.readMandate(actor.customerAccountId),
      acceptAutopayConsent: (input: unknown) => recordConsent(input, "ACCEPTED"),
      revokeAutopayConsent: (input: unknown) => recordConsent(input, "REVOKED"),
      readConsent: () => ({
        autopayEnabled: false as const,
        version: events().at(-1)?.version ?? 0,
        history: events().map(record => ({ ...record })),
      }),
    };
  }

  return { forActor, receiveSettlement, updateInvoice, receiveMandate: mandates.receiveMandate };
}
