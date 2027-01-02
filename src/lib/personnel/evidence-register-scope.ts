import {z} from "zod";
import {evidenceStatus} from "./evidence-renewal";
export const evidencePageSize=50,evidenceExportLimit=10000;
export const evidenceKind=z.enum(["credential","qualification"]);
export type EvidenceKind=z.infer<typeof evidenceKind>;
const id=z.uuid().transform(v=>v.toLowerCase());
const view=z.enum(["CURRENT","DUE","ALL"]);
const base=z.object({kind:evidenceKind,view:view.default("CURRENT"),query:z.string().trim().max(200).default(""),employeeId:id.optional()}).strict();
const page=z.union([z.number().int(),z.string().regex(/^[1-9][0-9]*$/).transform(Number)]).pipe(z.number().int().min(1).max(100000)).default(1);
export const evidenceFilters=base.extend({recordId:id.optional()}).refine(v=>!v.recordId||(v.view==="ALL"&&!v.query&&!v.employeeId),"Exact evidence focus may not be combined with other filters.");
export const evidencePageInput=base.extend({recordId:id.optional(),page}).refine(v=>!v.recordId||(v.view==="ALL"&&!v.query&&!v.employeeId&&v.page===1),"Exact evidence focus may not be combined with other filters.");
export const evidenceExportInput=base.extend({reason:z.string().trim().min(1).max(500)});
export type EvidenceFilters=z.infer<typeof evidenceFilters>;
const count=z.number().int().nonnegative(),date=z.iso.date().nullable();
const state=z.enum(["RENEWED","NOT YET EFFECTIVE","NO EXPIRATION RECORDED","EXPIRED","DUE WITHIN 30 DAYS","IN DATE"]);
export const evidenceRow=z.object({
  id,employeeId:id,employeeNumber:z.string(),firstName:z.string(),lastName:z.string(),employeeStatus:z.enum(["ACTIVE","INACTIVE","TERMINATED"]),type:z.string().min(1),
  credentialNumber:z.string().nullable(),issuingAuthority:z.string().nullable(),qualificationScope:z.string().nullable(),effectiveAt:date,expiresAt:date,
  renewsId:id.nullable(),successorId:id.nullable(),hasEvidence:z.boolean(),state,
}).strict();
export type EvidenceRow=z.infer<typeof evidenceRow>;
const observation=z.object({filters:evidenceFilters,rows:z.array(evidenceRow),counts:z.object({all:count,current:count,due:count}).strict(),total:count,page:z.number().int().positive(),pageSize:z.literal(evidencePageSize),observedAt:z.iso.datetime(),asOf:z.iso.date(),canManage:z.boolean()}).strict();
export type EvidencePage=z.infer<typeof observation>;
export const evidenceLastPage=(total:number)=>Math.min(100000,Math.max(1,Math.ceil(total/evidencePageSize)));
export function evidenceQuery(filters:EvidenceFilters,page:number){
  const f=evidenceFilters.parse(filters);
  return new URLSearchParams({kind:f.kind,view:f.view,query:f.query,...(f.employeeId?{employeeId:f.employeeId}:{}),...(f.recordId?{recordId:f.recordId}:{}),page:String(page)}).toString();
}
export function canRenewEvidence(row:EvidenceRow,asOf:string){
  return row.employeeStatus!=="TERMINATED"&&!!row.expiresAt&&!row.successorId&&row.state!=="NOT YET EFFECTIVE"&&(!row.effectiveAt||row.effectiveAt<asOf);
}
export function verifyEvidencePage(payload:unknown,filters:EvidenceFilters,page:number,canManage:boolean):EvidencePage {
  const result=observation.safeParse(payload);
  const fail=()=>{throw Error("Personnel evidence response does not match the applied scope. Refresh and retry.");};
  if(!result.success)return fail();
  const v=result.data;
  if(evidenceQuery(v.filters,v.page)!==evidenceQuery(filters,page)||v.page!==page||v.asOf!==v.observedAt.slice(0,10)||(!canManage&&v.canManage)||
    v.counts.due>v.counts.current||v.counts.current>v.counts.all||v.total!==v.counts[filters.view.toLowerCase() as "current"|"due"|"all"]||
    v.rows.length!==Math.max(0,Math.min(evidencePageSize,v.total-(page-1)*evidencePageSize))||new Set(v.rows.map(r=>r.id)).size!==v.rows.length||
    (filters.recordId&&v.total>1))return fail();
  if(v.rows.some(r=>{
    const expected=evidenceStatus(r,r.effectiveAt,v.asOf,new Map(r.successorId?[[r.id,r.successorId]]:[]));
    const searchable=[r.employeeNumber,r.firstName,r.lastName,r.lastName+", "+r.firstName,r.type].join(" ");
    const literalMismatch=/^[\x00-\x7f]*$/.test(searchable+filters.query)&&filters.query.split(/\s+/u).filter(Boolean).some(term=>!searchable.toLowerCase().includes(term.toLowerCase()));
    return literalMismatch||r.state!==expected||r.renewsId===r.id||r.successorId===r.id||r.renewsId!==null&&r.renewsId===r.successorId||
      (r.effectiveAt&&r.expiresAt&&r.effectiveAt>r.expiresAt)||
      (filters.kind==="credential"?r.qualificationScope!==null:(!r.effectiveAt||r.credentialNumber!==null||r.issuingAuthority!==null))||
      (filters.recordId&&r.id!==filters.recordId)||(filters.employeeId&&r.employeeId!==filters.employeeId)||
      (filters.view==="CURRENT"&&r.state==="RENEWED")||(filters.view==="DUE"&&(r.employeeStatus!=="ACTIVE"||!["EXPIRED","DUE WITHIN 30 DAYS"].includes(r.state)));
  }))return fail();
  return v;
}
