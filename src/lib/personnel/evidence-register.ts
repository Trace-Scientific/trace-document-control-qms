import {createHash} from "node:crypto";
import {Prisma} from "@prisma/client";
import {z} from "zod";
import {db} from "../db";
import {financialCsv} from "../billing/financial-download";
import {evaluateAuthorization,requireAuthorization,type AuthorizationContext} from "../security/authorization";
import {evidencePageInput,evidenceExportInput,evidencePageSize,evidenceExportLimit,type EvidenceFilters,type EvidenceRow} from "./evidence-register-scope";
export class EvidenceExportLimit extends Error {}
function access(context:AuthorizationContext,exporting=false){
  const organizationId=context.organizationId;
  requireAuthorization(context,{organizationId,permission:"personnel.read"});
  if(exporting)requireAuthorization(context,{organizationId,permission:"personnel.manage"});
  return evaluateAuthorization(context,{organizationId,permission:"personnel.manage"}).allowed;
}
export function evidenceScope(organizationId:string,filters:EvidenceFilters){
  const credential=filters.kind==="credential";
  // Only fixed table and column fragments are selected by kind; all user values are bound.
  const table=credential?Prisma.sql`"EmployeeCredential"`:Prisma.sql`"EmployeeQualification"`;
  const type=credential?Prisma.sql`p."credentialType"`:Prisma.sql`p."qualificationType"`;
  const effective=credential?Prisma.sql`p."issuedAt"`:Prisma.sql`p."qualifiedAt"`;
  const today=Prisma.sql`(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date`;
  const state=Prisma.sql`CASE WHEN n.id IS NOT NULL THEN 'RENEWED' WHEN ${effective}>${today} THEN 'NOT YET EFFECTIVE'
    WHEN p."expiresAt" IS NULL THEN 'NO EXPIRATION RECORDED' WHEN p."expiresAt"<${today} THEN 'EXPIRED'
    WHEN p."expiresAt"<=${today}+30 THEN 'DUE WITHIN 30 DAYS' ELSE 'IN DATE' END`;
  const current=Prisma.sql`n.id IS NULL`,due=Prisma.sql`e.status='ACTIVE' AND n.id IS NULL AND (${effective} IS NULL OR ${effective}<=${today}) AND p."expiresAt"<=${today}+30`;
  const search=Prisma.sql`concat_ws(' ',e."employeeNumber",e."firstName",e."lastName",e."lastName"||', '||e."firstName",${type})`;
  const terms=filters.query.split(/\s+/u).filter(Boolean);
  const scope=Prisma.sql`FROM ${table} p JOIN "Employee" e ON e."organizationId"=p."organizationId" AND e.id=p."employeeId"
    LEFT JOIN ${table} n ON n."organizationId"=p."organizationId" AND n."employeeId"=p."employeeId" AND n."renewsId"=p.id
    WHERE p."organizationId"=${organizationId}::uuid
    ${filters.employeeId?Prisma.sql`AND p."employeeId"=${filters.employeeId}::uuid`:Prisma.empty}
    ${filters.recordId?Prisma.sql`AND p.id=${filters.recordId}::uuid`:Prisma.empty}
    ${terms.length?Prisma.sql`AND ${Prisma.join(terms.map(word=>Prisma.sql`strpos(lower(${search}),lower(${word}))>0`)," AND ")}`:Prisma.empty}`;
  const selected=Prisma.sql`${scope} ${filters.view==="CURRENT"?Prisma.sql`AND (${current})`:filters.view==="DUE"?Prisma.sql`AND (${due})`:Prisma.empty}`;
  const columns=Prisma.sql`p.id,p."employeeId",e."employeeNumber",e."firstName",e."lastName",e.status::text AS "employeeStatus",${type} AS type,
    ${credential?Prisma.sql`p."credentialNumber",p."issuingAuthority",NULL::text AS "qualificationScope"`:Prisma.sql`NULL::text AS "credentialNumber",NULL::text AS "issuingAuthority",p."qualificationScope"`},
    to_char(${effective},'YYYY-MM-DD') AS "effectiveAt",to_char(p."expiresAt",'YYYY-MM-DD') AS "expiresAt",
    p."renewsId",n.id AS "successorId",p."fileId" IS NOT NULL AS "hasEvidence",${state} AS state`;
  const order=Prisma.sql`ORDER BY p."expiresAt" NULLS LAST,${effective} DESC NULLS LAST,p."createdAt" DESC,p.id`;
  return {scope,selected,columns,current,due,order};
}
async function read(tx:Prisma.TransactionClient,organizationId:string,filters:EvidenceFilters,limit:number,offset:number){
  const {scope,selected,columns,current,due,order}=evidenceScope(organizationId,filters);
  const [summary]=await tx.$queryRaw<{all:number;current:number;due:number;observedAt:Date}[]>(Prisma.sql`SELECT count(*)::int AS "all",count(*) FILTER(WHERE ${current})::int AS "current", count(*) FILTER(WHERE ${due})::int AS due,CURRENT_TIMESTAMP AS "observedAt" ${scope}`);
  const {observedAt,...counts}=summary,total=counts[filters.view.toLowerCase() as "current"|"due"|"all"];
  const rows=await tx.$queryRaw<EvidenceRow[]>(Prisma.sql`SELECT ${columns} ${selected} ${order} LIMIT ${limit} OFFSET ${offset}`);
  return {filters,rows,counts,total,observedAt,asOf:observedAt.toISOString().slice(0,10)};
}
export async function readEvidenceRegister(context:AuthorizationContext,input:z.infer<typeof evidencePageInput>){
  const {page,...filters}=evidencePageInput.parse(input),canManage=access(context);
  return db.$transaction(async tx=>({...await read(tx,context.organizationId,filters,evidencePageSize,(page-1)*evidencePageSize),page,pageSize:evidencePageSize,canManage}),{isolationLevel:"RepeatableRead"});
}
export function evidenceRegisterCsv(kind:EvidenceFilters["kind"],rows:EvidenceRow[],observedAt:Date){
  return financialCsv([["Evidence ID","Evidence category","Employee number","Employee name","Employee status","Evidence type","Effective date","Expiration date","State","Prior entry ID","Successor ID","Attachment recorded","Observed at (UTC)"],
    ...rows.map(r=>[r.id,kind,r.employeeNumber,r.lastName+", "+r.firstName,r.employeeStatus,r.type,r.effectiveAt,r.expiresAt,r.state,r.renewsId,r.successorId,r.hasEvidence?"Yes":"No",observedAt])]);
}
export async function exportEvidenceRegister(context:AuthorizationContext,input:z.infer<typeof evidenceExportInput>){
  const {reason,...filters}=evidenceExportInput.parse(input);access(context,true);
  return db.$transaction(async tx=>{
    const result=await read(tx,context.organizationId,filters,evidenceExportLimit+1,0);
    if(result.total>evidenceExportLimit)throw new EvidenceExportLimit("More than 10,000 entries match. Narrow the filters before exporting.");
    const csv=evidenceRegisterCsv(filters.kind,result.rows,result.observedAt),sha256=createHash("sha256").update(csv).digest("hex");
    await tx.auditEvent.create({data:{organizationId:context.organizationId,actorUserId:context.userId,action:"PERSONNEL_EVIDENCE_REGISTER_EXPORTED",entityType:"Organization",entityId:context.organizationId,reason,newHash:sha256,
      metadata:{kind:filters.kind,view:filters.view,employeeId:filters.employeeId??null,querySha256:filters.query?createHash("sha256").update(filters.query).digest("hex"):null,rowCount:result.rows.length,observedAt:result.observedAt.toISOString(),asOf:result.asOf,sha256}}});
    return {csv,sha256};
  },{isolationLevel:"RepeatableRead"});
}
