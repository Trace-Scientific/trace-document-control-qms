import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { FixtureEvidenceReference } from "./dispute-evidence-sandbox";
import { createPaymentReviewSandbox, disputeEvent, refundEvent, type AdjustmentEvent } from "./payment-review-sandbox";
import { createAutopayMandateSandbox, syntheticProviderAccount } from "./autopay-mandate-sandbox";
import { autopayConsentInput, paymentIntentInput } from "../payment-intent-input";
import type { HostedPaymentSession } from "../payment-provider";
import {
  assessSettlement, settlementEvent, settlementMismatches, settlementTransition,
  type ExpectedSettlement, type SettlementEvent,
} from "../payment-reconciliation";

const idempotencyKey = z.string().uuid();
const acceptConsent = autopayConsentInput.extend({ accepted: z.literal(true), idempotencyKey });
const revokeConsent = z.object({ expectedVersion: z.number().int().nonnegative(), idempotencyKey }).strict();
const invoiceDueDate = z.iso.date();
const scheduledInvoice = z.object({
  customerAccountId: z.string().min(1).max(200),
  invoiceId: z.string().uuid(),
}).strict();
const checkoutOutcome = z.object({ sessionId: z.string().uuid(), status: settlementEvent.shape.status }).strict();

type ReviewDecision =
  | { disposition: "QUARANTINED"; reason: "MALFORMED_EVENT" | "EVENT_ID_CONFLICT" | "UNKNOWN_PAYMENT" | "STATUS_CONFLICT" }
  | { disposition: "REVIEW"; reason: "INVOICE_CHANGED" | "CHECKOUT_SUPERSEDED" | "INVOICE_PAYMENT_IN_REVIEW" }
  | { disposition: "QUARANTINED"; reason: "PAYMENT_MISMATCH"; fields: ReturnType<typeof settlementMismatches> }
  | { disposition: "OUT_OF_ORDER" | "UNCHANGED" | "WAIT" | "MATCHED_FOR_REVIEW" | "REVIEW" };

type AdjustmentDecision = {
  disposition: "QUARANTINED";
  reason: "MALFORMED_EVENT" | "UNKNOWN_PAYMENT" | "PAYMENT_MISMATCH" | "EVENT_ID_CONFLICT" | "REFUND_ID_CONFLICT" |
    "DISPUTE_ID_CONFLICT" | "DISPUTE_STATUS_CONFLICT";
} | { disposition: "REFUND_REVIEW_REQUIRED" | "DISPUTE_REVIEW_REQUIRED" | "ALREADY_RECEIVED" | "OUT_OF_ORDER" };

type FixtureInvoice = {
  id: string;
  customerAccountId: string;
  status: "DRAFT" | "ISSUED" | "VOIDED";
  remainingCents: number;
  currency: string;
  dueDate?: string;
};
type FixtureActor = {
  id: string;
  customerAccountId: string;
  canManagePayments: boolean;
  canReadBilling: boolean;
  canReviewPayments?: boolean;
};
type Attempt = {
  invoiceId: string;
  invoiceRevision: number;
  expected: ExpectedSettlement;
} & (
  | { kind: "CHECKOUT"; actorId: string; session: HostedPaymentSession }
  | { kind: "AUTOPAY"; acceptanceVersion: number; providerMandateId: string }
);
type Checkout = Extract<Attempt, { kind: "CHECKOUT" }>;
type AutopayAttempt = Extract<Attempt, { kind: "AUTOPAY" }>;

