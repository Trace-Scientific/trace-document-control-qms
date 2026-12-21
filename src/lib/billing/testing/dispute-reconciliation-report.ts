import { z } from "zod";

export const reconciliationFilters = z.object({
  view: z.enum(["ALL", "EXCEPTIONS", "READY", "RECONCILED"]).default("ALL"),
  assignedToMe: z.boolean().default(false),
}).strict();

type ReportRow = {
  invoiceId: string;
  disputeId: string;
  currency: string;
  disputedCents: number;
  reconciledCents: number | null;
  status: string;
  exceptions: readonly string[];
  followUps: readonly { assigneeId?: string; dueDate: string; status: string }[];
};

export function summarizeReconciliation<T extends ReportRow>(
  entries: readonly T[],
  filters: z.infer<typeof reconciliationFilters>,
  reviewerId: string,
) {
  const rows = entries.filter(row => {
    if (filters.assignedToMe && !row.followUps.some(task => task.assigneeId === reviewerId && task.status !== "COMPLETED")) {
      return false;
    }
    switch (filters.view) {
      case "EXCEPTIONS": return row.exceptions.length > 0;
      case "READY": return row.status === "READY_FOR_CLOSEOUT";
      case "RECONCILED": return row.status === "RECONCILED";
      case "ALL": return true;
    }
  });
  const countByStatus: Record<string, number> = {};
  const countByException: Record<string, number> = {};
  const currencyTotals = new Map<string, { disputed: bigint; reconciled: bigint }>();
  let reconciledCount = 0;
  let overdueCount = 0;

  for (const row of rows) {
    countByStatus[row.status] = (countByStatus[row.status] ?? 0) + 1;
    for (const exception of row.exceptions) countByException[exception] = (countByException[exception] ?? 0) + 1;
    for (const task of row.followUps) if (task.status === "OVERDUE") overdueCount++;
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
      byStatus: countByStatus, byException: countByException,
      byCurrency: [...currencyTotals].sort(([left], [right]) => left.localeCompare(right)).map(([currency, amounts]) => ({
        currency, disputedCents: amounts.disputed.toString(), reconciledCents: amounts.reconciled.toString(),
      })),
    },
  };
}
