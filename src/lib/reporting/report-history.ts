import {Prisma} from "@prisma/client";
import {z} from "zod";
import {db} from "../db";
import {requireAuthorization,type AuthorizationContext} from "../security/authorization";
import {utcDate,utcDateFilter} from "../billing/utc-date-filter";
import {reportSourceKeys,reportSourceStatusValues,validateReportingParameters,type ReportSourceKey} from "./reporting";
import {allowedReportSources,allowedSourceSql} from "./report-source-access";
import {stableJsonStringify,verifyReportResultDigest} from "./report-integrity";

export const reportHistoryFilters=z.object({
  definitionId:z.string().uuid().optional(),sourceKey:z.enum(reportSourceKeys).optional(),
  state:z.enum(["ALL","UNFINALIZED","FINALIZED"]).default("ALL"),
  query:z.string().trim().max(200).default(""),
  start:utcDate.optional(),end:utcDate.optional(),
}).strict().refine(f=>!f.start||!f.end||f.start<=f.end);
export const reportHistoryPage=reportHistoryFilters.safeExtend({page:z.coerce.number().int().min(1).max(1000000).default(1)});
export const finalizeReportInput=z.object({expectedResultSha256:z.string().regex(/^[a-f0-9]{64}$/),reason:z.string().trim().min(1).max(500)}).strict();
export const reportHistoryPageSize=50;
type Filters=z.infer<typeof reportHistoryFilters>;
export type GovernedSummaryRow={status:string;count:number};
export type ReportHistoryRow={
  id:string;reportDefinitionId:string;reportCode:string;reportName:string;sourceKey:ReportSourceKey;
  rowCount:number;executedAt:Date;finalizedId:string|null;finalizedAt:Date|null;
};
export type ReportSnapshot={reportCode:string;reportName:string;sourceKey:ReportSourceKey;parameters:unknown;result:unknown;resultSha256:string;rowCount:number};
export type JoinedReportRow=ReportHistoryRow&ReportSnapshot&{
  finalizedReportCode:string|null;finalizedReportName:string|null;finalizedSourceKey:ReportSourceKey|null;
  finalizedParameters:unknown;finalizedResult:unknown;finalizedResultSha256:string|null;finalizedRowCount:number|null;
};
export type ReportHistoryDetail=ReportHistoryRow&{
  integrity:"VERIFIED"|"REVIEW_REQUIRED";resultSha256:string;finalizedResultSha256:string|null;
  parameters:{status?:string}|null;result:GovernedSummaryRow[]|null;representedCount:number|null;
};
export type ReportHistoryPage={rows:ReportHistoryRow[];total:number;finalizedCount:number;unfinalizedCount:number;observedAt:Date;page:number;pageSize:number;hasMore:boolean};

/** The immutable summary result must match its digest, declared group count and
 * approved source/filter contract. A historic noncanonical JSON digest remains
 * supported by verifyReportResultDigest. No corrupted payload is disclosed. */
export function verifiedReportSnapshot(snapshot:ReportSnapshot):{parameters:{status?:string};result:GovernedSummaryRow[];representedCount:number}|null{
  try{
    if(!reportSourceKeys.includes(snapshot.sourceKey)||!Array.isArray(snapshot.result)||snapshot.result.length!==snapshot.rowCount||
      !verifyReportResultDigest(snapshot.result,snapshot.resultSha256))return null;
    const parameters=validateReportingParameters(snapshot.sourceKey,snapshot.parameters);
    const statuses=reportSourceStatusValues[snapshot.sourceKey];
    const result=snapshot.result as GovernedSummaryRow[];
    if(result.some(r=>!r||typeof r!=="object"||Array.isArray(r)||Object.keys(r).length!==2||!statuses.includes(r.status)||
      !Number.isSafeInteger(r.count)||r.count<0||parameters.status&&r.status!==parameters.status)||
      new Set(result.map(r=>r.status)).size!==result.length)return null;
    const representedCount=result.reduce((sum,r)=>sum+r.count,0);
    return Number.isSafeInteger(representedCount)?{parameters,result,representedCount}:null;
  }catch{return null;}
}

export function verifiedFinalizedSnapshot(execution:ReportSnapshot,finalized:ReportSnapshot):boolean{
  return Boolean(verifiedReportSnapshot(execution)&&verifiedReportSnapshot(finalized)&&
    execution.reportCode===finalized.reportCode&&execution.reportName===finalized.reportName&&execution.sourceKey===finalized.sourceKey&&
    execution.rowCount===finalized.rowCount&&stableJsonStringify(execution.parameters)===stableJsonStringify(finalized.parameters)&&
    stableJsonStringify(execution.result)===stableJsonStringify(finalized.result));
}

const joinedFrom=Prisma.sql`FROM "ReportExecution" e LEFT JOIN "FinalizedReport" f ON f."organizationId"=e."organizationId" AND f."reportExecutionId"=e.id`;
const metadataColumns=Prisma.sql`e.id,e."reportDefinitionId",e."reportCode",e."reportName",e."sourceKey"::text AS "sourceKey",e."rowCount",e."executedAt",
  f.id AS "finalizedId",f."finalizedAt"`;
