import { z } from "zod";
import type { ReminderTarget } from "./dispute-reminder-sandbox";
import { elapsedUtcDays } from "./dispute-reconciliation-report";

const reason = z.enum([
  "WORK_ITEM_UNAVAILABLE", "PRIOR_REVIEWER_UNAVAILABLE", "ASSIGNMENT_CHANGED",
  "WORK_ITEM_CLOSED", "DOWNSTREAM_WORK_RECORDED",
]);

export type RollbackConflict = {
  reason: z.infer<typeof reason>;
  itemId: string;
  kind: "ESCALATION" | "FOLLOW_UP";
  invoiceId: string;
  disputeId: string;
  priorReviewerId: string | null;
  assignedReviewerId: string;
  currentReviewerId: string | null;
};

const outcome = z.enum(["KEEP_CURRENT_ASSIGNMENT", "REFER_FOR_MANUAL_REVIEW"]);

const reviewDecision = z.enum(["RETAIN_ASSIGNMENT", "ESCALATION_REQUIRED"]);

const fields = {
  idempotencyKey: z.string().uuid(),
  note: z.string().trim().min(1).max(300),
};
const commandInput = z.discriminatedUnion("action", [
  z.object({
    ...fields, action: z.literal("OPEN"), reassignmentId: z.string().uuid(), itemId: z.string().uuid(),
    assigneeId: z.string().min(1).max(100), dueDate: z.iso.date(),
  }).strict(),
  z.object({
    ...fields, action: z.literal("ASSIGN"), followUpId: z.string().uuid(),
    expectedAssignmentKey: z.string().uuid(), assigneeId: z.string().min(1).max(100),
  }).strict(),
  z.object({
    ...fields, action: z.literal("RESCHEDULE"), followUpId: z.string().uuid(),
    expectedAssignmentKey: z.string().uuid(), dueDate: z.iso.date(),
  }).strict(),
  z.object({
    ...fields, action: z.literal("COMPLETE"), followUpId: z.string().uuid(),
    expectedAssignmentKey: z.string().uuid().optional(),
    outcome,
  }).strict(),
  z.object({
    ...fields, action: z.literal("ASSIGN_REFERRAL"), followUpId: z.string().uuid(),
    assigneeId: z.string().min(1).max(100).nullable(), expectedReferralAssignmentKey: z.string().uuid().nullable(),
    dueDate: z.iso.date().optional(),
  }).strict(),
  z.object({
    ...fields, action: z.literal("REVIEW_REFERRAL"), followUpId: z.string().uuid(),
    decision: reviewDecision,
  }).strict(),
]);

export const rollbackConflictFilters = z.object({
  reassignmentId: z.string().uuid().optional(),
  reason: reason.optional(),
  assignedToMe: z.boolean().default(false),
  followUpStatus: z.enum(["OPEN", "OVERDUE", "COMPLETED"]).optional(),
  dueFrom: z.iso.date().optional(),
  dueThrough: z.iso.date().optional(),
  completedFrom: z.iso.date().optional(),
  completedThrough: z.iso.date().optional(),
  completionOutcome: outcome.optional(),
  referralStatus: z.enum(["PENDING", "REVIEWED"]).optional(),
  overdueReferralsOnly: z.boolean().optional(),
}).strict()
  .refine(filter => !filter.dueFrom || !filter.dueThrough || filter.dueFrom <= filter.dueThrough)
  .refine(filter => !filter.completedFrom || !filter.completedThrough || filter.completedFrom <= filter.completedThrough);

export const rollbackDeadlineFilters = rollbackConflictFilters.safeExtend({
  changedFrom: z.iso.date().optional(),
  changedThrough: z.iso.date().optional(),
}).refine(filter => !filter.changedFrom || !filter.changedThrough || filter.changedFrom <= filter.changedThrough);

type Command = z.infer<typeof commandInput>;
type FollowUp = {
  id: string;
  customerAccountId: string;
  reassignmentId: string;
  conflict: RollbackConflict;
  assigneeId: string;
  dueDate: string;
  assignmentKey: string;
  assignments: {
    previousAssigneeId: string | null; assigneeId: string; reviewerId: string; recordedAt: string; note: string;
  }[];
  deadlineChanges: { previousDueDate: string; dueDate: string; reviewerId: string; recordedAt: string; note: string }[];
  openedAt: string;
  openedBy: string;
  note: string;
  referralAssignments: { id: string; assigneeId: string | null; rollbackOf?: string; reviewerId: string; recordedAt: string; note: string; dueDate?: string }[];
  referralReview?: { reviewerId: string; recordedAt: string; decision: z.infer<typeof reviewDecision>; note: string };
  completion?: { completedAt: string; completedBy: string; note: string; outcome: z.infer<typeof outcome> };
};

