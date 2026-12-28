import { describe,expect,it } from "vitest";
import { preferredAccountingCaseAction } from "./accounting-case-workflow";
import type { CaseDetail } from "./quickbooks-exception-cases";
const detail:Parameters<typeof preferredAccountingCaseAction>[0]={
  latest:null,owner:null,actorIdentityId:"owner",actorMembershipId:"membership",asOf:"2026-12-28T00:00:00Z"
};
const latest:NonNullable<CaseDetail["latest"]>={id:"case",sequence:1,sourceDigest:"evidence",action:"ASSIGN",state:"OPEN",ownerIdentityId:"owner",
  ownerMembershipId:"membership",priority:"NORMAL",dueAt:new Date("2026-12-29T00:00:00Z"),reason:"test",actorIdentityId:"owner",actorMembershipId:"membership",
  recordedAt:new Date("2026-12-27T00:00:00Z")};
describe("accounting case workflow defaults",()=>{
  it("opens the appropriate form without assigning or submitting an action",()=>{
    expect(preferredAccountingCaseAction(detail)).toBe("ASSIGN");
    const open={...detail,latest,owner:{name:"Owner",eligible:true}};
    expect(preferredAccountingCaseAction(open)).toBe("FOLLOW_UP");
    expect(preferredAccountingCaseAction({...open,actorMembershipId:"different"})).toBe("REASSIGN");
    expect(preferredAccountingCaseAction({...open,latest:{...latest,state:"ACKNOWLEDGED"}})).toBe("REOPEN");
    expect(preferredAccountingCaseAction({...open,owner:{name:"Owner",eligible:false}},"ESCALATE")).toBe("REASSIGN");
    expect(preferredAccountingCaseAction({...open,latest:{...latest,dueAt:new Date("2026-12-27")}},"ESCALATE")).toBe("ESCALATE");
    expect(preferredAccountingCaseAction(open,"ESCALATE")).toBe("FOLLOW_UP");
  });
});
