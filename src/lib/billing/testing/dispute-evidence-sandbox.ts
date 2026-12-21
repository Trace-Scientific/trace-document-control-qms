import { randomUUID } from "node:crypto";
import { z } from "zod";
import { elapsedUtcDays, exceptionAge, exportKind, overdueEscalationReport, reconciliationFilters, renderReconciliationExport, summarizeReconciliation } from "./dispute-reconciliation-report";
import {
  acknowledgeEscalation, applyEscalation, assignEscalation, describeEscalations, openEscalation, resolveEscalation,
  type Escalation,
} from "./dispute-escalation-sandbox";
import {
  balancingFilters, bulkBalancingFilters, reassignmentConfirmation, reviewerWorkload, suggestBulkReassignment,
  suggestReassignment, workloadFilters,
} from "./dispute-reviewer-workload";
import { createDisputeReminderSandbox, type ReminderTarget } from "./dispute-reminder-sandbox";
import { createDisputeSubmissionSandbox } from "./dispute-submission-sandbox";

const referenceId = z.string().min(1).max(100);
const note = z.string().trim().min(1).max(300);
const submissionDisposition = z.enum(["ACCEPTED", "NO_SUBMISSION", "UNSUCCESSFUL"]);
type SubmissionDisposition = z.infer<typeof submissionDisposition>;

