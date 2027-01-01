import {createHash} from "node:crypto";
import {Prisma} from "@prisma/client";
import {z} from "zod";
import {db} from "../db";
import {financialCsv} from "../billing/financial-download";
import {evaluateAuthorization,requireAuthorization,type AuthorizationContext} from "../security/authorization";
import {assignmentRegisterPageInput,assignmentRegisterExportInput,assignmentRegisterPageSize,assignmentRegisterExportLimit,
  type AssignmentRegisterFilters,type AssignmentRegisterRow} from "./assignment-register-scope";
import {trainingVerificationEvidenceJoin} from "./verification-evidence-sql";
export class AssignmentRegisterExportLimit extends Error {}
type Visibility={employeeNamesVisible:boolean;verificationVisible:boolean};
type Row=Omit<AssignmentRegisterRow,"assignedAt"|"dueAt">&{assignedAt:Date;dueAt:Date|null};
function access(context:AuthorizationContext,filters:AssignmentRegisterFilters,exporting:boolean):Visibility{
  const organizationId=context.organizationId;
  requireAuthorization(context,{organizationId,permission:"training.read"});
  if(exporting||filters.status==="AWAITING_VERIFICATION")requireAuthorization(context,{organizationId,permission:"training.manage"});
  return {employeeNamesVisible:evaluateAuthorization(context,{organizationId,permission:"personnel.read"}).allowed,
    verificationVisible:evaluateAuthorization(context,{organizationId,permission:"training.manage"}).allowed};
}
export function assignmentRegisterStateSql(){
  const today=Prisma.sql`(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date`;
  return Prisma.sql`CASE WHEN a.status<>'ASSIGNED' THEN a.status::text WHEN a."dueAt" IS NULL THEN 'UNSCHEDULED'
    WHEN a."dueAt"<${today} THEN 'OVERDUE' WHEN a."dueAt"<=${today}+30 THEN 'DUE_SOON' ELSE 'ASSIGNED' END`;
}
export function assignmentRegisterQuerySql(organizationId:string,filters:AssignmentRegisterFilters,visibility:Visibility){
  const employeeLabel=visibility.employeeNamesVisible?Prisma.sql`e."employeeNumber" || ' · ' || e."lastName" || ', ' || e."firstName"`:Prisma.sql`NULL::text`;
  const state=assignmentRegisterStateSql();
  const passed=visibility.verificationVisible?Prisma.sql`CASE WHEN a.status='ASSIGNED' THEN COALESCE(evidence.passed,FALSE) ELSE NULL END`:Prisma.sql`NULL::boolean`;
  const searchable=Prisma.sql`concat_ws(' ',a."employeeId"::text,${employeeLabel},c.code,c.title,a.id::text)`;
  const words=filters.query.split(/\s+/u).filter(Boolean);
  const filterStatus=filters.status==="ALL"?Prisma.empty:filters.status==="OPEN"?Prisma.sql`AND a.status='ASSIGNED'`:filters.status==="AWAITING_VERIFICATION"?Prisma.sql`AND (${passed}) IS TRUE`:Prisma.sql`AND (${state})=${filters.status}`;
  const scope=Prisma.sql`FROM "TrainingAssignment" a
    JOIN "Employee" e ON e."organizationId"=a."organizationId" AND e.id=a."employeeId"
    JOIN "TrainingCourse" c ON c."organizationId"=a."organizationId" AND c.id=a."courseId"
    LEFT JOIN "TrainingCoursePublishedVersion" p ON p."organizationId"=a."organizationId" AND p."courseId"=a."courseId" AND p.id=a."publishedVersionId"
    ${visibility.verificationVisible?trainingVerificationEvidenceJoin(true):Prisma.empty}
    WHERE a."organizationId"=${organizationId}::uuid
    ${filters.assignmentId?Prisma.sql`AND a.id=${filters.assignmentId}::uuid`:Prisma.empty}
    ${filters.employeeId?Prisma.sql`AND a."employeeId"=${filters.employeeId}::uuid`:Prisma.empty}
    ${filters.courseId?Prisma.sql`AND a."courseId"=${filters.courseId}::uuid`:Prisma.empty}
    ${filterStatus}
    ${words.length?Prisma.sql`AND ${Prisma.join(words.map(word=>Prisma.sql`strpos(lower(${searchable}),lower(${word}))>0`)," AND ")}`:Prisma.empty}`;
  const columns=Prisma.sql`a.id,a."employeeId",a."courseId",a."assignedAt",a."dueAt",a.status::text AS status,
    ${state} AS state,a."cancelReason",a."dueDateVersion",a."publishedVersionId",p.version AS "publishedVersion",
    ${employeeLabel} AS "employeeLabel",c.code AS "courseCode",c.title AS "courseTitle",${passed} AS "hasPassingAssessment"`;
  return {scope,columns};
}
async function read(tx:Prisma.TransactionClient,organizationId:string,filters:AssignmentRegisterFilters,visible:Visibility,limit:number,offset:number){
  const {scope,columns}=assignmentRegisterQuerySql(organizationId,filters,visible);
  const [count]=await tx.$queryRaw<{total:number;observedAt:Date}[]>(Prisma.sql`SELECT count(*)::int AS total,CURRENT_TIMESTAMP AS "observedAt" ${scope}`);
  const rows=await tx.$queryRaw<Row[]>(Prisma.sql`SELECT ${columns} ${scope} ORDER BY a."assignedAt" DESC,a.id LIMIT ${limit} OFFSET ${offset}`);
  return {rows,total:count.total,observedAt:count.observedAt,asOf:count.observedAt.toISOString().slice(0,10),filters,...visible};
}
export async function readTrainingAssignmentRegister(context:AuthorizationContext,input:z.infer<typeof assignmentRegisterPageInput>){
  const {page,...filters}=assignmentRegisterPageInput.parse(input),visible=access(context,filters,false),offset=(page-1)*assignmentRegisterPageSize;
  return db.$transaction(async tx=>{
    const result=await read(tx,context.organizationId,filters,visible,assignmentRegisterPageSize,offset);
    return {...result,page,pageSize:assignmentRegisterPageSize,hasMore:offset+result.rows.length<result.total};
  },{isolationLevel:"RepeatableRead"});
}
export function assignmentRegisterCsv(rows:Row[],observedAt:Date){
  return financialCsv([["Assignment ID","Employee reference","Course code","Course title","Assigned date (UTC)","Due date (UTC)","Lifecycle status",
    "Due state","Deadline version","Assigned publication version","Exact passing assessment (open assignments)","Observed at (UTC)"],
  ...rows.map(r=>[r.id,r.employeeLabel??r.employeeId,r.courseCode,r.courseTitle,r.assignedAt.toISOString().slice(0,10),r.dueAt?.toISOString().slice(0,10),
    r.status,r.state,r.dueDateVersion,r.publishedVersion,r.hasPassingAssessment===null?"":r.hasPassingAssessment?"Yes":"No",observedAt])]);
}
export async function exportTrainingAssignmentRegister(context:AuthorizationContext,input:z.infer<typeof assignmentRegisterExportInput>){
  const {reason,...filters}=assignmentRegisterExportInput.parse(input),visible=access(context,filters,true);
  return db.$transaction(async tx=>{
    const result=await read(tx,context.organizationId,filters,visible,assignmentRegisterExportLimit+1,0);
    if(result.total>assignmentRegisterExportLimit)throw new AssignmentRegisterExportLimit("More than 10,000 assignments match. Narrow the filters before exporting.");
    const csv=assignmentRegisterCsv(result.rows,result.observedAt),sha256=createHash("sha256").update(csv).digest("hex");
    await tx.auditEvent.create({data:{organizationId:context.organizationId,actorUserId:context.userId,action:"TRAINING_ASSIGNMENT_REGISTER_EXPORTED",
      entityType:"Organization",entityId:context.organizationId,reason,newHash:sha256,metadata:{status:filters.status,
        assignmentId:filters.assignmentId??null,employeeId:filters.employeeId??null,courseId:filters.courseId??null,
        querySha256:filters.query?createHash("sha256").update(filters.query).digest("hex"):null,
        ...visible,rowCount:result.rows.length,asOf:result.asOf,observedAt:result.observedAt.toISOString(),sha256}}});
    return {csv,sha256};
  },{isolationLevel:"RepeatableRead"});
}
