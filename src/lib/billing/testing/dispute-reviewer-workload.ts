import { z } from "zod";

export const workloadFilters = z.object({
  scope: z.enum(["TEAM", "MINE"]).default("TEAM"),
  kind: z.enum(["ALL", "ESCALATION", "FOLLOW_UP", "ROLLBACK_FOLLOW_UP", "ROLLBACK_REFERRAL"]).default("ALL"),
  overdueOnly: z.boolean().default(false),
  assigneeId: z.string().min(1).max(100).nullable().optional(),
  dueFrom: z.iso.date().optional(),
  dueThrough: z.iso.date().optional(),
  withoutDeadline: z.boolean().optional(),
}).strict().refine(filter => !filter.dueFrom || !filter.dueThrough || filter.dueFrom <= filter.dueThrough);

type WorkItem = {
  assigneeId?: string;
  id: string;
  invoiceId: string;
  disputeId: string;
  kind: "ESCALATION" | "FOLLOW_UP" | "ROLLBACK_FOLLOW_UP" | "ROLLBACK_REFERRAL";
  dueDate: string | null;
  overdue: boolean;
  urgent: boolean;
  awaitingAcknowledgment: boolean;
  escalationId?: string;
  reassignmentId?: string;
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

export type RollbackWorkloadTask = {
  kind: "ROLLBACK_FOLLOW_UP" | "ROLLBACK_REFERRAL";
  id: string;
  assigneeId?: string;
  dueDate: string | null;
  reassignmentId: string;
  conflict: { invoiceId: string; disputeId: string };
};

export function reviewerWorkload(
  rows: readonly WorkloadRow[], asOf: string, reviewerId: string,
  filters: z.infer<typeof workloadFilters>, rollbackTasks: readonly RollbackWorkloadTask[] = [],
) {
  const groups = new Map<string | undefined, WorkItem[]>();
  const today = asOf.slice(0, 10);
  const items: WorkItem[] = rows.flatMap(row => [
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
  ]);
  for (const task of rollbackTasks) {
    items.push({
      kind: task.kind, id: task.id, invoiceId: task.conflict.invoiceId, disputeId: task.conflict.disputeId,
      assigneeId: task.assigneeId, dueDate: task.dueDate, reassignmentId: task.reassignmentId,
      overdue: task.dueDate !== null && task.dueDate < today, urgent: false, awaitingAcknowledgment: false,
    });
  }
  for (const item of items) {
    if (filters.scope === "MINE" && item.assigneeId !== reviewerId) continue;
    if (filters.kind !== "ALL" && filters.kind !== item.kind) continue;
    if (filters.overdueOnly && !item.overdue) continue;
    if (filters.assigneeId !== undefined && (item.assigneeId ?? null) !== filters.assigneeId) continue;
    if (filters.withoutDeadline && item.dueDate !== null) continue;
    if (filters.dueFrom && (item.dueDate === null || item.dueDate < filters.dueFrom)) continue;
    if (filters.dueThrough && (item.dueDate === null || item.dueDate > filters.dueThrough)) continue;
    const assigned = groups.get(item.assigneeId) ?? [];
    assigned.push(item);
    groups.set(item.assigneeId, assigned);
  }

  return {
    asOf,
    reviewers: [...groups].sort(([a], [b]) => (a ?? "").localeCompare(b ?? "")).map(([assigneeId, items]) => ({
      reviewerId: assigneeId ?? null,
      totals: {
        openEscalations: items.filter(item => item.kind === "ESCALATION").length,
        openFollowUps: items.filter(item => item.kind === "FOLLOW_UP").length,
        openRollbackFollowUps: items.filter(item => item.kind === "ROLLBACK_FOLLOW_UP").length,
        pendingRollbackReferrals: items.filter(item => item.kind === "ROLLBACK_REFERRAL").length,
        overdue: items.filter(item => item.overdue).length,
        dueToday: items.filter(item => item.dueDate === today).length,
        urgentEscalations: items.filter(item => item.urgent).length,
        awaitingAcknowledgment: items.filter(item => item.awaitingAcknowledgment).length,
        linkedFollowUps: items.filter(item => item.escalationId !== undefined).length,
      },
      items: items.sort((a, b) => Number(b.urgent) - Number(a.urgent) ||
        Number(a.dueDate === null) - Number(b.dueDate === null) ||
        (a.dueDate ?? "").localeCompare(b.dueDate ?? "") || a.id.localeCompare(b.id)),
    })),
  };
}

export const balancingFilters = z.object({
  fromReviewerId: z.string().min(1).max(100).nullable().optional(),
  kind: z.enum(["ALL", "ESCALATION", "FOLLOW_UP"]).default("ALL"),
}).strict();

export const reassignmentConfirmation = z.object({
  proposalId: z.string().uuid(),
  idempotencyKey: z.string().uuid(),
  note: z.string().trim().min(1).max(300),
}).strict();

type MovableWorkItem = WorkItem & { kind: "ESCALATION" | "FOLLOW_UP"; dueDate: string };

type WorkloadGroups = { reviewers: readonly { reviewerId: string | null; items: readonly WorkItem[] }[] };

export function suggestReassignment(
  workload: WorkloadGroups,
  eligibleReviewerIds: readonly string[],
  filters: z.infer<typeof balancingFilters>,
  alreadyMoved: ReadonlySet<string> = new Set(),
) {
  const groupByReviewer = new Map(workload.reviewers.map(group => [group.reviewerId, group.items]));
  const loads = eligibleReviewerIds.map(reviewerId => ({
    reviewerId, open: groupByReviewer.get(reviewerId)?.length ?? 0,
  })).sort((a, b) => a.open - b.open || a.reviewerId.localeCompare(b.reviewerId));
  const sources = workload.reviewers.filter(group =>
    filters.fromReviewerId === undefined || group.reviewerId === filters.fromReviewerId,
  ).sort((a, b) => Number(a.reviewerId !== null) - Number(b.reviewerId !== null) ||
    b.items.length - a.items.length || (a.reviewerId ?? "").localeCompare(b.reviewerId ?? ""));

  for (const source of sources) {
    const item = source.items.filter((candidate): candidate is MovableWorkItem =>
      (candidate.kind === "ESCALATION" || candidate.kind === "FOLLOW_UP") && candidate.dueDate !== null &&
      !alreadyMoved.has(candidate.id) && (filters.kind === "ALL" || candidate.kind === filters.kind))
      .sort((a, b) => Number(b.urgent) - Number(a.urgent) || Number(b.overdue) - Number(a.overdue) ||
        a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id))[0];
    const destination = loads.find(candidate => candidate.reviewerId !== source.reviewerId);
    if (!item || !destination) continue;
    if (source.reviewerId !== null && source.items.length - destination.open < 2) continue;

    return {
      item, fromReviewerId: source.reviewerId, toReviewerId: destination.reviewerId,
      sourceOpenBefore: source.items.length, sourceOpenAfter: source.items.length - 1,
      destinationOpenBefore: destination.open, destinationOpenAfter: destination.open + 1,
    };
  }
  return null;
}