const commandFields = {
  invoiceId: z.string().uuid(),
  disputeId: z.string().min(1).max(200),
  expectedVersion: z.number().int().nonnegative(),
  idempotencyKey: z.string().uuid(),
};
const commandInput = z.discriminatedUnion("action", [
  openEscalation.extend(commandFields).strict(),
  assignEscalation.extend(commandFields).strict(),
  acknowledgeEscalation.extend(commandFields).strict(),
  resolveEscalation.extend(commandFields).strict(),
  z.object({
    ...commandFields, action: z.literal("PREPARE_PACKET"),
    referenceIds: z.array(referenceId).max(10),
  }).strict(),
  z.object({
    ...commandFields, action: z.literal("REQUEST_FOLLOW_UP"),
    dueDate: z.iso.date(), assigneeId: referenceId.optional(), escalationId: z.string().uuid().optional(), note,
  }).strict(),
  z.object({
    ...commandFields, action: z.literal("ASSIGN_FOLLOW_UP"),
    followUpId: z.string().uuid(), assigneeId: referenceId, note,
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
  z.object({
    ...commandFields, action: z.literal("RECORD_CLOSEOUT"), note,
    providerEventId: z.string().min(1).max(200),
    expectedInvoiceRevision: z.number().int().nonnegative(),
    submissionDisposition,
  }).strict(),
]);

type Command = z.infer<typeof commandInput>;
type EscalationAction = "ESCALATE_EXCEPTION" | "ASSIGN_ESCALATION" | "ACKNOWLEDGE_ESCALATION" | "RESOLVE_ESCALATION";
export type FixtureEvidenceReference = {
  id: string;
  invoiceId: string;
} & (
  | { kind: "INVOICE_RECORD" | "CUSTOMER_CORRESPONDENCE" | "SERVICE_RECORD" }
  | { kind: "PAYMENT_RECORD"; requestId: string }
);

type FinancialDecision = {
  reviewerId: string;
  providerEventId: string;
  balanceBeforeCents: number;
  balanceAfterCents: number;
  recordedAt: string;
};
type Reconciliation = { financialDecision: FinancialDecision; matchedChangeCents: number };
type Closeout = Reconciliation & {
  reviewerId: string;
  recordedAt: string;
  invoiceRevision: number;
  providerEventId: string;
  providerPaymentId: string;
  outcome: "WON" | "LOST";
  currency: string;
  submissionDisposition: SubmissionDisposition;
  submissionId?: string;
  completedFollowUpIds: string[];
};

type DisputeContext = {
  invoice: { id: string; customerAccountId: string; revision: number };
  event: {
    providerAccountId: string; providerEventId: string; providerPaymentId: string; requestId: string;
    status: "OPEN" | "WON" | "LOST"; amountCents: number; currency: string;
  };
  financialDecision?: FinancialDecision;
  relatedReviewsPending: boolean;
  firstSeenAt: string;
  conflictSince?: string;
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
  escalationId?: string;
  assignmentKey: string;
  assigneeId?: string;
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
  closeout?: Closeout;
  escalation?: Escalation;
};
type Workflow = {
  packet?: Packet; followUps: FollowUp[]; journal: JournalEntry[];
  escalations: Escalation[]; closeout?: Closeout; reopenedAt?: string;
};
type Move = NonNullable<ReturnType<typeof suggestReassignment>> & { workflowVersion: number };
type ReassignmentProposal = {
  id: string; reviewerId: string; customerAccountId: string; proposedAt: string;
  filters: z.infer<typeof balancingFilters>; move: Move;
  confirmation?: { idempotencyKey: string; note: string; entry: JournalEntry };
};
type BulkPlan = Omit<ReturnType<typeof suggestBulkReassignment>, "moves"> & { moves: Move[] };
type BulkProposal = {
  id: string; reviewerId: string; customerAccountId: string; proposedAt: string;
  filters: z.infer<typeof bulkBalancingFilters>; plan: BulkPlan;
  confirmation?: { idempotencyKey: string; note: string; entries: JournalEntry[] };
};
type ExportReceipt = {
  id: string; customerAccountId: string; reviewerId: string; asOf: string; rowCount: number;
  kind: z.infer<typeof exportKind>; filters: z.infer<typeof reconciliationFilters>;
};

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
  listDisputes: (customerAccountId: string) => { invoiceId: string; disputeId: string }[];
  canAssignReviewer: (reviewerId: string, customerAccountId: string) => boolean;
  listEligibleReviewers: (customerAccountId: string) => string[];
  references: readonly FixtureEvidenceReference[];
  now: () => Date;
}) {
  const references = new Map(options.references.map(reference => [reference.id, { ...reference }]));
  const workflows = new Map<string, Workflow>();
  const requests = new Map<string, JournalEntry>();
  const exportReceipts: ExportReceipt[] = [];
  const reassignmentProposals = new Map<string, ReassignmentProposal>();
  const bulkProposals = new Map<string, BulkProposal>();
  const bulkConfirmationKeys = new Map<string, string>();
  const submissions = createDisputeSubmissionSandbox<Packet>({
    now: options.now,
    isCurrent(scope, approvalVersion) {
      const context = options.readDispute(scope.invoiceId, scope.disputeId, scope.customerAccountId);
      const packet = workflows.get(JSON.stringify([scope.invoiceId, scope.disputeId]))?.packet;
      return !!context && context.event.providerAccountId === scope.providerAccountId &&
        packet?.approvalVersion === approvalVersion && packetStatus(context, packet) === "READY";
    },
  });

  const reminders = createDisputeReminderSandbox({
    now: options.now,
    targets(accountId) {
      const targets: ReminderTarget[] = [];
      for (const scope of options.listDisputes(accountId)) {
        const state = workflows.get(JSON.stringify([scope.invoiceId, scope.disputeId]));
        if (!state) continue;
        for (const item of state.escalations) {
          if (item.resolvedAt || !options.canAssignReviewer(item.assigneeId, accountId)) continue;
          targets.push({
            ...scope, kind: "ESCALATION", id: item.id, assignmentKey: item.assignmentKey,
            assigneeId: item.assigneeId, dueDate: item.dueDate, priority: item.priority,
          });
        }
        for (const item of state.followUps) {
          if (item.completedBy || !item.assigneeId || !options.canAssignReviewer(item.assigneeId, accountId)) continue;
          targets.push({
            ...scope, kind: "FOLLOW_UP", id: item.id, assignmentKey: item.assignmentKey,
            assigneeId: item.assigneeId, dueDate: item.dueDate, priority: "STANDARD",
          });
        }
      }
      return targets;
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

  function submissionSummary(context: DisputeContext, disputeId: string) {
    const attempts = submissions.list(submissionScope(context, disputeId));
    const accepted = attempts.find(item => item.status === "ACCEPTED");
    if (accepted) return { disposition: "ACCEPTED", submissionId: accepted.id } as const;
    const latest = attempts.at(-1);
    if (!latest) return { disposition: "NO_SUBMISSION" } as const;
    if (latest.status === "QUEUED" || latest.status === "SUBMITTED") {
      return { disposition: "PENDING", submissionId: latest.id } as const;
    }
    return { disposition: "UNSUCCESSFUL", submissionId: latest.id } as const;
  }

  function closeoutStatus(context: DisputeContext, disputeId: string, state?: Workflow) {
    if (context.conflicting) return { status: "OUTCOME_CONFLICT" } as const;
    if (context.event.status === "OPEN") return { status: "OUTCOME_PENDING" } as const;
    if (state?.closeout) return { status: "RECONCILED", record: state.closeout } as const;
    const financialDecision = context.financialDecision;
    if (!financialDecision || financialDecision.providerEventId !== context.event.providerEventId) {
      return { status: "FINANCIAL_REVIEW_PENDING" } as const;
    }
    const expectedChange = context.event.status === "LOST" ? context.event.amountCents : 0;
    const matchedChangeCents = financialDecision.balanceAfterCents - financialDecision.balanceBeforeCents;
    if (!Number.isSafeInteger(matchedChangeCents) || matchedChangeCents !== expectedChange) {
      return { status: "BALANCE_MISMATCH" } as const;
    }
    if (context.relatedReviewsPending) return { status: "RELATED_REVIEW_PENDING" } as const;
    if (state?.followUps.some(item => !item.completedBy)) return { status: "FOLLOW_UP_PENDING" } as const;
    const submission = submissionSummary(context, disputeId);
    if (submission.disposition === "PENDING") return { status: "SUBMISSION_PENDING" } as const;
    return {
      status: "READY_FOR_CLOSEOUT", financialDecision, matchedChangeCents, outcome: context.event.status,
      submissionDisposition: submission.disposition,
      submissionId: "submissionId" in submission ? submission.submissionId : undefined,
    } as const;
  }

  function describeFollowUps(state: Workflow | undefined, today: string) {
    return (state?.followUps ?? []).map(item => ({
      ...item, daysOverdue: item.completedBy ? null : elapsedUtcDays(item.dueDate, today),
      status: item.completedBy ? "COMPLETED" as const : item.dueDate < today ? "OVERDUE" as const : "OPEN" as const,
    }));
  }

  function currentExceptions(context: DisputeContext, disputeId: string, state: Workflow | undefined, today: string) {
    const closeout = closeoutStatus(context, disputeId, state);
    const submission = submissionSummary(context, disputeId);
    const exceptions: string[] = [];
    if (closeout.status !== "RECONCILED" && closeout.status !== "READY_FOR_CLOSEOUT") exceptions.push(closeout.status);
    if (state?.followUps.some(task => !task.completedBy && task.dueDate < today)) exceptions.push("OVERDUE_FOLLOW_UP");
    if (submission.disposition === "UNSUCCESSFUL" && closeout.status !== "RECONCILED") exceptions.push("SUBMISSION_UNSUCCESSFUL");
    return { closeout, submission, exceptions };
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
        followUps: describeFollowUps(state, today),
        escalations: describeEscalations(state?.escalations ?? [], today),
        closeoutBlockedByEscalation: state?.escalations.some(item => !item.resolvedAt) ?? false,
        history: state?.journal ?? [],
        submissions: submissions.list(submissionScope(context, disputeId)),
        closeout: closeoutStatus(context, disputeId, state),
      });
    }

    function buildReport(filters: z.infer<typeof reconciliationFilters>) {
      const asOf = options.now().toISOString();
      const today = asOf.slice(0, 10);
      const rows = options.listDisputes(reviewer.customerAccountId).flatMap(({ invoiceId, disputeId }) => {
        const context = options.readDispute(invoiceId, disputeId, reviewer.customerAccountId);
        if (!context) return [];
        const state = workflows.get(JSON.stringify([invoiceId, disputeId]));
        const { closeout, submission, exceptions } = currentExceptions(context, disputeId, state, today);
        const escalations = describeEscalations(state?.escalations ?? [], asOf).filter(item => item.status !== "RESOLVED")
          .map(item => ({
            ...item,
            reminder: reminders.summarizeAssignment(reviewer.customerAccountId, {
              invoiceId, disputeId, kind: "ESCALATION", id: item.id, assignmentKey: item.assignmentKey,
              assigneeId: item.assigneeId, dueDate: item.dueDate, priority: item.priority,
            }),
          }));
        if (escalations.length > 0) exceptions.push("ESCALATION_PENDING");
        const followUps = describeFollowUps(state, today).filter(task => task.status !== "COMPLETED")
          .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id));
        const financialDecision = context.financialDecision;
        let ageStart = state?.reopenedAt ?? context.firstSeenAt;
        if (context.conflictSince && (state?.closeout || (state?.reopenedAt && context.conflictSince < ageStart))) {
          ageStart = context.conflictSince;
        }
        return [{
          invoiceId, disputeId, exceptions, escalations,
          status: closeout.status === "READY_FOR_CLOSEOUT" && escalations.length ? "ESCALATION_PENDING" : closeout.status,
          exceptionAge: exceptions.length ? exceptionAge(ageStart, asOf) : null,
          workflowVersion: state?.journal.length ?? 0,
          invoiceRevision: context.invoice.revision,
          providerEventId: context.event.providerEventId, outcome: context.event.status,
          currency: context.event.currency, disputedCents: context.event.amountCents,
          postedChangeCents: financialDecision?.providerEventId === context.event.providerEventId
            ? financialDecision.balanceAfterCents - financialDecision.balanceBeforeCents : null,
          reconciledCents: closeout.status === "RECONCILED" ? closeout.record.matchedChangeCents : null,
          closedAt: closeout.status === "RECONCILED" ? closeout.record.recordedAt : null,
          submissionDisposition: submission.disposition, nextFollowUpDueDate: followUps[0]?.dueDate ?? null, followUps,
        }];
      }).sort((a, b) => a.invoiceId.localeCompare(b.invoiceId) || a.disputeId.localeCompare(b.disputeId));

      return structuredClone({
        disposition: "REPORT", asOf,
        ...summarizeReconciliation(rows, filters, reviewer.id),
      } as const);
    }

    function report(input: unknown = {}) {
      const parsed = reconciliationFilters.safeParse(input);
      return parsed.success ? buildReport(parsed.data) : { disposition: "INVALID_FILTER" } as const;
    }

    function overdueEscalations(input: unknown = {}) {
      const parsed = reconciliationFilters.safeParse(input);
      if (!parsed.success) return { disposition: "INVALID_FILTER" } as const;
      const snapshot = buildReport(parsed.data);
      return {
        disposition: "REPORT",
        ...overdueEscalationReport(snapshot, parsed.data.assignedToMe ? reviewer.id : undefined),
      } as const;
    }

    function workload(input: unknown = {}) {
      const parsed = workloadFilters.safeParse(input);
      if (!parsed.success) return { disposition: "INVALID_FILTER" } as const;
      const snapshot = buildReport({ view: "ALL", assignedToMe: false });
      return { disposition: "REPORT", ...reviewerWorkload(snapshot.rows, snapshot.asOf, reviewer.id, parsed.data) } as const;
    }

    function currentMove(filters: z.infer<typeof balancingFilters>) {
      const snapshot = buildReport({ view: "ALL", assignedToMe: false });
      const workload = reviewerWorkload(snapshot.rows, snapshot.asOf, reviewer.id, {
        scope: "TEAM", kind: "ALL", overdueOnly: false,
      });
      const move = suggestReassignment(workload, options.listEligibleReviewers(reviewer.customerAccountId), filters);
      if (!move) return null;
      const workflowVersion = workflows.get(JSON.stringify([move.item.invoiceId, move.item.disputeId]))?.journal.length;
      if (workflowVersion === undefined) return null;
      return { ...move, workflowVersion };
    }

    function previewReassignment(input: unknown = {}) {
      const parsed = balancingFilters.safeParse(input);
      if (!parsed.success) return { disposition: "INVALID_FILTER" } as const;
      if (parsed.data.fromReviewerId && !options.canAssignReviewer(parsed.data.fromReviewerId, reviewer.customerAccountId)) {
        return { disposition: "REVIEWER_UNAVAILABLE" } as const;
      }
      const move = currentMove(parsed.data);
      if (!move) return { disposition: "NO_BALANCING_MOVE" } as const;

      const proposal: ReassignmentProposal = {
        id: randomUUID(), reviewerId: reviewer.id, customerAccountId: reviewer.customerAccountId,
        proposedAt: options.now().toISOString(), filters: parsed.data, move,
      };
      reassignmentProposals.set(proposal.id, proposal);
      return { disposition: "PROPOSED", proposal: structuredClone(proposal) } as const;
    }

    function applyReassignment(input: unknown) {
      const parsed = reassignmentConfirmation.safeParse(input);
      if (!parsed.success) return { disposition: "INVALID_CONFIRMATION" } as const;
      const { note } = parsed.data;
      const idempotencyKey = parsed.data.idempotencyKey.toLowerCase();
      const proposal = reassignmentProposals.get(parsed.data.proposalId.toLowerCase());
      if (proposal?.reviewerId !== reviewer.id || proposal.customerAccountId !== reviewer.customerAccountId) {
        return { disposition: "PROPOSAL_UNAVAILABLE" } as const;
      }
      if (proposal.confirmation) {
        if (proposal.confirmation.idempotencyKey !== idempotencyKey || proposal.confirmation.note !== note) {
          return { disposition: "PROPOSAL_ALREADY_APPLIED" } as const;
        }
        return { disposition: "APPLIED", replayed: true, entry: structuredClone(proposal.confirmation.entry) } as const;
      }

      const move = currentMove(proposal.filters);
      if (!move || JSON.stringify(move) !== JSON.stringify(proposal.move)) {
        return { disposition: "WORKLOAD_CHANGED" } as const;
      }
      const commandFields = {
        invoiceId: move.item.invoiceId, disputeId: move.item.disputeId, expectedVersion: move.workflowVersion,
        assigneeId: move.toReviewerId, note, idempotencyKey,
      };
      const command = move.item.kind === "ESCALATION"
        ? { ...commandFields, action: "ASSIGN_ESCALATION", escalationId: move.item.id }
        : { ...commandFields, action: "ASSIGN_FOLLOW_UP", followUpId: move.item.id };
      const result = record(command);
      if (result.disposition !== "RECORDED") return result;
      proposal.confirmation = { idempotencyKey, note, entry: result.entry };
      return { disposition: "APPLIED", replayed: false, entry: structuredClone(result.entry) } as const;
    }

    function currentBulkPlan(filters: z.infer<typeof bulkBalancingFilters>): BulkPlan {
      const snapshot = buildReport({ view: "ALL", assignedToMe: false });
      const workload = reviewerWorkload(snapshot.rows, snapshot.asOf, reviewer.id, {
        scope: "TEAM", kind: "ALL", overdueOnly: false,
      });
      const plan = suggestBulkReassignment(workload, options.listEligibleReviewers(reviewer.customerAccountId), filters);
      return {
        workloads: plan.workloads,
        moves: plan.moves.map(move => ({
          ...move, workflowVersion: workflows.get(JSON.stringify([move.item.invoiceId, move.item.disputeId]))?.journal.length ?? 0,
        })),
      };
    }

    function previewBulkReassignment(input: unknown = {}) {
      const parsed = bulkBalancingFilters.safeParse(input);
      if (!parsed.success) return { disposition: "INVALID_FILTER" } as const;
      if (parsed.data.fromReviewerId && !options.canAssignReviewer(parsed.data.fromReviewerId, reviewer.customerAccountId)) {
        return { disposition: "REVIEWER_UNAVAILABLE" } as const;
      }
      const plan = currentBulkPlan(parsed.data);
      if (!plan.moves.length) return { disposition: "NO_BALANCING_MOVE", workloads: plan.workloads } as const;

      const proposal: BulkProposal = {
        id: randomUUID(), reviewerId: reviewer.id, customerAccountId: reviewer.customerAccountId,
        proposedAt: options.now().toISOString(), filters: parsed.data, plan,
      };
      bulkProposals.set(proposal.id, proposal);
      return { disposition: "PROPOSED", proposal: structuredClone(proposal) } as const;
    }

    function applyBulkReassignment(input: unknown) {
      const parsed = reassignmentConfirmation.safeParse(input);
      if (!parsed.success) return { disposition: "INVALID_CONFIRMATION" } as const;
      const { note } = parsed.data;
      const idempotencyKey = parsed.data.idempotencyKey.toLowerCase();
      const proposal = bulkProposals.get(parsed.data.proposalId.toLowerCase());
      if (proposal?.reviewerId !== reviewer.id || proposal.customerAccountId !== reviewer.customerAccountId) {
        return { disposition: "PROPOSAL_UNAVAILABLE" } as const;
      }
      if (proposal.confirmation) {
        if (proposal.confirmation.idempotencyKey !== idempotencyKey || proposal.confirmation.note !== note) {
          return { disposition: "PROPOSAL_ALREADY_APPLIED" } as const;
        }
        return { disposition: "APPLIED", replayed: true, entries: structuredClone(proposal.confirmation.entries) } as const;
      }
      const confirmationKey = JSON.stringify([reviewer.customerAccountId, idempotencyKey]);
      if (bulkConfirmationKeys.has(confirmationKey)) return { disposition: "KEY_CONFLICT" } as const;
      const plan = currentBulkPlan(proposal.filters);
      if (JSON.stringify(plan) !== JSON.stringify(proposal.plan)) return { disposition: "WORKLOAD_CHANGED" } as const;

      // Stage the ordinary assignment actions before committing any changes to the in-memory store.
      const stagedWorkflows = new Map<string, Workflow>();
      const stagedRequests = new Map<string, JournalEntry>();
      const entries: JournalEntry[] = [];
      for (const { item, toReviewerId } of plan.moves) {
        const key = JSON.stringify([item.invoiceId, item.disputeId]);
        const workflow = stagedWorkflows.get(key) ?? structuredClone(workflows.get(key));
        if (!workflow) return { disposition: "WORKLOAD_CHANGED" } as const;
        stagedWorkflows.set(key, workflow);
        const commandFields = {
          invoiceId: item.invoiceId, disputeId: item.disputeId, expectedVersion: workflow.journal.length,
          assigneeId: toReviewerId, note, idempotencyKey: randomUUID(),
        };
        const command = item.kind === "ESCALATION"
          ? { ...commandFields, action: "ASSIGN_ESCALATION", escalationId: item.id }
          : { ...commandFields, action: "ASSIGN_FOLLOW_UP", followUpId: item.id };
        const result = recordCommand(command, { workflows: stagedWorkflows, requests: stagedRequests });
        if (result.disposition !== "RECORDED") return result;
        if (result.replayed) return { disposition: "KEY_CONFLICT" } as const;
        entries.push(result.entry);
      }

      for (const [key, workflow] of stagedWorkflows) workflows.set(key, workflow);
      for (const [key, entry] of stagedRequests) requests.set(key, entry);
      bulkConfirmationKeys.set(confirmationKey, proposal.id);
      proposal.confirmation = { idempotencyKey, note, entries };
      return { disposition: "APPLIED", replayed: false, entries: structuredClone(entries) } as const;
    }

    function exportReport(kind: unknown, input: unknown = {}) {
      const parsedKind = exportKind.safeParse(kind);
      const parsedFilters = reconciliationFilters.safeParse(input);
      if (!parsedKind.success || !parsedFilters.success) return { disposition: "INVALID_EXPORT" } as const;
      const snapshot = buildReport(parsedFilters.data);
      const result = renderReconciliationExport(
        parsedKind.data, snapshot, parsedFilters.data.assignedToMe ? reviewer.id : undefined,
      );
      const receipt: ExportReceipt = {
        id: randomUUID(), kind: parsedKind.data, filters: parsedFilters.data, asOf: snapshot.asOf,
        reviewerId: reviewer.id, customerAccountId: reviewer.customerAccountId, rowCount: result.rowCount,
      };
      exportReceipts.push(receipt);
      return {
        disposition: "EXPORTED", receipt: structuredClone(receipt), csv: result.csv,
        filename: `sandbox-reconciliation-${parsedKind.data.toLowerCase()}-${snapshot.asOf.slice(0, 10)}.csv`,
      } as const;
    }

    function exportHistory() {
      return structuredClone(exportReceipts.filter(receipt => receipt.customerAccountId === reviewer.customerAccountId));
    }

    function apply(state: Workflow, context: DisputeContext, command: Exclude<Command, { action: "QUEUE_SUBMISSION" | "RECORD_CLOSEOUT" | EscalationAction }>, recordedAt: string) {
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
        case "REQUEST_FOLLOW_UP": {
          const today = recordedAt.slice(0, 10);
          if (command.dueDate < today) return "DUE_DATE_PASSED";
          const escalationId = command.escalationId?.toLowerCase();
          const escalation = state.escalations.find(item => item.id === escalationId);
          if (escalationId && (!escalation || escalation.resolvedAt || escalation.dueDate >= today)) {
            return "OVERDUE_ESCALATION_UNAVAILABLE";
          }
          if (escalationId && state.followUps.some(task => task.escalationId === escalationId && !task.completedBy)) {
            return "ESCALATION_FOLLOW_UP_ALREADY_OPEN";
          }
          const assigneeId = command.assigneeId ?? escalation?.assigneeId;
          if (assigneeId && !options.canAssignReviewer(assigneeId, reviewer.customerAccountId)) {
            return "ASSIGNEE_UNAVAILABLE";
          }
          if (state.packet) {
            delete state.packet.approvedBy;
            delete state.packet.approvalVersion;
          }
          if (state.closeout) state.reopenedAt = recordedAt;
          delete state.closeout;
          state.followUps.push({
            id: command.idempotencyKey, requestedBy: reviewer.id, assigneeId, escalationId,
            assignmentKey: command.idempotencyKey,
            dueDate: command.dueDate, note: command.note,
          });
          return "RECORDED";
        }
        case "ASSIGN_FOLLOW_UP": {
          const followUp = state.followUps.find(item => item.id === command.followUpId.toLowerCase() && !item.completedBy);
          if (!followUp) return "FOLLOW_UP_UNAVAILABLE";
          if (!options.canAssignReviewer(command.assigneeId, reviewer.customerAccountId)) return "ASSIGNEE_UNAVAILABLE";
          if (followUp.assigneeId !== command.assigneeId) {
            followUp.assigneeId = command.assigneeId;
            followUp.assignmentKey = command.idempotencyKey;
          }
          return "RECORDED";
        }
        case "COMPLETE_FOLLOW_UP": {
          const followUp = state.followUps.find(item => item.id === command.followUpId.toLowerCase() && !item.completedBy);
          if (!followUp) return "FOLLOW_UP_UNAVAILABLE";
          if (followUp.assigneeId && followUp.assigneeId !== reviewer.id) return "FOLLOW_UP_ASSIGNED_TO_OTHER_REVIEWER";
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
      return recordCommand(input, { workflows, requests });
    }

    function recordCommand(input: unknown, stores: { workflows: Map<string, Workflow>; requests: Map<string, JournalEntry> }) {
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
      const prior = stores.requests.get(requestKey) ?? requests.get(requestKey);
      if (prior) {
        if (prior.reviewerId !== reviewer.id || JSON.stringify(prior.command) !== JSON.stringify(command)) {
          return { disposition: "KEY_CONFLICT" } as const;
        }
        return { disposition: "RECORDED", replayed: true, entry: structuredClone(prior) } as const;
      }

      const key = JSON.stringify([command.invoiceId, command.disputeId]);
      const state = stores.workflows.get(key) ?? { followUps: [], escalations: [], journal: [] };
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
      } else if (command.action === "RECORD_CLOSEOUT") {
        if (command.providerEventId !== context.event.providerEventId ||
            command.expectedInvoiceRevision !== context.invoice.revision) return { disposition: "RECONCILIATION_CHANGED" } as const;
        const reconciliation = closeoutStatus(context, command.disputeId, state);
        if (reconciliation.status !== "READY_FOR_CLOSEOUT") return { disposition: reconciliation.status } as const;
        if (state.escalations.some(item => !item.resolvedAt)) return { disposition: "ESCALATION_PENDING" } as const;
        if (reconciliation.financialDecision.reviewerId === reviewer.id || context.initiatorId === reviewer.id) {
          return { disposition: "INDEPENDENT_REVIEW_REQUIRED" } as const;
        }
        if (reconciliation.submissionDisposition !== command.submissionDisposition) {
          return { disposition: "SUBMISSION_DISPOSITION_CHANGED" } as const;
        }
        state.closeout = {
          reviewerId: reviewer.id, recordedAt, providerEventId: command.providerEventId,
          invoiceRevision: command.expectedInvoiceRevision, financialDecision: reconciliation.financialDecision,
          providerPaymentId: context.event.providerPaymentId, outcome: reconciliation.outcome, currency: context.event.currency,
          matchedChangeCents: reconciliation.matchedChangeCents,
          submissionDisposition: reconciliation.submissionDisposition, submissionId: reconciliation.submissionId,
          completedFollowUpIds: state.followUps.map(item => item.id),
        };
        delete state.reopenedAt;
        entry.closeout = structuredClone(state.closeout);
      } else if (command.action === "ESCALATE_EXCEPTION" || command.action === "ASSIGN_ESCALATION" ||
                 command.action === "ACKNOWLEDGE_ESCALATION" || command.action === "RESOLVE_ESCALATION") {
        if (command.action === "RESOLVE_ESCALATION" &&
            state.followUps.some(task => task.escalationId === command.escalationId.toLowerCase() && !task.completedBy)) {
          return { disposition: "ESCALATION_FOLLOW_UP_PENDING" } as const;
        }
        const { closeout, submission, exceptions } = currentExceptions(context, command.disputeId, state, recordedAt.slice(0, 10));
        const result = applyEscalation(state.escalations, command, {
          currentExceptions: exceptions,
          canAcceptUnsuccessfulSubmission: closeout.status === "READY_FOR_CLOSEOUT" && submission.disposition === "UNSUCCESSFUL",
          reviewerId: reviewer.id, recordedAt,
          canAssign: id => options.canAssignReviewer(id, reviewer.customerAccountId),
        });
        if (result.disposition !== "RECORDED") return result;
        entry.escalation = structuredClone(result.escalation);
      } else {
        const disposition = apply(state, context, command, recordedAt);
        if (disposition !== "RECORDED") return { disposition } as const;
        if (command.action === "PREPARE_PACKET" || command.action === "MARK_READY") entry.packet = structuredClone(state.packet);
      }
      state.journal.push(entry);
      stores.workflows.set(key, state);
      stores.requests.set(requestKey, entry);
      return { disposition: "RECORDED", replayed: false, entry: structuredClone(entry) } as const;
    }

    return {
      read, record, report, overdueEscalations, workload, previewReassignment, applyReassignment,
      previewBulkReassignment, applyBulkReassignment,
      exportReport, exportHistory, reminders: reminders.forReviewer(reviewer),
    };
  }

  return { forReviewer, dispatch: submissions.dispatch, receiveStatus: submissions.receiveStatus, runReminders: reminders.run };
}
