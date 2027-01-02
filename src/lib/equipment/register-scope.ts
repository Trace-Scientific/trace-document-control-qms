import {z} from "zod";
import {equipmentWorklist,filterEquipmentWorklist,type EquipmentWorklistItem} from "./worklist";
export const equipmentViews=["all","holds","clearance-ready","recalls","unavailable","overdue","due-soon","missing-date","calibration-attention","maintenance-attention"] as const;
export const equipmentPageSize=50,equipmentMaxPage=1000000;
const id=z.uuid().transform(v=>v.toLowerCase());
const page=z.union([z.number().int(),z.string().regex(/^[1-9][0-9]*$/).transform(Number)]).pipe(z.number().int().min(1).max(equipmentMaxPage)).default(1);
export const equipmentFilters=z.object({query:z.string().trim().max(200).default(""),view:z.enum(equipmentViews).default("all"),status:z.enum(["","PLANNED","ACTIVE","OUT_OF_SERVICE","RETIRED","NON_RETIRED"]).default(""),equipmentId:id.optional()}).strict();
export const equipmentPageInput=equipmentFilters.extend({page});
export const equipmentExportInput=equipmentFilters.extend({reason:z.string().trim().min(1).max(500)});
export type EquipmentFilters=z.infer<typeof equipmentFilters>;
const count=z.number().int().nonnegative(),date=z.string().refine(v=>Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v).nullable();
const row=z.object({id,equipmentNumber:z.string(),name:z.string(),status:z.enum(["PLANNED","ACTIVE","OUT_OF_SERVICE","RETIRED"]),calibrationRequired:z.boolean(),maintenanceRequired:z.boolean(),nextCalibrationDueAt:date,nextMaintenanceDueAt:date,activeHoldCount:count,readyHoldCount:count,firstReadyHoldId:id.nullable(),openRecallCount:count,usable:z.boolean().nullable()}).strict();
export const equipmentAnalytics=z.object({total:count,active:count,outOfService:count,retired:count,activeHolds:count,calibrationDue30:count,maintenanceDue30:count,serviceFailures90:count}).strict();
const observation=z.object({filters:equipmentFilters,page:z.number().int().positive(),pageSize:z.literal(equipmentPageSize),rows:z.array(row),total:count,hasMore:z.boolean(),observedAt:z.iso.datetime(),today:z.iso.date(),canManage:z.boolean(),analytics:equipmentAnalytics.nullable(),shortcuts:z.object({calibration:count,maintenance:count,holds:count}).strict().nullable()}).strict();
export type EquipmentPage=z.infer<typeof observation>;
export const lastEquipmentPage=(total:number)=>Math.min(equipmentMaxPage,Math.max(1,Math.ceil(total/equipmentPageSize)));
export function equipmentQuery(filters:EquipmentFilters,page:number){
 const f=equipmentFilters.parse(filters);
 return new URLSearchParams({query:f.query,view:f.view,status:f.status,...(f.equipmentId?{equipmentId:f.equipmentId}:{}),page:String(page)}).toString();
}
export function verifyEquipmentPage(value:unknown,filters:EquipmentFilters,page:number,canManage:boolean):EquipmentPage{
 const fail=()=>{throw Error("Equipment response does not match the applied scope. Refresh and retry.");};
 const parsed=observation.safeParse(value);if(!parsed.success)return fail();
 const v=parsed.data,offset=(page-1)*equipmentPageSize;
 if(equipmentQuery(v.filters,v.page)!==equipmentQuery(filters,page)||v.page!==page||v.today!==v.observedAt.slice(0,10)||
 Boolean(filters.equipmentId)!==(v.analytics===null)||Boolean(filters.equipmentId)!==(v.shortcuts===null)||(v.analytics!==null&&v.total>v.analytics.total)||v.rows.length!==Math.max(0,Math.min(v.total-offset,equipmentPageSize))||v.hasMore!==(offset+v.rows.length<v.total)||
 new Set(v.rows.map(r=>r.id)).size!==v.rows.length||Boolean(filters.equipmentId&&v.total>1)||v.canManage&&!canManage||
 (v.shortcuts!==null&&Object.values(v.shortcuts).some(n=>n>v.analytics!.total)))return fail();
 const classifications=equipmentWorklist(v.rows,v.today);
 for(const {item} of classifications){
   if(filters.equipmentId&&item.id!==filters.equipmentId||filters.status==="NON_RETIRED"&&item.status==="RETIRED"||
      item.readyHoldCount>item.activeHoldCount||Boolean(item.firstReadyHoldId)!==(item.readyHoldCount>0))return fail();
   const expectedUsable=item.status==="ACTIVE"&&!item.activeHoldCount&&!item.openRecallCount&&
      (!item.calibrationRequired||!!item.nextCalibrationDueAt&&Date.parse(item.nextCalibrationDueAt)>=Date.parse(v.today))&&
      (!item.maintenanceRequired||!!item.nextMaintenanceDueAt&&Date.parse(item.nextMaintenanceDueAt)>=Date.parse(v.today));
   if(Boolean(item.usable)!==expectedUsable)return fail();
 }
 // SQL and browser case-folding differ for non-ASCII text. Validate the literal
 // search only for ASCII; identity, date, view and permission checks always apply.
 const ascii=/^[\x00-\x7f]*$/.test(filters.query+v.rows.map(r=>r.name+r.equipmentNumber).join(""));
 const matched=filterEquipmentWorklist(classifications,{query:ascii?filters.query:"",view:filters.view,status:filters.status==="NON_RETIRED"?"":filters.status});
 if(matched.length!==v.rows.length)return fail();
 return v;
}
export async function loadEquipmentPage(filters:EquipmentFilters,page:number,canManage:boolean,signal?:AbortSignal){
 const response=await fetch("/api/equipment/register?"+equipmentQuery(filters,page),{cache:"no-store",credentials:"same-origin",signal});
 if(!response.ok)throw Error(response.status===403?"Equipment access denied.":"Equipment register unavailable.");
 return verifyEquipmentPage((await response.json()).data,filters,page,canManage);
}
export async function readExactEquipment(id:string,canManage:boolean,signal?:AbortSignal):Promise<{item:EquipmentWorklistItem|null;canManage:boolean;today:string}>{
 const data=await loadEquipmentPage(equipmentFilters.parse({equipmentId:id}),1,canManage,signal);
 return {item:data.rows[0]??null,canManage:data.canManage,today:data.today};
}
async function digest(data:Uint8Array<ArrayBuffer>|ArrayBuffer){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",data)),n=>n.toString(16).padStart(2,"0")).join("");}
export async function verifyEquipmentCsv(response:Response,filters:EquipmentFilters){
 const expected=response.headers.get("x-content-sha256")??"";
 if(!response.ok||!response.headers.get("content-type")?.startsWith("text/csv")||!response.headers.get("content-disposition")?.startsWith("attachment;")||!/^[a-f0-9]{64}$/.test(expected)||
 response.headers.get("x-equipment-register-scope-sha256")!==await digest(new TextEncoder().encode(equipmentQuery(filters,1))))throw Error("Equipment export scope could not be verified.");
 const blob=await response.blob();if(await digest(await blob.arrayBuffer())!==expected)throw Error("Equipment export integrity check failed.");
 return blob;
}


const historyEntry=z.object({id,kind:z.enum(["EVENT","LIFECYCLE","SERVICE","AUDIT"]),occurredAt:z.iso.datetime(),label:z.string(),summary:z.string(),hasEvidence:z.boolean()}).strict();
const historyPage=z.object({equipmentId:id,page:z.number().int().positive(),pageSize:z.literal(equipmentPageSize),total:count,hasMore:z.boolean(),rows:z.array(historyEntry),canReviewQuality:z.boolean()}).strict();
export type EquipmentHistoryPage=z.infer<typeof historyPage>;
export function verifyEquipmentHistory(value:unknown,equipmentId:string,page:number):EquipmentHistoryPage{
 const v=historyPage.parse(value),offset=(page-1)*equipmentPageSize;
 if(v.equipmentId!==equipmentId||v.page!==page||v.rows.length!==Math.max(0,Math.min(v.total-offset,equipmentPageSize))||v.hasMore!==(offset+v.rows.length<v.total)||new Set(v.rows.map(r=>r.kind+":"+r.id)).size!==v.rows.length||
 v.rows.some((r,i)=>i>0&&Date.parse(r.occurredAt)>Date.parse(v.rows[i-1].occurredAt)))throw Error("Equipment history scope could not be verified.");
 return v;
}
