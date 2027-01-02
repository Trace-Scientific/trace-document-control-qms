import {describe,it,expect} from "vitest";
import {createHash} from "node:crypto";
import {recordRegisterFilters,recordRegisterPage,recordQuery,verifyRecordPage,verifyRecordRetention,verifyRecordDownload,type RecordCapabilities} from "./register-scope";
const id="11111111-1111-4111-8111-111111111111",typeId="22222222-2222-4222-8222-222222222222",other="33333333-3333-4333-8333-333333333333";
const now="2027-01-01T01:00:00.000Z",occurred="2026-12-31T23:59:59.000Z";
const allowed:RecordCapabilities={canCreate:false,canArchive:true,canExport:true,canConfigureTypes:false,canManageRetention:false};
const filters=recordRegisterFilters.parse({recordId:id,recordTypeId:typeId,query:"synthetic",status:"ACTIVE",retention:"NO_POLICY",start:"2026-12-31",end:"2026-12-31"});
const row={id,recordTypeId:typeId,recordNumber:"REG-01",title:"Synthetic",status:"ACTIVE",occurredAt:occurred,createdAt:now,hasFile:true,fileAvailable:true,typeCode:"LAB",typeName:"Lab",retentionState:"NO_POLICY",activeHoldCount:0,retentionPolicyCount:0,retentionEligibleAt:null};
const page={filters,rows:[row],page:1,pageSize:50,total:1,hasMore:false,observedAt:now,capabilities:allowed};
describe("exact record scope and receipt",()=>{
  it("canonicalizes and validates filter identity, dates and page bounds",()=>{
    expect(recordRegisterPage.parse({recordId:id.toUpperCase(),page:"2"}).page).toBe(2);
    for(const value of [{page:"1.5"},{page:"0"},{page:"1000001"},{start:"0000-01-01"},{start:"2026-02-30"},{start:"2027-01-01",end:"2026-12-31"},{tenantId:other}])
      expect(recordRegisterPage.safeParse(value).success).toBe(false);
    expect(verifyRecordPage(page,filters,1,allowed).rows[0].id).toBe(id);
  });
  it.each([{id:other},{recordTypeId:other},{status:"ARCHIVED"},{title:"Unrelated"},{occurredAt:now},{hasFile:false},{activeHoldCount:1},{retentionPolicyCount:1},{fileId:other}])("rejects mismatched or private row data %j",change=>{
    expect(()=>verifyRecordPage({...page,rows:[{...row,...change}]},filters,1,allowed)).toThrow("scope");
  });
  it("rejects stale filter echoes, inconsistent pagination, and unexpected permissions",()=>{
    for(const change of [{filters:{...filters,query:"different"}},{page:2},{total:2},{hasMore:true},{rows:[]},{capabilities:{...allowed,canManageRetention:true}}])
      expect(()=>verifyRecordPage({...page,...change},filters,1,allowed)).toThrow("scope");
    expect(verifyRecordPage({...page,rows:[],total:0},filters,1,allowed).rows).toEqual([]);
  });
  it("requires exact retention entity and matching active holds and policy identifiers",()=>{
    const detail={entityType:"QualityRecord",entityId:id,state:"HELD",activeHoldIds:[other],retentionPolicyIds:[typeId],retentionEligibleAt:now,observedAt:now,activeHolds:[{id:other,reason:"Preserve",createdAt:now}],policies:[{id:typeId,recordType:"QualityRecord",jurisdiction:null,retentionDays:30}]};
    expect(verifyRecordRetention(detail,id).activeHoldIds).toEqual([other]);
    for(const change of [{entityId:other},{state:"ELIGIBLE"},{activeHoldIds:[typeId]},{retentionPolicyIds:[]},{retentionEligibleAt:null},{activeHolds:[...detail.activeHolds,...detail.activeHolds]}])
      expect(()=>verifyRecordRetention({...detail,...change},id)).toThrow("selected record");
  });
  const bytes="synthetic bytes",digest=createHash("sha256").update(bytes).digest("hex"),scopeDigest=createHash("sha256").update(recordQuery(filters,1)).digest("hex");
  function response(headers:Record<string,string>={},body=bytes){return new Response(body,{headers:{"content-disposition":'attachment; filename="record.pdf"',"x-content-sha256":digest,"x-quality-record-id":id,"content-type":"text/csv","x-record-register-scope-sha256":scopeDigest,...headers}});}
  it("verifies the actual file bytes and exact record identity before download",async()=>{
    expect((await verifyRecordDownload(response(),{kind:"file",recordId:id})).filename).toBe("record.pdf");
    await expect(verifyRecordDownload(response({"x-quality-record-id":other}),{kind:"file",recordId:id})).rejects.toThrow("integrity");
    await expect(verifyRecordDownload(response({}, "modified"),{kind:"file",recordId:id})).rejects.toThrow("integrity");
  });
  it("verifies the matching register scope, CSV media and content digest",async()=>{
    expect(await (await verifyRecordDownload(response(),{kind:"csv",filters})).blob.text()).toBe(bytes);
    await expect(verifyRecordDownload(response(),{kind:"csv",filters:{...filters,recordId:other}})).rejects.toThrow("scope");
    await expect(verifyRecordDownload(response({"content-type":"text/html"}),{kind:"csv",filters})).rejects.toThrow("scope");
    await expect(verifyRecordDownload(response({},"corrupt"),{kind:"csv",filters})).rejects.toThrow("integrity");
  });
});
