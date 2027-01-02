import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "../db";
import { evaluateAuthorization, requireAuthorization, type AuthorizationContext } from "../security/authorization";
import { utcDate, utcDateFilter } from "../billing/utc-date-filter";
import { financialCsv } from "../billing/financial-download";

export const evidenceKinds=["COMPLETIONS","ASSESSMENTS"] as const;
export const evidenceStatuses=["ALL","ATTACHED","AVAILABLE","UNAVAILABLE","MISSING","PASSED","NOT_PASSED","OTHER_VERSION"] as const;
export const evidenceFilters=z.object({
  kind:z.enum(evidenceKinds).default("COMPLETIONS"),
  status:z.enum(evidenceStatuses).default("ALL"),
  query:z.string().trim().max(200).default(""),
  assignmentId:z.string().uuid().optional(),employeeId:z.string().uuid().optional(),courseId:z.string().uuid().optional(),
  start:utcDate.optional(),end:utcDate.optional(),
}).strict().refine(f=>(!f.start||!f.end||f.start<=f.end)&&
  (f.kind==="COMPLETIONS"?["ALL","ATTACHED","AVAILABLE","UNAVAILABLE","MISSING"].includes(f.status):["ALL","PASSED","NOT_PASSED","OTHER_VERSION"].includes(f.status)));
export const evidencePageInput=evidenceFilters.safeExtend({page:z.coerce.number().int().min(1).max(1000000).default(1)});
export const evidenceExportInput=evidenceFilters.safeExtend({reason:z.string().trim().min(1).max(500)});
export type EvidenceFilters=z.infer<typeof evidenceFilters>;
export type TrainingEvidenceKind=EvidenceFilters["kind"];
export type TrainingEvidenceRow={
  id:string;assignmentId:string;employeeId:string;employeeLabel:string|null;courseId:string;courseCode:string;courseTitle:string;
  eventAt:Date;assignmentStatus:string;assignedVersion:number|null;attemptVersion:number|null;
  bindingStatus:"EXACT"|"OTHER_VERSION"|"UNPINNED"|"INCONSISTENT";
  result:string|null;fileName:string|null;attachmentState:"AVAILABLE"|"UNAVAILABLE"|"MISSING"|null;
  passed:boolean|null;scorePercent:number|null;passingScorePercent:number|null;correctCount:number|null;questionCount:number|null;
};
export type TrainingEvidencePage={kind:TrainingEvidenceKind;rows:TrainingEvidenceRow[];total:number;observedAt:Date;page:number;pageSize:number;hasMore:boolean;employeeNamesVisible:boolean};
export const trainingEvidencePageSize=50,trainingEvidenceExportLimit=10000;
export class TrainingEvidenceExportLimit extends Error {}

function getAccess(context:AuthorizationContext,kind:TrainingEvidenceKind,exporting:boolean){
  const organizationId=context.organizationId;
  // Preserve the separate completion and assessment permissions. Exports require both
  // training read and management; no new automatic role or personnel grant is added.
  requireAuthorization(context,{organizationId,permission:kind==="ASSESSMENTS"?"training.manage":"training.read"});
  if(exporting){
    requireAuthorization(context,{organizationId,permission:"training.read"});
    requireAuthorization(context,{organizationId,permission:"training.manage"});
  }
  // The existing manager-only assessment report already exposes employee names;
  // completion history previously obtained them only through Personnel.
  const personnel=evaluateAuthorization(context,{organizationId,permission:"personnel.read"}).allowed;
  return {employeeNamesVisible:kind==="ASSESSMENTS"||personnel,employeeNumbersVisible:personnel};
}

/** One scope and projection for list, matching count, and export. Neither raw test
 * answers, publication contents, file identifiers nor storage data are selected. */
