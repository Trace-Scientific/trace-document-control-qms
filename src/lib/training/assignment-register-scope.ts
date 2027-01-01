import {z} from "zod";

export const assignmentRegisterStatuses=["ALL","OPEN","ASSIGNED","OVERDUE","DUE_SOON","UNSCHEDULED","AWAITING_VERIFICATION","COMPLETED","CANCELLED"] as const;
export type AssignmentRegisterStatus=typeof assignmentRegisterStatuses[number];
export const assignmentRegisterPageSize=50,assignmentRegisterExportLimit=10000,assignmentRegisterMaxPage=100000;
export const assignmentRegisterFilters=z.object({
  status:z.enum(assignmentRegisterStatuses).default("ALL"),query:z.string().trim().max(200).default(""),
  assignmentId:z.uuid().optional(),employeeId:z.uuid().optional(),courseId:z.uuid().optional(),
}).strict();
export const assignmentRegisterPageInput=assignmentRegisterFilters.extend({page:z.coerce.number().int().min(1).max(assignmentRegisterMaxPage).default(1)});
export const assignmentRegisterExportInput=assignmentRegisterFilters.extend({reason:z.string().trim().min(1).max(500)});
export type AssignmentRegisterFilters=z.infer<typeof assignmentRegisterFilters>;
export type AssignmentRegisterRow={
  id:string;employeeId:string;courseId:string;assignedAt:string;dueAt:string|null;
  status:"ASSIGNED"|"COMPLETED"|"CANCELLED";state:"ASSIGNED"|"OVERDUE"|"DUE_SOON"|"UNSCHEDULED"|"COMPLETED"|"CANCELLED";
  cancelReason:string|null;dueDateVersion:number;publishedVersionId:string|null;publishedVersion:number|null;
  employeeLabel:string|null;courseCode:string;courseTitle:string;hasPassingAssessment:boolean|null;
};
export type AssignmentRegisterPage={
  rows:AssignmentRegisterRow[];total:number;page:number;pageSize:number;hasMore:boolean;
  filters:AssignmentRegisterFilters;observedAt:string;asOf:string;employeeNamesVisible:boolean;verificationVisible:boolean;
};
export function assignmentRegisterQuery(filters:AssignmentRegisterFilters,page:number){
  const f=assignmentRegisterFilters.parse(filters);
  return new URLSearchParams({status:f.status,query:f.query,page:String(page),...(f.assignmentId?{assignmentId:f.assignmentId}:{}),
    ...(f.employeeId?{employeeId:f.employeeId}:{}),...(f.courseId?{courseId:f.courseId}:{})}).toString();
}
export function assignmentRegisterPageCount(total:number){return Math.min(assignmentRegisterMaxPage,Math.max(1,Math.ceil(total/assignmentRegisterPageSize)));}
export function trainingAssignmentState(status:AssignmentRegisterRow["status"],dueAt:string|null,asOf:string):AssignmentRegisterRow["state"]{
  if(status!=="ASSIGNED")return status;
  if(!dueAt)return "UNSCHEDULED";
  const date=dueAt.slice(0,10);
  if(date<asOf)return "OVERDUE";
  const end=new Date(Date.parse(asOf+"T00:00:00.000Z")+30*86400000).toISOString().slice(0,10);
  return date<=end?"DUE_SOON":"ASSIGNED";
}
const timestamp=z.iso.datetime({offset:true});
const rowSchema=z.object({
  id:z.uuid(),employeeId:z.uuid(),courseId:z.uuid(),assignedAt:timestamp,dueAt:timestamp.nullable(),
  status:z.enum(["ASSIGNED","COMPLETED","CANCELLED"]),state:z.enum(["ASSIGNED","OVERDUE","DUE_SOON","UNSCHEDULED","COMPLETED","CANCELLED"]),
  cancelReason:z.string().nullable(),dueDateVersion:z.number().int().nonnegative(),publishedVersionId:z.uuid().nullable(),publishedVersion:z.number().int().positive().nullable(),
  employeeLabel:z.string().nullable(),courseCode:z.string().min(1),courseTitle:z.string().min(1),hasPassingAssessment:z.boolean().nullable(),
}).strict();
const observation=z.object({rows:z.array(rowSchema),total:z.number().int().nonnegative(),page:z.number().int().positive(),
  pageSize:z.literal(assignmentRegisterPageSize),hasMore:z.boolean(),filters:assignmentRegisterFilters,observedAt:timestamp,asOf:z.iso.date(),
  employeeNamesVisible:z.boolean(),verificationVisible:z.boolean()}).strict();
export function verifyAssignmentRegisterPage(value:unknown,filters:AssignmentRegisterFilters,page:number,canManage:boolean):AssignmentRegisterPage{
  const result=observation.safeParse(value),fail=()=>{throw Error("Assignment register response does not match the applied filters. Refresh to retry.");};
  if(!result.success)return fail();
  const v=result.data,offset=(page-1)*assignmentRegisterPageSize;
  if(assignmentRegisterQuery(v.filters,page)!==assignmentRegisterQuery(filters,page)||v.page!==page||
    v.asOf!==v.observedAt.slice(0,10)||v.rows.length!==Math.max(0,Math.min(v.pageSize,v.total-offset))||
    v.hasMore!==(offset+v.rows.length<v.total)||(!canManage&&v.verificationVisible)||
    (filters.status==="AWAITING_VERIFICATION"&&!v.verificationVisible)||new Set(v.rows.map(r=>r.id)).size!==v.rows.length)return fail();
  if(v.rows.some(r=>r.state!==trainingAssignmentState(r.status,r.dueAt,v.asOf)||
    (filters.assignmentId&&r.id!==filters.assignmentId)||(filters.employeeId&&r.employeeId!==filters.employeeId)||(filters.courseId&&r.courseId!==filters.courseId)||
    (!v.employeeNamesVisible&&r.employeeLabel!==null)||(!v.verificationVisible&&r.hasPassingAssessment!==null)||
    (r.hasPassingAssessment===true&&(r.status!=="ASSIGNED"||!r.publishedVersionId))||
    (r.status!=="ASSIGNED"&&r.hasPassingAssessment!==null)||
    (filters.status==="AWAITING_VERIFICATION"?r.hasPassingAssessment!==true:filters.status==="OPEN"?r.status!=="ASSIGNED":filters.status!=="ALL"&&r.state!==filters.status)))return fail();
  return v;
}
