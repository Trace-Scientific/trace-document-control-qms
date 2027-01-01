import {describe,expect,it} from "vitest";
import {currentSourceInput,currentSourceRecordHref} from "./report-source-follow-up";
import {reportSourceKeys} from "./report-source-catalog";
const id="00000000-0000-4000-8000-000000000001",parent="00000000-0000-4000-8000-000000000002";
describe("current source follow-up contract",()=>{
  it("requires a specific group and lowercase digest, with strict bounded integer pages",()=>{
    const input={status:"OPEN",expectedResultSha256:"a".repeat(64)};
    expect(currentSourceInput.parse(input)).toEqual({...input,page:1});
    expect(currentSourceInput.parse({...input,page:"50"}).page).toBe(50);
    for(const page of ["0","-1","1e2","1.1","1000000","","01"])
      expect(currentSourceInput.safeParse({...input,page}).success).toBe(false);
    expect(currentSourceInput.safeParse({...input,organizationId:id}).success).toBe(false);
    expect(currentSourceInput.safeParse({...input,status:"open"}).success).toBe(false);
    expect(currentSourceInput.safeParse({...input,expectedResultSha256:"A".repeat(64)}).success).toBe(false);
  });
  it("links only existing record destinations and binds the correct parent for child actions",()=>{
    const records=reportSourceKeys.map(source=>({source,href:currentSourceRecordHref(source,id,parent)}));
    expect(records.filter(r=>r.href).length).toBe(17);
    for(const r of records.filter(r=>r.href))expect(r.href).toContain(id);
    for(const [source,parentParameter,childParameter] of [
      ["CAPA_ACTION_SUMMARY","qualityEvent","capaAction"],["AUDIT_FINDING_SUMMARY","audit","auditFinding"],
      ["MANAGEMENT_ACTION_SUMMARY","managementReview","managementReviewAction"],
    ] as const){
      expect(currentSourceRecordHref(source,id,parent)).toBe("/?"+parentParameter+"="+parent+"&"+childParameter+"="+id+"#operational-workspaces");
      expect(currentSourceRecordHref(source,id,null)).toBeNull();
    }
    expect(currentSourceRecordHref("DOCUMENT_SUMMARY",id,null)).toBe("/?documentRecord="+id+"#controlled-document-library");
    expect(currentSourceRecordHref("RECORD_SUMMARY",id,null)).toBe("/?inspectionTarget=records&qualityRecord="+id+"#operational-workspaces");
    expect(currentSourceRecordHref("PERSONNEL_SUMMARY",id,null)).toBe("/?inspectionTarget=personnel&employeeRecord="+id+"#operational-workspaces");
  });
});
