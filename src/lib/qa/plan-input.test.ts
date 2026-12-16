import {describe,it,expect} from "vitest";
import {qaPlanInput,qaObjectiveInput} from "./plan-input";
const ownerUserId="123e4567-e89b-42d3-a456-426614174000";
const plan={planNumber:"QA-2027",title:"Annual QA plan",periodStart:"2027-01-01",periodEnd:"2027-12-31",ownerUserId};
describe("QA input boundaries",()=>{
 it("accepts a valid annual plan",()=>{expect(qaPlanInput.safeParse(plan).success).toBe(true);});
 it("rejects invalid dates and reversed periods",()=>{expect(qaPlanInput.safeParse({...plan,periodStart:"2027-02-30"}).success).toBe(false);expect(qaPlanInput.safeParse({...plan,periodEnd:"2026-12-31"}).success).toBe(false);});
 it("rejects tenant and approval overrides",()=>{expect(qaPlanInput.safeParse({...plan,organizationId:ownerUserId}).success).toBe(false);expect(qaPlanInput.safeParse({...plan,status:"APPROVED"}).success).toBe(false);});
 it("requires a recognized objective phase and version",()=>{const objective={title:"Specimen quality",description:"Monitor rejection rate",phase:"PRE_ANALYTICAL",ownerUserId,reviewDueOn:"2027-03-31",expectedLockVersion:0};expect(qaObjectiveInput.safeParse(objective).success).toBe(true);expect(qaObjectiveInput.safeParse({...objective,phase:"OTHER"}).success).toBe(false);expect(qaObjectiveInput.safeParse({...objective,expectedLockVersion:-1}).success).toBe(false);});
});