type TimelinessTask = Pick<FollowUp, "assigneeId" | "completion" | "deadlineChanges"> & {
  status: string;
  daysPastOriginalDeadline: number;
  daysPastCurrentDeadline: number;
};

export function summarizeRollbackTimeliness(tasks: readonly TimelinessTask[]) {
  const completed = tasks.filter(task => task.completion);
  return {
    rescheduled: tasks.filter(task => task.deadlineChanges.length > 0).length,
    openPastOriginalDeadline: tasks.filter(task => !task.completion && task.daysPastOriginalDeadline > 0).length,
    completedOnTimeAgainstOriginalDeadline: completed.filter(task => task.daysPastOriginalDeadline === 0).length,
    completedLateAgainstOriginalDeadline: completed.filter(task => task.daysPastOriginalDeadline > 0).length,
    completedOnTimeAgainstCurrentDeadline: completed.filter(task => task.daysPastCurrentDeadline === 0).length,
    completedLateAgainstCurrentDeadline: completed.filter(task => task.daysPastCurrentDeadline > 0).length,
  };
}

export function rollbackTimelinessByReviewer(tasks: readonly TimelinessTask[]) {
  const byReviewer = new Map<string, TimelinessTask[]>();
  for (const task of tasks) {
    const id = task.assigneeId;
    const group = byReviewer.get(id) ?? [];
    group.push(task);
    byReviewer.set(id, group);
  }
  return [...byReviewer].sort(([a], [b]) => a.localeCompare(b)).map(([reviewerId, group]) => ({
    reviewerId,
    followUps: group.length,
    openFollowUps: group.filter(task => !task.completion).length,
    overdueFollowUps: group.filter(task => task.status === "OVERDUE").length,
    ...summarizeRollbackTimeliness(group),
  }));
}

