import { z } from "zod";
import { createDisputeEvidenceSandbox, type FixtureEvidenceReference } from "./dispute-evidence-sandbox";
import type { SettlementEvent } from "../payment-reconciliation";

type ReviewInvoice = {
  id: string;
  customerAccountId: string;
  status: "DRAFT" | "ISSUED" | "VOIDED";
  currency: string;
  remainingCents: number;
  revision: number;
};
const paymentAdjustmentEvent = z.object({
  providerAccountId: z.string().min(1).max(200),
  providerPaymentId: z.string().uuid(),
  providerEventId: z.string().min(1).max(200),
  requestId: z.string().uuid(),
  amountCents: z.number().int().positive().max(2147483647),
  currency: z.string().regex(/^[A-Z]{3}$/),
}).strict();

export const refundEvent = paymentAdjustmentEvent.extend({
  providerRefundId: z.string().min(1).max(200),
  status: z.literal("REFUNDED"),
});
export const disputeEvent = paymentAdjustmentEvent.extend({
  providerDisputeId: z.string().min(1).max(200),
  status: z.enum(["OPEN", "WON", "LOST"]),
});

type RefundEvent = z.infer<typeof refundEvent>;
type DisputeEvent = z.infer<typeof disputeEvent>;
export type AdjustmentEvent = RefundEvent | DisputeEvent;
type ReviewCase = {
  invoiceId: string;
  initiatorId?: string;
  conflicting: boolean;
} & (
  | { kind: "PAYMENT"; event: SettlementEvent }
  | { kind: "REFUND"; event: RefundEvent }
  | { kind: "DISPUTE"; event: DisputeEvent }
);
const reviewDecision = z.enum([
  "APPLY_SETTLEMENT", "RECORD_REVERSAL", "CLOSE_FAILED_ATTEMPT", "RECORD_REFUND", "RECORD_DISPUTE_OUTCOME",
]);
type Decision = z.infer<typeof reviewDecision>;

function refundKey(event: RefundEvent) {
  return JSON.stringify([event.providerAccountId, event.providerRefundId]);
}

function disputeKey(event: DisputeEvent) {
  return JSON.stringify([event.providerAccountId, event.providerDisputeId]);
}

const decisionInput = z.object({
  invoiceId: z.string().uuid(),
  providerPaymentId: z.string().uuid(),
  providerEventId: z.string().min(1).max(200),
  expectedInvoiceRevision: z.number().int().nonnegative(),
  decision: reviewDecision,
  rationale: z.string().trim().min(1).max(300),
  idempotencyKey: z.string().uuid(),
}).strict();

type ReviewEvidence = {
  reviewerId: string;
  customerAccountId: string;
  command: z.infer<typeof decisionInput>;
  event: SettlementEvent | AdjustmentEvent;
  previousBalanceCents: number;
  remainingBalanceCents: number;
  recordedAt: string;
};

