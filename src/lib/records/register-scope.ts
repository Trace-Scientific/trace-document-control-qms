import {z} from "zod";
export const recordRetentionFilters=["ALL","HELD","RETAINED","ELIGIBLE","NO_POLICY"] as const;
export type RecordRetentionClassification=Exclude<(typeof recordRetentionFilters)[number],"ALL">;
export const recordPageSize=50,recordMaxPage=1000000;
const id=z.uuid().transform(v=>v.toLowerCase());
const utcDate=z.iso.date().refine(v=>!v.startsWith("0000"));
const page=z.union([z.number().int(),z.string().regex(/^[1-9][0-9]*$/).transform(Number)]).pipe(z.number().int().min(1).max(recordMaxPage)).default(1);
export const recordRegisterFilters=z.object({query:z.string().trim().max(200).default(""),status:z.enum(["ALL","ACTIVE","ARCHIVED"]).default("ALL"),
  retention:z.enum(recordRetentionFilters).default("ALL"),recordTypeId:id.optional(),recordId:id.optional(),start:utcDate.optional(),end:utcDate.optional()}).strict().refine(v=>!v.start||!v.end||v.start<=v.end);
export const recordRegisterPage=recordRegisterFilters.safeExtend({page});
export const recordRegisterExportInput=recordRegisterFilters.safeExtend({reason:z.string().trim().min(1).max(500)});
export type RecordFilters=z.infer<typeof recordRegisterFilters>;
const timestamp=z.iso.datetime(),count=z.number().int().nonnegative();
const states=z.enum(["HELD","RETAINED","ELIGIBLE","NO_POLICY"]);
export const recordRegisterRow=z.object({id,recordTypeId:id,recordNumber:z.string(),title:z.string(),status:z.enum(["ACTIVE","ARCHIVED"]),occurredAt:timestamp.nullable(),createdAt:timestamp,
  hasFile:z.boolean(),fileAvailable:z.boolean(),typeCode:z.string(),typeName:z.string(),retentionState:states,activeHoldCount:count,retentionPolicyCount:count,retentionEligibleAt:timestamp.nullable()}).strict();
export type RecordRow=z.infer<typeof recordRegisterRow>;
export const recordCapabilities=z.object({canCreate:z.boolean(),canArchive:z.boolean(),canExport:z.boolean(),canConfigureTypes:z.boolean(),canManageRetention:z.boolean()}).strict();
export type RecordCapabilities=z.infer<typeof recordCapabilities>;
const observation=z.object({filters:recordRegisterFilters,rows:z.array(recordRegisterRow),page:z.number().int().positive(),pageSize:z.literal(recordPageSize),total:count,
  hasMore:z.boolean(),observedAt:timestamp,capabilities:recordCapabilities}).strict();
