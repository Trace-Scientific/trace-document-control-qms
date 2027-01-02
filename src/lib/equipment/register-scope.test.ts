import {describe,expect,it} from "vitest";
import {createHash} from "node:crypto";
import {equipmentFilters,equipmentPageInput,equipmentExportInput,equipmentQuery,verifyEquipmentPage,verifyEquipmentCsv,verifyEquipmentHistory} from "./register-scope";

const id="11111111-1111-4111-8111-111111111111",foreign="22222222-2222-4222-8222-222222222222";
const today="2027-01-02",observedAt=today+"T15:00:00.000Z";
const row={id,equipmentNumber:"EQ-001",name:"Analyzer 100%",status:"ACTIVE",calibrationRequired:true,maintenanceRequired:false,nextCalibrationDueAt:"2027-02-01T00:00:00.000Z",nextMaintenanceDueAt:null,activeHoldCount:0,readyHoldCount:0,firstReadyHoldId:null,openRecallCount:0,usable:true};
const analytics={total:1,active:1,outOfService:0,retired:0,activeHolds:0,calibrationDue30:1,maintenanceDue30:0,serviceFailures90:0};
const filters=equipmentFilters.parse({query:"100%",view:"calibration-attention",status:"ACTIVE"});
const good={filters,page:1,pageSize:50,total:1,hasMore:false,rows:[row],today,observedAt,canManage:true,analytics,shortcuts:{calibration:1,maintenance:0,holds:0}};
const digest=(s:string)=>createHash("sha256").update(s).digest("hex");
describe("equipment register scope",()=>{
 it("normalizes explicit filters and refuses malformed or unbounded requests",()=>{
  expect(equipmentPageInput.parse({query:"  100%  ",page:"2",equipmentId:id.toUpperCase()})).toMatchObject({query:"100%",page:2,equipmentId:id});
  for(const input of [{page:"0"},{page:"1.5"},{page:"01"},{page:"1000001"},{organizationId:foreign},{view:"private"},{equipmentId:"not-an-id"},{query:"x".repeat(201)}])expect(equipmentPageInput.safeParse(input).success).toBe(false);
  for(const input of [{reason:"  "},{reason:"ok",page:1},{reason:"x".repeat(501)}])expect(equipmentExportInput.safeParse(input).success).toBe(false);
 });
 it("accepts a bounded exact matching projection and rejects stale scope, duplicate rows and overstatement",()=>{
  expect(verifyEquipmentPage(good,filters,1,true)).toEqual(good);
  for(const v of [{...good,page:2},{...good,today:"2027-01-01"},{...good,hasMore:true},{...good,total:2},{...good,shortcuts:{...good.shortcuts,holds:2}},{...good,rows:[{...row,name:"Other"}]},{...good,rows:[{...row,nextCalibrationDueAt:"2027-02-02T00:00:00.000Z"}]},{...good,rows:[{...row,usable:false}]},{...good,rows:[{...row,readyHoldCount:1}]},{...good,rows:[{...row,activeHoldCount:1}]}])expect(()=>verifyEquipmentPage(v,filters,1,true)).toThrow();
  expect(()=>verifyEquipmentPage(good,filters,1,false)).toThrow();
  expect(verifyEquipmentPage({...good,canManage:false},filters,1,true).canManage).toBe(false);
 });
 it("requires exactly the requested equipment ID and no analytics for direct reads",()=>{
  const exact=equipmentFilters.parse({equipmentId:id}),v={...good,filters:exact,analytics:null,shortcuts:null};
  expect(verifyEquipmentPage(v,exact,1,true).rows[0].id).toBe(id);
  expect(()=>verifyEquipmentPage({...v,rows:[{...row,id:foreign}]},exact,1,true)).toThrow();
  expect(()=>verifyEquipmentPage({...v,analytics},exact,1,true)).toThrow();
  expect(verifyEquipmentPage({...v,rows:[],total:0},exact,1,true).rows).toEqual([]);
 });
 it("distinguishes a missing required date and a retired instrument from non-retired choices",()=>{
  const f=equipmentFilters.parse({status:"NON_RETIRED",view:"missing-date"}),v={...good,filters:f,rows:[{...row,nextCalibrationDueAt:null,usable:null}]};
  expect(verifyEquipmentPage(v,f,1,true).total).toBe(1);
  expect(()=>verifyEquipmentPage({...v,rows:[{...v.rows[0],status:"RETIRED"}]},f,1,true)).toThrow();
 });
 it("verifies applied filter digest and actual CSV bytes",async()=>{
  const csv='"Equipment"\r\n"EQ-001"\r\n';
  const headers={"content-type":"text/csv; charset=utf-8","content-disposition":'attachment; filename="equipment.csv"',"x-content-sha256":digest(csv),"x-equipment-register-scope-sha256":digest(equipmentQuery(filters,1))};
  expect(await (await verifyEquipmentCsv(new Response(csv,{headers}),filters)).text()).toBe(csv);
  await expect(verifyEquipmentCsv(new Response(csv+"tampered",{headers}),filters)).rejects.toThrow("integrity");
  await expect(verifyEquipmentCsv(new Response(csv,{headers}),equipmentFilters.parse({}))).rejects.toThrow("scope");
 });
 it("bounds and scopes history without revealing evidence IDs",()=>{
  const entry={id,kind:"SERVICE",occurredAt:observedAt,label:"SERVICE FAILED",summary:"Synthetic",hasEvidence:true};
  const h={equipmentId:id,page:1,pageSize:50,total:1,hasMore:false,rows:[entry],canReviewQuality:true};
  expect(verifyEquipmentHistory(h,id,1)).toEqual(h);
  for(const v of [{...h,equipmentId:foreign},{...h,hasMore:true},{...h,total:2},{...h,rows:[{...entry,evidenceFileId:foreign}]}])expect(()=>verifyEquipmentHistory(v,id,1)).toThrow();
 });
});
