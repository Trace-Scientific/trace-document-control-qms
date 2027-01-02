import { describe,expect,it } from "vitest";
import { closeoutFollowupAreas,selectAccountingSandbox } from "./accounting-workspace-navigation";

describe("accounting workspace navigation",()=>{
  it("deduplicates direct closeout follow-up destinations",()=>{
    expect(closeoutFollowupAreas([
      {code:"CUSTOMER_MAPPING_MISSING"}, {code:"LOCAL_ACCOUNTING_MAPPING_FLAGS"},
      {code:"LOCAL_RECONCILIATION_FOLLOWUP_OUTSTANDING"}, {code:"CUSTOMER_OR_INVOICE_EXPORT_UNSETTLED"},
      {code:"STATEMENT_REVIEW_FOLLOWUP_OUTSTANDING"}, {code:"ACCOUNTING_CASE_FOLLOWUP_OUTSTANDING"},
      {code:"LATEST_STATEMENT_EXCEPTIONS"}, {code:"COMPLETE_STATEMENT_REQUIRED"},
      {code:"LATEST_STATEMENT_NOT_COMPLETE"}, {code:"STATEMENT_PREDATES_PERIOD_END"},
      {code:"STATEMENT_FRESHNESS_UNAVAILABLE"}, {code:"STATEMENT_MAPPING_EVIDENCE_STALE"},
    ])).toEqual(["reconciliation","exceptions","statements"]);
  });
  it("does not invent a destination for an unknown blocker or a directly linked invoice variance",()=>{
    expect(closeoutFollowupAreas([{code:"LOCAL_LEDGER_VARIANCE"},{code:"UNKNOWN"}])).toEqual([]);
    expect(closeoutFollowupAreas([])).toEqual([]);
  });
  it("preserves an existing sandbox and only chooses a sole registered sandbox automatically",()=>{
    expect(selectAccountingSandbox("b",[{id:"a"},{id:"b"}])).toBe("b");
    expect(selectAccountingSandbox("",[{id:"a"},{id:"b"}])).toBe("");
    expect(selectAccountingSandbox("old",[{id:"a"},{id:"b"}])).toBe("");
    expect(selectAccountingSandbox("",[{id:"a"}])).toBe("a");
    expect(selectAccountingSandbox("old",[])).toBe("");
  });
});
