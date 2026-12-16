import { describe, expect, it } from "vitest";
import { ptEventTransitions, type PtEventRecord } from "./proficiency-testing-workspace";

const scored: PtEventRecord = {
  status: "SCORED",
  submission: null,
  score: { outcome: "UNSATISFACTORY", scoreSummary: "Provider score", scoredAt: "2026-12-08" },
  followUps: [],
  actions: [],
};

describe("PT event transition options", () => {
  it("only offers transitions allowed at the current event status", () => {
    expect(ptEventTransitions("SCHEDULED", scored)).toEqual(["OPEN", "CANCELLED"]);
    expect(ptEventTransitions("OPEN", scored)).toEqual(["CANCELLED"]);
    expect(ptEventTransitions("SUBMITTED", scored)).toEqual([]);
    expect(ptEventTransitions("CANCELLED", scored)).toEqual([]);
    expect(ptEventTransitions("CLOSED", scored)).toEqual([]);
  });

  it("requires a score and corrective follow-up before closing an unsatisfactory event", () => {
    expect(ptEventTransitions("SCORED", { ...scored, score: null })).toEqual([]);
    expect(ptEventTransitions("SCORED", scored)).toEqual([]);
    expect(ptEventTransitions("SCORED", {
      ...scored, followUps: [{ id: "follow-up", description: "Documented and reviewed", recordedAt: "2026-12-08" }],
    })).toEqual(["CLOSED"]);
    expect(ptEventTransitions("SCORED", {
      ...scored, score: { outcome: "SATISFACTORY", scoreSummary: "Provider score", scoredAt: "2026-12-08" },
    })).toEqual(["CLOSED"]);
  });
});
