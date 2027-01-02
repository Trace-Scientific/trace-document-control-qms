export interface SearchableReview {
  documentNumber: string;
  title: string;
  revisionLabel: string;
}

export function matchesReviewSearch(review: SearchableReview, search: string): boolean {
  const query = search.trim().toLocaleLowerCase();
  if (!query) return true;
  return [review.documentNumber, review.title, review.revisionLabel, `v${review.revisionLabel}`]
    .some((value) => value.toLocaleLowerCase().includes(query));
}

type PeriodicReviewRow = SearchableReview & {
  id: string;
  assignedToUserId?: string | null;
  dueAt: string;
  overdue: boolean;
  reviewState?: "UPCOMING" | "DUE" | "OVERDUE";
};
export type ReviewStatus = NonNullable<PeriodicReviewRow["reviewState"]>;
export type ReviewOwnerFilter = "all" | "attention" | "assigned";

export function reviewStatus(review: PeriodicReviewRow): ReviewStatus {
  return review.overdue ? "OVERDUE" : review.reviewState ?? "UPCOMING";
}
export function selectPeriodicReviews<T extends PeriodicReviewRow>(
  rows: readonly T[],
  { search, status, owner = "all", eligibleReviewerIds }: {
    search: string; status: ReviewStatus | "all"; owner?: ReviewOwnerFilter;
    eligibleReviewerIds?: ReadonlySet<string>;
  },
): T[] {
  const priority: Record<ReviewStatus, number> = { OVERDUE: 0, DUE: 1, UPCOMING: 2 };
  return rows.filter(row => {
    if (status !== "all" && reviewStatus(row) !== status) return false;
    if (owner !== "all") {
      // Never infer current eligibility from an unavailable reviewer directory.
      if (!eligibleReviewerIds) return false;
      const assigned = Boolean(row.assignedToUserId && eligibleReviewerIds.has(row.assignedToUserId));
      if ((owner === "assigned") !== assigned) return false;
    }
    return matchesReviewSearch(row, search);
  }).sort((a, b) => priority[reviewStatus(a)] - priority[reviewStatus(b)] ||
    new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime() || a.id.localeCompare(b.id));
}

/** A supplied deep link returns exactly one authorized source row or nothing. */
export function selectExactPeriodicReview<T extends {id:string}>(rows:readonly T[],taskId:string|null,authorized:boolean):T|undefined {
  return taskId&&authorized?rows.find(row=>row.id===taskId):undefined;
}

export type ApprovalQueueFilter = "all" | "attention" | "assigned";
export type SearchableApproval = SearchableReview & { assigneeUserId: string | null; authoredByUserId: string };
export function approvalNeedsAttention(task: SearchableApproval, approverIds: ReadonlySet<string>): boolean {
  return !task.assigneeUserId || task.assigneeUserId === task.authoredByUserId || !approverIds.has(task.assigneeUserId);
}
export function selectApprovalTasks<T extends SearchableApproval>(
  tasks: readonly T[], approverIds: ReadonlySet<string>, search: string, filter: ApprovalQueueFilter,
): T[] {
  return tasks.filter(task => matchesReviewSearch(task, search) &&
    (filter === "all" || (filter === "attention") === approvalNeedsAttention(task, approverIds)));
}

export function replacementApprovers<T extends { id: string }>(
  approvers: readonly T[], task: SearchableApproval, managerId: string,
): T[] {
  return approvers.filter(approver => approver.id !== task.authoredByUserId &&
    approver.id !== task.assigneeUserId && approver.id !== managerId);
}