export type RecordPage=z.infer<typeof observation>;
export const recordTypeOptions=z.array(z.object({id,code:z.string(),name:z.string(),active:z.boolean()}).strict());
export type RecordTypeOption=z.infer<typeof recordTypeOptions>[number];
export const recordLastPage=(total:number)=>Math.min(recordMaxPage,Math.max(1,Math.ceil(total/recordPageSize)));
export function recordQuery(filters:RecordFilters,page:number){
  const f=recordRegisterFilters.parse(filters);
  return new URLSearchParams({query:f.query,status:f.status,retention:f.retention,...(f.recordTypeId?{recordTypeId:f.recordTypeId}:{}),...(f.recordId?{recordId:f.recordId}:{}),
    ...(f.start?{start:f.start}:{}),...(f.end?{end:f.end}:{}),page:String(page)}).toString();
}
export function classifyRetention(holds:number,policies:number,eligibleAt:string|null,observedAt:string):RecordRetentionClassification{
  if(holds>0)return "HELD";
  if(policies===0)return "NO_POLICY";
  return eligibleAt&&Date.parse(eligibleAt)>Date.parse(observedAt)?"RETAINED":"ELIGIBLE";
}
export function verifyRecordPage(value:unknown,filters:RecordFilters,page:number,allowed:RecordCapabilities):RecordPage{
  const parsed=observation.safeParse(value),fail=()=>{throw Error("Record register response does not match the applied scope. Refresh and retry.");};
  if(!parsed.success)return fail();
  const v=parsed.data,offset=(page-1)*recordPageSize;
  if(recordQuery(v.filters,v.page)!==recordQuery(filters,page)||v.page!==page||v.rows.length!==Math.max(0,Math.min(recordPageSize,v.total-offset))||
    v.hasMore!==(offset+v.rows.length<v.total)||new Set(v.rows.map(r=>r.id)).size!==v.rows.length||(filters.recordId&&v.total>1)||
    (Object.keys(allowed) as (keyof RecordCapabilities)[]).some(k=>v.capabilities[k]&&!allowed[k]))return fail();
  if(v.rows.some(r=>{
    const search=[r.recordNumber,r.title,r.typeCode,r.typeName],mismatch=/^[\x00-\x7f]*$/.test(search.join("")+filters.query)&&!search.some(s=>s.toLowerCase().includes(filters.query.toLowerCase()));
    return mismatch||(filters.recordId&&r.id!==filters.recordId)||(filters.recordTypeId&&r.recordTypeId!==filters.recordTypeId)||
      (filters.status!=="ALL"&&r.status!==filters.status)||(filters.retention!=="ALL"&&r.retentionState!==filters.retention)||
      (filters.start&&(!r.occurredAt||r.occurredAt.slice(0,10)<filters.start))||(filters.end&&(!r.occurredAt||r.occurredAt.slice(0,10)>filters.end))||
      (r.fileAvailable&&!r.hasFile)||(r.retentionPolicyCount===0)!==(r.retentionEligibleAt===null)||r.retentionState!==classifyRetention(r.activeHoldCount,r.retentionPolicyCount,r.retentionEligibleAt,v.observedAt);
  }))return fail();
  return v;
}
const retentionDetail=z.object({entityType:z.literal("QualityRecord"),entityId:id,state:z.enum(["HELD","RETAINED","ELIGIBLE"]),activeHoldIds:z.array(id),retentionPolicyIds:z.array(id),
  retentionEligibleAt:timestamp.nullable(),observedAt:timestamp,
  activeHolds:z.array(z.object({id,reason:z.string(),createdAt:timestamp}).strict()),
  policies:z.array(z.object({id,recordType:z.string(),jurisdiction:z.string().nullable(),retentionDays:z.number().int().positive()}).strict())}).strict();
export type RetentionDetail=z.infer<typeof retentionDetail>;
export function verifyRecordRetention(value:unknown,recordId:string):RetentionDetail{
  const result=retentionDetail.safeParse(value),fail=()=>{throw Error("Retention response does not match the selected record. Refresh and retry.");};
  if(!result.success)return fail();
  const v=result.data;
  const equal=(a:string[],b:string[])=>a.length===b.length&&new Set(a).size===a.length&&new Set(b).size===b.length&&a.every(x=>b.includes(x));
  const state=classifyRetention(v.activeHolds.length,v.policies.length,v.retentionEligibleAt,v.observedAt);
  if(v.entityId!==recordId||!equal(v.activeHoldIds,v.activeHolds.map(h=>h.id))||!equal(v.retentionPolicyIds,v.policies.map(p=>p.id))||
    (v.policies.length===0)!==(v.retentionEligibleAt===null)||v.state!==(state==="NO_POLICY"?"ELIGIBLE":state))return fail();
  return v;
}

async function sha256(bytes: ArrayBuffer | Uint8Array<ArrayBuffer>) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
}
export async function verifyRecordDownload(response:Response,scope:{kind:"file";recordId:string}|{kind:"csv";filters:RecordFilters}){
  const fail=()=>{throw Error("Record download integrity or scope could not be verified.");};
  const disposition=response.headers.get("content-disposition")??"",expected=response.headers.get("x-content-sha256")??"";
  if(!response.ok||!disposition.startsWith("attachment;")||!/^[a-f0-9]{64}$/.test(expected))return fail();
  if(scope.kind==="file"){
    if(response.headers.get("x-quality-record-id")!==scope.recordId)return fail();
  }else if(!response.headers.get("content-type")?.startsWith("text/csv")||
    response.headers.get("x-record-register-scope-sha256")!==await sha256(new TextEncoder().encode(recordQuery(scope.filters,1))))return fail();
  const blob=await response.blob();
  if(await sha256(await blob.arrayBuffer())!==expected)return fail();
  return {blob,filename:scope.kind==="csv"?"trace-qms-record-register.csv":disposition.match(/filename="([a-zA-Z0-9._ ()-]+)"/)?.[1]||"quality-record-export"};
}
