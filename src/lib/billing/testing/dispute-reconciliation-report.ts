import { z } from "zod";
import type { Escalation } from "./dispute-escalation-sandbox";
import { financialCsv } from "../financial-download";

const agingBucket = z.enum(["DAYS_0_7", "DAYS_8_30", "DAYS_31_60", "DAYS_61_PLUS"]);
type AgingBucket = z.infer<typeof agingBucket>;

export function elapsedUtcDays(start: string, asOf: string) {
  const startDay = Date.parse(start.slice(0, 10));
  const endDay = Date.parse(asOf.slice(0, 10));
  return Math.max(0, (endDay - startDay) / 86_400_000);
}

export function exceptionAge(start: string, asOf: string) {
  const days = elapsedUtcDays(start, asOf);
  const bucket: AgingBucket = days <= 7 ? "DAYS_0_7" : days <= 30 ? "DAYS_8_30" : days <= 60 ? "DAYS_31_60" : "DAYS_61_PLUS";
  return { since: start, days, bucket };
}

export const reconciliationFilters = z.object({
  view: z.enum(["ALL", "EXCEPTIONS", "READY", "RECONCILED"]).default("ALL"),
  assignedToMe: z.boolean().default(false),
  escalatedOnly: z.boolean().optional(),
  agingBucket: agingBucket.optional(),
}).strict();

type CurrentReminder = {
  stage: "DUE_SOON" | "OVERDUE";
  createdAt: string;
  acknowledgedAt: string | null;
  count: number;
};
type ReportEscalation = Escalation & {
  status: "OPEN" | "ACKNOWLEDGED" | "RESOLVED";
  overdue: boolean;
  reminder: CurrentReminder | null;
};

type ReportRow = {
  invoiceId: string;
  disputeId: string;
  currency: string;
  disputedCents: number;
  reconciledCents: number | null;
  status: string;
  exceptions: readonly string[];
  exceptionAge: ReturnType<typeof exceptionAge> | null;
  escalations: readonly ReportEscalation[];
  followUps: readonly {
    id: string; assigneeId?: string; dueDate: string; status: string; daysOverdue: number | null; escalationId?: string;
  }[];
};

export function summarizeReconciliation<T extends ReportRow>(
  entries: readonly T[],
  filters: z.infer<typeof reconciliationFilters>,
  reviewerId: string,
) {
  const rows = entries.filter(row => {
    if (filters.agingBucket && row.exceptionAge?.bucket !== filters.agingBucket) return false;
    if (filters.escalatedOnly && !row.escalations.length) return false;
    if (filters.assignedToMe &&
        !row.followUps.some(task => task.assigneeId === reviewerId && task.status !== "COMPLETED") &&
        !row.escalations.some(item => item.assigneeId === reviewerId)) return false;
    switch (filters.view) {
      case "EXCEPTIONS": return row.exceptions.length > 0;
      case "READY": return row.status === "READY_FOR_CLOSEOUT";
      case "RECONCILED": return row.status === "RECONCILED";
      case "ALL": return true;
    }
  });
  const countByStatus: Record<string, number> = {};
  const countByException: Record<string, number> = {};
  const countByAging: Record<AgingBucket, number> = {
    DAYS_0_7: 0, DAYS_8_30: 0, DAYS_31_60: 0, DAYS_61_PLUS: 0,
  };
  const currencyTotals = new Map<string, { disputed: bigint; reconciled: bigint }>();
  let reconciledCount = 0;
  let overdueCount = 0;
  let openEscalations = 0;
  let urgentEscalations = 0;
  let overdueEscalations = 0;

  for (const row of rows) {
    countByStatus[row.status] = (countByStatus[row.status] ?? 0) + 1;
    if (row.exceptionAge) countByAging[row.exceptionAge.bucket]++;
    for (const exception of row.exceptions) countByException[exception] = (countByException[exception] ?? 0) + 1;
    for (const task of row.followUps) if (task.status === "OVERDUE") overdueCount++;
    for (const escalation of row.escalations) {
      openEscalations++;
      if (escalation.priority === "URGENT") urgentEscalations++;
      if (escalation.overdue) overdueEscalations++;
    }
    if (row.status === "RECONCILED") reconciledCount++;
    const amounts = currencyTotals.get(row.currency) ?? { disputed: 0n, reconciled: 0n };
    amounts.disputed += BigInt(row.disputedCents);
    amounts.reconciled += BigInt(row.reconciledCents ?? 0);
    currencyTotals.set(row.currency, amounts);
  }

  return {
    rows,
    totals: {
      disputes: rows.length, reconciled: reconciledCount, overdueFollowUps: overdueCount,
      openEscalations, urgentEscalations, overdueEscalations,
      byStatus: countByStatus, byException: countByException, byExceptionAge: countByAging,
      byCurrency: [...currencyTotals].sort(([left], [right]) => left.localeCompare(right)).map(([currency, amounts]) => ({
        currency, disputedCents: amounts.disputed.toString(), reconciledCents: amounts.reconciled.toString(),
      })),
    },
  };
}

