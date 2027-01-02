import { describe, expect, it } from "vitest";
import { learnerAssignmentState, matchesLearnerAssignmentFilter, prioritizeLearnerAssignments, nextLearnerAssignment, type LearnerAssignment } from "./learner-assignment";

const base: LearnerAssignment = {
  id: "approved",
  status: "ASSIGNED",
  assignedAt: "2026-12-01",
  dueAt: "2026-12-12",
  courseCode: "SOP",
  courseTitle: "Controlled course",
  publishedVersion: 1,
};

describe("learner assignment status", () => {
  it("distinguishes an actionable course, passing evidence, and official completion", () => {
    expect(learnerAssignmentState(base)).toEqual({ state: "Action needed", action: "Start course" });
    expect(learnerAssignmentState({ ...base, hasPassingAssessment: true })).toEqual({
      state: "Passed · awaiting manager verification", action: "Review lessons",
    });
    expect(learnerAssignmentState({ ...base, status: "COMPLETED", hasPassingAssessment: true })).toEqual({
      state: "Completed", action: null,
    });
  });

  it("distinguishes overdue dates from the action a learner can take", () => {
    const today = "2026-12-12";
    const passed = { ...base, hasPassingAssessment: true, dueAt: "2026-12-10T00:00:00.000Z" };
    expect(matchesLearnerAssignmentFilter(base, "READY", today)).toBe(true);
    expect(matchesLearnerAssignmentFilter(base, "OVERDUE", today)).toBe(false);
    expect(matchesLearnerAssignmentFilter(passed, "OVERDUE", today)).toBe(true);
    expect(matchesLearnerAssignmentFilter(passed, "READY", today)).toBe(false);
    expect(matchesLearnerAssignmentFilter(passed, "AWAITING_VERIFICATION", today)).toBe(true);
    expect(matchesLearnerAssignmentFilter({ ...passed, status: "COMPLETED" }, "AWAITING_VERIFICATION", today)).toBe(false);
    expect(matchesLearnerAssignmentFilter({ ...base, dueAt: null }, "OVERDUE", today)).toBe(false);
  });

  it("prioritizes actionable work by due date and leaves finished assignments in history", () => {
    const practice = { ...base, id: "practice", courseCode: "DEMO-HIPAA", publishedVersion: null, dueAt: "2026-12-10" };
    const awaiting = { ...base, id: "awaiting", hasPassingAssessment: true, dueAt: "2026-12-02" };
    const offline = { ...base, id: "offline", publishedVersion: null, dueAt: null };
    expect(learnerAssignmentState(practice)).toEqual({ state: "Practice available", action: "Open practice" });
    expect(learnerAssignmentState(offline)).toEqual({ state: "Assigned", action: null });
    expect(prioritizeLearnerAssignments([
      offline, awaiting, base, practice, { ...base, id: "old", status: "CANCELLED" },
    ]).map(({ id }) => id)).toEqual(["practice", "approved", "awaiting", "offline"]);
  });
  it("continues the earliest actionable assignment and skips verification, offline and closed work", () => {
    const awaiting = { ...base, id: "awaiting", hasPassingAssessment: true, dueAt: "2026-01-01" };
    const offline = { ...base, id: "offline", publishedVersion: null };
    const practice = { ...base, id: "practice", publishedVersion: null, courseCode: "DEMO-BBP", dueAt: "2026-02-01" };
    const completed = { ...base, status: "COMPLETED" };
    expect(nextLearnerAssignment([awaiting, offline, completed])).toBeNull();
    expect(nextLearnerAssignment([awaiting, offline, base, practice, completed])?.id).toBe("practice");
  });
});
