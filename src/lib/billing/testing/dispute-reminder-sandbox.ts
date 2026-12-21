import { randomUUID } from "node:crypto";
import { z } from "zod";
import { elapsedUtcDays } from "./dispute-reconciliation-report";

export type ReminderTarget = {
  kind: "ESCALATION" | "FOLLOW_UP" | "ROLLBACK_FOLLOW_UP" | "ROLLBACK_REFERRAL";
  id: string;
  invoiceId: string;
  disputeId: string;
  assigneeId: string;
  assignmentKey: string;
  dueDate: string;
  priority: "STANDARD" | "URGENT";
};

type Reminder = {
  id: string;
  accountId: string;
  target: ReminderTarget;
  stage: "DUE_SOON" | "OVERDUE";
  createdAt: string;
  daysOverdue: number;
  acknowledgedAt?: string;
};

const historyFilters = z.object({
  invoiceId: z.string().uuid().optional(),
  disputeId: z.string().min(1).max(200).optional(),
  kind: z.enum(["ESCALATION", "FOLLOW_UP", "ROLLBACK_FOLLOW_UP", "ROLLBACK_REFERRAL"]).optional(),
  stage: z.enum(["DUE_SOON", "OVERDUE"]).optional(),
  acknowledgment: z.enum(["ACKNOWLEDGED", "UNACKNOWLEDGED"]).optional(),
  from: z.iso.date().optional(),
  through: z.iso.date().optional(),
  page: z.number().int().min(1).max(100000).default(1),
  pageSize: z.number().int().min(1).max(100).default(25),
}).strict().refine(filter => !filter.from || !filter.through || filter.from <= filter.through);

function assignmentKey(accountId: string, target: ReminderTarget) {
  return JSON.stringify([accountId, target.invoiceId, target.disputeId, target.kind, target.id, target.assignmentKey]);
}

export function createDisputeReminderSandbox(options: {
  targets: (accountId: string) => ReminderTarget[];
  now: () => Date;
}) {
  const reminders = new Map<string, Reminder>();
  const latest = new Map<string, Reminder>();
  const countByAssignment = new Map<string, number>();

  // Called explicitly by the rehearsal runner. Reminders stay in the sandbox inbox.
  function run(accountId: string) {
    const asOf = options.now().toISOString();
    const today = asOf.slice(0, 10);
    const targets = options.targets(accountId);
    const created: Reminder[] = [];

    for (const target of targets) {
      const overdue = target.dueDate < today;
      const daysUntilDue = elapsedUtcDays(today, target.dueDate);
      const leadDays = target.priority === "URGENT" ? 2 : 1;
      if (!overdue && daysUntilDue > leadDays) continue;

      const key = assignmentKey(accountId, target);
      const previous = latest.get(key);
      const repeatDays = target.priority === "URGENT" ? 1 : 3;
      if (previous && (!overdue ||
          (previous.stage === "OVERDUE" && elapsedUtcDays(previous.createdAt, today) < repeatDays))) continue;

      const reminder: Reminder = {
        id: randomUUID(), accountId, target: { ...target },
        stage: overdue ? "OVERDUE" : "DUE_SOON", createdAt: asOf,
        daysOverdue: elapsedUtcDays(target.dueDate, today),
      };
      reminders.set(reminder.id, reminder);
      latest.set(key, reminder);
      countByAssignment.set(key, (countByAssignment.get(key) ?? 0) + 1);
      created.push(reminder);
    }
    return structuredClone({ asOf, checked: targets.length, created });
  }

  function summarizeAssignment(accountId: string, target: ReminderTarget) {
    const key = assignmentKey(accountId, target);
    const reminder = latest.get(key);
    if (!reminder) return null;
    return {
      stage: reminder.stage,
      createdAt: reminder.createdAt,
      acknowledgedAt: reminder.acknowledgedAt ?? null,
      count: countByAssignment.get(key) ?? 0,
    };
  }

  function forReviewer(reviewer: { id: string; customerAccountId: string }) {
    function activeAssignments() {
      return new Set(options.targets(reviewer.customerAccountId).map(target => assignmentKey(reviewer.customerAccountId, target)));
    }

    function status(reminder: Reminder, active: ReadonlySet<string>) {
      const key = assignmentKey(reminder.accountId, reminder.target);
      if (!active.has(key) || latest.get(key)?.id !== reminder.id) return "INACTIVE";
      return reminder.acknowledgedAt ? "ACKNOWLEDGED" : "UNREAD";
    }

    function inbox(includeInactive = false) {
      const active = activeAssignments();
      const rows = [...reminders.values()].filter(reminder =>
        reminder.accountId === reviewer.customerAccountId && reminder.target.assigneeId === reviewer.id,
      ).reverse().map(reminder => ({ ...reminder, status: status(reminder, active) }));
      return structuredClone(includeInactive ? rows : rows.filter(row => row.status !== "INACTIVE"));
    }

    function history(input: unknown = {}) {
      const parsed = historyFilters.safeParse(input);
      if (!parsed.success) return { disposition: "INVALID_FILTER" } as const;
      const filter = parsed.data;
      const invoiceId = filter.invoiceId?.toLowerCase();
      const active = activeAssignments();
      const matched = [...reminders.values()].reverse().filter(reminder => {
        const date = reminder.createdAt.slice(0, 10);
        return reminder.accountId === reviewer.customerAccountId && reminder.target.assigneeId === reviewer.id &&
          (!invoiceId || reminder.target.invoiceId === invoiceId) &&
          (!filter.disputeId || reminder.target.disputeId === filter.disputeId) &&
          (!filter.kind || reminder.target.kind === filter.kind) &&
          (!filter.stage || reminder.stage === filter.stage) &&
          (!filter.from || date >= filter.from) && (!filter.through || date <= filter.through) &&
          (!filter.acknowledgment || Boolean(reminder.acknowledgedAt) === (filter.acknowledgment === "ACKNOWLEDGED"));
      });
      const start = (filter.page - 1) * filter.pageSize;
      const rows = matched.slice(start, start + filter.pageSize).map(reminder => {
        const key = assignmentKey(reminder.accountId, reminder.target);
        const inactiveReason = latest.get(key)?.id !== reminder.id ? "SUPERSEDED"
          : !active.has(key) ? "ASSIGNMENT_ENDED" : null;
        return { ...reminder, status: status(reminder, active), inactiveReason };
      });

      return structuredClone({
        disposition: "HISTORY", rows, total: matched.length,
        page: filter.page, pageSize: filter.pageSize,
      } as const);
    }

    function acknowledge(reminderId: string) {
      const reminder = reminders.get(reminderId.toLowerCase());
      if (reminder?.accountId !== reviewer.customerAccountId || reminder.target.assigneeId !== reviewer.id) {
        return { disposition: "REMINDER_UNAVAILABLE" } as const;
      }
      if (status(reminder, activeAssignments()) === "INACTIVE") return { disposition: "REMINDER_INACTIVE" } as const;
      const replayed = !!reminder.acknowledgedAt;
      reminder.acknowledgedAt ??= options.now().toISOString();
      return { disposition: "ACKNOWLEDGED", replayed, reminder: structuredClone(reminder) } as const;
    }

    return { inbox, acknowledge, history };
  }

  return { run, forReviewer, summarizeAssignment };
}
