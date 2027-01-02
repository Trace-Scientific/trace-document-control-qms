import {z} from "zod";
export const pageSize=50,exportLimit=10000;
const page=z.union([z.number().int(),z.string().regex(/^[1-9][0-9]*$/).transform(Number)]).pipe(z.number().int().min(1).max(100000)).default(1);
const statuses=["ACTIVE","INACTIVE","TERMINATED"] as const;
const id=z.uuid();
const count=z.number().int().nonnegative();
export const registerFilters=z.object({status:z.enum(["ALL",...statuses]).default("ALL"),assignment:z.enum(["ALL","ASSIGNED","UNASSIGNED","MISSING_PRIMARY"]).default("ALL"),query:z.string().trim().max(200).default("")}).strict();
export const registerInput=registerFilters.extend({page});
export const exportInput=registerFilters.extend({reason:z.string().trim().min(1).max(500)});
export const detailInput=z.object({detailId:id.transform(value=>value.toLowerCase()),view:z.enum(["ACTIVE","ALL"]).default("ACTIVE"),page}).strict();
export const optionsInput=z.object({jobOptions:z.literal("1")}).strict();
export type Filters=z.infer<typeof registerFilters>;
export type DetailInput=z.infer<typeof detailInput>;
const date=z.iso.date().nullable();
export const employeeRow=z.object({id,employeeNumber:z.string(),firstName:z.string(),lastName:z.string(),status:z.enum(statuses),hireDate:date,terminationDate:date,activeAssignmentCount:count,primaryAssignmentCount:count}).strict().refine(r=>r.primaryAssignmentCount<=r.activeAssignmentCount&&r.primaryAssignmentCount<=1);
const assignmentRow=z.object({id,employeeId:id,jobDescriptionId:id,jobCode:z.string(),jobTitle:z.string(),isPrimary:z.boolean(),assignedAt:z.iso.date(),endedAt:date}).strict();
export const jobOptions=z.array(z.object({id,code:z.string(),title:z.string()}).strict());
export type EmployeeRow=z.infer<typeof employeeRow>;
export type AssignmentRow=z.infer<typeof assignmentRow>;
const counts=z.object({all:count,active:count,inactive:count,terminated:count}).strict();
const observation=z.object({total:count,page:z.number().int().positive(),pageSize:z.literal(pageSize),observedAt:z.iso.datetime(),canManage:z.boolean()});
const registerPage=observation.extend({rows:z.array(employeeRow),filters:registerFilters,counts}).strict();
const detailPage=observation.extend({employee:employeeRow,rows:z.array(assignmentRow),view:z.enum(["ACTIVE","ALL"]),historyCount:count}).strict();
export type RegisterPage=z.infer<typeof registerPage>;
export type DetailPage=z.infer<typeof detailPage>;
export const lastPage=(total:number)=>Math.min(100000,Math.max(1,Math.ceil(total/pageSize)));
export function verifyRegister(value:unknown,filters:Filters,page:number,canManage:boolean){
  const result=registerPage.parse(value);
  if(result.page!==page||(!canManage&&result.canManage)||JSON.stringify(result.filters)!==JSON.stringify(registerFilters.parse(filters))||
    result.counts.all!==result.counts.active+result.counts.inactive+result.counts.terminated||
    result.total!==result.counts[filters.status==="ALL"?"all":filters.status.toLowerCase() as "active"|"inactive"|"terminated"]||
    result.rows.length!==Math.max(0,Math.min(pageSize,result.total-(page-1)*pageSize))||new Set(result.rows.map(r=>r.id)).size!==result.rows.length||
    result.rows.some(r=>(filters.query && /^[\x00-\x7f]+$/.test(filters.query) && ![r.employeeNumber,r.firstName+" "+r.lastName,r.lastName+", "+r.firstName,r.status].some(v=>v.toLowerCase().includes(filters.query.toLowerCase())))||(filters.status!=="ALL"&&r.status!==filters.status)||
      (filters.assignment==="ASSIGNED"&&!r.activeAssignmentCount)||(filters.assignment==="UNASSIGNED"&&r.activeAssignmentCount>0)||
      (filters.assignment==="MISSING_PRIMARY"&&r.primaryAssignmentCount>0)))throw Error("Personnel register response does not match the applied filters.");
  return result;
}
export function verifyDetail(value:unknown,input:DetailInput,canManage:boolean){
  const result=detailPage.parse(value);
  if(result.employee.id!==input.detailId||result.page!==input.page||result.view!==input.view||(!canManage&&result.canManage)||
    result.historyCount<result.employee.activeAssignmentCount||result.total!==(input.view==="ACTIVE"?result.employee.activeAssignmentCount:result.historyCount)||
    result.rows.length!==Math.max(0,Math.min(pageSize,result.total-(input.page-1)*pageSize))||new Set(result.rows.map(r=>r.id)).size!==result.rows.length||
    result.rows.some(r=>r.employeeId!==input.detailId||(input.view==="ACTIVE"&&r.endedAt!==null)||(r.endedAt!==null&&r.endedAt<r.assignedAt)))throw Error("Personnel assignment history does not match the selected employee.");
  return result;
}
