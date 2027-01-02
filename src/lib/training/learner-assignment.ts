export type LearnerAssignment = {
  id: string;
  courseCode: string;
  courseTitle: string;
  assignedAt: string;
  dueAt: string | null;
  status: string;
  publishedVersion?: number | null;
  hasPassingAssessment?: boolean;
};

export function learnerAssignmentState(assignment: LearnerAssignment) {
  if (assignment.status !== "ASSIGNED") return { state: assignment.status === "COMPLETED" ? "Completed" : "Cancelled", action: null };
  if (assignment.publishedVersion) {
    return assignment.hasPassingAssessment
      ? { state: "Passed · awaiting manager verification", action: "Review lessons" }
      : { state: "Action needed", action: "Start course" };
  }
  if (assignment.courseCode === "DEMO-HIPAA" || assignment.courseCode === "DEMO-BBP") {
    return { state: "Practice available", action: "Open practice" };
  }
  return { state: "Assigned", action: null };
}

export function prioritizeLearnerAssignments(assignments: readonly LearnerAssignment[]) {
  const active = assignments.filter(assignment => assignment.status === "ASSIGNED");
  const priority = (assignment: LearnerAssignment) => {
    const { action } = learnerAssignmentState(assignment);
    return action === "Start course" || action === "Open practice" ? 0 : 1;
  };
  return active.sort((left, right) => priority(left) - priority(right) ||
    (left.dueAt ?? "9999").localeCompare(right.dueAt ?? "9999"));
}

export type LearnerAssignmentFilter = "ALL" | "READY" | "OVERDUE" | "AWAITING_VERIFICATION";

export function isLearnerAssignmentOverdue(assignment: LearnerAssignment, today: string) {
  return assignment.status === "ASSIGNED" && Boolean(assignment.dueAt && assignment.dueAt.slice(0, 10) < today);
}

export function matchesLearnerAssignmentFilter(
  assignment: LearnerAssignment, filter: LearnerAssignmentFilter, today: string,
) {
  if (assignment.status !== "ASSIGNED") return false;
  const { action } = learnerAssignmentState(assignment);
  switch (filter) {
    case "READY": return action === "Start course" || action === "Open practice";
    case "OVERDUE": return isLearnerAssignmentOverdue(assignment, today);
    case "AWAITING_VERIFICATION": return action === "Review lessons";
    case "ALL": return true;
  }
}

/** The next learner-actionable assignment, never managerial verification or offline work. */
export function nextLearnerAssignment(assignments: readonly LearnerAssignment[]) {
  return prioritizeLearnerAssignments(assignments).find(assignment => {
    const { action } = learnerAssignmentState(assignment);
    return action === "Start course" || action === "Open practice";
  }) ?? null;
}
