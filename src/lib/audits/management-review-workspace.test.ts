import { describe, expect, it } from "vitest";
import { groupReviewActions, reviewFollowUpNotificationUrl, type ReviewDetail } from "./management-review-workspace";

describe("management review follow-up worklist", () => {
  it("links assignment notifications only when both review and action identifiers are valid", () => {
    const managementReviewId = "10000000-0000-4000-8000-000000000001";
    const managementReviewActionId = "10000000-0000-4000-8000-000000000002";
    const payload = { managementReviewId, managementReviewActionId };
    const topic = "management_review.action.created";
    expect(reviewFollowUpNotificationUrl(topic, payload))
      .toBe(`/?managementReview=${managementReviewId}&managementReviewAction=${managementReviewActionId}#operational-workspaces`);
    expect(reviewFollowUpNotificationUrl("management_review.lifecycle", payload)).toBeNull();
    expect(reviewFollowUpNotificationUrl(topic, { managementReviewId })).toBeNull();
    expect(reviewFollowUpNotificationUrl(topic, { ...payload, managementReviewActionId: "https://example.invalid" })).toBeNull();
  });

  it("puts overdue open actions first and retains the order of archived records", () => {
    const statuses = [
      { id: "open", status: "OPEN", overdue: false },
      { id: "completed", status: "COMPLETED", overdue: false },
      { id: "overdue", status: "IN_PROGRESS", overdue: true },
      { id: "cancelled", status: "CANCELLED", overdue: false },
      { id: "in-progress", status: "IN_PROGRESS", overdue: false },
    ] as const;
    const actions: ReviewDetail["actions"] = statuses.map(action => ({
      description: "Synthetic action", ownerName: "Synthetic owner", ownerUserId: "owner", assignmentVersion: 0, assignmentHistory: [], dueAt: null, history: [], ...action,
    }));
    const { openActions, closedActions } = groupReviewActions(actions);
    expect(openActions.map(action => action.id)).toEqual(["overdue", "open", "in-progress"]);
    expect(closedActions.map(action => action.id)).toEqual(["completed", "cancelled"]);
    expect(actions[0].id).toBe("open");
  });
});
