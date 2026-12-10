import { describe, expect, it } from "vitest";
import { groupReviewActions, type ReviewDetail } from "./management-review-workspace";

describe("management review follow-up worklist", () => {
  it("puts overdue open actions first and retains the order of archived records", () => {
    const statuses = [
      { id: "open", status: "OPEN", overdue: false },
      { id: "completed", status: "COMPLETED", overdue: false },
      { id: "overdue", status: "IN_PROGRESS", overdue: true },
      { id: "cancelled", status: "CANCELLED", overdue: false },
      { id: "in-progress", status: "IN_PROGRESS", overdue: false },
    ] as const;
    const actions: ReviewDetail["actions"] = statuses.map(action => ({
      description: "Synthetic action", ownerName: "Synthetic owner", dueAt: null, history: [], ...action,
    }));
    const { openActions, closedActions } = groupReviewActions(actions);
    expect(openActions.map(action => action.id)).toEqual(["overdue", "open", "in-progress"]);
    expect(closedActions.map(action => action.id)).toEqual(["completed", "cancelled"]);
    expect(actions[0].id).toBe("open");
  });
});