export function overdueEscalationReport(snapshot: { asOf: string; rows: readonly ReportRow[] }, assigneeId?: string) {
  const rows = snapshot.rows.flatMap(row => row.escalations
    .filter(item => item.overdue && (!assigneeId || item.assigneeId === assigneeId))
    .map(item => ({
      invoiceId: row.invoiceId, disputeId: row.disputeId, escalationId: item.id,
      reason: item.reason, priority: item.priority, status: item.status, assigneeId: item.assigneeId,
      dueDate: item.dueDate, daysOverdue: elapsedUtcDays(item.dueDate, snapshot.asOf), reminder: item.reminder,
      linkedFollowUps: row.followUps.filter(task => task.escalationId === item.id)
        .map(task => ({ id: task.id, assigneeId: task.assigneeId, dueDate: task.dueDate, status: task.status })),
    }))).sort((a, b) => Number(b.priority === "URGENT") - Number(a.priority === "URGENT") ||
      b.daysOverdue - a.daysOverdue || a.invoiceId.localeCompare(b.invoiceId) || a.escalationId.localeCompare(b.escalationId));

  return {
    asOf: snapshot.asOf,
    rows,
    totals: {
      overdue: rows.length,
      urgent: rows.filter(row => row.priority === "URGENT").length,
      awaitingEscalationAcknowledgment: rows.filter(row => row.status === "OPEN").length,
      noReminder: rows.filter(row => !row.reminder).length,
      unreadReminder: rows.filter(row => row.reminder && !row.reminder.acknowledgedAt).length,
    },
  };
}

export const exportKind = z.enum(["DISPUTES", "FOLLOW_UPS", "OVERDUE_ESCALATIONS"]);

export function renderReconciliationExport(kind: z.infer<typeof exportKind>, snapshot: {
  asOf: string;
  rows: readonly (ReportRow & {
    outcome: string; postedChangeCents: number | null; submissionDisposition: string; nextFollowUpDueDate: string | null;
  })[];
}, assigneeId?: string) {
  if (kind === "DISPUTES") {
    const rows = snapshot.rows.map(row => [
      snapshot.asOf, row.invoiceId, row.disputeId, row.outcome, row.status, row.exceptions.join("|"),
      row.currency, row.disputedCents, row.postedChangeCents, row.reconciledCents, row.submissionDisposition,
      row.exceptionAge?.since, row.exceptionAge?.days, row.exceptionAge?.bucket, row.nextFollowUpDueDate, row.escalations.length,
    ]);
    return {
      rowCount: rows.length,
      csv: financialCsv([[
        "As of UTC", "Invoice ID", "Dispute ID", "Outcome", "Reconciliation status", "Exceptions",
        "Currency", "Disputed cents", "Posted change cents", "Reconciled cents", "Submission",
        "Exception since UTC", "Exception age days", "Exception age bucket", "Next follow-up due UTC", "Open escalations",
      ], ...rows]),
    };
  }

  if (kind === "OVERDUE_ESCALATIONS") {
    const overdue = overdueEscalationReport(snapshot, assigneeId);
    const rows = overdue.rows.map(row => [
      snapshot.asOf, row.invoiceId, row.disputeId, row.escalationId, row.reason, row.priority, row.status,
      row.assigneeId, row.dueDate, row.daysOverdue, row.reminder?.createdAt,
      row.reminder?.stage, row.reminder?.acknowledgedAt, row.reminder?.count ?? 0, row.linkedFollowUps.length,
    ]);
    return {
      rowCount: rows.length,
      csv: financialCsv([[
        "As of UTC", "Invoice ID", "Dispute ID", "Escalation ID", "Reason", "Priority", "Escalation status",
        "Assigned reviewer", "Due date UTC", "Days overdue", "Latest reminder UTC",
        "Latest reminder stage", "Reminder acknowledged UTC", "Reminder count", "Open linked follow-ups",
      ], ...rows]),
    };
  }

  const rows = snapshot.rows.flatMap(row => row.followUps
    .filter(task => !assigneeId || task.assigneeId === assigneeId)
    .map(task => [
      snapshot.asOf, row.invoiceId, row.disputeId, task.id, task.assigneeId,
      task.dueDate, task.status, task.daysOverdue,
    ]));
  return {
    rowCount: rows.length,
    csv: financialCsv([["As of UTC", "Invoice ID", "Dispute ID", "Follow-up ID", "Assigned reviewer", "Due date UTC", "Status", "Days overdue"], ...rows]),
  };
}
