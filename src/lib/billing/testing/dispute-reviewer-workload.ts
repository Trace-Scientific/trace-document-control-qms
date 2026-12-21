import { z } from "zod";

export const workloadFilters = z.object({
  scope: z.enum(["TEAM", "MINE"]).default("TEAM"),
  kind: z.enum(["ALL", "ESCALATION", "FOLLOW_UP"]).default("ALL"),
  overdueOnly: z.boolean().default(false),
}).strict();

type WorkItem = {
  assigneeId?: string;
  id: string;
  invoiceId: string;
  disputeId: string;
  kind: "ESCALATION" | "FOLLOW_UP";
  dueDate: string;
  overdue: boolean;
  urgent: boolean;
  awaitingAcknowledgment: boolean;
  escalationId?: string;
};

type WorkloadRow = {
  invoiceId: string;
  disputeId: string;
  escalations: readonly {
    id: string; assigneeId: string; dueDate: string; overdue: boolean; priority: "URGENT" | "STANDARD"; status: string;
  }[];
  followUps: readonly {
    id: string; assigneeId?: string; dueDate: string; status: string; escalationId?: string;
  }[];
};

export function reviewerWorkload(rows: readonly WorkloadRow[], asOf: string, reviewerId: string, filters: z.infer<typeof workloadFilters>) {
  const groups = new Map<string | undefined, WorkItem[]>();
  for (const row of rows) {
    const items: WorkItem[] = [
      ...row.escalations.map(item => ({
        invoiceId: row.invoiceId, disputeId: row.disputeId,
        kind: "ESCALATION" as const, id: item.id, assigneeId: item.assigneeId, dueDate: item.dueDate,
        overdue: item.overdue, urgent: item.priority === "URGENT", awaitingAcknowledgment: item.status === "OPEN",
      })),
      ...row.followUps.map(item => ({
        invoiceId: row.invoiceId, disputeId: row.disputeId,
        kind: "FOLLOW_UP" as const, id: item.id, assigneeId: item.assigneeId, dueDate: item.dueDate,
        overdue: item.status === "OVERDUE", urgent: false, awaitingAcknowledgment: false, escalationId: item.escalationId,
      })),
    ];
    for (const item of items) {
      if (filters.scope === "MINE" && item.assigneeId !== reviewerId) continue;
      if (filters.kind !== "ALL" && filters.kind !== item.kind) continue;
      if (filters.overdueOnly && !item.overdue) continue;
      const assigned = groups.get(item.assigneeId) ?? [];
      assigned.push(item);
      groups.set(item.assigneeId, assigned);
    }
  }

  const today = asOf.slice(0, 10);
  return {
    asOf,
    reviewers: [...groups].sort(([a], [b]) => (a ?? "").localeCompare(b ?? "")).map(([assigneeId, items]) => ({
      reviewerId: assigneeId ?? null,
      totals: {
        openEscalations: items.filter(item => item.kind === "ESCALATION").length,
        openFollowUps: items.filter(item => item.kind === "FOLLOW_UP").length,
        overdue: items.filter(item => item.overdue).length,
        dueToday: items.filter(item => item.dueDate === today).length,
        urgentEscalations: items.filter(item => item.urgent).length,
        awaitingAcknowledgment: items.filter(item => item.awaitingAcknowledgment).length,
        linkedFollowUps: items.filter(item => item.escalationId !== undefined).length,
      },
      items: items.sort((a, b) => Number(b.urgent) - Number(a.urgent) ||
        a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id)),
    })),
  };
}
