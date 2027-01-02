import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {CurrentSourceRecordsTable,GovernedReportHistory,ReportHistoryTable,ReportSnapshotTable} from "./governed-report-history";
import type {ReportHistoryDetail} from "@/lib/reporting/report-history";
const detail:Omit<ReportHistoryDetail,"executedAt"|"finalizedAt">&{executedAt:string;finalizedAt:string|null}={
  id:"execution",reportDefinitionId:"definition",reportCode:"QA",reportName:"Quality summary",sourceKey:"QUALITY_EVENT_SUMMARY",
  rowCount:1,executedAt:"2026-12-31T12:00:00.000Z",finalizedId:null,finalizedAt:null,integrity:"VERIFIED",parameters:{status:"OPEN"},result:[{status:"OPEN",count:57}],
  representedCount:57,resultSha256:"a".repeat(64),finalizedResultSha256:null,
};
describe("governed report history workspace",()=>{
  beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
  it("distinguishes historical groups and represented records from finalization",()=>{
    const html=renderToStaticMarkup(<ReportSnapshotTable detail={detail}/>);
    expect(html).toContain("original stored results");expect(html).toContain("Records represented");expect(html).toContain("57");expect(html).toContain("Execution result SHA-256");
    const withFinal=renderToStaticMarkup(<ReportSnapshotTable detail={{...detail,finalizedId:"final",finalizedAt:detail.executedAt,finalizedResultSha256:detail.resultSha256}}/>);
    expect(withFinal).toContain("Finalized result SHA-256");
    expect(renderToStaticMarkup(<ReportHistoryTable rows={[detail]} onSelect={vi.fn()}/>)).toContain("Review stored report");
  });
  it("withholds results when integrity is uncertain, even if a caller supplied a payload",()=>{
    const html=renderToStaticMarkup(<ReportSnapshotTable detail={{...detail,integrity:"REVIEW_REQUIRED",result:[{status:"secret",count:999}]}}/>);
    expect(html).toContain("Results are withheld");expect(html).not.toContain("secret");expect(html).not.toContain("999");
  });
  it("renders one history with exact filters and a single selected-report return path",()=>{
    const props={sources:["QUALITY_EVENT_SUMMARY" as const],definitions:[],canManage:true,canExport:true,selectedExecutionId:"",onSelect:vi.fn(),refreshRevision:0,workspaceBusy:false,onBusyChange:vi.fn()};
    const html=renderToStaticMarkup(<GovernedReportHistory {...props}/>);
    expect(html).toContain("Finalization status");expect(html).toContain("Executed through (UTC)");expect(html).toContain("Report code, name, or execution ID");
    const selection=renderToStaticMarkup(<GovernedReportHistory {...props} selectedExecutionId="execution"/>);
    expect(selection).toContain("Back to report history");expect(selection).not.toContain("Finalize reviewed report");
  });
  it("offers group follow-up only for verified results and clearly separates current observations",()=>{
    const action=vi.fn();
    const verified=renderToStaticMarkup(<ReportSnapshotTable detail={detail} onReviewCurrent={action}/>);
    expect(verified).toContain("Review current records: Open");
    expect(renderToStaticMarkup(<ReportSnapshotTable detail={{...detail,integrity:"REVIEW_REQUIRED"}} onReviewCurrent={action}/>)).not.toContain("Review current records");
    const data={executionId:detail.id,sourceKey:detail.sourceKey,status:"OPEN",storedCount:57,resultSha256:detail.resultSha256,observedAt:detail.executedAt,total:1,page:1,pageSize:50,hasMore:false,rows:[{id:"record-id",reference:"QE-101",status:"OPEN",href:"/?qualityEvent=record-id#operational-workspaces"}]};
    const current=renderToStaticMarkup(<CurrentSourceRecordsTable data={data}/>);
    for(const phrase of ["not historical report membership","Original stored count","Current matching count","Current observation","Each page is a new observation","QE-101","record-id","Open record (new tab)"])expect(current).toContain(phrase);
    expect(renderToStaticMarkup(<CurrentSourceRecordsTable data={{...data,total:0,rows:[]}}/>)).toContain("No current records");
  });

});
