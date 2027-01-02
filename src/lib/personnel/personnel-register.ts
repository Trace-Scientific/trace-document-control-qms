import {createHash} from "node:crypto";
import {Prisma} from "@prisma/client";
import {z} from "zod";
import {db} from "../db";
import {financialCsv} from "../billing/financial-download";
import {evaluateAuthorization,requireAuthorization,type AuthorizationContext} from "../security/authorization";
import {registerInput,exportInput,detailInput,pageSize,exportLimit,type Filters,type EmployeeRow,type AssignmentRow} from "./personnel-register-scope";
export class PersonnelRegisterLimit extends Error {}
export class PersonnelNotFound extends Error {}
function access(context:AuthorizationContext,manage=false){
  const organizationId=context.organizationId;
  requireAuthorization(context,{organizationId,permission:"personnel.read"});
  if(manage)requireAuthorization(context,{organizationId,permission:"personnel.manage"});
  return evaluateAuthorization(context,{organizationId,permission:"personnel.manage"}).allowed;
}
const columns=Prisma.sql`e.id,e."employeeNumber",e."firstName",e."lastName",e.status::text AS status,
  to_char(e."hireDate",'YYYY-MM-DD') AS "hireDate",to_char(e."terminationDate",'YYYY-MM-DD') AS "terminationDate",a.active AS "activeAssignmentCount",a.primary_count AS "primaryAssignmentCount"`;
