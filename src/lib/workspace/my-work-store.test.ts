import { beforeEach,describe,expect,it,vi } from "vitest";
import type { AuthorizationContext } from "@/lib/security/authorization";
import { listMyWork,listSupervisorWork } from "./my-work-store";
const {query,entitlements,transaction}=vi.hoisted(()=>({query:vi.fn(),entitlements:vi.fn(),transaction:vi.fn()}));
vi.mock("@/lib/db",()=>({db:{$transaction:transaction}}));
vi.mock("@/lib/platform/customer-module-entitlements",()=>({readCustomerModuleEntitlements:entitlements}));
const context:AuthorizationContext={organizationId:"org",userId:"user",userState:"ACTIVE",grants:[]};
const filter={source:"ALL",priority:"ALL",search:"",page:1} as const;
const now=new Date("2026-12-29T20:00:00Z");
beforeEach(()=>{vi.resetAllMocks();transaction.mockImplementation(run=>run({$queryRaw:query}));});
describe("personal work source isolation",()=>{
  it("fails closed for a linked account without an effective training entitlement",async()=>{
    query.mockResolvedValueOnce([{id:"inactive-account"}]);
    entitlements.mockResolvedValueOnce(undefined);
    const data=await listMyWork(context,filter,now);
    expect(data.availableSources).toEqual([]);
    expect(data.total).toBe(0);
    expect(query).toHaveBeenCalledTimes(1);
    expect(entitlements).toHaveBeenCalledWith(expect.anything(),{organizationId:"org"},now,"training");
  });
  it("projects one accreditation requirement using current evidence and active ownership only with paired read grants",async()=>{
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([{sourceCounts:{ACCREDITATION_REQUIREMENT:0},priorityCounts:{},total:0,matched:0,items:[]}]);
    const reader={...context,grants:["accreditation.read","requirement_evidence.read"].map(permission=>({permission,scopeType:"ORGANIZATION" as const,scopeId:null}))};
    const data=await listMyWork(reader,{...filter,source:"ACCREDITATION_REQUIREMENT"},now);
    expect(data.availableSources).toEqual(["ACCREDITATION_REQUIREMENT"]);
    const statement=query.mock.calls[2][0];
    expect(statement.text).toContain('"AccreditationRequirementAssignment"');expect(statement.text).toContain('"RequirementAssessment"');
    expect(statement.text).toContain('min(e."expiresAt")');expect(statement.text).toContain("u.status='ACTIVE'");
    expect(statement.text).not.toContain("a.reason");expect(statement.text).not.toContain('"requirementText"');
    expect(statement.values).toEqual(expect.arrayContaining(["org","user",now]));
  });
  it("projects one inventory lot row only for its current active owner",async()=>{
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([{sourceCounts:{INVENTORY_LOT:0},priorityCounts:{},total:0,matched:0,items:[]}]);
    const inventoryReader={...context,grants:[{permission:"inventory.read",scopeType:"ORGANIZATION" as const,scopeId:null}]};
    const data=await listMyWork(inventoryReader,{...filter,source:"INVENTORY_LOT"},now);
    expect(data.availableSources).toEqual(["INVENTORY_LOT"]);
    const statement=query.mock.calls[2][0];
    expect(statement.text).toContain('"MaterialLotAssignment"');
    expect(statement.text).toContain('"MaterialRecallImpactActionEvent"');
    expect(statement.text).toContain("assignment_owner.status='ACTIVE'");
    expect(statement.text).not.toContain("a.reason");expect(statement.text).not.toContain('"evidenceFileId"');
    expect(statement.values).toEqual(expect.arrayContaining(["org","user","2026-12-29"]));
  });
  it("projects only supplier review assignments for the current active owner and retains source permission",async()=>{
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([{sourceCounts:{SUPPLIER_QUALIFICATION:0},priorityCounts:{},total:0,matched:0,items:[]}]);
    const supplierReader={...context,grants:[{permission:"procurement.read",scopeType:"ORGANIZATION" as const,scopeId:null}]};
    const data=await listMyWork(supplierReader,{...filter,source:"SUPPLIER_QUALIFICATION"},now);
    expect(data.availableSources).toEqual(["SUPPLIER_QUALIFICATION"]);
    const statement=query.mock.calls[2][0];
    expect(statement.text).toContain('"SupplierQualificationAssignment"');
    expect(statement.text).toContain('"SupplierQualification"');
    expect(statement.text).toContain("assignment_owner.status='ACTIVE'");
    expect(statement.text).not.toContain('q.evidence');
    expect(statement.text).not.toContain('a.reason');
    expect(statement.values).toEqual(expect.arrayContaining(["org","user","2026-12-29"]));
  });
  it("builds only the currently authorized personal source projections",async()=>{
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([{sourceCounts:{CAPA:0},priorityCounts:{},total:0,matched:0,items:[]}]);
    const data=await listMyWork({...context,grants:[{permission:"quality_event.read",scopeType:"ORGANIZATION",scopeId:null}]},filter,now);
    expect(data.availableSources).toEqual(["CAPA","RISK_REVIEW"]);
    const statement=query.mock.calls[2][0];
    expect(statement.text).toContain('"QualityCapaAction"');
    expect(statement.text).toContain('"RiskAssessment"');
    expect(statement.text).not.toContain('"QaPlan"');
    expect(statement.text).not.toContain('"DocumentReviewTask"');
    expect(statement.text).not.toContain('"TrainingAssignment"');
    expect(statement.values).toContain("org");
    expect(statement.values).toContain("user");
  });
});


