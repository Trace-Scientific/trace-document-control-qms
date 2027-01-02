import {Prisma} from "@prisma/client";
import {db} from "../db";
import {evaluateAuthorization,requireAuthorization,type AuthorizationContext} from "../security/authorization";
import {assignmentRegisterQuerySql,assignmentRegisterStateSql} from "./assignment-register";
import {assignmentRegisterFilters} from "./assignment-register-scope";
import type {AssignmentCounts,AssignmentSummary} from "./assignment-summary-scope";

type Group=AssignmentCounts&{courseId:string|null;employeeId:string|null};
export function assignmentSummarySql(organizationId:string,employeeNamesVisible:boolean){
  const {scope}=assignmentRegisterQuerySql(organizationId,assignmentRegisterFilters.parse({}),{employeeNamesVisible:false,verificationVisible:false});
  const state=assignmentRegisterStateSql();
  // Only aggregated counts leave the database. No employee IDs are selected or grouped
  // when personnel.read is absent. All status definitions match the paged register.
  return Prisma.sql`SELECT a."courseId",${employeeNamesVisible?Prisma.sql`a."employeeId"`:Prisma.sql`NULL::uuid`} AS "employeeId",
    (count(*) FILTER (WHERE a.status='COMPLETED'))::int AS completed,
    (count(*) FILTER (WHERE a.status='ASSIGNED'))::int AS open,
    (count(*) FILTER (WHERE (${state})='OVERDUE'))::int AS overdue,
    (count(*) FILTER (WHERE (${state})='DUE_SOON'))::int AS "dueSoon",
    (count(*) FILTER (WHERE (${state})='UNSCHEDULED'))::int AS unscheduled,
    (count(*) FILTER (WHERE (${state})='ASSIGNED'))::int AS scheduled
    ${scope} AND a.status<>'CANCELLED'
    GROUP BY GROUPING SETS ((),(a."courseId")${employeeNamesVisible?Prisma.sql`,(a."employeeId")`:Prisma.empty})`;
}
export async function readTrainingAssignmentSummary(context:AuthorizationContext):Promise<AssignmentSummary>{
  const organizationId=context.organizationId;
  requireAuthorization(context,{organizationId,permission:"training.read"});
  const employeeNamesVisible=evaluateAuthorization(context,{organizationId,permission:"personnel.read"}).allowed;
  const verificationVisible=evaluateAuthorization(context,{organizationId,permission:"training.manage"}).allowed;
  return db.$transaction(async tx=>{
    const [{observedAt}]=await tx.$queryRaw<{observedAt:Date}[]>`SELECT CURRENT_TIMESTAMP AS "observedAt"`;
    const groups=await tx.$queryRaw<Group[]>(assignmentSummarySql(organizationId,employeeNamesVisible));
    const counts=(g:Group):AssignmentCounts=>({completed:g.completed,open:g.open,overdue:g.overdue,dueSoon:g.dueSoon,unscheduled:g.unscheduled,scheduled:g.scheduled});
    const overall=groups.find(g=>g.courseId===null&&g.employeeId===null);
    if(!overall)throw Error("Training summary missing total");
    let awaitingVerification:number|null=null;
    if(verificationVisible){
      const {scope}=assignmentRegisterQuerySql(organizationId,assignmentRegisterFilters.parse({status:"AWAITING_VERIFICATION"}),{employeeNamesVisible:false,verificationVisible:true});
      const [result]=await tx.$queryRaw<{total:number}[]>(Prisma.sql`SELECT count(*)::int AS total ${scope}`);
      awaitingVerification=result.total;
    }
    return {counts:counts(overall),byCourse:groups.flatMap(g=>g.courseId?[{id:g.courseId,...counts(g)}]:[]),
      byEmployee:employeeNamesVisible?groups.flatMap(g=>g.employeeId?[{id:g.employeeId,...counts(g)}]:[]):[],
      awaitingVerification,employeeNamesVisible,verificationVisible,observedAt:observedAt.toISOString(),asOf:observedAt.toISOString().slice(0,10)};
  },{isolationLevel:"RepeatableRead"});
}