export function personnelScope(organizationId:string,filters:Filters,exactId?:string){
  const assignment=filters.assignment==="ASSIGNED"?Prisma.sql`AND a.active>0`:filters.assignment==="UNASSIGNED"?Prisma.sql`AND a.active=0`:filters.assignment==="MISSING_PRIMARY"?Prisma.sql`AND a.primary_count=0`:Prisma.empty;
  const scope=Prisma.sql`FROM "Employee" e LEFT JOIN LATERAL (
    SELECT count(*)::int AS active,count(*) FILTER (WHERE j."isPrimary")::int AS primary_count FROM "EmployeeJobAssignment" j
    WHERE j."organizationId"=e."organizationId" AND j."employeeId"=e.id AND j."endedAt" IS NULL
  ) a ON TRUE WHERE e."organizationId"=${organizationId}::uuid
  ${exactId?Prisma.sql`AND e.id=${exactId}::uuid`:Prisma.empty} ${assignment}
  ${filters.query?Prisma.sql`AND (strpos(lower(e."employeeNumber"),lower(${filters.query}))>0 OR strpos(lower(e."firstName"||' '||e."lastName"),lower(${filters.query}))>0 OR strpos(lower(e."lastName"||', '||e."firstName"),lower(${filters.query}))>0 OR strpos(lower(e.status::text),lower(${filters.query}))>0)`:Prisma.empty}`;
  const selected=Prisma.sql`${scope} ${filters.status==="ALL"?Prisma.empty:Prisma.sql`AND e.status::text=${filters.status}`}`;
  return {scope,selected};
}
async function read(tx:Prisma.TransactionClient,organizationId:string,filters:Filters,limit:number,offset:number){
  const {scope,selected}=personnelScope(organizationId,filters);
  const [counts]=await tx.$queryRaw<{all:number;active:number;inactive:number;terminated:number;observedAt:Date}[]>(Prisma.sql`SELECT count(*)::int AS "all",count(*) FILTER(WHERE e.status='ACTIVE')::int AS active,count(*) FILTER(WHERE e.status='INACTIVE')::int AS inactive,count(*) FILTER(WHERE e.status='TERMINATED')::int AS terminated,CURRENT_TIMESTAMP AS "observedAt" ${scope}`);
  const total=filters.status==="ALL"?counts.all:counts[filters.status.toLowerCase() as "active"|"inactive"|"terminated"];
  const rows=await tx.$queryRaw<EmployeeRow[]>(Prisma.sql`SELECT ${columns} ${selected} ORDER BY e."lastName",e."firstName",e."employeeNumber",e.id LIMIT ${limit} OFFSET ${offset}`);
  const {observedAt,...summary}=counts;
  return {rows,total,counts:summary,observedAt,filters};
}
export async function readPersonnelRegister(context:AuthorizationContext,input:z.infer<typeof registerInput>){
  const {page,...filters}=registerInput.parse(input),canManage=access(context);
  return db.$transaction(async tx=>({...await read(tx,context.organizationId,filters,pageSize,(page-1)*pageSize),page,pageSize,canManage}),{isolationLevel:"RepeatableRead"});
}
export async function readPersonnelDetail(context:AuthorizationContext,input:z.infer<typeof detailInput>){
  const {detailId,view,page}=detailInput.parse(input),canManage=access(context),organizationId=context.organizationId;
  return db.$transaction(async tx=>{
    const {selected}=personnelScope(organizationId,{status:"ALL",assignment:"ALL",query:""},detailId);
    const [employee]=await tx.$queryRaw<EmployeeRow[]>(Prisma.sql`SELECT ${columns} ${selected}`);
    if(!employee)throw new PersonnelNotFound();
    const scope=Prisma.sql`FROM "EmployeeJobAssignment" a JOIN "JobDescription" j ON j."organizationId"=a."organizationId" AND j.id=a."jobDescriptionId"
      WHERE a."organizationId"=${organizationId}::uuid AND a."employeeId"=${detailId}::uuid`;
    const [observation]=await tx.$queryRaw<{historyCount:number;observedAt:Date}[]>(Prisma.sql`SELECT count(*)::int AS "historyCount",CURRENT_TIMESTAMP AS "observedAt" ${scope}`);
    const rows=await tx.$queryRaw<AssignmentRow[]>(Prisma.sql`SELECT a.id,a."employeeId",a."jobDescriptionId",j.code AS "jobCode",j.title AS "jobTitle",a."isPrimary",to_char(a."assignedAt",'YYYY-MM-DD') AS "assignedAt",to_char(a."endedAt",'YYYY-MM-DD') AS "endedAt"
      ${scope} ${view==="ACTIVE"?Prisma.sql`AND a."endedAt" IS NULL`:Prisma.empty} ORDER BY (a."endedAt" IS NOT NULL),a."assignedAt" DESC,a.id LIMIT ${pageSize} OFFSET ${(page-1)*pageSize}`);
    return {employee,rows,...observation,total:view==="ACTIVE"?employee.activeAssignmentCount:observation.historyCount,page,pageSize,view,canManage};
  },{isolationLevel:"RepeatableRead"});
}
export async function readPersonnelJobOptions(context:AuthorizationContext){
  access(context,true);
  return db.$queryRaw<{id:string;code:string;title:string}[]>(Prisma.sql`SELECT id,code,title FROM "JobDescription" WHERE "organizationId"=${context.organizationId}::uuid AND active=true ORDER BY code,id`);
}
export function personnelRegisterCsv(rows:EmployeeRow[],observedAt:Date){
  return financialCsv([["Employee number","First name","Last name","Status","Hire date","Termination date","Active assignments","Active primary assignments","Observed at (UTC)"],...rows.map(r=>[r.employeeNumber,r.firstName,r.lastName,r.status,r.hireDate,r.terminationDate,r.activeAssignmentCount,r.primaryAssignmentCount,observedAt])]);
}
export async function exportPersonnelRegister(context:AuthorizationContext,input:z.infer<typeof exportInput>){
  const {reason,...filters}=exportInput.parse(input);access(context,true);
  return db.$transaction(async tx=>{
    const result=await read(tx,context.organizationId,filters,exportLimit+1,0);
    if(result.total>exportLimit)throw new PersonnelRegisterLimit("More than 10,000 employees match. Narrow the filters before exporting.");
    const csv=personnelRegisterCsv(result.rows,result.observedAt),sha256=createHash("sha256").update(csv).digest("hex");
    await tx.auditEvent.create({data:{organizationId:context.organizationId,actorUserId:context.userId,action:"PERSONNEL_REGISTER_EXPORTED",entityType:"Organization",entityId:context.organizationId,reason,newHash:sha256,metadata:{status:filters.status,assignment:filters.assignment,querySha256:filters.query?createHash("sha256").update(filters.query).digest("hex"):null,rowCount:result.rows.length,observedAt:result.observedAt.toISOString(),sha256}}});
    return {csv,sha256};
  },{isolationLevel:"RepeatableRead"});
}
