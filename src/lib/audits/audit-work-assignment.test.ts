import { describe,expect,it } from "vitest";
import { auditAssignmentFields,auditAssignmentRevision } from "./audit-work-assignment";
const auditId="b5cb9c56-f860-4216-87b6-c81995bd615d",ownerUserId="b5cb9c56-f860-4216-87b6-c81995bd615e";
const initial={ownerUserId,dueOn:"2028-02-29"};
describe("audit work assignment inputs",()=>{
  it("accepts only exact active-record identifiers and real calendar dates",()=>{
    expect(auditAssignmentFields.parse(initial)).toEqual(initial);
    for(const dueOn of ["2027-02-29","0000-01-01","2028-02-29T12:00:00Z","2028-2-29","",null]){
      expect(auditAssignmentFields.safeParse({...initial,dueOn}).success).toBe(false);
    }
    expect(auditAssignmentFields.safeParse({ownerUserId}).success).toBe(false);
    expect(auditAssignmentFields.safeParse({...initial,organizationId:auditId}).success).toBe(false);
  });
  it("requires a bounded expected version and nonempty reason",()=>{
    const request={...initial,auditId,expectedVersion:0,reason:"  Initial assignment  "};
    expect(auditAssignmentRevision.parse(request).reason).toBe("Initial assignment");
    for(const expectedVersion of [null,-1,1.5,"0",2147483647])expect(auditAssignmentRevision.safeParse({...request,expectedVersion}).success).toBe(false);
    expect(auditAssignmentRevision.safeParse({...request,reason:"  "}).success).toBe(false);
    expect(auditAssignmentRevision.safeParse({...request,findingId:"malformed"}).success).toBe(false);
  });
});
