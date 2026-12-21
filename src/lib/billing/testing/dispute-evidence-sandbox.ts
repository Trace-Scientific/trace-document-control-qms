import { randomUUID } from "node:crypto";
import { z } from "zod";
import { financialCsv } from "../financial-download";
import { elapsedUtcDays, exceptionAge, exportKind, overdueEscalationReport, reconciliationFilters, renderReconciliationExport, summarizeReconciliation } from "./dispute-reconciliation-report";
import {
  acknowledgeEscalation, applyEscalation, assignEscalation, describeEscalations, openEscalation, resolveEscalation,
  type Escalation,
} from "./dispute-escalation-sandbox";
import {
  balancingFilters, bulkBalancingFilters, reassignmentConfirmation, reviewerWorkload, suggestBulkReassignment,
  suggestReassignment, workloadFilters, type RollbackWorkloadTask,
} from "./dispute-reviewer-workload";
import { createDisputeReminderSandbox, type ReminderTarget } from "./dispute-reminder-sandbox";
import { createRollbackConflictFollowUps, rollbackConflictFilters, rollbackDeadlineFilters, rollbackTimelinessByReviewer, summarizeRollbackTimeliness, type RollbackConflict } from "./rollback-conflict-follow-up";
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
    followUpId: z.string().uuid(), assigneeId: referenceId.nullable(), note,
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
  rollbackOf?: string;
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
type ConfirmedReassignment = {
  id: string; kind: "SINGLE" | "BULK"; customerAccountId: string; reviewerId: string;
  appliedAt: string; moves: { item: Move["item"]; fromReviewerId: string | null; toReviewerId: string; entry: JournalEntry }[];
  rollback?: { reviewerId: string; recordedAt: string; entries: JournalEntry[] };
};
type RollbackMove = {
  item: Move["item"]; assigneeId: string | null; workflowVersion: number;
};
type RollbackProposal = {
  id: string; reassignmentId: string; reviewerId: string; customerAccountId: string; moves: RollbackMove[];
  confirmation?: { key: string; note: string; entries: JournalEntry[] };
};
type ReferralMove = { followUpId: string; assigneeId: string; openBefore: number; openAfter: number };
const referralRollbackConflictReason = z.enum(["REFERRAL_NOT_PENDING", "REFERRAL_ASSIGNMENT_CHANGED"]);
type ReferralRollbackConflict = {
  followUpId: string;
  reason: z.infer<typeof referralRollbackConflictReason>;
};
type ReferralRollbackFollowUpAssignment = {
  id: string; reviewerId: string; assigneeId: string; dueDate: string; note: string; recordedAt: string;
  previousAssignmentId: string | null;
};
type BlockedReferralRollback = {
  attemptId: string; reviewerId: string; recordedAt: string; note: string; retryOf?: string;
  conflicts: ReferralRollbackConflict[];
  followUpAssignments: ReferralRollbackFollowUpAssignment[];
  followUp?: { reviewerId: string; recordedAt: string; note: string; assignmentId: string | null };
};
type ReferralBatch = {
  reviewerId: string;
  customerAccountId: string;
  moves: ReferralMove[];
  expectedKeys: (string | null)[];
  confirmation?: { key: string; note: string; recordedAt: string; receipts: { followUpId: string; assignmentId: string }[] };
  blockedRollbacks: BlockedReferralRollback[];
  rollback?: {
    key: string; note: string; reviewerId: string; recordedAt: string; retryOf?: string;
    receipts: { followUpId: string; assignmentId: string }[];
    excludedFollowUpIds: readonly string[];
  };
};
const bulkReferralInput = z.object({
  followUpIds: z.array(z.uuid().transform(id => id.toLowerCase())).min(1).max(20),
}).strict().refine(input => new Set(input.followUpIds).size === input.followUpIds.length);
const referralRollbackRetry = z.object({ batchId: z.uuid(), retryOf: z.uuid() }).strict();
const referralRollbackConfirmation = reassignmentConfirmation.omit({ proposalId: true }).extend({
  batchId: z.uuid(), retryOf: z.uuid().optional(),
});
const referralRollbackAttempt = z.object({ batchId: z.uuid(), attemptId: z.uuid() }).strict();
const referralRollbackFollowUp = referralRollbackAttempt.extend({ note, expectedAssignmentId: z.uuid().optional() });
const referralRollbackFollowUpAssignment = referralRollbackAttempt.extend({
  assigneeId: referenceId, dueDate: z.iso.date(), note, idempotencyKey: z.uuid(), expectedAssignmentId: z.uuid().nullable(),
});
const referralRollbackConflictFilters = z.object({
  batchId: z.uuid().transform(id => id.toLowerCase()).optional(),
  status: z.enum(["ALL", "OPEN", "REVIEWED"]).default("OPEN"),
  reason: referralRollbackConflictReason.optional(),
  ownership: z.enum(["ALL", "MINE", "UNASSIGNED"]).default("ALL"),
  overdueOnly: z.boolean().default(false),
  reminderStatus: z.enum(["NOT_SENT", "UNACKNOWLEDGED", "ACKNOWLEDGED"]).optional(),
}).strict();

type ExportReceipt = {
  id: string; customerAccountId: string; reviewerId: string; asOf: string; rowCount: number;
} & (
  | { kind: z.infer<typeof exportKind>; filters: z.infer<typeof reconciliationFilters> }
  | { kind: "ROLLBACK_CONFLICTS" | "ROLLBACK_FOLLOW_UPS" | "ROLLBACK_TIMELINESS"; filters: z.infer<typeof rollbackConflictFilters> }
  | { kind: "ROLLBACK_DEADLINE_HISTORY"; filters: z.infer<typeof rollbackDeadlineFilters> }
  | { kind: "REFERRAL_ROLLBACK_CONFLICTS"; filters: z.infer<typeof referralRollbackConflictFilters> }
  | { kind: "REVIEWER_WORKLOAD" | "REVIEWER_WORKLOAD_SUMMARY"; filters: z.infer<typeof workloadFilters> }
);

