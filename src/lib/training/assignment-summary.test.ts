import {describe,expect,it} from "vitest";
import {assignmentSummarySql} from "./assignment-summary";
import {emptyAssignmentCounts,verifyAssignmentSummary,type AssignmentSummary} from "./assignment-summary-scope";
import {verifyExactAssessmentEvidence} from "./exact-assessment-evidence";

const organizationId="10000000-0000-4000-8000-000000000001",courseId="10000000-0000-4000-8000-000000000002",
  employeeId="10000000-0000-4000-8000-000000000003",otherId="10000000-0000-4000-8000-000000000004";
const counts={completed:1,open:54,overdue:20,dueSoon:31,unscheduled:2,scheduled:1};
const summary:AssignmentSummary={counts,byCourse:[{id:courseId,...counts}],byEmployee:[{id:employeeId,...counts}],
  awaitingVerification:1,employeeNamesVisible:true,verificationVisible:true,observedAt:"2027-01-01T12:00:00.000Z",asOf:"2027-01-01"};

describe("training dashboard summary",()=>{
  it("reconciles every due-state and lifecycle count and role-scoped grouping",()=>{
    expect(verifyAssignmentSummary(summary,true)).toEqual(summary);
    expect(verifyAssignmentSummary({...summary,byEmployee:[],employeeNamesVisible:false,verificationVisible:false,awaitingVerification:null},false)).toMatchObject({counts});
    expect(verifyAssignmentSummary({...summary,counts:emptyAssignmentCounts,byCourse:[],byEmployee:[],awaitingVerification:0},true).counts.open).toBe(0);
  });
  it("rejects incomplete totals, duplicate group IDs, unexpected fields and private projections",()=>{
    for(const bad of [
      {...summary,counts:{...counts,open:55}},{...summary,byCourse:[]},{...summary,byEmployee:[]},
      {...summary,byCourse:[...summary.byCourse,{id:courseId,...emptyAssignmentCounts}]},
      {...summary,employeeNamesVisible:false},{...summary,verificationVisible:false},
      {...summary,awaitingVerification:55},{...summary,asOf:"2026-12-31"},
      {...summary,rawAssignments:[]},{...summary,byCourse:[{...summary.byCourse[0],title:"unexpected"}]},
    ])expect(()=>verifyAssignmentSummary(bad,true)).toThrow();
    expect(()=>verifyAssignmentSummary(summary,false)).toThrow();
  });
  it("uses tenant-bound grouped SQL without an employee grouping or evidence query for unauthorized viewers",()=>{
    const redacted=assignmentSummarySql(organizationId,false),authorized=assignmentSummarySql(organizationId,true);
    expect(redacted.values).toContain(organizationId);
    expect(redacted.text).toContain('a.status<>\'CANCELLED\'');
    expect(redacted.text).toContain('GROUP BY GROUPING SETS ((),(a."courseId"))');
    expect(redacted.text).toContain('NULL::uuid AS "employeeId"');
    expect(redacted.text).not.toContain("TrainingAssessmentAttempt");
    expect(authorized.text).toContain('GROUP BY GROUPING SETS ((),(a."courseId"),(a."employeeId"))');
    expect(authorized.text).toContain("CURRENT_TIMESTAMP AT TIME ZONE 'UTC'");
  });
  it("accepts only zero or one exact assessment evidence row, never leaked extra fields or mismatched scope",()=>{
    const evidence={assignmentId:employeeId,submittedAt:summary.observedAt,passed:true,scorePercent:100};
    expect(verifyExactAssessmentEvidence({attempts:[evidence]},employeeId)).toEqual(evidence);
    expect(verifyExactAssessmentEvidence({attempts:[]},employeeId)).toBeNull();
    for(const result of [{attempts:[{...evidence,assignmentId:otherId}]},{attempts:[evidence,evidence]},
      {attempts:[{...evidence,scorePercent:101}]},{attempts:[{...evidence,answers:[]}]}])
      expect(()=>verifyExactAssessmentEvidence(result,employeeId)).toThrow();
  });
});
