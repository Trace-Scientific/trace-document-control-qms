export const reviewInputTypes = [
  "AUDIT_SUMMARY", "QUALITY_METRICS", "CAPA_STATUS", "RISK_TRENDS",
  "RESOURCE_NEEDS", "CUSTOMER_FEEDBACK", "OTHER",
] as const;
export type ReviewInputType = typeof reviewInputTypes[number];
export type ReviewStatus = "PLANNED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
export type ReviewActionStatus = "OPEN" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
export type ReviewTransition = "IN_PROGRESS" | "COMPLETED" | "CANCELLED";

export type ReviewSummary = {
  id: string;
  reviewNumber: string;
  title: string;
  status: ReviewStatus;
  scheduledAt: string | null;
};

type HistoryEntry<T> = { id: string; toStatus: T; reason: string; recordedAt: string };

export type ReviewDetail = ReviewSummary & {
  startedAt: string | null;
  completedAt: string | null;
  hasInputs: boolean;
  inputs: {
    id: string;
    inputType: ReviewInputType;
    summary: string;
    recordedAt: string;
    qaPlanId: string | null;
    evidence: { name: string; available: boolean } | null;
  }[];
  decisions: { id: string; decision: string; rationale: string; recordedAt: string }[];
  actions: {
    id: string;
    description: string;
    status: ReviewActionStatus;
    ownerName: string;
    dueAt: string | null;
    overdue: boolean;
    history: HistoryEntry<ReviewActionStatus>[];
  }[];
  history: HistoryEntry<ReviewStatus>[];
};

export function availableReviewTransitions(status: ReviewStatus): readonly ReviewTransition[] {
  if (status === "PLANNED") return ["IN_PROGRESS", "CANCELLED"];
  if (status === "IN_PROGRESS") return ["COMPLETED", "CANCELLED"];
  return [];
}

export function availableReviewActionTransitions(status: ReviewActionStatus): readonly ReviewTransition[] {
  if (status === "OPEN") return ["IN_PROGRESS", "COMPLETED", "CANCELLED"];
  if (status === "IN_PROGRESS") return ["COMPLETED", "CANCELLED"];
  return [];
}
