export interface ReviewStageSelection {
  reviewerUserId: string;
  dueAt: string;
}

export function reviewStageSelectionsAreValid(
  stages: ReviewStageSelection[],
  templateSelected: boolean,
) {
  const reviewers = stages.map((stage) => stage.reviewerUserId);
  return (
    stages.length >= 1 &&
    stages.length <= 10 &&
    reviewers.every(Boolean) &&
    new Set(reviewers).size === reviewers.length &&
    (templateSelected || stages.every((stage) => Boolean(stage.dueAt)))
  );
}

export function reviewerOptionIsAvailable(stages: ReviewStageSelection[], index: number, reviewerId: string, approverId: string) {
  return stages[index]?.reviewerUserId === reviewerId ||
    (reviewerId !== approverId && !stages.some((stage, position) => position !== index && stage.reviewerUserId === reviewerId));
}

export function approverOptionIsAvailable(stages: ReviewStageSelection[], candidateId: string, currentApproverId: string) {
  return candidateId === currentApproverId || !stages.some((stage) => stage.reviewerUserId === candidateId);
}
