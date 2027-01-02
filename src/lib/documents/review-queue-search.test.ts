import { describe, expect, it } from "vitest";
import { matchesReviewSearch,selectExactPeriodicReview } from "./review-queue-search";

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

import { approvalNeedsAttention, replacementApprovers, selectApprovalTasks, selectPeriodicReviews } from "./review-queue-search";

describe("review worklist prioritization", () => {
  const tasks = [
    { ...review, id: "upcoming", dueAt: "2026-12-31T00:00:00Z", overdue: false, reviewState: "UPCOMING" as const, assignedToUserId: "active" },
    { ...review, id: "today", dueAt: "2026-12-29T00:00:00Z", overdue: false, reviewState: "DUE" as const, assignedToUserId: null },
    { ...review, id: "later", dueAt: "2026-12-28T00:00:00Z", overdue: true, reviewState: "OVERDUE" as const, assignedToUserId: "revoked" },
    { ...review, id: "earlier", dueAt: "2026-12-27T00:00:00Z", overdue: true, reviewState: "OVERDUE" as const, assignedToUserId: "active" },
  ];
  it("orders the filtered personal queue urgent-first, with stable assignment order", () => {
    expect(selectPeriodicReviews(tasks, { search: "FRM", status: "all" }).map(task => task.id))
      .toEqual(["earlier", "later", "today", "upcoming"]);
    expect(selectPeriodicReviews(tasks, { search: "", status: "DUE" }).map(task => task.id)).toEqual(["today"]);
    expect(tasks[0].id).toBe("upcoming");
  });
  it("distinguishes missing or ineligible owners without assuming eligibility during unavailable directory loads", () => {
    const eligibleReviewerIds = new Set(["active"]);
    expect(selectPeriodicReviews(tasks, { search: "", status: "all", owner: "attention", eligibleReviewerIds }).map(task => task.id)).toEqual(["later", "today"]);
    expect(selectPeriodicReviews(tasks, { search: "", status: "all", owner: "assigned", eligibleReviewerIds }).map(task => task.id)).toEqual(["earlier", "upcoming"]);
    expect(selectPeriodicReviews(tasks, { search: "", status: "all", owner: "attention" })).toEqual([]);
  });
});

describe("final approval assignment filters", () => {
  const task = { ...review, authoredByUserId: "author", assigneeUserId: "existing" };
  const approvers = ["author", "manager", "existing", "alternate"].map(id => ({ id, name: id }));
  const ids = new Set(approvers.map(option => option.id));
  it("only offers a different eligible approver, not the author, manager, or unchanged assignee", () => {
    expect(replacementApprovers(approvers, task, "manager")).toEqual([{ id: "alternate", name: "alternate" }]);
  });
  it("filters missing and revoked assignments while preserving valid assignments and document search", () => {
    const revoked = { ...task, assigneeUserId: "revoked" };
    const unassigned = { ...task, assigneeUserId: null };
    const self = { ...task, assigneeUserId: "author" };
    expect(approvalNeedsAttention(task, ids)).toBe(false);
    expect(selectApprovalTasks([task, revoked, unassigned, self], ids, "FRM", "attention")).toEqual([revoked, unassigned, self]);
    expect(selectApprovalTasks([task, revoked], ids, "v0.2", "assigned")).toEqual([task]);
    expect(selectApprovalTasks([task], ids, "missing", "all")).toEqual([]);
  });
});

describe("exact review navigation",()=>{
  const rows=[{id:"requested"},{id:"unrelated"}];
  it("selects only the requested authorized assignment",()=>{
    expect(selectExactPeriodicReview(rows,"requested",true)).toEqual(rows[0]);
    expect(selectExactPeriodicReview(rows,"unrelated",true)).toEqual(rows[1]);
  });
  it("fails closed for missing or unauthorized targets rather than opening another review",()=>{
    expect(selectExactPeriodicReview(rows,"missing",true)).toBeUndefined();
    expect(selectExactPeriodicReview(rows,"requested",false)).toBeUndefined();
    expect(selectExactPeriodicReview(rows,null,true)).toBeUndefined();
  });
});