export function createPaymentReviewSandbox(options: {
  readInvoice: (id: string) => ReviewInvoice | undefined;
  updateBalance: (id: string, remainingCents: number) => void;
  now: () => Date;
  disputeEvidence: readonly FixtureEvidenceReference[];
  canAssignReviewer: (reviewerId: string, customerAccountId: string) => boolean;
  listEligibleReviewers: (customerAccountId: string) => string[];
}) {
  const openCases = new Map<string, ReviewCase>();
  const evidence = new Map<string, ReviewEvidence>();
  const appliedPayments = new Map<string, { amountCents: number; restoredCents: number }>();
  const refundCases = new Map<string, ReviewCase & { kind: "REFUND" }>();
  const refundRecords = new Map<string, RefundEvent>();
  type DisputeCase = ReviewCase & { kind: "DISPUTE"; firstSeenAt: string; conflictSince?: string };
  const disputeCases = new Map<string, DisputeCase>();
  const disputeRecords = new Map<string, DisputeCase>();
  const resolvedDisputes = new Map<string, ReviewEvidence>();
  const disputeEvidence = createDisputeEvidenceSandbox({
    now: options.now,
    references: options.disputeEvidence,
    canAssignReviewer: options.canAssignReviewer,
    listEligibleReviewers: options.listEligibleReviewers,
    listDisputes(customerAccountId) {
      return [...disputeRecords.values()].flatMap(entry =>
        options.readInvoice(entry.invoiceId)?.customerAccountId === customerAccountId
          ? [{ invoiceId: entry.invoiceId, disputeId: entry.event.providerDisputeId }] : []);
    },
    readDispute(invoiceId, disputeId, customerAccountId) {
      const invoice = options.readInvoice(invoiceId);
      if (invoice?.customerAccountId !== customerAccountId) return undefined;
      const record = [...disputeRecords.values()].find(entry => entry.invoiceId === invoiceId &&
        entry.event.providerDisputeId === disputeId);
      if (!record) return undefined;
      const key = disputeKey(record.event);
      const open = disputeCases.get(key);
      const decision = resolvedDisputes.get(key);
      return {
        invoice, event: record.event, initiatorId: record.initiatorId, conflicting: open?.conflicting ?? false,
        firstSeenAt: record.firstSeenAt, conflictSince: open?.conflictSince,
        relatedReviewsPending: listCases(invoiceId).some(entry => entry !== open &&
          entry.event.providerPaymentId === record.event.providerPaymentId),
        financialDecision: decision && {
          reviewerId: decision.reviewerId, providerEventId: decision.event.providerEventId,
          balanceBeforeCents: decision.previousBalanceCents, balanceAfterCents: decision.remainingBalanceCents,
          recordedAt: decision.recordedAt,
        },
      };
    },
  });

  function hold(invoiceId: string, initiatorId: string | undefined, event: SettlementEvent, conflicting = false) {
    const previous = openCases.get(event.providerPaymentId);
    openCases.set(event.providerPaymentId, {
      kind: "PAYMENT", invoiceId, initiatorId, event, conflicting: conflicting || previous?.conflicting === true,
    });
  }

  function listCases(invoiceId: string) {
    return [...openCases.values(), ...refundCases.values(), ...disputeCases.values()].filter(entry => entry.invoiceId === invoiceId);
  }

  function holdRefund(invoiceId: string, initiatorId: string | undefined, event: RefundEvent) {
    const key = refundKey(event);
    const previous = refundRecords.get(key);
    if (previous) {
      const matches = previous.providerPaymentId === event.providerPaymentId && previous.requestId === event.requestId &&
        previous.amountCents === event.amountCents && previous.currency === event.currency;
      return matches ? "ALREADY_RECEIVED" : "REFUND_ID_CONFLICT";
    }
    refundRecords.set(key, event);
    refundCases.set(key, { kind: "REFUND", invoiceId, initiatorId, event, conflicting: false });
    return "REFUND_REVIEW_REQUIRED";
  }

  function holdDispute(invoiceId: string, initiatorId: string | undefined, event: DisputeEvent) {
    const key = disputeKey(event);
    const prior = disputeRecords.get(key);
    if (prior) {
      const previous = prior.event;
      if (previous.providerPaymentId !== event.providerPaymentId || previous.requestId !== event.requestId ||
          previous.amountCents !== event.amountCents || previous.currency !== event.currency) {
        return "DISPUTE_ID_CONFLICT";
      }
      if (previous.status === event.status) return "ALREADY_RECEIVED";
      if (previous.status !== "OPEN") {
        if (event.status === "OPEN") return "OUT_OF_ORDER";
        const pending = disputeCases.get(key);
        disputeCases.set(key, {
          kind: "DISPUTE", invoiceId, initiatorId, event: pending?.event ?? event, conflicting: true,
          firstSeenAt: prior.firstSeenAt, conflictSince: pending?.conflictSince ?? options.now().toISOString(),
        });
        return "DISPUTE_STATUS_CONFLICT";
      }
    }

    const record: DisputeCase = {
      kind: "DISPUTE", invoiceId, initiatorId, event, conflicting: false,
      firstSeenAt: prior?.firstSeenAt ?? options.now().toISOString(),
    };
    disputeRecords.set(key, record);
    disputeCases.set(key, record);
    return "DISPUTE_REVIEW_REQUIRED";
  }

  function resolveBalance(invoice: ReviewInvoice, review: ReviewCase, decision: Decision) {
    const event = review.event;
    const applied = appliedPayments.get(event.providerPaymentId);
    if (decision === "CLOSE_FAILED_ATTEMPT" && event.status === "FAILED" && !applied) return invoice.remainingCents;
    if (decision === "RECORD_DISPUTE_OUTCOME" && event.status === "WON") return invoice.remainingCents;
    if (invoice.status !== "ISSUED" || invoice.currency !== event.currency ||
        !Number.isSafeInteger(invoice.remainingCents) || invoice.remainingCents < 0 || invoice.remainingCents > 2147483647) {
      return undefined;
    }
    const restoresBalance = (decision === "RECORD_REFUND" && event.status === "REFUNDED") ||
      (decision === "RECORD_DISPUTE_OUTCOME" && event.status === "LOST");
    if (restoresBalance && applied &&
        event.amountCents <= applied.amountCents - applied.restoredCents) {
      const restored = invoice.remainingCents + event.amountCents;
      return restored <= 2147483647 ? restored : undefined;
    }
    if (decision === "APPLY_SETTLEMENT" && event.status === "SETTLED" && !applied &&
        event.amountCents <= invoice.remainingCents &&
        listCases(invoice.id).every(entry => entry.event.providerPaymentId === event.providerPaymentId)) {
      return invoice.remainingCents - event.amountCents;
    }
    if (decision === "RECORD_REVERSAL" && event.status === "REVERSED") {
      if (listCases(invoice.id).some(entry => entry.kind !== "PAYMENT" &&
          entry.event.providerPaymentId === event.providerPaymentId)) return undefined;
      const remainingAppliedCents = applied ? applied.amountCents - applied.restoredCents : 0;
      const restored = invoice.remainingCents + remainingAppliedCents;
      if (restored <= 2147483647) return restored;
    }
    return undefined;
  }

  function forReviewer(reviewer: { id: string; customerAccountId: string }) {
    function queue(invoiceId: string) {
      const invoice = options.readInvoice(invoiceId);
      if (invoice?.customerAccountId !== reviewer.customerAccountId) return null;
      return structuredClone({
        invoice,
        open: listCases(invoiceId),
        history: [...evidence.values()].filter(record => record.command.invoiceId === invoiceId),
      });
    }

    function resolve(input: unknown) {
      const parsed = decisionInput.safeParse(input);
      if (!parsed.success) return { disposition: "INVALID_DECISION" } as const;
      const command = {
        ...parsed.data, invoiceId: parsed.data.invoiceId.toLowerCase(),
        providerPaymentId: parsed.data.providerPaymentId.toLowerCase(),
        idempotencyKey: parsed.data.idempotencyKey.toLowerCase(),
      };
      const invoice = options.readInvoice(command.invoiceId);
      if (invoice?.customerAccountId !== reviewer.customerAccountId) return { disposition: "INVOICE_UNAVAILABLE" } as const;

      const key = JSON.stringify([reviewer.customerAccountId, command.idempotencyKey]);
      const prior = evidence.get(key);
      if (prior) {
        if (prior.reviewerId !== reviewer.id || JSON.stringify(prior.command) !== JSON.stringify(command)) {
          return { disposition: "KEY_CONFLICT" } as const;
        }
        return { disposition: "RECORDED", replayed: true, record: structuredClone(prior) } as const;
      }

      const reviews = command.decision === "RECORD_REFUND" ? refundCases.values()
        : command.decision === "RECORD_DISPUTE_OUTCOME" ? disputeCases.values() : undefined;
      const review = reviews
        ? [...reviews].find(entry => entry.event.providerPaymentId === command.providerPaymentId &&
            entry.event.providerEventId === command.providerEventId)
        : openCases.get(command.providerPaymentId);
      if (review?.invoiceId !== invoice.id) return { disposition: "CASE_UNAVAILABLE" } as const;
      if (review.initiatorId === reviewer.id) return { disposition: "INDEPENDENT_REVIEW_REQUIRED" } as const;
      if (review.event.providerEventId !== command.providerEventId || invoice.revision !== command.expectedInvoiceRevision) {
        return { disposition: "REVIEW_CHANGED" } as const;
      }

      const remainingBalanceCents = review.conflicting ? undefined : resolveBalance(invoice, review, command.decision);
      if (remainingBalanceCents === undefined) return { disposition: "FOLLOW_UP_REQUIRED" } as const;

      const record: ReviewEvidence = {
        reviewerId: reviewer.id, customerAccountId: reviewer.customerAccountId, command, event: review.event,
        previousBalanceCents: invoice.remainingCents, remainingBalanceCents, recordedAt: options.now().toISOString(),
      };
      options.updateBalance(invoice.id, remainingBalanceCents);
      if (review.kind === "REFUND") {
        const applied = appliedPayments.get(command.providerPaymentId);
        if (applied) applied.restoredCents += review.event.amountCents;
        refundCases.delete(refundKey(review.event));
      } else if (review.kind === "DISPUTE") {
        const applied = appliedPayments.get(command.providerPaymentId);
        if (applied && review.event.status === "LOST") applied.restoredCents += review.event.amountCents;
        const key = disputeKey(review.event);
        disputeCases.delete(key);
        resolvedDisputes.set(key, record);
      } else {
        if (command.decision === "APPLY_SETTLEMENT") {
          appliedPayments.set(command.providerPaymentId, { amountCents: review.event.amountCents, restoredCents: 0 });
        }
        if (command.decision === "RECORD_REVERSAL") appliedPayments.delete(command.providerPaymentId);
        openCases.delete(command.providerPaymentId);
      }
      evidence.set(key, record);
      return { disposition: "RECORDED", replayed: false, record: structuredClone(record) } as const;
    }

    return { queue, resolve, disputes: disputeEvidence.forReviewer(reviewer) };
  }

  return {
    hold, holdRefund, holdDispute, listCases, forReviewer,
    dispatchDisputeSubmission: disputeEvidence.dispatch, receiveDisputeSubmissionStatus: disputeEvidence.receiveStatus,
    runDisputeReminders: disputeEvidence.runReminders,
  };
}
