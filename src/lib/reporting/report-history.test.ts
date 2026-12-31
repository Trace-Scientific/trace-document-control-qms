import {createHash} from "node:crypto";
import {describe,expect,it} from "vitest";
import {projectReportHistoryDetail,reportHistoryPage,reportHistoryQuery,verifiedReportSnapshot,type JoinedReportRow,type ReportSnapshot} from "./report-history";
import {sha256Json} from "./report-integrity";

const org="00000000-0000-4000-8000-000000000001",id="00000000-0000-4000-8000-000000000002";
const time=new Date("2026-01-01T00:00:00Z");
const result=[{status:"OPEN",count:5},{status:"CLOSED",count:2}];
const snapshot:ReportSnapshot={reportCode:"QA",reportName:"Quality events",sourceKey:"QUALITY_EVENT_SUMMARY",parameters:{},result,rowCount:2,resultSha256:sha256Json(result)};
const joined:JoinedReportRow={...snapshot,id,reportDefinitionId:id,executedAt:time,finalizedId:null,finalizedAt:null,
  finalizedReportCode:null,finalizedReportName:null,finalizedSourceKey:null,finalizedParameters:null,finalizedResult:null,finalizedResultSha256:null,finalizedRowCount:null};
function withResult(rows:unknown[]){return {...snapshot,result:rows,rowCount:rows.length,resultSha256:sha256Json(rows)};}
describe("governed report history integrity",()=>{
  it("distinguishes groups from total represented records and accepts historical digests",()=>{
    expect(verifiedReportSnapshot(snapshot)).toEqual({parameters:{},result,representedCount:7});
    expect(verifiedReportSnapshot({...snapshot,resultSha256:createHash("sha256").update(JSON.stringify(result)).digest("hex")})).toMatchObject({representedCount:7});
    expect(verifiedReportSnapshot(withResult([]))).toMatchObject({representedCount:0});
  });
  it("rejects even correctly hashed results with malformed summaries or unapproved filters",()=>{
    for(const rows of [[{status:"UNKNOWN",count:1}],[{status:"OPEN",count:-1}],[{status:"OPEN",count:0.5}],[{status:"OPEN",count:1,secret:"hidden"}],
      [{status:"OPEN",count:1},{status:"OPEN",count:2}],[{status:"OPEN",count:Number.MAX_SAFE_INTEGER},{status:"CLOSED",count:1}]])
      expect(verifiedReportSnapshot(withResult(rows))).toBeNull();
    expect(verifiedReportSnapshot({...snapshot,parameters:{status:"OPEN"}})).toBeNull();
    expect(verifiedReportSnapshot({...snapshot,rowCount:1})).toBeNull();
    expect(verifiedReportSnapshot({...snapshot,resultSha256:"a".repeat(64)})).toBeNull();
  });
  it("withholds result and parameters for corrupted or inconsistent finalized records",()=>{
    expect(projectReportHistoryDetail(joined)).toMatchObject({integrity:"VERIFIED",representedCount:7});
    expect(projectReportHistoryDetail({...joined,resultSha256:"b".repeat(64)})).toMatchObject({integrity:"REVIEW_REQUIRED",result:null,parameters:null,representedCount:null});
    const finalized:JoinedReportRow={...joined,finalizedId:id,finalizedAt:time,finalizedReportCode:snapshot.reportCode,finalizedReportName:snapshot.reportName,
      finalizedSourceKey:snapshot.sourceKey,finalizedParameters:{},finalizedResult:result,finalizedResultSha256:snapshot.resultSha256,finalizedRowCount:2};
    expect(projectReportHistoryDetail(finalized)).toMatchObject({integrity:"VERIFIED",representedCount:7});
    const altered=[{status:"OPEN",count:6},{status:"CLOSED",count:2}];
    expect(projectReportHistoryDetail({...finalized,finalizedResult:altered,finalizedResultSha256:sha256Json(altered)})).toMatchObject({integrity:"REVIEW_REQUIRED",result:null});
  });
  it("constrains filters, date range, tenant scope and metadata-only history",()=>{
    for(const input of [{organizationId:org},{page:0},{page:"1.2"},{state:"UNKNOWN"},{start:"2026-02-30"},{start:"2026-01-02",end:"2026-01-01"}])
      expect(reportHistoryPage.safeParse(input).success).toBe(false);
    const {scope,selected,metadataColumns}=reportHistoryQuery(org,reportHistoryPage.parse({definitionId:id,state:"FINALIZED",query:"%_",start:"2026-01-01"}),["QUALITY_EVENT_SUMMARY"]);
    expect(scope.values).toContain(org);expect(scope.values).toContain(id);expect(scope.values).toContain("%_");
    expect(scope.sql).toContain('f."organizationId"=e."organizationId"');
    expect(selected.sql).toContain("f.id IS NOT NULL");
    expect(metadataColumns.sql).not.toMatch(/e\.result|e\.parameters/);
  });
});
