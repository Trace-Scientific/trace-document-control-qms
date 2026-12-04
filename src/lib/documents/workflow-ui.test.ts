import { describe, expect, it } from "vitest";
import { reviewStageSelectionsAreValid, reviewerOptionIsAvailable, approverOptionIsAvailable } from "./workflow-ui";

describe("workflow stage builder", () => {
  it("accepts unique reviewers with custom stage deadlines", () => {
    expect(
      reviewStageSelectionsAreValid(
        [
          { reviewerUserId: "reviewer-1", dueAt: "2026-09-01" },
          { reviewerUserId: "reviewer-2", dueAt: "2026-09-05" },
        ],
        false,
      ),
    ).toBe(true);
  });
  it("rejects duplicate reviewers and missing custom deadlines", () => {
    expect(
      reviewStageSelectionsAreValid(
        [
          { reviewerUserId: "reviewer-1", dueAt: "2026-09-01" },
          { reviewerUserId: "reviewer-1", dueAt: "" },
        ],
        false,
      ),
    ).toBe(false);
  });
  it("allows templates to supply deadlines", () => {
    expect(
      reviewStageSelectionsAreValid(
        [{ reviewerUserId: "reviewer-1", dueAt: "" }],
        true,
      ),
    ).toBe(true);
  });
});


describe("routing option availability", () => {
  const stages = [{ reviewerUserId: "a", dueAt: "" }, { reviewerUserId: "b", dueAt: "" }];
  it("blocks other reviewers and final approver but preserves current selection", () => {
    expect(reviewerOptionIsAvailable(stages, 0, "b", "c")).toBe(false);
    expect(reviewerOptionIsAvailable(stages, 0, "c", "c")).toBe(false);
    expect(reviewerOptionIsAvailable(stages, 0, "a", "a")).toBe(true);
    expect(reviewerOptionIsAvailable(stages, 0, "d", "c")).toBe(true);
  });
  it("blocks reviewers as approvers while preserving existing selections for correction", () => {
    expect(approverOptionIsAvailable(stages, "a", "c")).toBe(false);
    expect(approverOptionIsAvailable(stages, "a", "a")).toBe(true);
    expect(approverOptionIsAvailable(stages, "c", "")).toBe(true);
  });
});