export function reportHistoryQuery(org:string,filters:Filters,sources:readonly ReportSourceKey[]){
  const scope=Prisma.sql`${joinedFrom} WHERE e."organizationId"=${org}::uuid AND ${allowedSourceSql(Prisma.sql`e."sourceKey"`,sources)}
    ${filters.sourceKey?Prisma.sql`AND e."sourceKey"=${filters.sourceKey}::"ReportSourceKey"`:Prisma.empty}
    ${filters.definitionId?Prisma.sql`AND e."reportDefinitionId"=${filters.definitionId}::uuid`:Prisma.empty}
    ${filters.query?Prisma.sql`AND (strpos(lower(e."reportCode"),lower(${filters.query}))>0 OR strpos(lower(e."reportName"),lower(${filters.query}))>0 OR strpos(e.id::text,lower(${filters.query}))>0)`:Prisma.empty}
    ${utcDateFilter(Prisma.sql`e."executedAt"`,filters)}`;
  const selected=filters.state==="FINALIZED"?Prisma.sql`AND f.id IS NOT NULL`:filters.state==="UNFINALIZED"?Prisma.sql`AND f.id IS NULL`:Prisma.empty;
  return {scope,selected,metadataColumns};
}
export async function readReportHistory(context:AuthorizationContext,input:z.infer<typeof reportHistoryPage>):Promise<ReportHistoryPage>{
  requireAuthorization(context,{organizationId:context.organizationId,permission:"report.read"});
  const {page,...filters}=reportHistoryPage.parse(input),offset=(page-1)*reportHistoryPageSize;
  const {scope,selected}=reportHistoryQuery(context.organizationId,filters,allowedReportSources(context));
  return db.$transaction(async tx=>{
    const [counts]=await tx.$queryRaw<{finalizedCount:number;unfinalizedCount:number;observedAt:Date}[]>(Prisma.sql`
      SELECT count(*) FILTER(WHERE f.id IS NOT NULL)::int AS "finalizedCount",
        count(*) FILTER(WHERE f.id IS NULL)::int AS "unfinalizedCount",CURRENT_TIMESTAMP AS "observedAt" ${scope}`);
    const total=filters.state==="ALL"?counts.finalizedCount+counts.unfinalizedCount:filters.state==="FINALIZED"?counts.finalizedCount:counts.unfinalizedCount;
    const rows=await tx.$queryRaw<ReportHistoryRow[]>(Prisma.sql`SELECT ${metadataColumns} ${scope} ${selected}
      ORDER BY e."executedAt" DESC,e.id LIMIT ${reportHistoryPageSize} OFFSET ${offset}`);
    return {...counts,rows,total,page,pageSize:reportHistoryPageSize,hasMore:offset+rows.length<total};
  },{isolationLevel:"RepeatableRead"});
}

export async function readJoinedReport(tx:Prisma.TransactionClient,organizationId:string,id:string,sources:readonly ReportSourceKey[],by:"execution"|"finalized"="execution"){
  const [row]=await tx.$queryRaw<JoinedReportRow[]>(Prisma.sql`
    SELECT ${metadataColumns},e.parameters,e.result,e."resultSha256",
      f."reportCode" AS "finalizedReportCode",f."reportName" AS "finalizedReportName",f."sourceKey"::text AS "finalizedSourceKey",
      f.parameters AS "finalizedParameters",f.result AS "finalizedResult",f."resultSha256" AS "finalizedResultSha256",f."rowCount" AS "finalizedRowCount"
    ${joinedFrom} WHERE e."organizationId"=${organizationId}::uuid AND ${allowedSourceSql(Prisma.sql`e."sourceKey"`,sources)}
    ${by==="execution"?Prisma.sql`AND e.id=${id}::uuid`:Prisma.sql`AND f.id=${id}::uuid`} LIMIT 1`);
  return row??null;
}
export function projectReportHistoryDetail(row:JoinedReportRow):ReportHistoryDetail{
  const checked=verifiedReportSnapshot(row);
  const finalMatches=!row.finalizedId||Boolean(row.finalizedReportCode!==null&&row.finalizedReportName!==null&&row.finalizedSourceKey&&
    row.finalizedResultSha256!==null&&row.finalizedRowCount!==null&&verifiedFinalizedSnapshot(row,{
      reportCode:row.finalizedReportCode,reportName:row.finalizedReportName,sourceKey:row.finalizedSourceKey,
      parameters:row.finalizedParameters,result:row.finalizedResult,resultSha256:row.finalizedResultSha256,rowCount:row.finalizedRowCount,
    }));
  const valid=Boolean(checked&&finalMatches);
  return {id:row.id,reportDefinitionId:row.reportDefinitionId,reportCode:row.reportCode,reportName:row.reportName,sourceKey:row.sourceKey,
    rowCount:row.rowCount,executedAt:row.executedAt,finalizedId:row.finalizedId,finalizedAt:row.finalizedAt,
    integrity:valid?"VERIFIED":"REVIEW_REQUIRED",resultSha256:row.resultSha256,finalizedResultSha256:row.finalizedResultSha256,
    parameters:valid?checked!.parameters:null,result:valid?checked!.result:null,representedCount:valid?checked!.representedCount:null};
}
export async function readReportHistoryDetail(context:AuthorizationContext,executionId:string):Promise<ReportHistoryDetail|null>{
  requireAuthorization(context,{organizationId:context.organizationId,permission:"report.read"});
  const row=await readJoinedReport(db,context.organizationId,executionId,allowedReportSources(context));
  return row?projectReportHistoryDetail(row):null;
}
