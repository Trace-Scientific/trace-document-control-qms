import { describe, expect, it } from "vitest";
import { learnerAssignmentState, prioritizeLearnerAssignments, type LearnerAssignment } from "./learner-assignment";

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
      state: "Passed · awaiting completion", action: "Review lessons",
    });
    expect(learnerAssignmentState({ ...base, status: "COMPLETED", hasPassingAssessment: true })).toEqual({
      state: "Completed", action: null,
    });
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
});
