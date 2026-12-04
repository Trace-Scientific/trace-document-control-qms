import { describe, expect, it } from "vitest";
import { reviewOutcomeMessage } from "./review-outcome-message";
describe("review outcome messaging", () => {
  it("distinguishes next review from final approval", () => {
    expect(reviewOutcomeMessage("NEXT_REVIEW")).toContain("next technical review");
    expect(reviewOutcomeMessage("AWAITING_APPROVAL")).toContain("Final approval");
  });
  it("reports return to draft and avoids guessing unknown outcomes", () => {
    expect(reviewOutcomeMessage("RETURNED_TO_DRAFT")).toContain("returned to draft");
    expect(reviewOutcomeMessage("unknown")).toContain("Check the revision history");
  });
});
