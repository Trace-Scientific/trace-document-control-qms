import { describe, expect, it } from "vitest";
import { financialExceptionStatus } from "./stripe-sandbox-exception-status";
describe("sandbox exception due-date reporting",()=>{
  const now=new Date("2026-12-22T21:00:00.000Z");
  it("does not carry an earlier assignment into a matched or unassigned revision",()=>{
    expect(financialExceptionStatus("MATCHED",new Date(now.getTime()-1),now)).toBe("NOT_REQUIRED");
    expect(financialExceptionStatus("HELD",null,now)).toBe("UNASSIGNED");
  });
  it("reports overdue at the exact database-clock deadline, without clearing the hold",()=>{
    expect(financialExceptionStatus("HELD",new Date(now.getTime()+1),now)).toBe("ASSIGNED");
    expect(financialExceptionStatus("HELD",now,now)).toBe("OVERDUE");
    expect(financialExceptionStatus("HELD",new Date(now.getTime()-1),now)).toBe("OVERDUE");
  });
});