export function trainingEvidenceQuery(organizationId:string,filters:EvidenceFilters,employeeNamesVisible:boolean,employeeNumbersVisible=employeeNamesVisible){
  const attempts=filters.kind==="ASSESSMENTS";
  const employeeLabel=employeeNumbersVisible?Prisma.sql`e."employeeNumber" || ' · ' || e."lastName" || ', ' || e."firstName"`:
    employeeNamesVisible?Prisma.sql`e."firstName" || ' ' || e."lastName"`:Prisma.sql`NULL::text`;
  const eventAt=attempts?Prisma.sql`r."submittedAt"`:Prisma.sql`r."completedAt"`;
  const matchingAssignment=Prisma.sql`a."employeeId"=r."employeeId" AND a."courseId"=r."courseId"`;
  const from=attempts?Prisma.sql`FROM "TrainingAssessmentAttempt" r`:Prisma.sql`FROM "TrainingRecord" r`;
  const ancillary=attempts?Prisma.sql`
    JOIN "TrainingCoursePublishedVersion" v ON v."organizationId"=r."organizationId" AND v."courseId"=r."courseId" AND v.id=r."publishedVersionId"`:
    Prisma.sql`LEFT JOIN "FileObject" f ON f."organizationId"=r."organizationId" AND f.id=r."fileId"`;
  const attachment=Prisma.sql`CASE WHEN r."fileId" IS NULL THEN 'MISSING' WHEN f.status='AVAILABLE' THEN 'AVAILABLE' ELSE 'UNAVAILABLE' END`;
  const versionMatch=attempts?Prisma.sql`CASE WHEN NOT (${matchingAssignment}) THEN 'INCONSISTENT'
    WHEN a."publishedVersionId" IS NULL OR a."publishedVersionId"<>r."publishedVersionId" THEN 'OTHER_VERSION' ELSE 'EXACT' END`:
    Prisma.sql`CASE WHEN NOT (${matchingAssignment}) THEN 'INCONSISTENT' WHEN a."publishedVersionId" IS NULL THEN 'UNPINNED' ELSE 'EXACT' END`;
  const status=filters.status==="ALL"?Prisma.empty:attempts?
    filters.status==="OTHER_VERSION"?Prisma.sql`AND (${versionMatch})<>'EXACT'`:
      Prisma.sql`AND r.passed=${filters.status==="PASSED"}`:
    filters.status==="ATTACHED"?Prisma.sql`AND r."fileId" IS NOT NULL`:Prisma.sql`AND (${attachment})=${filters.status}`;
  const searchable=Prisma.sql`concat_ws(' ',r."employeeId"::text,${employeeLabel},c.code,c.title,r.id::text,${attempts?Prisma.sql`NULL::text`:Prisma.sql`r.result`},r."assignmentId"::text)`;
  const words=filters.query.split(/\s+/u).filter(Boolean);
  const scope=Prisma.sql`${from}
    JOIN "TrainingAssignment" a ON a."organizationId"=r."organizationId" AND a.id=r."assignmentId"
    JOIN "Employee" e ON e."organizationId"=r."organizationId" AND e.id=r."employeeId"
    JOIN "TrainingCourse" c ON c."organizationId"=r."organizationId" AND c.id=r."courseId"
    LEFT JOIN "TrainingCoursePublishedVersion" p ON p."organizationId"=a."organizationId" AND p."courseId"=a."courseId" AND p.id=a."publishedVersionId"
    ${ancillary}
    WHERE r."organizationId"=${organizationId}::uuid
    ${filters.assignmentId?Prisma.sql`AND r."assignmentId"=${filters.assignmentId}::uuid`:Prisma.empty}
    ${filters.employeeId?Prisma.sql`AND r."employeeId"=${filters.employeeId}::uuid`:Prisma.empty}
    ${filters.courseId?Prisma.sql`AND r."courseId"=${filters.courseId}::uuid`:Prisma.empty}
    ${status}
    ${utcDateFilter(eventAt,filters)}
    ${words.length?Prisma.sql`AND ${Prisma.join(words.map(word=>Prisma.sql`strpos(lower(${searchable}),lower(${word}))>0`)," AND ")}`:Prisma.empty}`;
  const detail=attempts?Prisma.sql`v.version AS "attemptVersion",NULL::text AS result,NULL::text AS "fileName",NULL::text AS "attachmentState",r.passed,
    r."scorePercent"::float8 AS "scorePercent",r."passingScorePercent"::float8 AS "passingScorePercent",r."correctCount",r."questionCount"`:
    Prisma.sql`NULL::integer AS "attemptVersion",r.result,f."originalName" AS "fileName",${attachment} AS "attachmentState",NULL::boolean AS passed,
    NULL::float8 AS "scorePercent",NULL::float8 AS "passingScorePercent",NULL::integer AS "correctCount",NULL::integer AS "questionCount"`;
  const columns=Prisma.sql`r.id,r."assignmentId",r."employeeId",${employeeLabel} AS "employeeLabel",r."courseId",c.code AS "courseCode",c.title AS "courseTitle",
    ${eventAt} AS "eventAt",a.status::text AS "assignmentStatus",p.version AS "assignedVersion",${versionMatch} AS "bindingStatus",${detail}`;
  return {scope,columns,eventAt};
}

