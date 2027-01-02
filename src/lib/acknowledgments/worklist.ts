import type { AcknowledgmentDueState } from "./service";

const DAY_MS = 24 * 60 * 60 * 1000;

export function acknowledgmentDueState(dueAt: Date | null, now: Date): {
  dueState: AcknowledgmentDueState; daysUntilDue: number | null;
} {
  if (!dueAt) return { dueState: "UPCOMING", daysUntilDue: null };
  const delta = dueAt.getTime() - now.getTime();
  const daysUntilDue = Math.ceil(delta / DAY_MS);
  if (delta < 0) return { dueState: "OVERDUE", daysUntilDue };
  if (delta <= DAY_MS) return { dueState: "DUE", daysUntilDue };
  return { dueState: "UPCOMING", daysUntilDue };
}

type AssignmentRow = {
  assignmentId: string; documentNumber: string; title: string; revisionLabel: string;
  dueAt: string | null; assignedAt: string; dueState: AcknowledgmentDueState;
};

export function selectAcknowledgments<T extends AssignmentRow>(
  assignments: readonly T[], query: string, filter: "ALL" | AcknowledgmentDueState,
): T[] {
  const search = query.trim().toLowerCase();
  const priority: Record<AcknowledgmentDueState, number> = { OVERDUE: 0, DUE: 1, UPCOMING: 2 };
  const date = (value: string | null) => value ? Date.parse(value) : Number.MAX_SAFE_INTEGER;
  return assignments.filter(item => (filter === "ALL" || item.dueState === filter) &&
    `${item.documentNumber} ${item.title} v${item.revisionLabel}`.toLowerCase().includes(search))
    .sort((a, b) => priority[a.dueState] - priority[b.dueState] || date(a.dueAt) - date(b.dueAt) ||
      Date.parse(a.assignedAt) - Date.parse(b.assignedAt) || a.assignmentId.localeCompare(b.assignmentId));
}
