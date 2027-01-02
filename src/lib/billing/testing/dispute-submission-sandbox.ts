import { randomUUID } from "node:crypto";
import { z } from "zod";

const responseInput = z.object({
  submissionId: z.string().uuid(),
  receiptId: z.string().uuid(),
  providerAccountId: z.string().min(1).max(200),
  disputeId: z.string().min(1).max(200),
  eventId: z.string().min(1).max(200),
  status: z.enum(["ACCEPTED", "REJECTED", "RETRYABLE_FAILURE"]),
}).strict();
type ResponseEvent = z.infer<typeof responseInput>;
type SubmissionState = "QUEUED" | "SUBMITTED" | "CANCELLED" | ResponseEvent["status"];
type SubmissionScope = {
  customerAccountId: string;
  providerAccountId: string;
  invoiceId: string;
  disputeId: string;
};
type Submission<Packet> = {
  id: string;
  scope: SubmissionScope;
  requestedBy: string;
  approvalVersion: number;
  packet: Packet;
  status: SubmissionState;
  receiptId?: string;
  history: { status: SubmissionState; recordedAt: string; eventId?: string }[];
};

export function createDisputeSubmissionSandbox<Packet>(options: {
  isCurrent: (scope: SubmissionScope, approvalVersion: number) => boolean;
  now: () => Date;
}) {
  const submissions = new Map<string, Submission<Packet>>();
  const responses = new Map<string, { event: ResponseEvent; disposition: "RECORDED" | "UNCHANGED" }>();

  function list(scope: SubmissionScope) {
    return [...submissions.values()].filter(item =>
      item.scope.customerAccountId === scope.customerAccountId && item.scope.providerAccountId === scope.providerAccountId &&
      item.scope.invoiceId === scope.invoiceId && item.scope.disputeId === scope.disputeId);
  }

  function transition(item: Submission<Packet>, status: SubmissionState, eventId?: string) {
    item.history.push({ status, recordedAt: options.now().toISOString(), eventId });
    item.status = status;
  }

  function queue(scope: SubmissionScope, packet: Packet, approvalVersion: number, requestedBy: string) {
    const previous = list(scope);
    if (previous.some(item => item.status === "ACCEPTED")) return { disposition: "ALREADY_ACCEPTED" } as const;
    if (previous.some(item => item.status === "QUEUED" || item.status === "SUBMITTED")) {
      return { disposition: "SUBMISSION_IN_PROGRESS" } as const;
    }
    if (previous.some(item => item.status === "REJECTED" && item.approvalVersion === approvalVersion)) {
      return { disposition: "FRESH_APPROVAL_REQUIRED" } as const;
    }
    const item: Submission<Packet> = {
      id: randomUUID(), scope: { ...scope }, requestedBy, approvalVersion, packet: structuredClone(packet),
      status: "QUEUED", history: [{ status: "QUEUED", recordedAt: options.now().toISOString() }],
    };
    submissions.set(item.id, item);
    return { disposition: "QUEUED", submissionId: item.id } as const;
  }

  // The runner simulates dispatch and returns a synthetic receipt. No network call occurs.
  function dispatch(submissionId: string) {
    const item = submissions.get(submissionId.toLowerCase());
    if (!item) return { disposition: "SUBMISSION_UNAVAILABLE" } as const;
    if (item.status === "CANCELLED") return { disposition: "CANCELLED" } as const;
    if (item.status !== "QUEUED") {
      return { disposition: "ALREADY_DISPATCHED", status: item.status, receiptId: item.receiptId } as const;
    }
    if (!options.isCurrent(item.scope, item.approvalVersion)) {
      transition(item, "CANCELLED");
      return { disposition: "CANCELLED" } as const;
    }
    transition(item, "SUBMITTED");
    item.receiptId = randomUUID();
    return { disposition: "SUBMITTED", receiptId: item.receiptId } as const;
  }

  function receiveStatus(input: unknown) {
    const parsed = responseInput.safeParse(input);
    if (!parsed.success) return { disposition: "MALFORMED_STATUS" } as const;
    const event = {
      ...parsed.data, submissionId: parsed.data.submissionId.toLowerCase(), receiptId: parsed.data.receiptId.toLowerCase(),
    };
    const key = JSON.stringify([event.providerAccountId, event.eventId]);
    const previous = responses.get(key);
    if (previous) {
      return JSON.stringify(previous.event) === JSON.stringify(event)
        ? { disposition: previous.disposition, status: previous.event.status, replayed: true } as const
        : { disposition: "EVENT_ID_CONFLICT" } as const;
    }

    const item = submissions.get(event.submissionId);
    if (!item) return { disposition: "SUBMISSION_UNAVAILABLE" } as const;
    if (item.scope.providerAccountId !== event.providerAccountId || item.scope.disputeId !== event.disputeId ||
        item.receiptId !== event.receiptId) return { disposition: "RECEIPT_MISMATCH" } as const;
    if (item.status === event.status) {
      responses.set(key, { event, disposition: "UNCHANGED" });
      return { disposition: "UNCHANGED", status: item.status, replayed: false } as const;
    }
    if (item.status !== "SUBMITTED") return { disposition: "STATUS_CONFLICT" } as const;

    transition(item, event.status, event.eventId);
    responses.set(key, { event, disposition: "RECORDED" });
    return { disposition: "RECORDED", status: event.status, replayed: false } as const;
  }

  return { queue, dispatch, receiveStatus, list };
}
