import { describe, expect, it } from "vitest";
import { acknowledgmentDueState, selectAcknowledgments } from "./worklist";

describe("acknowledgment urgency", () => {
  const now = new Date("2027-01-01T12:00:00Z");
  it("preserves exact overdue time and classifies the next 24 hours as due", () => {
    expect(acknowledgmentDueState(new Date("2027-01-01T11:59:59Z"), now).dueState).toBe("OVERDUE");
    expect(acknowledgmentDueState(now, now).dueState).toBe("DUE");
    expect(acknowledgmentDueState(new Date("2027-01-02T12:00:00Z"), now).dueState).toBe("DUE");
    expect(acknowledgmentDueState(new Date("2027-01-02T12:00:01Z"), now).dueState).toBe("UPCOMING");
    expect(acknowledgmentDueState(null, now)).toEqual({ dueState: "UPCOMING", daysUntilDue: null });
  });
  const base = { documentNumber: "SOP-001", title: "Synthetic procedure", revisionLabel: "2.0", assignedAt: "2026-12-15T00:00:00Z" };
  const tasks = [
    { ...base, assignmentId: "scheduled", dueAt: "2027-01-05T12:00:00Z", dueState: "UPCOMING" as const },
    { ...base, assignmentId: "urgent", dueAt: "2027-01-02T12:00:00Z", dueState: "DUE" as const },
    { ...base, assignmentId: "overdue", dueAt: "2026-12-31T12:00:00Z", dueState: "OVERDUE" as const },
    { ...base, assignmentId: "no-date", dueAt: null, dueState: "UPCOMING" as const },
  ];
  it("opens the earliest relevant assignment and honors filters even when one remains", () => {
    expect(selectAcknowledgments(tasks, "v2.0", "ALL").map(t => t.assignmentId)).toEqual(["overdue", "urgent", "scheduled", "no-date"]);
    expect(selectAcknowledgments([tasks[0]], "", "OVERDUE")).toEqual([]);
    expect(selectAcknowledgments([tasks[2]], "wrong", "ALL")).toEqual([]);
    expect(selectAcknowledgments(tasks, "SOP", "DUE")).toEqual([tasks[1]]);
  });
});
