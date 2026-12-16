import { describe, expect, it } from "vitest";
import { objectiveReviewStatus } from "./objective-reviews";

describe("QA objective review deadlines", () => {
  it("marks overdue only after the due date on an approved plan", () => {
    const due = "2026-02-28";
    expect(objectiveReviewStatus("APPROVED", due, "2026-02-27", false)).toBe("SCHEDULED");
    expect(objectiveReviewStatus("APPROVED", due, due, false)).toBe("DUE");
    expect(objectiveReviewStatus("APPROVED", due, "2026-03-01", false)).toBe("OVERDUE");
    expect(objectiveReviewStatus("APPROVED", due, "2026-03-01", true)).toBe("REVIEWED");
  });

  it("does not assign an active deadline to unapproved or closed work", () => {
    const due = "2026-02-28";
    for (const status of ["DRAFT", "IN_REVIEW", "CANCELLED"]) {
      expect(objectiveReviewStatus(status, due, "2026-03-01", false)).toBe("NOT_OPEN");
    }
    expect(objectiveReviewStatus("CLOSED", due, "2026-03-01", false)).toBe("UNRECORDED");
    expect(objectiveReviewStatus("CLOSED", due, "2026-03-01", true)).toBe("REVIEWED");
  });
});
