import { z } from "zod";
import { createDisputeSubmissionSandbox } from "./dispute-submission-sandbox";

const referenceId = z.string().min(1).max(100);
const note = z.string().trim().min(1).max(300);
const commandFields = {
  invoiceId: z.string().uuid(),
  disputeId: z.string().min(1).max(200),
  expectedVersion: z.number().int().nonnegative(),
  idempotencyKey: z.string().uuid(),
};
const commandInput = z.discriminatedUnion("action", [
  z.object({
    ...commandFields, action: z.literal("PREPARE_PACKET"),
    referenceIds: z.array(referenceId).max(10),
  }).strict(),
  z.object({
    ...commandFields, action: z.literal("REQUEST_FOLLOW_UP"),
    dueDate: z.iso.date(), note,
  }).strict(),
  z.object({
    ...commandFields, action: z.literal("COMPLETE_FOLLOW_UP"),
    followUpId: z.string().uuid(), note,
  }).strict(),
  z.object({
    ...commandFields, action: z.literal("MARK_READY"), note,
  }).strict(),
  z.object({
    ...commandFields, action: z.literal("QUEUE_SUBMISSION"),
  }).strict(),
]);

type Command = z.infer<typeof commandInput>;
export type FixtureEvidenceReference = {
  id: string;
  invoiceId: string;
} & (
  | { kind: "INVOICE_RECORD" | "CUSTOMER_CORRESPONDENCE" | "SERVICE_RECORD" }
  | { kind: "PAYMENT_RECORD"; requestId: string }
);

type DisputeContext = {
  invoice: { id: string; customerAccountId: string; revision: number };
  event: { providerAccountId: string; providerEventId: string; providerPaymentId: string; requestId: string; status: "OPEN" | "WON" | "LOST" };
  initiatorId?: string;
  conflicting: boolean;
};
type Packet = {
  preparedBy: string;
  invoiceRevision: number;
  providerEventId: string;
  providerPaymentId: string;
  references: FixtureEvidenceReference[];
  approvedBy?: string;
  approvalVersion?: number;
};
type FollowUp = {
  id: string;
  requestedBy: string;
  dueDate: string;
  note: string;
  completedBy?: string;
  completionNote?: string;
};
type JournalEntry = {
  reviewerId: string;
  command: Command;
  version: number;
  recordedAt: string;
  packet?: Packet;
  submissionId?: string;
};
type Workflow = { packet?: Packet; followUps: FollowUp[]; journal: JournalEntry[] };

function packetStatus(context: DisputeContext, packet: Packet | undefined) {
  if (context.conflicting) return "ON_HOLD";
  if (context.event.status !== "OPEN") return "CLOSED";
  if (!packet) return "UNPREPARED";
  if (packet.invoiceRevision !== context.invoice.revision || packet.providerEventId !== context.event.providerEventId) {
    return "STALE";
  }
  return packet.approvedBy ? "READY" : "DRAFT";
}

