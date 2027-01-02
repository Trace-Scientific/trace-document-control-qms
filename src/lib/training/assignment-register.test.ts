import {describe,expect,it} from "vitest";
import {assignmentRegisterFilters,assignmentRegisterPageInput,assignmentRegisterExportInput,assignmentRegisterQuery,trainingAssignmentState,
  verifyAssignmentRegisterPage,type AssignmentRegisterRow,type AssignmentRegisterPage} from "./assignment-register-scope";
import {assignmentRegisterCsv,assignmentRegisterQuerySql} from "./assignment-register";
const id="10000000-0000-4000-8000-000000000001",employeeId="10000000-0000-4000-8000-000000000002",courseId="10000000-0000-4000-8000-000000000003",
  publishedVersionId="10000000-0000-4000-8000-000000000004",organizationId="10000000-0000-4000-8000-000000000005";
const asOf="2027-01-01",observedAt=asOf+"T12:00:00.000Z";
const row:AssignmentRegisterRow={id,employeeId,courseId,assignedAt:"2026-12-01T00:00:00.000Z",dueAt:"2027-01-31T00:00:00.000Z",status:"ASSIGNED",state:"DUE_SOON",cancelReason:null,dueDateVersion:1,publishedVersionId,publishedVersion:2,employeeLabel:"EMP-1 · Synthetic, Learner",courseCode:"QA-1",courseTitle:"=Synthetic course",hasPassingAssessment:true};
const filters=assignmentRegisterFilters.parse({status:"AWAITING_VERIFICATION",employeeId,courseId,assignmentId:id,query:"  QA-1  "});
const page:AssignmentRegisterPage={rows:[row],total:1,page:1,pageSize:50,hasMore:false,filters,asOf,observedAt,employeeNamesVisible:true,verificationVisible:true};
describe("training assignment register",()=>{
  it("uses UTC calendar dates and an inclusive 30-day due window, never overriding closed lifecycle states",()=>{
    expect(trainingAssignmentState("ASSIGNED",null,asOf)).toBe("UNSCHEDULED");
    expect(trainingAssignmentState("ASSIGNED","2026-12-31",asOf)).toBe("OVERDUE");
    expect(trainingAssignmentState("ASSIGNED","2027-01-01",asOf)).toBe("DUE_SOON");
    expect(trainingAssignmentState("ASSIGNED","2027-01-31",asOf)).toBe("DUE_SOON");
    expect(trainingAssignmentState("ASSIGNED","2027-02-01",asOf)).toBe("ASSIGNED");
    expect(trainingAssignmentState("COMPLETED","2026-12-31",asOf)).toBe("COMPLETED");
    expect(trainingAssignmentState("CANCELLED",null,asOf)).toBe("CANCELLED");
  });
  it("shares strict normalized exact filters between page and export",()=>{
    expect(Object.fromEntries(new URLSearchParams(assignmentRegisterQuery(filters,2)))).toEqual({...filters,page:"2"});
    expect(assignmentRegisterExportInput.parse({...filters,reason:"  Inspection  "}).reason).toBe("Inspection");
    for(const value of [{status:"UNKNOWN"},{page:0},{page:100001},{query:"x".repeat(201)},{organizationId},{employeeId:"invalid"}])expect(()=>assignmentRegisterPageInput.parse(value)).toThrow();
    expect(()=>assignmentRegisterExportInput.parse({...filters,reason:" ",page:2})).toThrow();
  });
  it("rejects stale/mismatched scope, count, cursor, lifecycle or permission observations",()=>{
    expect(verifyAssignmentRegisterPage(page,filters,1,true)).toEqual(page);
    for(const bad of [{...page,total:2},{...page,page:2},{...page,asOf:"2027-01-02"},{...page,hasMore:true},{...page,filters:{...filters,query:"different"}},
      {...page,rows:[{...row,id:employeeId}]},{...page,rows:[{...row,state:"ASSIGNED"}]},
      {...page,rows:[{...row,hasPassingAssessment:false}]},{...page,rows:[{...row,internalNote:"do not expose"}]},
      {...page,employeeNamesVisible:false}])expect(()=>verifyAssignmentRegisterPage(bad,filters,1,true)).toThrow();
    expect(()=>verifyAssignmentRegisterPage(page,filters,1,false)).toThrow();
    const unscoped=assignmentRegisterFilters.parse({});
    expect(verifyAssignmentRegisterPage({...page,filters:unscoped,employeeNamesVisible:false,verificationVisible:false,rows:[{...row,employeeLabel:null,hasPassingAssessment:null}]},unscoped,1,false).rows[0].employeeLabel).toBeNull();
  });
  it("includes every open due state but rejects completed rows in the OPEN worklist",()=>{
    const open=assignmentRegisterFilters.parse({status:"OPEN"});
    expect(verifyAssignmentRegisterPage({...page,filters:open},open,1,true).total).toBe(1);
    expect(()=>verifyAssignmentRegisterPage({...page,filters:open,rows:[{...row,status:"COMPLETED",state:"COMPLETED",hasPassingAssessment:null}]},open,1,true)).toThrow();
    expect(assignmentRegisterQuerySql(organizationId,open,{employeeNamesVisible:false,verificationVisible:false}).scope.text).toContain("AND a.status='ASSIGNED'");
  });
  it("binds organization and literal search parameters and avoids assessment evidence joins for viewers",()=>{
    const query=assignmentRegisterQuerySql(organizationId,filters,{employeeNamesVisible:true,verificationVisible:true});
    expect(query.scope.text).toContain('a."organizationId"=');
    expect(query.scope.values).toContain(organizationId);expect(query.scope.values).toContain(id);expect(query.scope.values).toContain("QA-1");
    expect(query.scope.text).toContain('t."publishedVersionId"=a."publishedVersionId"');
    expect(query.scope.text).toContain("ORDER BY t.passed DESC");
    const redacted=assignmentRegisterQuerySql(organizationId,assignmentRegisterFilters.parse({query:"Private %"}),{employeeNamesVisible:false,verificationVisible:false});
    expect(redacted.scope.text).not.toContain("TrainingAssessmentAttempt");expect(redacted.columns.text).not.toContain('e."firstName"');
    expect(redacted.scope.values).toContain("%");expect(redacted.scope.text).toContain("strpos");
  });
  it("exports formula-safe limited metadata and omits cancellation narrative",()=>{
    const csv=assignmentRegisterCsv([{...row,assignedAt:new Date(row.assignedAt),dueAt:new Date(row.dueAt!),cancelReason:"PRIVATE REASON"}],new Date(observedAt));
    expect(csv).toContain(id);expect(csv).toContain("'=Synthetic course");expect(csv).toContain("2027-01-31");expect(csv).toContain('"Yes"');
    expect(csv).not.toContain("PRIVATE REASON");expect(csv).not.toContain(publishedVersionId);
  });
});
