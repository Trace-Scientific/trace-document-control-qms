import { randomUUID } from "node:crypto";
import { elapsedUtcDays } from "./dispute-reconciliation-report";

export type ReminderTarget = {
  kind: "ESCALATION" | "FOLLOW_UP";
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

function assignmentKey(accountId: string, target: ReminderTarget) {
  return JSON.stringify([accountId, target.invoiceId, target.disputeId, target.kind, target.id, target.assignmentKey]);
}

export function createDisputeReminderSandbox(options: {
  targets: (accountId: string) => ReminderTarget[];
  now: () => Date;
}) {
  const reminders = new Map<string, Reminder>();
  const latest = new Map<string, Reminder>();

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
      created.push(reminder);
    }
    return structuredClone({ asOf, checked: targets.length, created });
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

    return { inbox, acknowledge };
  }

  return { run, forReviewer };
}
