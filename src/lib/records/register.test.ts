import { beforeEach,describe,expect,it,vi } from "vitest";
import { exportRecordRegister,readRecordRegister,readRecordTypeOptions,recordRegisterExportInput,recordRegisterPage } from "./register";
import type { AuthorizationContext } from "../security/authorization";
const {query,audit,transaction}=vi.hoisted(()=>({query:vi.fn(),audit:vi.fn(),transaction:vi.fn()}));
vi.mock("../db",()=>({db:{$transaction:transaction,$queryRaw:query}}));
const organizationId="11111111-1111-4111-8111-111111111111";
const userId="22222222-2222-4222-8222-222222222222";
const actor:AuthorizationContext={organizationId,userId,userState:"ACTIVE",grants:["record.read","record.export"].map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};
const row={id:"record",recordTypeId:"type",recordNumber:"R-01",title:"=synthetic",typeCode:"SYNTH",typeName:"Synthetic",status:"ACTIVE",occurredAt:null,createdAt:new Date("2026-12-01T00:00:00Z"),hasFile:true,fileAvailable:true,retentionState:"HELD",activeHoldCount:1,retentionPolicyCount:2,retentionEligibleAt:new Date("2027-01-01T00:00:00Z")};
const observedAt=new Date("2026-12-31T06:00:00Z");
beforeEach(()=>{vi.resetAllMocks();transaction.mockImplementation(fn=>fn({$queryRaw:query,auditEvent:{create:audit}}));});
describe("regulated record register",()=>{
  it("rejects unreadable or scoped users before querying/exporting",async()=>{
    await expect(readRecordRegister({...actor,grants:[]},recordRegisterPage.parse({}))).rejects.toThrow("Access denied");
    await expect(exportRecordRegister({...actor,grants:[actor.grants[0]]},recordRegisterExportInput.parse({reason:"reason"}))).rejects.toThrow("Access denied");
    expect(transaction).not.toHaveBeenCalled();
  });
  it("uses authenticated organization, exact filter, and bounded page",async()=>{
    query.mockResolvedValueOnce([{total:260,observedAt}]).mockResolvedValueOnce([row]);
    expect(await readRecordRegister(actor,recordRegisterPage.parse({query:"100%",retention:"HELD",page:6}))).toMatchObject({total:260,page:6,rows:[row]});
    expect(query.mock.calls[1][0].values).toContain(organizationId);
    expect(query.mock.calls[1][0].values).toContain("100%");
    expect(query.mock.calls[1][0].values).toContain(250);
    expect(query.mock.calls[0][0].values).toContain("HELD");expect(query.mock.calls[1][0].values).toContain("HELD");
    expect(query.mock.calls[1][0].sql).toContain("retention.classification");
    expect(query.mock.calls[1][0].sql).toContain('f."organizationId"=q."organizationId"');
    expect(query.mock.calls[1][0].sql).not.toContain('q."fileId" AS');
  });
  it("loads only scoped record type choices and rejects a user without read access",async()=>{
    query.mockResolvedValueOnce([{id:"type",code:"SYNTH",name:"Synthetic",active:true}]);
    expect(await readRecordTypeOptions(actor)).toEqual([{id:"type",code:"SYNTH",name:"Synthetic",active:true}]);
    expect(query.mock.calls[0][0].values).toContain(organizationId);
    await expect(readRecordTypeOptions({...actor,grants:[]})).rejects.toThrow("Access denied");
    expect(query).toHaveBeenCalledTimes(1);
  });
  it("binds exact record identity in count, rows and audited export",async()=>{
    const recordId="33333333-3333-4333-8333-333333333333";
    query.mockResolvedValueOnce([{total:1,observedAt}]).mockResolvedValueOnce([row]);
    await readRecordRegister(actor,recordRegisterPage.parse({recordId}));
    for(const [sql] of query.mock.calls){expect(sql.sql).toContain("q.id=");expect(sql.values).toContain(recordId);expect(sql.values).toContain(organizationId);}
    expect(recordRegisterPage.safeParse({recordId:"invalid"}).success).toBe(false);
    query.mockResolvedValueOnce([{total:1,observedAt}]).mockResolvedValueOnce([row]);
    await exportRecordRegister(actor,recordRegisterExportInput.parse({recordId,reason:"Exact record review"}));
    expect(audit).toHaveBeenCalledWith({data:expect.objectContaining({metadata:expect.objectContaining({recordId,rowCount:1})})});
  });
  it("exports formula-safe metadata, records digest, and excludes file identifiers",async()=>{
    query.mockResolvedValueOnce([{total:1,observedAt}]).mockResolvedValueOnce([row]);
    const output=await exportRecordRegister(actor,recordRegisterExportInput.parse({query:"synthetic",retention:"HELD",reason:"Inspection"}));
    expect(output.csv).toContain("'=synthetic");expect(output.csv).not.toContain("private-file-id");expect(output.csv).toContain('"HELD","1","2"');
    expect(audit).toHaveBeenCalledWith({data:expect.objectContaining({newHash:output.sha256,reason:"Inspection",metadata:expect.objectContaining({rowCount:1,sha256:output.sha256,retention:"HELD",observedAt:observedAt.toISOString()})})});
  });
  it("refuses an incomplete export and invalid dates or empty reason",async()=>{
    query.mockResolvedValueOnce([{total:10001,observedAt}]).mockResolvedValueOnce([]);
    await expect(exportRecordRegister(actor,recordRegisterExportInput.parse({reason:"Inspection"}))).rejects.toThrow("Narrow filters");
    expect(audit).not.toHaveBeenCalled();
    expect(recordRegisterPage.safeParse({start:"2026-11-30",end:"2026-11-01"}).success).toBe(false);
    expect(recordRegisterExportInput.safeParse({reason:" "}).success).toBe(false);
    expect(recordRegisterPage.safeParse({retention:"UNKNOWN"}).success).toBe(false);
  });
});