function referralBatchStatus(batch: ReferralBatch) {
  if (batch.rollback) return batch.rollback.excludedFollowUpIds.length ? "PARTIALLY_ROLLED_BACK" : "ROLLED_BACK";
  const latest = batch.blockedRollbacks.at(-1);
  if (!latest) return "APPLIED";
  return latest.followUp ? "CONFLICTS_REVIEWED" : "ROLLBACK_BLOCKED";
}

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
  const referralBatches = new Map<string, ReferralBatch>();
  const rollbackFollowUps = createRollbackConflictFollowUps({ now: options.now, canAssignReviewer: options.canAssignReviewer });
  const confirmedReassignments = new Map<string, ConfirmedReassignment>();
  const rollbackProposals = new Map<string, RollbackProposal>();
  const submissions = createDisputeSubmissionSandbox<Packet>({
    now: options.now,
    isCurrent(scope, approvalVersion) {
      const context = options.readDispute(scope.invoiceId, scope.disputeId, scope.customerAccountId);
      const packet = workflows.get(JSON.stringify([scope.invoiceId, scope.disputeId]))?.packet;
      return !!context && context.event.providerAccountId === scope.providerAccountId &&
        packet?.approvalVersion === approvalVersion && packetStatus(context, packet) === "READY";
    },
  });

  function referralRollbackReminderTarget(accountId: string, batchId: string, attempt: BlockedReferralRollback): ReminderTarget | null {
    const assignment = attempt.followUpAssignments.at(-1);
    if (attempt.followUp || !assignment || !options.canAssignReviewer(assignment.assigneeId, accountId)) return null;
    return {
      kind: "REFERRAL_ROLLBACK_CONFLICT", batchId, id: attempt.attemptId, assignmentKey: assignment.id,
      assigneeId: assignment.assigneeId, dueDate: assignment.dueDate, priority: "STANDARD",
    };
  }

  const reminders = createDisputeReminderSandbox({
    now: options.now,
    targets(accountId) {
      const targets = rollbackFollowUps.reminderTargets(accountId);
      for (const [batchId, batch] of referralBatches) {
        if (batch.customerAccountId !== accountId) continue;
        const attempt = batch.blockedRollbacks.at(-1);
        if (!attempt) continue;
        const target = referralRollbackReminderTarget(accountId, batchId, attempt);
        if (target) targets.push(target);
      }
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

    function buildWorkload(filters: z.infer<typeof workloadFilters>) {
      const snapshot = buildReport({ view: "ALL", assignedToMe: false });
      const rollbackTasks = conflictFollowUp.list(snapshot.asOf).flatMap<RollbackWorkloadTask>(task => {
        if (!task.completion) return [{ ...task, kind: "ROLLBACK_FOLLOW_UP" as const }];
        if (task.referralStatus !== "PENDING") return [];
        return [{
          ...task, kind: "ROLLBACK_REFERRAL" as const,
          assigneeId: task.referralAssigneeId ?? undefined, dueDate: task.referralDueDate,
        }];
      });
      return reviewerWorkload(snapshot.rows, snapshot.asOf, reviewer.id, filters, rollbackTasks);
    }

    function workload(input: unknown = {}) {
      const parsed = workloadFilters.safeParse(input);
      if (!parsed.success) return { disposition: "INVALID_FILTER" } as const;
      return { disposition: "REPORT", ...buildWorkload(parsed.data) } as const;
    }

    function previewReferralAssignment(input: unknown) {
      const parsed = z.uuid().safeParse(input);
      if (!parsed.success) return { disposition: "INVALID_FOLLOW_UP_ID" } as const;
      const followUpId = parsed.data.toLowerCase();
      const task = conflictFollowUp.list().find(item => item.id === followUpId);
      if (!task || task.referralStatus !== "PENDING" || !task.completion) {
        return { disposition: "REFERRAL_UNAVAILABLE" } as const;
      }
      if (task.referralAssigneeId !== null) return { disposition: "REFERRAL_ALREADY_ASSIGNED" } as const;

      const workload = buildWorkload({ scope: "TEAM", kind: "ALL", overdueOnly: false });
      const loads = new Map(workload.reviewers.map(group => [group.reviewerId, group.items.length]));
      const candidates = options.listEligibleReviewers(reviewer.customerAccountId)
        .filter(id => id !== task.completion?.completedBy)
        .map(reviewerId => {
          const openBefore = loads.get(reviewerId) ?? 0;
          return { reviewerId, openBefore, openAfter: openBefore + 1 };
        })
        .sort((a, b) => a.openBefore - b.openBefore || a.reviewerId.localeCompare(b.reviewerId));
      const suggested = candidates[0];
      if (!suggested) return { disposition: "NO_ELIGIBLE_REVIEWER" } as const;
      return {
        disposition: "PROPOSED", asOf: workload.asOf, candidates,
        assignment: {
          action: "ASSIGN_REFERRAL", followUpId, assigneeId: suggested.reviewerId,
          expectedReferralAssignmentKey: task.referralAssignments.at(-1)?.id ?? null,
        },
      } as const;
    }

    function planReferralBatch(followUpIds: readonly string[]) {
      const tasks = new Map(conflictFollowUp.list().map(task => [task.id, task]));
      const workload = buildWorkload({ scope: "TEAM", kind: "ALL", overdueOnly: false });
      const loads = new Map(workload.reviewers.map(group => [group.reviewerId, group.items.length]));
      const eligible = options.listEligibleReviewers(reviewer.customerAccountId);
      const moves: ReferralMove[] = [];
      const expectedKeys: (string | null)[] = [];
      for (const followUpId of followUpIds) {
        const task = tasks.get(followUpId);
        if (!task || task.referralStatus !== "PENDING" || !task.completion) {
          return { disposition: "REFERRAL_UNAVAILABLE" } as const;
        }
        if (task.referralAssigneeId !== null) return { disposition: "REFERRAL_ALREADY_ASSIGNED" } as const;
        const completer = task.completion.completedBy;
        const assigneeId = eligible.filter(id => id !== completer)
          .sort((a, b) => (loads.get(a) ?? 0) - (loads.get(b) ?? 0) || a.localeCompare(b))[0];
        if (!assigneeId) return { disposition: "NO_ELIGIBLE_REVIEWER" } as const;
        const openBefore = loads.get(assigneeId) ?? 0;
        moves.push({ followUpId, assigneeId, openBefore, openAfter: openBefore + 1 });
        expectedKeys.push(task.referralAssignments.at(-1)?.id ?? null);
        loads.set(assigneeId, openBefore + 1);
      }
      return { disposition: "READY", asOf: workload.asOf, moves, expectedKeys } as const;
    }

    function previewBulkReferralAssignment(input: unknown) {
      const parsed = bulkReferralInput.safeParse(input);
      if (!parsed.success) return { disposition: "INVALID_BATCH" } as const;
      const plan = planReferralBatch(parsed.data.followUpIds);
      if (plan.disposition !== "READY") return plan;
      const proposalId = randomUUID();
      referralBatches.set(proposalId, {
        reviewerId: reviewer.id, customerAccountId: reviewer.customerAccountId,
        moves: plan.moves, expectedKeys: plan.expectedKeys, blockedRollbacks: [],
      });
      return { disposition: "PROPOSED", proposalId, asOf: plan.asOf, moves: structuredClone(plan.moves) } as const;
    }

    function applyBulkReferralAssignment(input: unknown) {
      const parsed = reassignmentConfirmation.safeParse(input);
      if (!parsed.success) return { disposition: "INVALID_CONFIRMATION" } as const;
      const { note } = parsed.data;
      const key = parsed.data.idempotencyKey.toLowerCase();
      const proposalId = parsed.data.proposalId.toLowerCase();
      const batch = referralBatches.get(proposalId);
      if (batch?.reviewerId !== reviewer.id || batch.customerAccountId !== reviewer.customerAccountId) {
        return { disposition: "PROPOSAL_UNAVAILABLE" } as const;
      }
      if (batch.confirmation) {
        if (batch.confirmation.key !== key || batch.confirmation.note !== note) {
          return { disposition: "PROPOSAL_ALREADY_APPLIED" } as const;
        }
        return { disposition: "APPLIED", replayed: true, moves: structuredClone(batch.moves) } as const;
      }
      const confirmationKey = JSON.stringify([reviewer.customerAccountId, key]);
      if (bulkConfirmationKeys.has(confirmationKey)) return { disposition: "KEY_CONFLICT" } as const;
      const plan = planReferralBatch(batch.moves.map(move => move.followUpId));
      if (plan.disposition !== "READY" || JSON.stringify(plan.moves) !== JSON.stringify(batch.moves) ||
          JSON.stringify(plan.expectedKeys) !== JSON.stringify(batch.expectedKeys)) {
        return { disposition: "WORKLOAD_CHANGED" } as const;
      }
      const moves = plan.moves.map(({ followUpId, assigneeId }, index) => ({
        followUpId, assigneeId, expectedReferralAssignmentKey: plan.expectedKeys[index],
      }));
      const result = conflictFollowUp.assignReferralBatch(moves, note, randomUUID);
      if (result.disposition !== "APPLIED") return result;
      batch.confirmation = { key, note, recordedAt: options.now().toISOString(), receipts: result.receipts };
      bulkConfirmationKeys.set(confirmationKey, proposalId);
      return { disposition: "APPLIED", replayed: false, moves: structuredClone(batch.moves) } as const;
    }

    function bulkReferralRoutingHistory() {
      return structuredClone([...referralBatches.entries()].reverse().flatMap(([batchId, batch]) => {
        if (batch.customerAccountId !== reviewer.customerAccountId || !batch.confirmation) return [];
        return [{
          batchId, reviewerId: batch.reviewerId, moves: batch.moves, confirmation: batch.confirmation,
          rollback: batch.rollback ?? null, blockedRollbacks: batch.blockedRollbacks, status: referralBatchStatus(batch),
        }];
      }));
    }

    function buildReferralRollbackConflictReport(filters: z.infer<typeof referralRollbackConflictFilters>) {
      const asOf = options.now().toISOString();
      const rows = [...referralBatches.entries()].flatMap(([batchId, batch]) => {
        if (batch.customerAccountId !== reviewer.customerAccountId || (filters.batchId && filters.batchId !== batchId)) return [];
        const batchStatus = referralBatchStatus(batch);
        return batch.blockedRollbacks.flatMap(attempt => {
          const status = attempt.followUp ? "REVIEWED" : "OPEN";
          if (filters.status !== "ALL" && filters.status !== status) return [];
          const assignment = attempt.followUpAssignments.at(-1);
          const overdue = !attempt.followUp && !!assignment && assignment.dueDate < asOf.slice(0, 10);
          if (filters.ownership === "MINE" && assignment?.assigneeId !== reviewer.id) return [];
          if (filters.ownership === "UNASSIGNED" && assignment) return [];
          if (filters.overdueOnly && !overdue) return [];
          const measuredAt = attempt.followUp?.recordedAt ?? asOf;
          const target = referralRollbackReminderTarget(reviewer.customerAccountId, batchId, attempt);
          const reminder = target ? reminders.summarizeAssignment(reviewer.customerAccountId, target) : null;
          const reminderStatus = reminder ? reminder.acknowledgedAt ? "ACKNOWLEDGED" : "UNACKNOWLEDGED" : target ? "NOT_SENT" : null;
          if (filters.reminderStatus && filters.reminderStatus !== reminderStatus) return [];
          return attempt.conflicts.filter(conflict => !filters.reason || conflict.reason === filters.reason).map(conflict => ({
            ...conflict, batchId, batchStatus, status, attemptId: attempt.attemptId, retryOf: attempt.retryOf ?? null,
            blockedAt: attempt.recordedAt, attemptedBy: attempt.reviewerId,
            reviewedAt: attempt.followUp?.recordedAt ?? null, reviewedBy: attempt.followUp?.reviewerId ?? null,
            elapsedDays: elapsedUtcDays(attempt.recordedAt, measuredAt),
            assignmentId: assignment?.id ?? null, assigneeId: assignment?.assigneeId ?? null,
            dueDate: assignment?.dueDate ?? null, overdue,
            daysPastDue: assignment ? elapsedUtcDays(assignment.dueDate, measuredAt) : null,
            reminder, reminderStatus,
          }));
        });
      }).sort((a, b) => (filters.overdueOnly ? (b.daysPastDue ?? 0) - (a.daysPastDue ?? 0) : 0) || a.blockedAt.localeCompare(b.blockedAt));
      return {
        asOf, rows, totals: {
          conflicts: rows.length,
          attempts: new Set(rows.map(row => row.attemptId)).size,
          openConflicts: rows.filter(row => row.status === "OPEN").length,
          overdueAttempts: new Set(rows.filter(row => row.overdue).map(row => row.attemptId)).size,
        },
      };
    }

    function bulkReferralRollbackConflicts(input: unknown = {}) {
      const parsed = referralRollbackConflictFilters.safeParse(input);
      if (!parsed.success) return { disposition: "INVALID_FILTER" } as const;
      return { disposition: "REPORT", ...buildReferralRollbackConflictReport(parsed.data) } as const;
    }

    function confirmedReferralBatch(batchId: string) {
      const batch = referralBatches.get(batchId);
      if (batch?.customerAccountId !== reviewer.customerAccountId || !batch.confirmation) return undefined;
      return { batch, confirmation: batch.confirmation };
    }

    function planReferralRollback(batchId: string, retryOf?: string) {
      const record = confirmedReferralBatch(batchId);
      if (!record) return { disposition: "BATCH_UNAVAILABLE" } as const;
      const { batch, confirmation } = record;
      if (batch.rollback) return { disposition: "ALREADY_ROLLED_BACK" } as const;
      const latest = batch.blockedRollbacks.at(-1);
      if (retryOf !== undefined && latest?.attemptId !== retryOf) return { disposition: "RETRY_UNAVAILABLE" } as const;
      if (latest && retryOf === undefined) {
        return { disposition: "RETRY_REQUIRED", attemptId: latest.attemptId } as const;
      }
      if (latest && !latest.followUp) return { disposition: "FOLLOW_UP_REQUIRED", attemptId: latest.attemptId } as const;

      // Every prior conflict was reviewed before the next attempt could be recorded.
      const excluded = new Set(batch.blockedRollbacks.flatMap(attempt => attempt.conflicts.map(conflict => conflict.followUpId)));
      const pendingReceipts = confirmation.receipts.filter(receipt => !excluded.has(receipt.followUpId));
      if (!pendingReceipts.length) return { disposition: "NO_ELIGIBLE_REFERRALS", excludedFollowUpIds: [...excluded] } as const;
      const tasks = new Map(conflictFollowUp.list().map(task => [task.id, task]));
      const conflicts = pendingReceipts.flatMap<ReferralRollbackConflict>(({ followUpId, assignmentId }) => {
        const task = tasks.get(followUpId);
        if (task?.referralStatus !== "PENDING") return [{ followUpId, reason: "REFERRAL_NOT_PENDING" }];
        if (task.referralAssignments.at(-1)?.id !== assignmentId) return [{ followUpId, reason: "REFERRAL_ASSIGNMENT_CHANGED" }];
        return [];
      });
      if (conflicts.length) return { disposition: "ROLLBACK_BLOCKED", conflicts } as const;
      return {
        disposition: "READY", batchId, moves: structuredClone(batch.moves.filter(move => !excluded.has(move.followUpId))),
        excludedFollowUpIds: [...excluded],
      } as const;
    }

    function previewBulkReferralRollback(input: unknown) {
      const parsed = z.uuid().safeParse(input);
      if (!parsed.success) return { disposition: "INVALID_BATCH" } as const;
      return planReferralRollback(parsed.data.toLowerCase());
    }

    function previewBulkReferralRollbackRetry(input: unknown) {
      const parsed = referralRollbackRetry.safeParse(input);
      if (!parsed.success) return { disposition: "INVALID_RETRY" } as const;
      return planReferralRollback(parsed.data.batchId.toLowerCase(), parsed.data.retryOf.toLowerCase());
    }

    function lookupBlockedReferralRollback(batchId: string, attemptId: string) {
      const record = confirmedReferralBatch(batchId.toLowerCase());
      if (!record) return { disposition: "BATCH_UNAVAILABLE" } as const;
      const attempt = record.batch.blockedRollbacks.find(item => item.attemptId === attemptId.toLowerCase());
      if (!attempt) return { disposition: "ATTEMPT_UNAVAILABLE" } as const;
      return { disposition: "FOUND", attempt } as const;
    }

    function assignBulkReferralRollbackFollowUp(input: unknown) {
      const parsed = referralRollbackFollowUpAssignment.safeParse(input);
      if (!parsed.success) return { disposition: "INVALID_ASSIGNMENT" } as const;
      const { batchId, attemptId, assigneeId, dueDate, note } = parsed.data;
      const result = lookupBlockedReferralRollback(batchId, attemptId);
      if (result.disposition !== "FOUND") return result;
      const { attempt } = result;
      const id = parsed.data.idempotencyKey.toLowerCase();
      const previousAssignmentId = parsed.data.expectedAssignmentId?.toLowerCase() ?? null;
      const existing = attempt.followUpAssignments.find(assignment => assignment.id === id);
      if (existing) {
        if (existing.reviewerId !== reviewer.id || existing.assigneeId !== assigneeId || existing.dueDate !== dueDate ||
            existing.note !== note || existing.previousAssignmentId !== previousAssignmentId) return { disposition: "KEY_CONFLICT" } as const;
        return { disposition: "ASSIGNED", replayed: true, assignmentId: id } as const;
      }
      const key = JSON.stringify([reviewer.customerAccountId, id]);
      if (bulkConfirmationKeys.has(key)) return { disposition: "KEY_CONFLICT" } as const;
      if (attempt.followUp) return { disposition: "FOLLOW_UP_ALREADY_RECORDED" } as const;
      const current = attempt.followUpAssignments.at(-1);
      if ((current?.id ?? null) !== previousAssignmentId) return { disposition: "ASSIGNMENT_CHANGED" } as const;
      if (!options.canAssignReviewer(assigneeId, reviewer.customerAccountId)) return { disposition: "ASSIGNEE_UNAVAILABLE" } as const;
      const recordedAt = options.now().toISOString();
      if (dueDate !== current?.dueDate && dueDate < recordedAt.slice(0, 10)) return { disposition: "DUE_DATE_PASSED" } as const;
      if (assigneeId === current?.assigneeId && dueDate === current.dueDate) return { disposition: "ASSIGNMENT_UNCHANGED" } as const;
      attempt.followUpAssignments.push({ id, previousAssignmentId, assigneeId, dueDate, note, reviewerId: reviewer.id, recordedAt });
      bulkConfirmationKeys.set(key, attempt.attemptId);
      return { disposition: "ASSIGNED", replayed: false, assignmentId: id } as const;
    }

    function recordBulkReferralRollbackFollowUp(input: unknown) {
      const parsed = referralRollbackFollowUp.safeParse(input);
      if (!parsed.success) return { disposition: "INVALID_FOLLOW_UP" } as const;
      const { batchId, attemptId, note } = parsed.data;
      const result = lookupBlockedReferralRollback(batchId, attemptId);
      if (result.disposition !== "FOUND") return result;
      const { attempt } = result;
      const assignmentId = parsed.data.expectedAssignmentId?.toLowerCase() ?? null;
      if (attempt.followUp) {
        if (attempt.followUp.reviewerId === reviewer.id && attempt.followUp.note === note && attempt.followUp.assignmentId === assignmentId) {
          return { disposition: "RECORDED", replayed: true } as const;
        }
        return { disposition: "FOLLOW_UP_ALREADY_RECORDED" } as const;
      }
      const current = attempt.followUpAssignments.at(-1);
      if ((current?.id ?? null) !== assignmentId) return { disposition: "ASSIGNMENT_CHANGED" } as const;
      if (current && current.assigneeId !== reviewer.id) return { disposition: "FOLLOW_UP_ASSIGNED_TO_OTHER_REVIEWER" } as const;
      attempt.followUp = { assignmentId, reviewerId: reviewer.id, note, recordedAt: options.now().toISOString() };
      return { disposition: "RECORDED", replayed: false } as const;
    }

    function applyBulkReferralRollback(input: unknown) {
      const parsed = referralRollbackConfirmation.safeParse(input);
      if (!parsed.success) return { disposition: "INVALID_CONFIRMATION" } as const;
      const batchId = parsed.data.batchId.toLowerCase();
      const key = parsed.data.idempotencyKey.toLowerCase();
      const retryOf = parsed.data.retryOf?.toLowerCase();
      const { note } = parsed.data;
      const record = confirmedReferralBatch(batchId);
      if (!record) return { disposition: "BATCH_UNAVAILABLE" } as const;
      const { batch, confirmation } = record;
      const blocked = batch.blockedRollbacks.find(attempt => attempt.attemptId === key);
      if (blocked) {
        if (blocked.reviewerId === reviewer.id && blocked.note === note && blocked.retryOf === retryOf) {
          return { disposition: "ROLLBACK_BLOCKED", attemptId: key, conflicts: structuredClone(blocked.conflicts) } as const;
        }
        return { disposition: "KEY_CONFLICT" } as const;
      }
      if (batch.rollback) {
        if (batch.rollback.key === key && batch.rollback.note === note &&
            batch.rollback.reviewerId === reviewer.id && batch.rollback.retryOf === retryOf) {
          return {
            disposition: batch.rollback.excludedFollowUpIds.length ? "PARTIALLY_ROLLED_BACK" as const : "ROLLED_BACK" as const,
            replayed: true,
          };
        }
        return { disposition: "ALREADY_ROLLED_BACK" } as const;
      }
      const confirmationKey = JSON.stringify([reviewer.customerAccountId, key]);
      if (bulkConfirmationKeys.has(confirmationKey)) return { disposition: "KEY_CONFLICT" } as const;
      const preview = planReferralRollback(batchId, retryOf);
      if (preview.disposition === "ROLLBACK_BLOCKED") {
        batch.blockedRollbacks.push({
          attemptId: key, reviewerId: reviewer.id, recordedAt: options.now().toISOString(), note,
          retryOf, conflicts: preview.conflicts, followUpAssignments: [],
        });
        bulkConfirmationKeys.set(confirmationKey, batchId);
        return { ...preview, attemptId: key, conflicts: structuredClone(preview.conflicts) };
      }
      if (preview.disposition !== "READY") return preview;
      const excluded = new Set(preview.excludedFollowUpIds);
      const moves = confirmation.receipts.filter(receipt => !excluded.has(receipt.followUpId))
        .map(({ followUpId, assignmentId }) => ({ followUpId, assigneeId: null, expectedReferralAssignmentKey: assignmentId }));
      const result = conflictFollowUp.assignReferralBatch(moves, note, randomUUID, batchId);
      if (result.disposition !== "APPLIED") return result;
      batch.rollback = {
        key, note, reviewerId: reviewer.id, recordedAt: options.now().toISOString(), retryOf,
        receipts: result.receipts, excludedFollowUpIds: preview.excludedFollowUpIds,
      };
      bulkConfirmationKeys.set(confirmationKey, batchId);
      return { disposition: excluded.size ? "PARTIALLY_ROLLED_BACK" as const : "ROLLED_BACK" as const, replayed: false };
    }

    function currentMove(filters: z.infer<typeof balancingFilters>) {
      const workload = buildWorkload({ scope: "TEAM", kind: "ALL", overdueOnly: false });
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

    function saveReassignment(
      id: string, kind: ConfirmedReassignment["kind"], moves: readonly Move[], entries: readonly JournalEntry[],
    ) {
      confirmedReassignments.set(id, {
        id, kind, customerAccountId: reviewer.customerAccountId, reviewerId: reviewer.id,
        appliedAt: options.now().toISOString(),
        moves: moves.map(({ item, fromReviewerId, toReviewerId }, index) => ({
          item, fromReviewerId, toReviewerId, entry: entries[index],
        })),
      });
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
      saveReassignment(proposal.id, "SINGLE", [move], [result.entry]);
      return { disposition: "APPLIED", replayed: false, entry: structuredClone(result.entry) } as const;
    }

    function currentBulkPlan(filters: z.infer<typeof bulkBalancingFilters>): BulkPlan {
      const workload = buildWorkload({ scope: "TEAM", kind: "ALL", overdueOnly: false });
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

      const result = stageAssignments(plan.moves.map(move => ({ item: move.item, assigneeId: move.toReviewerId })), note);
      if (result.disposition !== "APPLIED") return result;
      bulkConfirmationKeys.set(confirmationKey, proposal.id);
      proposal.confirmation = { idempotencyKey, note, entries: result.entries };
      saveReassignment(proposal.id, "BULK", plan.moves, result.entries);
      return { disposition: "APPLIED", replayed: false, entries: structuredClone(result.entries) } as const;
    }

    function stageAssignments(moves: readonly Pick<RollbackMove, "item" | "assigneeId">[], note: string, rollbackOf?: string) {
      // Stage the ordinary assignment actions before committing any changes to the in-memory store.
      const stagedWorkflows = new Map<string, Workflow>();
      const stagedRequests = new Map<string, JournalEntry>();
      const entries: JournalEntry[] = [];
      for (const { item, assigneeId } of moves) {
        const key = JSON.stringify([item.invoiceId, item.disputeId]);
        const workflow = stagedWorkflows.get(key) ?? structuredClone(workflows.get(key));
        if (!workflow) return { disposition: "WORKLOAD_CHANGED" } as const;
        stagedWorkflows.set(key, workflow);
        const commandFields = {
          invoiceId: item.invoiceId, disputeId: item.disputeId, expectedVersion: workflow.journal.length,
          assigneeId, note, idempotencyKey: randomUUID(),
        };
        const command = item.kind === "ESCALATION"
          ? { ...commandFields, action: "ASSIGN_ESCALATION", escalationId: item.id }
          : { ...commandFields, action: "ASSIGN_FOLLOW_UP", followUpId: item.id };
        const result = recordCommand(command, { workflows: stagedWorkflows, requests: stagedRequests, rollbackOf });
        if (result.disposition !== "RECORDED") return result;
        if (result.replayed) return { disposition: "KEY_CONFLICT" } as const;
        entries.push(result.entry);
      }

      for (const [key, workflow] of stagedWorkflows) workflows.set(key, workflow);
      for (const [key, entry] of stagedRequests) requests.set(key, entry);
      return { disposition: "APPLIED", entries } as const;
    }

    function reassignmentHistory() {
      return structuredClone([...confirmedReassignments.values()].reverse()
        .filter(item => item.customerAccountId === reviewer.customerAccountId)
        .map(item => ({ ...item, status: item.rollback ? "ROLLED_BACK" : "APPLIED" })));
    }

    function currentRollback(original: ConfirmedReassignment) {
      const moves: RollbackMove[] = [];
      const conflicts: RollbackConflict[] = [];
      for (const move of original.moves) {
        const { item, fromReviewerId, toReviewerId, entry } = move;
        const context = options.readDispute(item.invoiceId, item.disputeId, reviewer.customerAccountId);
        const state = context && workflows.get(JSON.stringify([item.invoiceId, item.disputeId]));
        const current = item.kind === "ESCALATION"
          ? state?.escalations.find(escalation => escalation.id === item.id)
          : state?.followUps.find(followUp => followUp.id === item.id);
        let reason: RollbackConflict["reason"] | undefined;
        if (!state || !current) reason = "WORK_ITEM_UNAVAILABLE";
        else if (fromReviewerId !== null && !options.canAssignReviewer(fromReviewerId, reviewer.customerAccountId)) {
          reason = "PRIOR_REVIEWER_UNAVAILABLE";
        } else if (current.assigneeId !== toReviewerId || current.assignmentKey !== entry.command.idempotencyKey) {
          reason = "ASSIGNMENT_CHANGED";
        } else if (("resolvedAt" in current && current.resolvedAt) || ("completedBy" in current && current.completedBy)) {
          reason = "WORK_ITEM_CLOSED";
        } else if (item.kind === "ESCALATION" && (
          ("acknowledgedAt" in current && current.acknowledgedAt) ||
          state.journal.some(later => later.version > entry.version && later.command.action === "REQUEST_FOLLOW_UP" &&
            later.command.escalationId?.toLowerCase() === item.id)
        )) reason = "DOWNSTREAM_WORK_RECORDED";

        if (reason) {
          conflicts.push({
            reason, itemId: item.id, kind: item.kind, invoiceId: item.invoiceId, disputeId: item.disputeId,
            priorReviewerId: fromReviewerId, assignedReviewerId: toReviewerId, currentReviewerId: current?.assigneeId ?? null,
          });
        } else if (state) {
          moves.push({ item, assigneeId: fromReviewerId, workflowVersion: state.journal.length });
        }
      }
      if (conflicts.length) return { disposition: conflicts[0].reason, conflicts, eligibleMoveCount: moves.length } as const;
      return { disposition: "READY", moves } as const;
    }

    const conflictFollowUp = rollbackFollowUps.forReviewer(reviewer, (reassignmentId, itemId) => {
      const original = confirmedReassignments.get(reassignmentId);
      if (original?.customerAccountId !== reviewer.customerAccountId || original.rollback) return undefined;
      const plan = currentRollback(original);
      return plan.disposition === "READY" ? undefined : plan.conflicts.find(item => item.itemId === itemId);
    });

    function buildRollbackConflictReport(filter: z.infer<typeof rollbackConflictFilters>) {
      const reassignmentId = filter.reassignmentId?.toLowerCase();
      const asOf = options.now().toISOString();
      const hasCompletionFilter = Boolean(filter.completedFrom || filter.completedThrough || filter.completionOutcome || filter.referralStatus || filter.overdueReferralsOnly);
      const hasTaskFilter = hasCompletionFilter || Boolean(filter.followUpStatus || filter.dueFrom || filter.dueThrough);
      const includesCompletedAssignments = hasCompletionFilter || filter.followUpStatus === "COMPLETED";
      const followUps = conflictFollowUp.list(asOf).filter(task => {
        const completedDate = task.completion?.completedAt.slice(0, 10);
        if (hasCompletionFilter && !completedDate) return false;
        if (completedDate && ((filter.completedFrom && completedDate < filter.completedFrom) ||
            (filter.completedThrough && completedDate > filter.completedThrough))) return false;
        const owner = filter.referralStatus === "PENDING" || filter.overdueReferralsOnly ? task.referralAssigneeId
          : filter.referralStatus === "REVIEWED" ? task.referralReview?.reviewerId : task.assigneeId;
        return (!reassignmentId || task.reassignmentId === reassignmentId) &&
          (!filter.reason || task.conflict.reason === filter.reason) &&
          (!filter.assignedToMe || owner === reviewer.id) &&
          (!filter.followUpStatus || task.status === filter.followUpStatus) &&
          (!filter.dueFrom || task.dueDate >= filter.dueFrom) &&
          (!filter.dueThrough || task.dueDate <= filter.dueThrough) &&
          (!filter.completionOutcome || task.completion?.outcome === filter.completionOutcome) &&
          (!filter.referralStatus || task.referralStatus === filter.referralStatus) &&
          (!filter.overdueReferralsOnly || task.referralOverdue);
      }).map(task => ({
        ...task,
        reminder: task.completion ? null : reminders.summarizeAssignment(reviewer.customerAccountId, {
          kind: "ROLLBACK_FOLLOW_UP", id: task.id, invoiceId: task.conflict.invoiceId, disputeId: task.conflict.disputeId,
          assigneeId: task.assigneeId, assignmentKey: task.assignmentKey, dueDate: task.dueDate, priority: "STANDARD",
        }),
      }));
      const rows = [...confirmedReassignments.values()].reverse().flatMap(original => {
        if (original.customerAccountId !== reviewer.customerAccountId || original.rollback ||
            (reassignmentId && original.id !== reassignmentId)) return [];
        const plan = currentRollback(original);
        if (plan.disposition === "READY") return [];
        return plan.conflicts.flatMap(conflict => {
          if (filter.reason && conflict.reason !== filter.reason) return [];
          const tasks = followUps.filter(task => task.reassignmentId === original.id && task.conflict.itemId === conflict.itemId);
          if (hasTaskFilter && !tasks.length) return [];
          if (filter.assignedToMe && !includesCompletedAssignments && !tasks.some(task => !task.completion)) return [];
          return [{ ...conflict, reassignmentId: original.id, eligibleMoveCount: plan.eligibleMoveCount, followUps: tasks }];
        });
      });
      return {
        disposition: "REPORT", asOf, rows, followUps,
        timelinessByReviewer: rollbackTimelinessByReviewer(followUps),
        totals: {
          conflicts: rows.length, openFollowUps: followUps.filter(task => !task.completion).length,
          overdueFollowUps: followUps.filter(task => task.status === "OVERDUE").length,
          pendingReferrals: followUps.filter(task => task.referralStatus === "PENDING").length,
          overdueReferrals: followUps.filter(task => task.referralOverdue).length,
          timeliness: summarizeRollbackTimeliness(followUps),
        },
      } as const;
    }

    function rollbackConflicts(input: unknown = {}) {
      const parsed = rollbackConflictFilters.safeParse(input);
      return parsed.success ? buildRollbackConflictReport(parsed.data) : { disposition: "INVALID_FILTER" } as const;
    }

    function buildDeadlineHistory(filters: z.infer<typeof rollbackDeadlineFilters>) {
      const snapshot = buildRollbackConflictReport(filters);
      const rows = snapshot.followUps.flatMap(task => task.deadlineChanges.flatMap(change => {
        const date = change.recordedAt.slice(0, 10);
        if ((filters.changedFrom && date < filters.changedFrom) ||
            (filters.changedThrough && date > filters.changedThrough)) return [];
        return [{
          reassignmentId: task.reassignmentId, followUpId: task.id, itemId: task.conflict.itemId,
          invoiceId: task.conflict.invoiceId, disputeId: task.conflict.disputeId, reason: task.conflict.reason,
          previousDueDate: change.previousDueDate, dueDate: change.dueDate,
          recordedAt: change.recordedAt, reviewerId: change.reviewerId,
        }];
      })).sort((a, b) => b.recordedAt.localeCompare(a.recordedAt) || a.followUpId.localeCompare(b.followUpId));
      return { disposition: "REPORT", asOf: snapshot.asOf, rows } as const;
    }

    function rollbackDeadlineHistory(input: unknown = {}) {
      const parsed = rollbackDeadlineFilters.safeParse(input);
      return parsed.success ? buildDeadlineHistory(parsed.data) : { disposition: "INVALID_FILTER" } as const;
    }

    function previewRollback(reassignmentId: string) {
      const original = confirmedReassignments.get(reassignmentId.toLowerCase());
      if (original?.customerAccountId !== reviewer.customerAccountId) return { disposition: "REASSIGNMENT_UNAVAILABLE" } as const;
      if (original.rollback) return { disposition: "ALREADY_ROLLED_BACK" } as const;
      const plan = currentRollback(original);
      if (plan.disposition !== "READY") return plan;
      const proposal: RollbackProposal = {
        id: randomUUID(), reassignmentId: original.id, reviewerId: reviewer.id,
        customerAccountId: reviewer.customerAccountId, moves: plan.moves,
      };
      rollbackProposals.set(proposal.id, proposal);
      return { disposition: "PROPOSED", proposal: structuredClone(proposal) } as const;
    }

    function applyRollback(input: unknown) {
      const parsed = reassignmentConfirmation.safeParse(input);
      if (!parsed.success) return { disposition: "INVALID_CONFIRMATION" } as const;
      const { note } = parsed.data;
      const key = parsed.data.idempotencyKey.toLowerCase();
      const proposal = rollbackProposals.get(parsed.data.proposalId.toLowerCase());
      if (proposal?.reviewerId !== reviewer.id || proposal.customerAccountId !== reviewer.customerAccountId) {
        return { disposition: "PROPOSAL_UNAVAILABLE" } as const;
      }
      if (proposal.confirmation) {
        if (proposal.confirmation.key !== key || proposal.confirmation.note !== note) {
          return { disposition: "PROPOSAL_ALREADY_APPLIED" } as const;
        }
        return { disposition: "ROLLED_BACK", replayed: true, entries: structuredClone(proposal.confirmation.entries) } as const;
      }
      const original = confirmedReassignments.get(proposal.reassignmentId);
      if (!original || original.rollback) return { disposition: "ALREADY_ROLLED_BACK" } as const;
      const confirmationKey = JSON.stringify([reviewer.customerAccountId, key]);
      if (bulkConfirmationKeys.has(confirmationKey)) return { disposition: "KEY_CONFLICT" } as const;
      const plan = currentRollback(original);
      if (plan.disposition !== "READY") return plan;
      const changes = plan.moves.flatMap(move => {
        const before = proposal.moves.find(item => item.item.id === move.item.id);
        return before?.workflowVersion === move.workflowVersion ? [] : [{
          itemId: move.item.id, invoiceId: move.item.invoiceId, disputeId: move.item.disputeId,
          expectedVersion: before?.workflowVersion, currentVersion: move.workflowVersion,
        }];
      });
      if (changes.length) return { disposition: "WORKLOAD_CHANGED", changes } as const;

      const result = stageAssignments(plan.moves, note, original.id);
      if (result.disposition !== "APPLIED") return result;
      original.rollback = { reviewerId: reviewer.id, recordedAt: options.now().toISOString(), entries: result.entries };
      proposal.confirmation = { key, note, entries: result.entries };
      bulkConfirmationKeys.set(confirmationKey, proposal.id);
      return { disposition: "ROLLED_BACK", replayed: false, entries: structuredClone(result.entries) } as const;
    }

    function saveExport(receipt: ExportReceipt, csv: string) {
      exportReceipts.push(receipt);
      return {
        disposition: "EXPORTED", receipt: structuredClone(receipt), csv,
        filename: `sandbox-reconciliation-${receipt.kind.toLowerCase()}-${receipt.asOf.slice(0, 10)}.csv`,
      } as const;
    }

    function exportReport(kind: unknown, input: unknown = {}) {
      const actor = { id: randomUUID(), reviewerId: reviewer.id, customerAccountId: reviewer.customerAccountId };
      if (kind === "REFERRAL_ROLLBACK_CONFLICTS") {
        const parsed = referralRollbackConflictFilters.safeParse(input);
        if (!parsed.success) return { disposition: "INVALID_EXPORT" } as const;
        const { asOf, rows } = buildReferralRollbackConflictReport(parsed.data);
        const headers = [
          "As of UTC", "Batch ID", "Batch status", "Attempt ID", "Retried attempt ID", "Referral ID", "Conflict reason",
          "Status", "Blocked UTC", "Attempted by", "Reviewed UTC", "Reviewed by", "UTC days open or to review",
          "Follow-up owner", "Follow-up due UTC", "Follow-up overdue", "UTC days past due",
          "Reminder status", "Latest reminder stage", "Latest reminder UTC", "Reminder acknowledged UTC", "Assignment reminders",
        ];
        const csv = financialCsv([headers, ...rows.map(row => [
          asOf, row.batchId, row.batchStatus, row.attemptId, row.retryOf, row.followUpId, row.reason,
          row.status, row.blockedAt, row.attemptedBy, row.reviewedAt, row.reviewedBy, row.elapsedDays,
          row.assigneeId, row.dueDate, row.overdue ? "YES" : "NO", row.daysPastDue, row.reminderStatus,
          row.reminder?.stage, row.reminder?.createdAt, row.reminder?.acknowledgedAt, row.reminder?.count,
        ])]);
        return saveExport({ ...actor, kind, filters: parsed.data, asOf, rowCount: rows.length }, csv);
      }
      if (kind === "REVIEWER_WORKLOAD" || kind === "REVIEWER_WORKLOAD_SUMMARY") {
        const parsed = workloadFilters.safeParse(input);
        if (!parsed.success) return { disposition: "INVALID_EXPORT" } as const;
        const { asOf, reviewers } = buildWorkload(parsed.data);
        const common = ["As of UTC", "Reviewer"];
        const headers = kind === "REVIEWER_WORKLOAD"
          ? [...common, "Work type", "Work item ID", "Invoice ID", "Dispute ID", "Reassignment ID", "Escalation ID",
            "Due date UTC", "Overdue", "Urgent", "Awaiting acknowledgment"]
          : [...common, "Open escalations", "Open follow-ups", "Open rollback follow-ups", "Pending referrals",
            "Overdue", "Due today", "Urgent escalations", "Awaiting acknowledgment", "Linked follow-ups"];
        const rows = kind === "REVIEWER_WORKLOAD" ? reviewers.flatMap(group => group.items.map(item => [
          asOf, group.reviewerId, item.kind, item.id, item.invoiceId, item.disputeId, item.reassignmentId, item.escalationId,
          item.dueDate, item.overdue ? "YES" : "NO", item.urgent ? "YES" : "NO", item.awaitingAcknowledgment ? "YES" : "NO",
        ])) : reviewers.map(({ reviewerId, totals }) => [
          asOf, reviewerId, totals.openEscalations, totals.openFollowUps, totals.openRollbackFollowUps,
          totals.pendingRollbackReferrals, totals.overdue, totals.dueToday, totals.urgentEscalations,
          totals.awaitingAcknowledgment, totals.linkedFollowUps,
        ]);
        return saveExport({ ...actor, kind, filters: parsed.data, asOf, rowCount: rows.length }, financialCsv([headers, ...rows]));
      }

      const common = ["As of UTC", "Reassignment ID", "Invoice ID", "Dispute ID", "Work item ID", "Conflict reason"];
      if (kind === "ROLLBACK_DEADLINE_HISTORY") {
        const parsed = rollbackDeadlineFilters.safeParse(input);
        if (!parsed.success) return { disposition: "INVALID_EXPORT" } as const;
        const { asOf, rows } = buildDeadlineHistory(parsed.data);
        const headers = [...common, "Follow-up ID", "Previous due date UTC", "New due date UTC", "Changed UTC", "Changed by"];
        const csv = financialCsv([headers, ...rows.map(row => [
          asOf, row.reassignmentId, row.invoiceId, row.disputeId, row.itemId, row.reason,
          row.followUpId, row.previousDueDate, row.dueDate, row.recordedAt, row.reviewerId,
        ])]);
        return saveExport({ ...actor, kind, filters: parsed.data, asOf, rowCount: rows.length }, csv);
      }
      if (kind === "ROLLBACK_TIMELINESS") {
        const parsed = rollbackConflictFilters.safeParse(input);
        if (!parsed.success) return { disposition: "INVALID_EXPORT" } as const;
        const { asOf, timelinessByReviewer } = buildRollbackConflictReport(parsed.data);
        const headers = [
          "As of UTC", "Reviewer", "Follow-ups", "Open follow-ups", "Overdue follow-ups", "Rescheduled",
          "Open past original deadline", "Completed on time against original deadline", "Completed late against original deadline",
          "Completed on time against current deadline", "Completed late against current deadline",
        ];
        const rows = timelinessByReviewer.map(row => [
          asOf, row.reviewerId, row.followUps, row.openFollowUps, row.overdueFollowUps, row.rescheduled,
          row.openPastOriginalDeadline, row.completedOnTimeAgainstOriginalDeadline, row.completedLateAgainstOriginalDeadline,
          row.completedOnTimeAgainstCurrentDeadline, row.completedLateAgainstCurrentDeadline,
        ]);
        return saveExport({ ...actor, kind, filters: parsed.data, asOf, rowCount: rows.length }, financialCsv([headers, ...rows]));
      }
      if (kind === "ROLLBACK_CONFLICTS" || kind === "ROLLBACK_FOLLOW_UPS") {
        const parsed = rollbackConflictFilters.safeParse(input);
        if (!parsed.success) return { disposition: "INVALID_EXPORT" } as const;
        const snapshot = buildRollbackConflictReport(parsed.data);
        const { asOf } = snapshot;
        const headers = kind === "ROLLBACK_CONFLICTS"
          ? [...common, "Prior reviewer", "Assigned reviewer", "Current reviewer", "Eligible batch moves", "Open follow-ups"]
          : [...common, "Follow-up ID", "Follow-up owner", "Due date UTC", "Status", "Days overdue", "Completed UTC", "Outcome",
            "Original due date UTC", "Days past original deadline", "Days past current deadline",
            "Referral status", "Referral reviewer", "Referral reviewed UTC", "Referral decision", "Referral assignee", "Referral due UTC", "Referral overdue"];
        const rows = kind === "ROLLBACK_CONFLICTS" ? snapshot.rows.map(row => [
          asOf, row.reassignmentId, row.invoiceId, row.disputeId, row.itemId, row.reason,
          row.priorReviewerId, row.assignedReviewerId, row.currentReviewerId, row.eligibleMoveCount,
          row.followUps.filter(task => !task.completion).length,
        ]) : snapshot.followUps.map(task => [
          asOf, task.reassignmentId, task.conflict.invoiceId, task.conflict.disputeId, task.conflict.itemId, task.conflict.reason,
          task.id, task.assigneeId, task.dueDate, task.status, task.daysOverdue, task.completion?.completedAt, task.completion?.outcome,
          task.originalDueDate, task.daysPastOriginalDeadline, task.daysPastCurrentDeadline,
          task.referralStatus, task.referralReview?.reviewerId, task.referralReview?.recordedAt, task.referralReview?.decision, task.referralAssigneeId,
          task.referralDueDate, task.referralOverdue ? "YES" : "NO",
        ]);
        return saveExport({ ...actor, kind, filters: parsed.data, asOf, rowCount: rows.length }, financialCsv([headers, ...rows]));
      }

      const parsedKind = exportKind.safeParse(kind);
      const parsedFilters = reconciliationFilters.safeParse(input);
      if (!parsedKind.success || !parsedFilters.success) return { disposition: "INVALID_EXPORT" } as const;
      const snapshot = buildReport(parsedFilters.data);
      const result = renderReconciliationExport(
        parsedKind.data, snapshot, parsedFilters.data.assignedToMe ? reviewer.id : undefined,
      );
      return saveExport({
        ...actor, kind: parsedKind.data, filters: parsedFilters.data, asOf: snapshot.asOf, rowCount: result.rowCount,
      }, result.csv);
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
          if (command.assigneeId && !options.canAssignReviewer(command.assigneeId, reviewer.customerAccountId)) return "ASSIGNEE_UNAVAILABLE";
          const assigneeId = command.assigneeId ?? undefined;
          if (followUp.assigneeId !== assigneeId) {
            followUp.assigneeId = assigneeId;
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

    function recordCommand(input: unknown, stores: { workflows: Map<string, Workflow>; requests: Map<string, JournalEntry>; rollbackOf?: string }) {
      const parsed = commandInput.safeParse(input);
      if (!parsed.success) return { disposition: "INVALID_COMMAND" } as const;
      const command: Command = {
        ...parsed.data,
        invoiceId: parsed.data.invoiceId.toLowerCase(),
        idempotencyKey: parsed.data.idempotencyKey.toLowerCase(),
      };
      if (command.action === "ASSIGN_FOLLOW_UP" && command.assigneeId === null && !stores.rollbackOf) {
        return { disposition: "INVALID_COMMAND" } as const;
      }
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
      if (stores.rollbackOf) entry.rollbackOf = stores.rollbackOf;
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
      previewBulkReassignment, applyBulkReassignment, reassignmentHistory, previewRollback, applyRollback,
      rollbackConflicts, rollbackDeadlineHistory, previewReferralAssignment, previewBulkReferralAssignment, applyBulkReferralAssignment,
      bulkReferralRoutingHistory, previewBulkReferralRollback, previewBulkReferralRollbackRetry, applyBulkReferralRollback,
      assignBulkReferralRollbackFollowUp, recordBulkReferralRollbackFollowUp, bulkReferralRollbackConflicts,
      recordRollbackFollowUp: conflictFollowUp.record,
      exportReport, exportHistory, reminders: reminders.forReviewer(reviewer),
    };
  }

  return { forReviewer, dispatch: submissions.dispatch, receiveStatus: submissions.receiveStatus, runReminders: reminders.run };
}
