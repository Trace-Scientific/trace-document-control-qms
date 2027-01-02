import {describe,expect,it} from "vitest";
import {initialRiskFilter,riskRegisterPageInput,riskRegisterExportInput,riskRegisterQuery,verifyRiskRegisterPage,riskDueSoonEnd,riskPageCount,type RiskRegisterPage,type RiskRegisterRow} from "./risk-register-scope";
import {riskRegisterCsv} from "./risk-register-store";
const id="10000000-0000-4000-8000-000000000001",owner="10000000-0000-4000-8000-000000000002";
const row:RiskRegisterRow={id,riskNumber:"R-101",title:"Sample % process",process:"Laboratory",assessment:{revision:1,disposition:"OPEN",likelihood:4,impact:4,score:16,
  ownerUserId:owner,ownerName:"Synthetic Reviewer",reviewDueAt:"2027-01-31",recordedAt:"2027-01-01T10:00:00+00:00"},qualityFollowUp:null};
const filter={...initialRiskFilter,view:"DUE_SOON" as const,owner:"MINE" as const,search:"% reviewer"};
const page:RiskRegisterPage={rows:[row],counts:{all:2,current:1,high:1,overdue:0,dueSoon:1,retired:1},total:1,page:1,pageSize:50,
  filters:{view:filter.view,owner:filter.owner,search:filter.search},asOf:"2027-01-01",observedAt:"2027-01-01T10:00:00.000Z",canManage:true,ownerUserId:owner};
describe("risk register applied scope",()=>{
  it("normalizes literal filters, strict pages, bounded permitted export and inclusive UTC dates",()=>{
    expect(riskRegisterPageInput.parse({search:" % ",view:"RETIRED",page:"2"})).toEqual({view:"RETIRED",owner:"ALL",search:"%",page:2});
    expect(Object.fromEntries(new URLSearchParams(riskRegisterQuery(filter)))).toEqual({...filter,page:"1"});
    for(const page of ["0","01","1.2","100001","-1"])expect(riskRegisterPageInput.safeParse({page}).success).toBe(false);
    expect(riskRegisterPageInput.safeParse({organizationId:id}).success).toBe(false);
    expect(riskRegisterExportInput.safeParse({operation:"EXPORT",reason:" "}).success).toBe(false);
    expect(riskRegisterExportInput.safeParse({operation:"EXPORT",reason:"Review",page:2}).success).toBe(false);
    expect(riskDueSoonEnd("2028-02-01")).toBe("2028-03-02");
    expect([0,50,51,5000001].map(riskPageCount)).toEqual([1,1,2,100000]);
  });
  it("accepts matching exact filtered snapshot and empty recovery page",()=>{
    expect(verifyRiskRegisterPage(page,filter)).toEqual(page);
    expect(verifyRiskRegisterPage({...page,rows:[],page:2},{...filter,page:2}).rows).toEqual([]);
  });
  it.each([
    {page:2},{total:2},{counts:{...page.counts,all:3}},{counts:{...page.counts,overdue:1}},
    {filters:{...page.filters,owner:"ALL"}},{ownerUserId:null},{asOf:"2027-01-02"},
    {rows:[{...row,assessment:{...row.assessment,reviewDueAt:"2027-02-01"}}]},
    {rows:[{...row,assessment:{...row.assessment,reviewDueAt:"2026-12-31"}}]},
    {rows:[{...row,assessment:{...row.assessment,disposition:"RETIRED"}}]},
    {rows:[{...row,assessment:{...row.assessment,ownerUserId:id}}]},
    {rows:[{...row,assessment:{...row.assessment,score:15}}]},
    {rows:[{...row,title:"Other process"}]},
    {rows:[{...row,description:"Private hazard"}]},
    {rows:[{...row,assessment:{...row.assessment,rationale:"Private rationale"}}]},
  ])("rejects stale, wrong ownership, mismatched counts or excess narrative %j",override=>{
    expect(()=>verifyRiskRegisterPage({...page,...override},filter)).toThrow("does not match");
  });
  it("exports the current assessment metadata with formula protection and no narrative",()=>{
    const csv=riskRegisterCsv([{...row,title:"=1+1"}]);
    expect(csv).toContain('"\'=1+1"');expect(csv).toContain('"Synthetic Reviewer"');expect(csv).toContain('"2027-01-31"');
    expect(csv).not.toMatch(/Hazard|Rationale|Controls|ownerUserId/);
  });
});