async function read(tx:Prisma.TransactionClient,organizationId:string,filters:EvidenceFilters,visibility:{employeeNamesVisible:boolean;employeeNumbersVisible:boolean},limit:number,offset:number){
  const {scope,columns,eventAt}=trainingEvidenceQuery(organizationId,filters,visibility.employeeNamesVisible,visibility.employeeNumbersVisible);
  const [count]=await tx.$queryRaw<{total:number;observedAt:Date}[]>(Prisma.sql`SELECT count(*)::int AS total,CURRENT_TIMESTAMP AS "observedAt" ${scope}`);
  const rows=await tx.$queryRaw<TrainingEvidenceRow[]>(Prisma.sql`SELECT ${columns} ${scope} ORDER BY ${eventAt} DESC,r.id LIMIT ${limit} OFFSET ${offset}`);
  return {kind:filters.kind,rows,total:count.total,observedAt:count.observedAt,employeeNamesVisible:visibility.employeeNamesVisible};
}
export async function readTrainingEvidence(context:AuthorizationContext,input:z.infer<typeof evidencePageInput>):Promise<TrainingEvidencePage>{
  const {page,...filters}=evidencePageInput.parse(input);
  const visible=getAccess(context,filters.kind,false),offset=(page-1)*trainingEvidencePageSize;
  return db.$transaction(async tx=>{
    const result=await read(tx,context.organizationId,filters,visible,trainingEvidencePageSize,offset);
    return {...result,page,pageSize:trainingEvidencePageSize,hasMore:offset+result.rows.length<result.total};
  },{isolationLevel:"RepeatableRead"});
}
export function trainingEvidenceCsv(kind:TrainingEvidenceKind,rows:TrainingEvidenceRow[],observedAt:Date){
  const common=["Evidence record ID","Assignment ID","Employee reference","Course code","Course title","Event at (UTC)","Current assignment status","Assigned publication version","Assignment binding"];
  const header=kind==="COMPLETIONS"?[...common,"Recorded result","Attachment status","Attachment name","Observed at (UTC)"]:
    [...common,"Attempt publication version","Recorded outcome","Score (%)","Passing score (%)","Correct count","Question count","Observed at (UTC)"];
  return financialCsv([header,...rows.map(r=>{
    const values=[r.id,r.assignmentId,r.employeeLabel??r.employeeId,r.courseCode,r.courseTitle,r.eventAt,r.assignmentStatus,r.assignedVersion,r.bindingStatus];
    return kind==="COMPLETIONS"?[...values,r.result,r.attachmentState,r.fileName,observedAt]:
      [...values,r.attemptVersion,r.passed?"Passed":"Not passed",r.scorePercent,r.passingScorePercent,r.correctCount,r.questionCount,observedAt];
  })]);
}
export async function exportTrainingEvidence(context:AuthorizationContext,input:z.infer<typeof evidenceExportInput>){
  const {reason,...filters}=evidenceExportInput.parse(input);
  const visible=getAccess(context,filters.kind,true);
  return db.$transaction(async tx=>{
    const result=await read(tx,context.organizationId,filters,visible,trainingEvidenceExportLimit,0);
    if(result.total>trainingEvidenceExportLimit)throw new TrainingEvidenceExportLimit("More than 10,000 records match. Narrow the filters before exporting.");
    const csv=trainingEvidenceCsv(filters.kind,result.rows,result.observedAt),sha256=createHash("sha256").update(csv).digest("hex");
    await tx.auditEvent.create({data:{organizationId:context.organizationId,actorUserId:context.userId,action:"TRAINING_EVIDENCE_HISTORY_EXPORTED",
      entityType:"Organization",entityId:context.organizationId,reason,newHash:sha256,metadata:{kind:filters.kind,status:filters.status,
        assignmentId:filters.assignmentId??null,employeeId:filters.employeeId??null,courseId:filters.courseId??null,
        start:filters.start??null,end:filters.end??null,querySha256:filters.query?createHash("sha256").update(filters.query).digest("hex"):null,
        employeeNamesVisible:visible.employeeNamesVisible,employeeNumbersVisible:visible.employeeNumbersVisible,rowCount:result.rows.length,observedAt:result.observedAt.toISOString(),sha256}}});
    return {kind:filters.kind,csv,sha256,rowCount:result.rows.length};
  },{isolationLevel:"RepeatableRead"});
}
