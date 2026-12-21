import { z } from "zod";
import type { SettlementEvent } from "../payment-reconciliation";

type ReviewInvoice = {
  id: string;
  customerAccountId: string;
  status: "DRAFT" | "ISSUED" | "VOIDED";
  currency: string;
  remainingCents: number;
  revision: number;
};
type ReviewCase = {
  invoiceId: string;
  initiatorId?: string;
  event: SettlementEvent;
  conflicting: boolean;
};
type Decision = "APPLY_SETTLEMENT" | "RECORD_REVERSAL" | "CLOSE_FAILED_ATTEMPT";

const decisionInput = z.object({
  invoiceId: z.string().uuid(),
  providerPaymentId: z.string().uuid(),
  providerEventId: z.string().min(1).max(200),
  expectedInvoiceRevision: z.number().int().nonnegative(),
  decision: z.enum(["APPLY_SETTLEMENT", "RECORD_REVERSAL", "CLOSE_FAILED_ATTEMPT"]),
  rationale: z.string().trim().min(1).max(300),
  idempotencyKey: z.string().uuid(),
}).strict();

type ReviewEvidence = {
  reviewerId: string;
  customerAccountId: string;
  command: z.infer<typeof decisionInput>;
  event: SettlementEvent;
  previousBalanceCents: number;
  remainingBalanceCents: number;
  recordedAt: string;
};

export function createPaymentReviewSandbox(options: {
  readInvoice: (id: string) => ReviewInvoice | undefined;
  updateBalance: (id: string, remainingCents: number) => void;
  now: () => Date;
}) {
  const openCases = new Map<string, ReviewCase>();
  const evidence = new Map<string, ReviewEvidence>();
  const appliedPayments = new Map<string, SettlementEvent>();

  function hold(invoiceId: string, initiatorId: string | undefined, event: SettlementEvent, conflicting = false) {
    const previous = openCases.get(event.providerPaymentId);
    openCases.set(event.providerPaymentId, {
      invoiceId, initiatorId, event, conflicting: conflicting || previous?.conflicting === true,
    });
  }

  function listCases(invoiceId: string) {
    return [...openCases.values()].filter(entry => entry.invoiceId === invoiceId);
  }

  function resolveBalance(invoice: ReviewInvoice, review: ReviewCase, decision: Decision) {
    const event = review.event;
    const applied = appliedPayments.get(event.providerPaymentId);
    if (decision === "CLOSE_FAILED_ATTEMPT" && event.status === "FAILED" && !applied) return invoice.remainingCents;
    if (invoice.status !== "ISSUED" || invoice.currency !== event.currency ||
        !Number.isSafeInteger(invoice.remainingCents) || invoice.remainingCents < 0 || invoice.remainingCents > 2147483647) {
      return undefined;
    }
    if (decision === "APPLY_SETTLEMENT" && event.status === "SETTLED" && !applied &&
        event.amountCents <= invoice.remainingCents && listCases(invoice.id).length === 1) {
      return invoice.remainingCents - event.amountCents;
    }
    if (decision === "RECORD_REVERSAL" && event.status === "REVERSED") {
      const restored = invoice.remainingCents + (applied?.amountCents ?? 0);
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

      const review = openCases.get(command.providerPaymentId);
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
      if (command.decision === "APPLY_SETTLEMENT") appliedPayments.set(command.providerPaymentId, review.event);
      if (command.decision === "RECORD_REVERSAL") appliedPayments.delete(command.providerPaymentId);
      openCases.delete(command.providerPaymentId);
      evidence.set(key, record);
      return { disposition: "RECORDED", replayed: false, record: structuredClone(record) } as const;
    }

    return { queue, resolve };
  }

  return { hold, listCases, forReviewer };
}