function hasCollectibleBalance(invoice: FixtureInvoice) {
  return Number.isSafeInteger(invoice.remainingCents) && invoice.remainingCents > 0 &&
    invoice.remainingCents <= 2147483647 && /^[A-Z]{3}$/.test(invoice.currency);
}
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
  autopayLimits?: Readonly<Record<string, Readonly<{ currency: string; maxAmountCents: number }>>>;
  now: () => Date;
  disputeEvidence?: readonly FixtureEvidenceReference[];
}) {
  const actors = new Map(fixtures.actors.map(actor => [actor.id, { ...actor }]));
  const invoices = new Map(fixtures.invoices.map(invoice => [invoice.id, { ...invoice, revision: 0 }]));
  const byRequest = new Map<string, Checkout>();
  const byPaymentId = new Map<string, Attempt>();
  const latestAttempt = new Map<string, Attempt>();
  const scheduledAttempts = new Map<string, AutopayAttempt>();
  const autopayLimits = structuredClone(fixtures.autopayLimits ?? {});
  const paymentReview = createPaymentReviewSandbox({
    readInvoice: id => invoices.get(id),
    updateBalance: (id, remainingCents) => updateInvoice(id, { remainingCents }),
    now: fixtures.now,
    disputeEvidence: fixtures.disputeEvidence ?? [],
    listEligibleReviewers(customerAccountId) {
      return [...actors.values()].filter(actor =>
        actor.customerAccountId === customerAccountId && actor.canReviewPayments && actor.canReadBilling,
      ).map(actor => actor.id);
    },
    canAssignReviewer(reviewerId, customerAccountId) {
      const actor = actors.get(reviewerId);
      return actor?.customerAccountId === customerAccountId && !!actor.canReviewPayments && actor.canReadBilling;
    },
  });
  const outcomes = new Map<string, SettlementEvent["status"]>();
  const deliveries = new Map<string, { event: SettlementEvent; decision: ReviewDecision }>();
  const adjustmentDeliveries = new Map<string, { event: AdjustmentEvent; decision: AdjustmentDecision }>();
  const evidence = new Map<string, ConsentEvidence[]>();
  const mandates = createAutopayMandateSandbox(accountId => evidence.get(accountId)?.at(-1));

  // Test-runner entry point, with synthetic events supplied after the simulated provider handoff.
  function receiveSettlement(input: unknown): ReviewDecision & { replayed: boolean } {
    const parsed = settlementEvent.safeParse(input);
    if (!parsed.success) return { disposition: "QUARANTINED", reason: "MALFORMED_EVENT", replayed: false };

    const event = parsed.data;
    const key = JSON.stringify([event.providerAccountId, event.providerEventId]);
    if (adjustmentDeliveries.has(key)) return { disposition: "QUARANTINED", reason: "EVENT_ID_CONFLICT", replayed: false };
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

  // The runner supplies synthetic provider evidence; these entry points never request a provider action.
  function receiveRefund(input: unknown) {
    const parsed = refundEvent.safeParse(input);
    return receiveAdjustment(parsed.data);
  }

  function receiveDispute(input: unknown) {
    const parsed = disputeEvent.safeParse(input);
    return receiveAdjustment(parsed.data);
  }

  function receiveAdjustment(event: AdjustmentEvent | undefined): AdjustmentDecision & { replayed: boolean } {
    if (!event) return { disposition: "QUARANTINED", reason: "MALFORMED_EVENT", replayed: false };
    const key = JSON.stringify([event.providerAccountId, event.providerEventId]);
    const prior = adjustmentDeliveries.get(key);
    if (prior) {
      const priorId = prior.event.status === "REFUNDED" ? prior.event.providerRefundId : prior.event.providerDisputeId;
      const eventId = event.status === "REFUNDED" ? event.providerRefundId : event.providerDisputeId;
      if (prior.event.status === event.status && priorId === eventId && settlementMismatches(prior.event, event).length === 0) {
        return { ...prior.decision, replayed: true };
      }
      return { disposition: "QUARANTINED", reason: "EVENT_ID_CONFLICT", replayed: false };
    }
    if (deliveries.has(key)) return { disposition: "QUARANTINED", reason: "EVENT_ID_CONFLICT", replayed: false };

    const decision = reviewAdjustment(event);
    adjustmentDeliveries.set(key, { event, decision });
    return { ...decision, replayed: false };
  }

  function reviewAdjustment(event: AdjustmentEvent): AdjustmentDecision {
    const attempt = byPaymentId.get(event.providerPaymentId);
    if (!attempt) return { disposition: "QUARANTINED", reason: "UNKNOWN_PAYMENT" };
    const { providerAccountId, requestId, currency, amountCents } = attempt.expected;
    if (event.providerAccountId !== providerAccountId || event.requestId !== requestId || event.currency !== currency ||
        event.amountCents > amountCents) {
      return { disposition: "QUARANTINED", reason: "PAYMENT_MISMATCH" };
    }
    const initiatorId = attempt.kind === "CHECKOUT" ? attempt.actorId : undefined;
    const result = event.status === "REFUNDED"
      ? paymentReview.holdRefund(attempt.invoiceId, initiatorId, event)
      : paymentReview.holdDispute(attempt.invoiceId, initiatorId, event);
    switch (result) {
      case "REFUND_ID_CONFLICT":
      case "DISPUTE_ID_CONFLICT":
      case "DISPUTE_STATUS_CONFLICT":
        return { disposition: "QUARANTINED", reason: result };
      default:
        return { disposition: result };
    }
  }

  function reviewDelivery(event: SettlementEvent): ReviewDecision {
    const attempt = byPaymentId.get(event.providerPaymentId);
    if (!attempt) return { disposition: "QUARANTINED", reason: "UNKNOWN_PAYMENT" };
    const fields = settlementMismatches(attempt.expected, event);
    if (fields.length) return { disposition: "QUARANTINED", reason: "PAYMENT_MISMATCH", fields };

    const paymentId = event.providerPaymentId;
    const transition = settlementTransition(outcomes.get(paymentId), event.status);
    const invoiceId = attempt.invoiceId;
    const initiatorId = attempt.kind === "CHECKOUT" ? attempt.actorId : undefined;
    const existingCases = paymentReview.listCases(invoiceId);
    if (transition === "CONFLICT") {
      if (event.status === "SETTLED" || event.status === "REVERSED") {
        paymentReview.hold(invoiceId, initiatorId, event, true);
      }
      return { disposition: "QUARANTINED", reason: "STATUS_CONFLICT" };
    }
    if (transition !== "ADVANCE") return { disposition: transition };

    outcomes.set(paymentId, event.status);
    const alreadyHeld = existingCases.some(entry => entry.event.providerPaymentId !== paymentId);
    if (event.status === "SETTLED" || event.status === "REVERSED" ||
        existingCases.some(entry => entry.kind === "PAYMENT" && entry.event.providerPaymentId === paymentId)) {
      paymentReview.hold(invoiceId, initiatorId, event);
    }
    if (event.status !== "FAILED" && invoices.get(invoiceId)?.revision !== attempt.invoiceRevision) {
      paymentReview.hold(invoiceId, initiatorId, event);
      return { disposition: "REVIEW", reason: "INVOICE_CHANGED" };
    }
    if (event.status !== "FAILED" && latestAttempt.get(invoiceId) !== attempt) {
      paymentReview.hold(invoiceId, initiatorId, event);
      return { disposition: "REVIEW", reason: "CHECKOUT_SUPERSEDED" };
    }
    if (event.status === "SETTLED" && alreadyHeld) {
      return { disposition: "REVIEW", reason: "INVOICE_PAYMENT_IN_REVIEW" };
    }
    return { disposition: assessSettlement(attempt.expected, event) };
  }

  // The runner can simulate subsequent invoices being paid, credited, or voided.
  function updateInvoice(invoiceId: string, changes: Partial<Pick<FixtureInvoice, "status" | "remainingCents" | "currency" | "dueDate">>) {
    const invoice = invoices.get(invoiceId);
    if (!invoice) throw new SandboxPaymentError("Invoice unavailable.");
    const next = { ...invoice, ...changes };
    if (next.remainingCents !== invoice.remainingCents || next.status !== invoice.status ||
        next.currency !== invoice.currency || next.dueDate !== invoice.dueDate) {
      invoices.set(invoiceId, { ...next, revision: invoice.revision + 1 });
    }
  }

  function isExpired(checkout: Checkout) {
    return fixtures.now().getTime() >= Date.parse(checkout.session.expiresAt);
  }

  function isInProgress(invoiceId: string) {
    const latest = latestAttempt.get(invoiceId);
    if (!latest) return false;
    const status = outcomes.get(latest.expected.providerPaymentId);
    return status === "PENDING" || (!status && latest.kind === "CHECKOUT" && !isExpired(latest));
  }

  function registerAttempt(attempt: Attempt) {
    byPaymentId.set(attempt.expected.providerPaymentId, attempt);
    latestAttempt.set(attempt.invoiceId, attempt);
  }

  // Test-runner entry point. A single scheduled attempt per invoice is allowed in this rehearsal.
  function runScheduledAutopay(input: unknown) {
    const parsed = scheduledInvoice.safeParse(input);
    if (!parsed.success) return { disposition: "INVALID_REQUEST" } as const;
    const { customerAccountId } = parsed.data;
    const invoiceId = parsed.data.invoiceId.toLowerCase();
    const invoice = invoices.get(invoiceId);
    if (!invoice || invoice.customerAccountId !== customerAccountId) return { disposition: "INVOICE_UNAVAILABLE" } as const;

    const prior = scheduledAttempts.get(invoiceId);
    if (prior) {
      return {
        disposition: "ALREADY_ATTEMPTED",
        status: outcomes.get(prior.expected.providerPaymentId),
        expected: { ...prior.expected },
      } as const;
    }

    if (invoice.status !== "ISSUED" || !hasCollectibleBalance(invoice)) return { disposition: "INVOICE_UNAVAILABLE" } as const;
    const dueDate = invoiceDueDate.safeParse(invoice.dueDate);
    if (!dueDate.success) return { disposition: "DUE_DATE_REQUIRED" } as const;
    if (dueDate.data > fixtures.now().toISOString().slice(0, 10)) return { disposition: "NOT_DUE" } as const;
    if (paymentReview.listCases(invoiceId).length > 0) return { disposition: "INVOICE_IN_REVIEW" } as const;
    if (isInProgress(invoiceId)) return { disposition: "PAYMENT_IN_PROGRESS" } as const;

    const mandate = mandates.activeMandate(customerAccountId);
    if (!mandate) return { disposition: "ACTIVE_MANDATE_REQUIRED" } as const;
    const limit = Object.hasOwn(autopayLimits, customerAccountId) ? autopayLimits[customerAccountId] : undefined;
    if (!limit || limit.currency !== invoice.currency || !Number.isSafeInteger(limit.maxAmountCents) ||
        invoice.remainingCents > limit.maxAmountCents) {
      return { disposition: "OUTSIDE_AUTOPAY_LIMITS" } as const;
    }

    const attempt: AutopayAttempt = {
      kind: "AUTOPAY",
      invoiceId, invoiceRevision: invoice.revision,
      acceptanceVersion: mandate.acceptanceVersion, providerMandateId: mandate.providerMandateId,
      expected: {
        providerAccountId: mandate.providerAccountId,
        providerPaymentId: randomUUID(), requestId: randomUUID(),
        amountCents: invoice.remainingCents, currency: invoice.currency,
      },
    };
    registerAttempt(attempt);
    scheduledAttempts.set(invoiceId, attempt);
    outcomes.set(attempt.expected.providerPaymentId, "PENDING");
    return {
      disposition: "ATTEMPT_RECORDED", expected: { ...attempt.expected },
      acceptanceVersion: attempt.acceptanceVersion, providerMandateId: attempt.providerMandateId,
    } as const;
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
        if (prior.actorId !== actor.id || prior.invoiceId !== invoiceId) {
          throw new SandboxPaymentError("Checkout key already used for a different request.");
        }
        const current = invoices.get(invoiceId);
        if (current?.revision !== prior.invoiceRevision || latestAttempt.get(invoiceId) !== prior ||
            paymentReview.listCases(invoiceId).length > 0 || outcomes.has(prior.session.providerSessionId) || isExpired(prior)) {
          throw new SandboxPaymentError("Checkout can no longer be opened. Refresh the invoice.");
        }
        return { ...prior.session, replayed: true };
      }

      const invoice = invoices.get(invoiceId);
      if (!invoice || invoice.customerAccountId !== actor.customerAccountId || invoice.status !== "ISSUED") {
        throw new SandboxPaymentError("Invoice unavailable.");
      }
      if (paymentReview.listCases(invoiceId).length > 0) throw new SandboxPaymentError("Invoice payment requires review.");
      if (!hasCollectibleBalance(invoice)) throw new SandboxPaymentError("No supported invoice balance to collect.");
      if (isInProgress(invoiceId)) throw new SandboxPaymentError("Invoice already has a payment in progress.");

      const providerSessionId = randomUUID();
      const session = {
        providerSessionId, checkoutUrl: `https://checkout.trace-qms.invalid/${providerSessionId}`,
        expiresAt: new Date(fixtures.now().getTime() + 30 * 60 * 1000).toISOString(),
      };
      const checkout: Checkout = {
        kind: "CHECKOUT",
        actorId: actor.id, invoiceId, invoiceRevision: invoice.revision, session,
        expected: {
          providerAccountId: syntheticProviderAccount(actor.customerAccountId), providerPaymentId: providerSessionId,
          requestId, amountCents: invoice.remainingCents, currency: invoice.currency,
        },
      };
      byRequest.set(key, checkout);
      registerAttempt(checkout);
      return { ...session, replayed: false };
    }

    function simulateCheckoutOutcome(input: unknown) {
      if (!actor.canReadBilling) throw new SandboxPaymentError("Billing read required.");
      const outcome = checkoutOutcome.parse(input);
      const sessionId = outcome.sessionId.toLowerCase();
      const { status } = outcome;
      const checkout = byPaymentId.get(sessionId);
      if (checkout?.kind !== "CHECKOUT" || checkout.actorId !== actor.id) throw new SandboxPaymentError("Checkout session unavailable.");
      const previous = outcomes.get(sessionId);
      if (!previous && isExpired(checkout)) throw new SandboxPaymentError("Checkout session expired.");
      if (!previous && (invoices.get(checkout.invoiceId)?.revision !== checkout.invoiceRevision ||
          paymentReview.listCases(checkout.invoiceId).length > 0)) {
        throw new SandboxPaymentError("Checkout can no longer be opened. Refresh the invoice.");
      }

      const result = receiveSettlement({
        ...checkout.expected, providerEventId: sessionId + ":" + status, status,
      });
      return {
        status, review: result.disposition, replayed: result.replayed,
        amountCents: checkout.expected.amountCents, currency: checkout.expected.currency,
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

  function forReviewer(actorId: string) {
    const actor = actors.get(actorId);
    if (!actor?.canReviewPayments || !actor.canReadBilling) throw new SandboxPaymentError("Payment review required.");
    return paymentReview.forReviewer(actor);
  }

  return {
    forActor, forReviewer, receiveSettlement, receiveRefund, receiveDispute, updateInvoice, runScheduledAutopay,
    receiveMandate: mandates.receiveMandate,
    dispatchDisputeSubmission: paymentReview.dispatchDisputeSubmission,
    receiveDisputeSubmissionStatus: paymentReview.receiveDisputeSubmissionStatus,
    runDisputeReminders: paymentReview.runDisputeReminders,
  };
}
