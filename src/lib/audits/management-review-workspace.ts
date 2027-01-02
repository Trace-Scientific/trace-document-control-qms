import { z } from "zod";
import type { QualitySourceFollowUp } from "../quality/source-follow-up";

const assignmentTarget = z.object({ managementReviewId: z.uuid(), managementReviewActionId: z.uuid() });

export function reviewFollowUpNotificationUrl(topicKey: string | null | undefined, payload: unknown) {
  if (topicKey !== "management_review.action.created") return null;
  const target = assignmentTarget.safeParse(payload);
  if (!target.success) return null;
  const query = new URLSearchParams({
    managementReview: target.data.managementReviewId,
    managementReviewAction: target.data.managementReviewActionId,
  });
  return `/?${query}#operational-workspaces`;
}

export const reviewInputTypes = [
  "AUDIT_SUMMARY", "QUALITY_METRICS", "CAPA_STATUS", "RISK_TRENDS",
  "RESOURCE_NEEDS", "CUSTOMER_FEEDBACK", "OTHER",
] as const;
export type ReviewInputType = typeof reviewInputTypes[number];
export const reviewSnapshotSources = ["PT", "TRAINING", "EQUIPMENT", "DOCUMENTS", "AUDITS", "RISK", "QUALITY_CAPA", "INVENTORY_QUALITY", "COMPETENCY_COVERAGE", "QA_SCHEDULE", "VALIDATION", "SUPPLIERS", "ACCREDITATION"] as const;
export type ReviewSnapshotSource = typeof reviewSnapshotSources[number];
export const reviewSnapshotLabels: Record<ReviewSnapshotSource, string> = {
  PT: "Proficiency testing", TRAINING: "Training assignments", EQUIPMENT: "Equipment",
  DOCUMENTS: "Document control", AUDITS: "Audits and findings", RISK:"Risk register", QUALITY_CAPA:"Quality events and CAPA", INVENTORY_QUALITY:"Inventory quality and recall readiness", COMPETENCY_COVERAGE:"Required competency coverage", QA_SCHEDULE:"QA schedule coverage", VALIDATION:"Laboratory validation", SUPPLIERS:"Supplier qualification reviews", ACCREDITATION:"Accreditation evidence follow-up",
};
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

export type AssignedReviewAction = {
  id: string;
  reviewId: string;
  reviewNumber: string;
  description: string;
  status: "OPEN" | "IN_PROGRESS";
  dueAt: string | null;
  overdue: boolean;
};

type HistoryEntry<T> = { id: string; toStatus: T; reason: string; recordedAt: string };

export type ReviewDetail = ReviewSummary & {
  startedAt: string | null;
  completedAt: string | null;
  hasInputs: boolean;
  canLinkQualityFollowUp?:boolean;
  inputs: {
    id: string;
    inputType: ReviewInputType;
    summary: string;
    recordedAt: string;
    qaPlanId: string | null;
    snapshotSource: ReviewSnapshotSource | null;
    evidence: { name: string; available: boolean } | null;
  }[];
  decisions: { id: string; decision: string; rationale: string; recordedAt: string }[];
  actions: {
    id: string;
    description: string;
    status: ReviewActionStatus;
    ownerName: string;
    ownerUserId: string;
    assignmentVersion: number;
    qualityFollowUp?:QualitySourceFollowUp|null;
    assignmentHistory: { id: string; version: number; previousOwnerName: string; nextOwnerName: string;
      previousDueAt: string | null; nextDueAt: string | null; reason: string; createdAt: string }[];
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

export function groupReviewActions(actions: readonly ReviewDetail["actions"][number][]) {
  const openActions: ReviewDetail["actions"] = [];
  const closedActions: ReviewDetail["actions"] = [];
  for (const action of actions) {
    if (action.status === "OPEN" || action.status === "IN_PROGRESS") openActions.push(action);
    else closedActions.push(action);
  }
  openActions.sort((left, right) => Number(right.overdue) - Number(left.overdue));
  return { openActions, closedActions };
}