export function createDisputeEvidenceSandbox(options: {
  readDispute: (invoiceId: string, disputeId: string, customerAccountId: string) => DisputeContext | undefined;
  references: readonly FixtureEvidenceReference[];
  now: () => Date;
}) {
  const references = new Map(options.references.map(reference => [reference.id, { ...reference }]));
  const workflows = new Map<string, Workflow>();
  const requests = new Map<string, JournalEntry>();
  const submissions = createDisputeSubmissionSandbox<Packet>({
    now: options.now,
    isCurrent(scope, approvalVersion) {
      const context = options.readDispute(scope.invoiceId, scope.disputeId, scope.customerAccountId);
      const packet = workflows.get(JSON.stringify([scope.invoiceId, scope.disputeId]))?.packet;
      return !!context && context.event.providerAccountId === scope.providerAccountId &&
        packet?.approvalVersion === approvalVersion && packetStatus(context, packet) === "READY";
    },
  });

  function submissionScope(context: DisputeContext, disputeId: string) {
    return {
      customerAccountId: context.invoice.customerAccountId,
      providerAccountId: context.event.providerAccountId,
      invoiceId: context.invoice.id,
      disputeId,
    };
  }

  function forReviewer(reviewer: { id: string; customerAccountId: string }) {
    function read(rawInvoiceId: string, disputeId: string) {
      const invoiceId = rawInvoiceId.toLowerCase();
      const context = options.readDispute(invoiceId, disputeId, reviewer.customerAccountId);
      if (!context) return null;
      const state = workflows.get(JSON.stringify([invoiceId, disputeId]));
      const today = options.now().toISOString().slice(0, 10);
      return structuredClone({
        version: state?.journal.length ?? 0,
        status: packetStatus(context, state?.packet),
        packet: state?.packet ?? null,
        followUps: (state?.followUps ?? []).map(item => ({
          ...item, status: item.completedBy ? "COMPLETED" : item.dueDate < today ? "OVERDUE" : "OPEN",
        })),
        history: state?.journal ?? [],
        submissions: submissions.list(submissionScope(context, disputeId)),
      });
    }

    function apply(state: Workflow, context: DisputeContext, command: Exclude<Command, { action: "QUEUE_SUBMISSION" }>, recordedAt: string) {
      switch (command.action) {
        case "PREPARE_PACKET": {
          if (context.event.status !== "OPEN" || context.conflicting) return "DISPUTE_NOT_OPEN";
          const matched: FixtureEvidenceReference[] = [];
          for (const id of new Set(command.referenceIds)) {
            const reference = references.get(id);
            if (!reference || reference.invoiceId !== context.invoice.id ||
                (reference.kind === "PAYMENT_RECORD" && reference.requestId !== context.event.requestId)) {
              return "REFERENCE_UNAVAILABLE";
            }
            matched.push(reference);
          }
          state.packet = {
            preparedBy: reviewer.id, invoiceRevision: context.invoice.revision,
            providerEventId: context.event.providerEventId, providerPaymentId: context.event.providerPaymentId,
            references: matched,
          };
          return "RECORDED";
        }
        case "REQUEST_FOLLOW_UP":
          if (command.dueDate < recordedAt.slice(0, 10)) return "DUE_DATE_PASSED";
          if (state.packet) {
            delete state.packet.approvedBy;
            delete state.packet.approvalVersion;
          }
          state.followUps.push({
            id: command.idempotencyKey, requestedBy: reviewer.id, dueDate: command.dueDate, note: command.note,
          });
          return "RECORDED";
        case "COMPLETE_FOLLOW_UP": {
          const followUp = state.followUps.find(item => item.id === command.followUpId.toLowerCase() && !item.completedBy);
          if (!followUp) return "FOLLOW_UP_UNAVAILABLE";
          followUp.completedBy = reviewer.id;
          followUp.completionNote = command.note;
          return "RECORDED";
        }
        case "MARK_READY": {
          const packet = state.packet;
          if (packetStatus(context, packet) !== "DRAFT" || !packet) return "PACKET_NOT_CURRENT";
          if (packet.preparedBy === reviewer.id || context.initiatorId === reviewer.id) return "INDEPENDENT_REVIEW_REQUIRED";
          if (state.followUps.some(item => !item.completedBy)) return "FOLLOW_UP_REQUIRED";
          if (!packet.references.some(item => item.kind === "INVOICE_RECORD") ||
              !packet.references.some(item => item.kind === "PAYMENT_RECORD")) return "EVIDENCE_REQUIRED";
          packet.approvedBy = reviewer.id;
          packet.approvalVersion = state.journal.length + 1;
          return "RECORDED";
        }
      }
    }

    function record(input: unknown) {
      const parsed = commandInput.safeParse(input);
      if (!parsed.success) return { disposition: "INVALID_COMMAND" } as const;
      const command: Command = {
        ...parsed.data,
        invoiceId: parsed.data.invoiceId.toLowerCase(),
        idempotencyKey: parsed.data.idempotencyKey.toLowerCase(),
      };
      const context = options.readDispute(command.invoiceId, command.disputeId, reviewer.customerAccountId);
      if (!context) return { disposition: "DISPUTE_UNAVAILABLE" } as const;
      const requestKey = JSON.stringify([reviewer.customerAccountId, command.idempotencyKey]);
      const prior = requests.get(requestKey);
      if (prior) {
        if (prior.reviewerId !== reviewer.id || JSON.stringify(prior.command) !== JSON.stringify(command)) {
          return { disposition: "KEY_CONFLICT" } as const;
        }
        return { disposition: "RECORDED", replayed: true, entry: structuredClone(prior) } as const;
      }

      const key = JSON.stringify([command.invoiceId, command.disputeId]);
      const state = workflows.get(key) ?? { followUps: [], journal: [] };
      if (command.expectedVersion !== state.journal.length) return { disposition: "WORKFLOW_CHANGED" } as const;

      const recordedAt = options.now().toISOString();
      const entry: JournalEntry = { reviewerId: reviewer.id, command, version: state.journal.length + 1, recordedAt };
      if (command.action === "QUEUE_SUBMISSION") {
        const packet = state.packet;
        if (packetStatus(context, packet) !== "READY" || !packet?.approvalVersion) {
          return { disposition: "PACKET_NOT_CURRENT" } as const;
        }
        const queued = submissions.queue(submissionScope(context, command.disputeId), packet, packet.approvalVersion, reviewer.id);
        if (queued.disposition !== "QUEUED") return queued;
        entry.submissionId = queued.submissionId;
      } else {
        const disposition = apply(state, context, command, recordedAt);
        if (disposition !== "RECORDED") return { disposition } as const;
        if (command.action === "PREPARE_PACKET" || command.action === "MARK_READY") entry.packet = structuredClone(state.packet);
      }
      state.journal.push(entry);
      workflows.set(key, state);
      requests.set(requestKey, entry);
      return { disposition: "RECORDED", replayed: false, entry: structuredClone(entry) } as const;
    }

    return { read, record };
  }

  return { forReviewer, dispatch: submissions.dispatch, receiveStatus: submissions.receiveStatus };
}
