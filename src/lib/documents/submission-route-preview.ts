import type { ReviewStageSelection } from "./workflow-ui";

type Person = { id: string; name: string };

export function buildRoutePreview(stages: ReviewStageSelection[], reviewers: Person[], approverId: string, approvers: Person[], confirmDirectApproval: boolean) {
  const populated = stages.filter(stage => stage.reviewerUserId.trim() || stage.dueAt.trim());
  const reviews = populated.map(stage => ({
    name: reviewers.find(person => person.id === stage.reviewerUserId)?.name ?? "",
    dueAt: stage.dueAt,
  }));
  const approver = approvers.find(person => person.id === approverId)?.name ?? "";
  const ids = populated.map(stage => stage.reviewerUserId);
  const ready = Boolean(approver) && reviews.every(stage => Boolean(stage.name && stage.dueAt)) &&
    new Set(ids).size === ids.length && !ids.includes(approverId) &&
    (reviews.length > 0 || confirmDirectApproval);
  return { reviews, approver, ready, next: ready ? (reviews.length ? reviews[0].name : approver) : null };
}