describe("supervisor work projection",()=>{
  const supervisor={...context,grants:["quality_event.read","quality_event.manage"].map(permission=>({permission,scopeType:"ORGANIZATION" as const,scopeId:null}))};
  const result={sourceCounts:{CAPA:1},priorityCounts:{ATTENTION:1},total:1,matched:1,items:[]};
  it("denies an unauthorized source, scope, personnel filter and revoked permissions before any query",async()=>{
    await expect(listSupervisorWork(context,filter,now)).rejects.toThrow("Access denied");
    await expect(listSupervisorWork(supervisor,{...filter,source:"TRAINING"},now)).rejects.toThrow("Access denied");
    await expect(listSupervisorWork(supervisor,{...filter,employeeId:"other"},now)).rejects.toThrow("Access denied");
    await expect(listSupervisorWork({...supervisor,userState:"SUSPENDED"},filter,now)).rejects.toThrow("Access denied");
    await expect(listSupervisorWork({...supervisor,grants:supervisor.grants.slice(0,1)},filter,now)).rejects.toThrow("Access denied");
    expect(transaction).not.toHaveBeenCalled();
  });
  it("runs only approved source tables and never joins a personnel directory without authority",async()=>{
    query.mockResolvedValueOnce([result]);
    const data=await listSupervisorWork(supervisor,filter,now);
    expect(data.availableSources).toEqual(["CAPA","RISK_REVIEW"]);
    expect(data.personnelFilters).toBe(false);
    const statement=query.mock.calls[0][0];
    expect(statement.text).toContain('"QualityCapaAction"');
    expect(statement.text).toContain('"RiskAssessment"');
    expect(statement.text).not.toContain('"QaPlan"');
    expect(statement.text).not.toContain('"TrainingAssignment"');
    expect(statement.text).not.toContain('"Employee"');
    expect(statement.text).not.toContain('"TrainingEmployeeUserLink"');
    expect(statement.values).toContain("org");
    expect(statement.values).not.toContain("user");
  });
  it("applies personnel filters before classification and aggregation with the same current job",async()=>{
    query.mockResolvedValueOnce([result]).mockResolvedValue([]);
    const data=await listSupervisorWork({...supervisor,grants:[...supervisor.grants,{permission:"personnel.read",scopeType:"ORGANIZATION",scopeId:null}]},{...filter,employeeId:"employee",siteId:"site",departmentId:"department"},now);
    expect(data.personnelFilters).toBe(true);
    const statement=query.mock.calls[0][0];
    expect(statement.text).toContain('FROM "EmployeeJobAssignment" j');
    expect(statement.text).toContain('j."organizationId"');
    expect(statement.text).toContain('FROM narrowed');
    expect(statement.values).toEqual(expect.arrayContaining(["org","employee","site","department"]));
    expect(query).toHaveBeenCalledTimes(4);
  });
});