export function createRollbackConflictFollowUps(options: {
  now: () => Date;
  canAssignReviewer: (reviewerId: string, customerAccountId: string) => boolean;
}) {
  const followUps = new Map<string, FollowUp>();
  const requests = new Map<string, { reviewerId: string; command: Command; result: FollowUp }>();

  function reminderTargets(accountId: string): ReminderTarget[] {
    const targets: ReminderTarget[] = [];
    for (const task of followUps.values()) {
      if (task.customerAccountId !== accountId) continue;
      const scope = { id: task.id, invoiceId: task.conflict.invoiceId, disputeId: task.conflict.disputeId };
      if (!task.completion && options.canAssignReviewer(task.assigneeId, accountId)) {
        targets.push({
          ...scope, kind: "ROLLBACK_FOLLOW_UP", assigneeId: task.assigneeId,
          assignmentKey: task.assignmentKey, dueDate: task.dueDate, priority: "STANDARD",
        });
      }
      const assignment = task.referralAssignments.at(-1);
      if (assignment?.assigneeId && assignment.dueDate && !task.referralReview && options.canAssignReviewer(assignment.assigneeId, accountId)) {
        targets.push({
          ...scope, kind: "ROLLBACK_REFERRAL", assigneeId: assignment.assigneeId,
          assignmentKey: assignment.id, dueDate: assignment.dueDate, priority: "STANDARD",
        });
      }
    }
    return targets;
  }

  function forReviewer(
    reviewer: { id: string; customerAccountId: string },
    findConflict: (reassignmentId: string, itemId: string) => RollbackConflict | undefined,
  ) {
    const scopedKey = (id: string) => JSON.stringify([reviewer.customerAccountId, id]);

    function list(asOf = options.now().toISOString()) {
      return structuredClone([...followUps.values()].filter(task => task.customerAccountId === reviewer.customerAccountId)
        .map(task => {
          const originalDueDate = task.deadlineChanges[0]?.previousDueDate ?? task.dueDate;
          const measuredAt = task.completion?.completedAt ?? asOf;
          const referralAssignment = task.referralAssignments.at(-1);
          const referralDueDate = referralAssignment?.dueDate ?? null;
          return {
            ...task,
            status: task.completion ? "COMPLETED" as const
              : task.dueDate < asOf.slice(0, 10) ? "OVERDUE" as const : "OPEN" as const,
            daysOverdue: task.completion ? null : elapsedUtcDays(task.dueDate, asOf),
            referralAssigneeId: referralAssignment?.assigneeId ?? null,
            referralDueDate,
            referralOverdue: !task.referralReview && referralDueDate !== null && referralDueDate < asOf.slice(0, 10),
            originalDueDate,
            referralStatus: task.completion?.outcome === "REFER_FOR_MANUAL_REVIEW"
              ? task.referralReview ? "REVIEWED" as const : "PENDING" as const
              : "NOT_REFERRED" as const,
            daysPastOriginalDeadline: elapsedUtcDays(originalDueDate, measuredAt),
            daysPastCurrentDeadline: elapsedUtcDays(task.dueDate, measuredAt),
          };
        }));
    }

    function record(input: unknown) {
      return recordCommand(input, followUps, requests);
    }

    function recordCommand(input: unknown, tasks: typeof followUps, requestLog: typeof requests, rollbackOf?: string) {
      const parsed = commandInput.safeParse(input);
      if (!parsed.success) return { disposition: "INVALID_COMMAND" } as const;
      const command: Command = { ...parsed.data, idempotencyKey: parsed.data.idempotencyKey.toLowerCase() };
      if (command.action === "ASSIGN_REFERRAL" && command.assigneeId === null && !rollbackOf) {
        return { disposition: "INVALID_COMMAND" } as const;
      }
      const key = scopedKey(command.idempotencyKey);
      const prior = requestLog.get(key);
      if (prior) {
        if (prior.reviewerId !== reviewer.id || JSON.stringify(prior.command) !== JSON.stringify(command)) {
          return { disposition: "KEY_CONFLICT" } as const;
        }
        return { disposition: "RECORDED", replayed: true, followUp: structuredClone(prior.result) } as const;
      }
      const now = options.now().toISOString();
      let task: FollowUp;
      if (command.action === "OPEN") {
        const reassignmentId = command.reassignmentId.toLowerCase();
        const conflict = findConflict(reassignmentId, command.itemId.toLowerCase());
        if (!conflict) return { disposition: "CONFLICT_UNAVAILABLE" } as const;
        if (!options.canAssignReviewer(command.assigneeId, reviewer.customerAccountId)) {
          return { disposition: "ASSIGNEE_UNAVAILABLE" } as const;
        }
        if (command.dueDate < now.slice(0, 10)) return { disposition: "DUE_DATE_PASSED" } as const;
        if ([...tasks.values()].some(existing => existing.customerAccountId === reviewer.customerAccountId &&
            existing.reassignmentId === reassignmentId && existing.conflict.itemId === conflict.itemId && !existing.completion)) {
          return { disposition: "FOLLOW_UP_ALREADY_OPEN" } as const;
        }
        task = {
          id: command.idempotencyKey, customerAccountId: reviewer.customerAccountId, reassignmentId,
          conflict, assigneeId: command.assigneeId, dueDate: command.dueDate,
          assignmentKey: command.idempotencyKey,
          assignments: [{
            previousAssigneeId: null, assigneeId: command.assigneeId, reviewerId: reviewer.id, recordedAt: now, note: command.note,
          }],
          deadlineChanges: [],
          referralAssignments: [],
          openedAt: now, openedBy: reviewer.id, note: command.note,
        };
        tasks.set(key, task);
      } else {
        const existing = tasks.get(scopedKey(command.followUpId.toLowerCase()));
        if (!existing) return { disposition: "FOLLOW_UP_UNAVAILABLE" } as const;
        if (command.action === "REVIEW_REFERRAL" || command.action === "ASSIGN_REFERRAL") {
          if (existing.completion?.outcome !== "REFER_FOR_MANUAL_REVIEW") return { disposition: "REFERRAL_UNAVAILABLE" } as const;
          if (existing.referralReview) return { disposition: "REFERRAL_ALREADY_REVIEWED" } as const;
          const assignment = existing.referralAssignments.at(-1);
          if (command.action === "ASSIGN_REFERRAL") {
            if ((assignment?.id ?? null) !== (command.expectedReferralAssignmentKey?.toLowerCase() ?? null)) {
              return { disposition: "REFERRAL_ASSIGNMENT_CHANGED" } as const;
            }
            if (existing.completion.completedBy === command.assigneeId) {
              return { disposition: "INDEPENDENT_REVIEW_REQUIRED" } as const;
            }
            if (command.assigneeId !== null && !options.canAssignReviewer(command.assigneeId, reviewer.customerAccountId)) {
              return { disposition: "ASSIGNEE_UNAVAILABLE" } as const;
            }
            if (command.dueDate && command.dueDate < now.slice(0, 10)) return { disposition: "DUE_DATE_PASSED" } as const;
            const dueDate = command.assigneeId === null ? undefined : command.dueDate ?? assignment?.dueDate;
            if (assignment?.assigneeId === command.assigneeId && assignment.dueDate === dueDate) {
              return { disposition: "ASSIGNEE_UNCHANGED" } as const;
            }
            existing.referralAssignments.push({
              id: command.idempotencyKey, assigneeId: command.assigneeId, reviewerId: reviewer.id, recordedAt: now, note: command.note,
              dueDate, ...(rollbackOf ? { rollbackOf } : {}),
            });
          } else {
            if (existing.completion.completedBy === reviewer.id) return { disposition: "INDEPENDENT_REVIEW_REQUIRED" } as const;
            if (assignment?.assigneeId && assignment.assigneeId !== reviewer.id) {
              return { disposition: "REFERRAL_ASSIGNED_TO_OTHER_REVIEWER" } as const;
            }
            existing.referralReview = { reviewerId: reviewer.id, recordedAt: now, decision: command.decision, note: command.note };
          }
        } else {
          if (existing.completion) return { disposition: "FOLLOW_UP_UNAVAILABLE" } as const;
          if (command.expectedAssignmentKey && existing.assignmentKey !== command.expectedAssignmentKey.toLowerCase()) {
            return { disposition: "ASSIGNMENT_CHANGED" } as const;
          }
          if (command.action === "ASSIGN") {
            if (!options.canAssignReviewer(command.assigneeId, reviewer.customerAccountId)) {
              return { disposition: "ASSIGNEE_UNAVAILABLE" } as const;
            }
            if (existing.assigneeId === command.assigneeId) return { disposition: "ASSIGNEE_UNCHANGED" } as const;
            existing.assignments.push({
              previousAssigneeId: existing.assigneeId, assigneeId: command.assigneeId,
              reviewerId: reviewer.id, recordedAt: now, note: command.note,
            });
            existing.assigneeId = command.assigneeId;
            existing.assignmentKey = command.idempotencyKey;
          } else {
            if (existing.assigneeId !== reviewer.id) return { disposition: "FOLLOW_UP_ASSIGNED_TO_OTHER_REVIEWER" } as const;
            if (command.action === "RESCHEDULE") {
              if (command.dueDate < now.slice(0, 10)) return { disposition: "DUE_DATE_PASSED" } as const;
              if (command.dueDate === existing.dueDate) return { disposition: "DUE_DATE_UNCHANGED" } as const;
              existing.deadlineChanges.push({
                previousDueDate: existing.dueDate, dueDate: command.dueDate,
                reviewerId: reviewer.id, recordedAt: now, note: command.note,
              });
              existing.dueDate = command.dueDate;
              // Start a fresh reminder cycle and invalidate commands based on the old deadline.
              existing.assignmentKey = command.idempotencyKey;
            } else {
              existing.completion = { completedAt: now, completedBy: reviewer.id, outcome: command.outcome, note: command.note };
            }
          }
        }
        task = existing;
      }

      const result = structuredClone(task);
      requestLog.set(key, { reviewerId: reviewer.id, command, result });
      return { disposition: "RECORDED", replayed: false, followUp: structuredClone(result) } as const;
    }

    function assignReferralBatch(
      moves: readonly { followUpId: string; assigneeId: string | null; expectedReferralAssignmentKey: string | null }[],
      note: string, makeKey: () => string, rollbackOf?: string,
    ) {
      const stagedTasks = new Map<string, FollowUp>();
      const stagedRequests = new Map(requests);
      const keys: string[] = [];
      const receipts: { followUpId: string; assignmentId: string }[] = [];
      for (const move of moves) {
        const key = scopedKey(move.followUpId);
        const task = followUps.get(key);
        if (!task) return { disposition: "FOLLOW_UP_UNAVAILABLE" } as const;
        stagedTasks.set(key, structuredClone(task));
        const idempotencyKey = makeKey();
        const result = recordCommand({
          action: "ASSIGN_REFERRAL", ...move, note, idempotencyKey,
        }, stagedTasks, stagedRequests, rollbackOf);
        if (result.disposition !== "RECORDED") return result;
        if (result.replayed) return { disposition: "KEY_CONFLICT" } as const;
        keys.push(scopedKey(idempotencyKey));
        receipts.push({ followUpId: move.followUpId, assignmentId: idempotencyKey });
      }
      for (const [key, task] of stagedTasks) followUps.set(key, task);
      for (const key of keys) {
        const request = stagedRequests.get(key);
        if (request) requests.set(key, request);
      }
      return { disposition: "APPLIED", receipts } as const;
    }

    return { list, record, assignReferralBatch };
  }

  return { forReviewer, reminderTargets };
}
