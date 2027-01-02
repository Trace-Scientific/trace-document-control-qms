import {createHash} from "node:crypto";
import {describe,it,expect,vi,beforeEach} from "vitest";
import type {AuthorizationContext} from "../security/authorization";
import {evidenceFilters,evidencePageInput,evidenceExportInput,trainingEvidenceQuery,trainingEvidenceCsv,readTrainingEvidence,exportTrainingEvidence,type TrainingEvidenceRow} from "./evidence-history";
const m=vi.hoisted(()=>({transaction:vi.fn(),read:vi.fn(),audit:vi.fn()}));
vi.mock("../db",()=>({db:{$transaction:m.transaction}}));
const org="10000000-0000-4000-8000-000000000001",actor="10000000-0000-4000-8000-000000000002",assignmentId="10000000-0000-4000-8000-000000000003";
const observed=new Date("2026-12-31T10:00:00Z");
const orgGrant=(permission:string)=>({permission,scopeType:"ORGANIZATION" as const,scopeId:null});
const context:AuthorizationContext={organizationId:org,userId:actor,userState:"ACTIVE",grants:[orgGrant("training.read"),orgGrant("training.manage"),orgGrant("personnel.read")]};
const row:TrainingEvidenceRow={id:"record",assignmentId,employeeId:"employee",employeeLabel:"EMP-1 · Synthetic",courseId:"course",courseCode:"QA",courseTitle:"=Formula",eventAt:observed,
  assignmentStatus:"COMPLETED",assignedVersion:2,attemptVersion:null,bindingStatus:"EXACT",result:"=result",fileName:"=proof.txt",attachmentState:"AVAILABLE",passed:null,scorePercent:null,passingScorePercent:null,correctCount:null,questionCount:null};
describe("training evidence register",()=>{
  beforeEach(()=>{vi.resetAllMocks();m.transaction.mockImplementation(fn=>fn({$queryRaw:m.read,auditEvent:{create:m.audit}}));m.read.mockResolvedValueOnce([{total:1,observedAt:observed}]).mockResolvedValueOnce([row]);});
  it("uses kind-specific strict filters and literal token search with exact scope",()=>{
    const filters=evidenceFilters.parse({query:" QA  100% ",assignmentId,start:"2026-12-01",end:"2026-12-31",status:"AVAILABLE"});
    const q=trainingEvidenceQuery(org,filters,false);
    expect(q.scope.values).toEqual(expect.arrayContaining([org,assignmentId,"QA","100%","AVAILABLE","2026-12-01","2026-12-31"]));
    expect(q.scope.text).toContain("strpos(lower(");
    expect(q.scope.text).toContain('r."organizationId"');
    expect(q.scope.text).not.toContain('e."firstName"');
    expect(q.columns.text).not.toMatch(/storageKey|answers|f\.id/);
    expect(q.columns.text).toContain('NULL::text AS "employeeLabel"');
    const a=trainingEvidenceQuery(org,evidenceFilters.parse({kind:"ASSESSMENTS",status:"OTHER_VERSION"}),true);
    expect(a.scope.text).toContain('r."publishedVersionId"');
    expect(a.scope.text).toContain("'OTHER_VERSION'");
    expect(a.columns.text).not.toMatch(/answers|content|submittedByUserId/);
    const nameOnly=trainingEvidenceQuery(org,evidenceFilters.parse({kind:"ASSESSMENTS"}),true,false);
    expect(nameOnly.columns.text).toContain('e."firstName"');expect(nameOnly.columns.text).not.toContain('e."employeeNumber"');
    for(const invalid of [{kind:"ASSESSMENTS",status:"MISSING"},{kind:"COMPLETIONS",status:"PASSED"},{organizationId:org},{page:0},{start:"2026-02-30"},{start:"2026-02-02",end:"2026-02-01"}])expect(evidencePageInput.safeParse(invalid).success).toBe(false);
    expect(evidenceExportInput.safeParse({page:1,reason:"audit"}).success).toBe(false);
  });
  it("preserves existing distinct permission and personnel boundaries",async()=>{
    const viewer={...context,grants:[orgGrant("training.read")]};
    expect(await readTrainingEvidence(viewer,evidencePageInput.parse({}))).toMatchObject({total:1,employeeNamesVisible:false,pageSize:50});
    expect(m.read.mock.calls[1][0].text).not.toContain('e."firstName"');
    await expect(readTrainingEvidence(viewer,evidencePageInput.parse({kind:"ASSESSMENTS"}))).rejects.toThrow("Access denied");
    await expect(exportTrainingEvidence(viewer,evidenceExportInput.parse({reason:"review"}))).rejects.toThrow("Access denied");
    await expect(readTrainingEvidence({...context,grants:[{permission:"training.read",scopeType:"SITE",scopeId:org}]},evidencePageInput.parse({}))).rejects.toThrow("Access denied");
    expect(m.audit).not.toHaveBeenCalled();
  });
  it("shares matching rows/count in RepeatableRead and exports formula-safe records with a reason and digest",async()=>{
    const result=await exportTrainingEvidence(context,evidenceExportInput.parse({assignmentId,status:"AVAILABLE",query:"QA",reason:"Inspection evidence"}));
    expect(result.rowCount).toBe(1);expect(result.csv).toContain("'=Formula");expect(result.csv).toContain("'=result");expect(result.csv).toContain("'=proof.txt");
    expect(result.sha256).toBe(createHash("sha256").update(result.csv).digest("hex"));
    expect(m.transaction.mock.calls[0][1]).toEqual({isolationLevel:"RepeatableRead"});
    expect(m.audit).toHaveBeenCalledWith({data:expect.objectContaining({organizationId:org,actorUserId:actor,reason:"Inspection evidence",newHash:result.sha256,metadata:expect.objectContaining({
      kind:"COMPLETIONS",assignmentId,status:"AVAILABLE",querySha256:createHash("sha256").update("QA").digest("hex"),rowCount:1,observedAt:observed.toISOString(),sha256:result.sha256})})});
  });
  it("refuses over-limit export without writing a completed receipt",async()=>{
    m.read.mockReset().mockResolvedValueOnce([{total:10001,observedAt:observed}]).mockResolvedValueOnce([]);
    await expect(exportTrainingEvidence(context,evidenceExportInput.parse({reason:"Inspection"}))).rejects.toThrow("10,000");
    expect(m.audit).not.toHaveBeenCalled();
    const result=trainingEvidenceCsv("ASSESSMENTS",[{...row,attemptVersion:1,bindingStatus:"OTHER_VERSION",passed:true,scorePercent:100,passingScorePercent:80,correctCount:10,questionCount:10}],observed);
    expect(result).toContain("OTHER_VERSION");expect(result).toContain("Passed");expect(result).not.toContain("proof.txt");expect(result).not.toContain("Recorded result");
  });
});
