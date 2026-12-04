import { describe, expect, it } from "vitest";
import { matchesReviewSearch } from "./review-queue-search";

const review = {
  documentNumber: "FRM-002",
  title: "Equipment Maintenance Log — Demo",
  revisionLabel: "0.2",
};

describe("matchesReviewSearch", () => {
  it("shows all rows for a blank query", () => {
    expect(matchesReviewSearch(review, "  ")).toBe(true);
  });
  it("matches document title, code, and exact displayed revision case-insensitively", () => {
    expect(matchesReviewSearch(review, "maintenance")).toBe(true);
    expect(matchesReviewSearch(review, " frm-002 ")).toBe(true);
    expect(matchesReviewSearch(review, "V0.2")).toBe(true);
  });
  it("excludes unrelated rows", () => {
    expect(matchesReviewSearch(review, "TEST-001")).toBe(false);
  });
});
