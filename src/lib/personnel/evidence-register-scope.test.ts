import {describe,expect,it} from "vitest";
import {evidenceFilters,evidencePageInput,evidenceExportInput,evidenceQuery,evidenceLastPage,verifyEvidencePage,canRenewEvidence,type EvidenceRow} from "./evidence-register-scope";
import {evidenceRegisterCsv,evidenceScope} from "./evidence-register";
const id="10000000-0000-4000-8000-000000000001",employeeId="10000000-0000-4000-8000-000000000002",related="10000000-0000-4000-8000-000000000003";
const row:EvidenceRow={id,employeeId,employeeNumber:"EMP-01",firstName:"Synthetic",lastName:"Person",employeeStatus:"ACTIVE",type:"Safety License",credentialNumber:"private-number",issuingAuthority:"private-issuer",qualificationScope:null,effectiveAt:"2026-03-01",expiresAt:"2027-01-31",renewsId:null,successorId:null,hasEvidence:true,state:"DUE WITHIN 30 DAYS"};
const filters=evidenceFilters.parse({kind:"credential",view:"DUE",query:"EMP-01 safety"});
const page={filters,rows:[row],counts:{all:3,current:2,due:1},total:1,page:1,pageSize:50,observedAt:"2027-01-01T00:00:00.000Z",asOf:"2027-01-01",canManage:true};
describe("personnel evidence register scope",()=>{
  it("normalizes literal search and exact UUID focus with bounded pagination",()=>{
    expect(evidencePageInput.parse({kind:"qualification",query:" % ",page:"2"})).toEqual({kind:"qualification",view:"CURRENT",query:"%",page:2});
    expect(evidenceQuery(evidenceFilters.parse({kind:"credential",view:"ALL",recordId:id}),1)).toContain("recordId="+id);
    for(const p of ["0","01","1.5","100001"])expect(evidencePageInput.safeParse({kind:"credential",page:p}).success).toBe(false);
    for(const data of [{kind:"other"},{kind:"credential",organizationId:id},{kind:"credential",recordId:id},{kind:"credential",view:"ALL",recordId:id,query:"x"},{kind:"credential",view:"ALL",recordId:id,page:2},{kind:"credential",view:"ALL",recordId:id,employeeId}])expect(evidencePageInput.safeParse(data).success).toBe(false);
    expect(evidenceExportInput.safeParse({kind:"credential",reason:" ",recordId:id}).success).toBe(false);
    expect(evidenceExportInput.safeParse({kind:"qualification",reason:"Review",page:2}).success).toBe(false);
    expect([0,50,51].map(evidenceLastPage)).toEqual([1,1,2]);
  });
  it("verifies due boundary and exact applied filter, allowing empty recovery page",()=>{
    expect(verifyEvidencePage(page,filters,1,true)).toEqual(page);
    expect(verifyEvidencePage({...page,page:2,rows:[]},filters,2,true).rows).toEqual([]);
    expect(canRenewEvidence(row,page.asOf)).toBe(true);
    expect(canRenewEvidence({...row,employeeStatus:"TERMINATED"},page.asOf)).toBe(false);
    expect(canRenewEvidence({...row,successorId:related,state:"RENEWED"},page.asOf)).toBe(false);
    expect(canRenewEvidence({...row,effectiveAt:page.asOf},page.asOf)).toBe(false);
  });
  it.each([{page:2},{total:2},{counts:{all:1,current:2,due:1}},{filters:{...filters,query:"other"}},{asOf:"2027-01-02"},
    {rows:[{...row,employeeStatus:"INACTIVE"}]},{rows:[{...row,expiresAt:"2027-02-01"}]},{rows:[{...row,successorId:related}]},
    {rows:[{...row,effectiveAt:"2027-01-02"}]},{rows:[{...row,type:"Foreign entry"}]},{rows:[{...row,fileId:id}]},{rows:[{...row,qualificationScope:"wrong kind"}]}])("rejects mismatched state, filters, count or excessive data %j",override=>{
    expect(()=>verifyEvidencePage({...page,...override},filters,1,true)).toThrow("does not match");
  });
  it("validates exact successor history and denies an unexpected manager grant",()=>{
    const f=evidenceFilters.parse({kind:"credential",view:"ALL",recordId:id});
    const detail={...page,filters:f,counts:{all:1,current:0,due:0},rows:[{...row,state:"RENEWED",successorId:related}]};
    expect(verifyEvidencePage(detail,f,1,true).rows[0].successorId).toBe(related);
    expect(()=>verifyEvidencePage({...detail,rows:[{...detail.rows[0],id:related}]},f,1,true)).toThrow();
    expect(()=>verifyEvidencePage(page,filters,1,false)).toThrow();
  });
  it("selects only fixed tables and parameterizes literal wildcards",()=>{
    const f=evidenceFilters.parse({kind:"qualification",query:"% _"});
    const sql=evidenceScope(employeeId,f);
    expect(sql.scope.sql).toContain('"EmployeeQualification"');
    expect(sql.scope.sql).not.toContain("LIKE");
    expect(sql.scope.values).toEqual([employeeId,"%", "_"]);
    expect(sql.columns.sql).toContain('NULL::text AS "credentialNumber"');
  });
  it("exports only formula-protected metadata without license numbers, issuer, scope or linked file data",()=>{
    const csv=evidenceRegisterCsv("credential",[{...row,type:"=1+1",qualificationScope:"private-scope"}],new Date("2027-01-01T00:00:00Z"));
    expect(csv).toContain("'=1+1");expect(csv).toContain(id);expect(csv).not.toContain("private-");expect(csv).not.toContain(employeeId);
  });
});
