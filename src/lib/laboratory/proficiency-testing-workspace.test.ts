import { describe, expect, it } from "vitest";
import { ptEventTransitions,ptClosureReady, type PtEventRecord } from "./proficiency-testing-workspace";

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

  it("accepts signed linked CAPA instead of duplicated PT follow-up and blocks pending CAPA",()=>{
    const manual={...scored,followUps:[{id:"note",description:"Legacy note",recordedAt:"2026-12-08"}]};
    expect(ptClosureReady(scored,"SIGNED_CLOSED")).toBe(true);
    expect(ptClosureReady(scored,"AWAITING_CLOSURE")).toBe(false);
    expect(ptClosureReady(manual,"AWAITING_CLOSURE")).toBe(false);
    expect(ptClosureReady(manual,"UNLINKED")).toBe(true);
    expect(ptEventTransitions("SCORED",{...scored,closureReady:true})).toEqual(["CLOSED"]);
    expect(ptEventTransitions("SCORED",{...manual,closureReady:false})).toEqual([]);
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