export const bulkBalancingFilters = balancingFilters.extend({
  maxMoves: z.number().int().min(1).max(20).default(10),
});

export function suggestBulkReassignment(
  workload: WorkloadGroups,
  eligibleReviewerIds: readonly string[],
  filters: z.infer<typeof bulkBalancingFilters>,
) {
  const projected = new Map(workload.reviewers.map(group => [group.reviewerId, [...group.items]]));
  for (const id of eligibleReviewerIds) if (!projected.has(id)) projected.set(id, []);
  const before = new Map([...projected].map(([id, items]) => [id, items.length]));
  const moved = new Set<string>();
  const moves: NonNullable<ReturnType<typeof suggestReassignment>>[] = [];
  for (let index = 0; index < filters.maxMoves; index++) {
    const reviewers = [...projected].map(([reviewerId, items]) => ({ reviewerId, items }));
    const move = suggestReassignment({ reviewers }, eligibleReviewerIds, filters, moved);
    if (!move) break;
    moves.push(move);
    moved.add(move.item.id);
    projected.set(move.fromReviewerId, (projected.get(move.fromReviewerId) ?? []).filter(item => item.id !== move.item.id));
    projected.get(move.toReviewerId)?.push({ ...move.item, assigneeId: move.toReviewerId });
  }
  return {
    moves,
    workloads: [...projected].map(([reviewerId, items]) => ({
      reviewerId, openBefore: before.get(reviewerId) ?? 0, openAfter: items.length,
    })).sort((a, b) => (a.reviewerId ?? "").localeCompare(b.reviewerId ?? "")),
  };
}
