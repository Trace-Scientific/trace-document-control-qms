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
      ? { state: "Passed · awaiting completion", action: "Review lessons" }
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
