import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "../db";
import { evaluateAuthorization, requireAuthorization, type AuthorizationContext } from "../security/authorization";
import { utcDateFilter } from "../billing/utc-date-filter";
import { financialCsv } from "../billing/financial-download";
import { qualityRecordRetentionJoins, recordRetentionRegisterColumns, type RecordRetentionClassification } from "../retention/record-projection";

import {recordRegisterFilters,recordRegisterPage,recordRegisterExportInput,recordPageSize,recordQuery,type RecordFilters,type RecordCapabilities} from "./register-scope";
export {recordRegisterFilters,recordRegisterPage,recordRegisterExportInput} from "./register-scope";
type Filters=RecordFilters;
type Row = { id:string; recordTypeId:string; recordNumber:string; title:string; status:"ACTIVE"|"ARCHIVED"; occurredAt:Date|null; createdAt:Date; hasFile:boolean;fileAvailable:boolean; typeCode:string; typeName:string; retentionState:RecordRetentionClassification; activeHoldCount:number; retentionPolicyCount:number; retentionEligibleAt:Date|null };
export function recordAccess(context:AuthorizationContext):RecordCapabilities{
  const organizationId=context.organizationId;
  requireAuthorization(context,{organizationId,permission:"record.read"});
  const allowed=(permission:string)=>evaluateAuthorization(context,{organizationId,permission}).allowed;
  return {canCreate:allowed("record.create"),canArchive:allowed("record.archive"),canExport:allowed("record.export"),canConfigureTypes:allowed("administration.manage"),canManageRetention:allowed("administration.manage")};
}
export async function readRecordTypeOptions(context:AuthorizationContext){
  recordAccess(context);
  return db.$queryRaw<{id:string;code:string;name:string;active:boolean}[]>(Prisma.sql`SELECT id,code,name,active FROM "RecordType" WHERE "organizationId"=${context.organizationId}::uuid ORDER BY code,id`);
}
async function read(tx: Prisma.TransactionClient, organizationId: string, filters: Filters, limit: number, offset: number) {
  const scope = Prisma.sql`
    FROM "QualityRecord" q JOIN "RecordType" t ON t."organizationId"=q."organizationId" AND t."id"=q."recordTypeId"
    LEFT JOIN "FileObject" f ON f."organizationId"=q."organizationId" AND f.id=q."fileId"
    ${qualityRecordRetentionJoins(Prisma.sql`CURRENT_TIMESTAMP`)}
    WHERE q."organizationId"=${organizationId}::uuid
    ${filters.status !== "ALL" ? Prisma.sql`AND q."status"::text=${filters.status}` : Prisma.empty}
    ${filters.retention !== "ALL" ? Prisma.sql`AND retention.classification=${filters.retention}` : Prisma.empty}
    ${filters.recordId ? Prisma.sql`AND q.id=${filters.recordId}::uuid` : Prisma.empty}
    ${filters.recordTypeId ? Prisma.sql`AND q."recordTypeId"=${filters.recordTypeId}::uuid` : Prisma.empty}
    ${filters.query ? Prisma.sql`AND (
      strpos(lower(q."recordNumber"),lower(${filters.query}))>0 OR strpos(lower(q."title"),lower(${filters.query}))>0
      OR strpos(lower(t."code"),lower(${filters.query}))>0 OR strpos(lower(t."name"),lower(${filters.query}))>0
    )` : Prisma.empty}
    ${utcDateFilter(Prisma.sql`q."occurredAt"`, filters)}
  `;
  const [count] = await tx.$queryRaw<{total:number;observedAt:Date}[]>(Prisma.sql`SELECT COUNT(*)::int AS total, CURRENT_TIMESTAMP AS "observedAt" ${scope}`);
  const rows = await tx.$queryRaw<Row[]>(Prisma.sql`
    SELECT q."id",q."recordTypeId",q."recordNumber",q."title",q."status"::text AS status,q."occurredAt",q."createdAt",q."fileId" IS NOT NULL AS "hasFile",COALESCE(f.status='AVAILABLE',false) AS "fileAvailable",
      t."code" AS "typeCode",t."name" AS "typeName", ${recordRetentionRegisterColumns}
    ${scope} ORDER BY q."createdAt" DESC,q."id" LIMIT ${limit} OFFSET ${offset}
  `);
  return { rows, total: count.total, observedAt: count.observedAt };
}

export async function readRecordRegister(context: AuthorizationContext, filters: z.infer<typeof recordRegisterPage>) {
  const {page,...input}=recordRegisterPage.parse(filters),scope=recordRegisterFilters.parse(input),capabilities=recordAccess(context);
  return db.$transaction(async tx=>{
    const pageSize=recordPageSize, offset=(page-1)*pageSize;
    const result=await read(tx,context.organizationId,scope,pageSize,offset);
    return {...result,filters:scope,capabilities,page,pageSize,hasMore:offset+result.rows.length<result.total};
  },{isolationLevel:"RepeatableRead"});
}

export class RecordRegisterExportLimit extends Error {}

export async function exportRecordRegister(context: AuthorizationContext, input: z.infer<typeof recordRegisterExportInput>) {
  requireAuthorization(context,{organizationId:context.organizationId,permission:"record.read"});
  requireAuthorization(context,{organizationId:context.organizationId,permission:"record.export"});
  const {reason,...filters}=recordRegisterExportInput.parse(input);
  return db.$transaction(async tx=>{
    const {rows,total,observedAt}=await read(tx,context.organizationId,filters,10000,0);
    if(total>10000)throw new RecordRegisterExportLimit("More than 10,000 records match. Narrow filters before exporting.");
    // Metadata register only. No storage keys, file contents, file IDs or creator identities.
    const csv=financialCsv([["Record number","Title","Record type code","Record type","Status","Occurred at (UTC)","Created at (UTC)","File linked","Retention observation","Active holds","Active policies","Policy date (UTC)","Observed at (UTC)"],
      ...rows.map(r=>[r.recordNumber,r.title,r.typeCode,r.typeName,r.status,r.occurredAt,r.createdAt,r.hasFile?"Yes":"No",r.retentionState,r.activeHoldCount,r.retentionPolicyCount,r.retentionEligibleAt,observedAt])]);
    const sha256=createHash("sha256").update(csv).digest("hex");
    await tx.auditEvent.create({data:{organizationId:context.organizationId,actorUserId:context.userId,
      action:"QUALITY_RECORD_REGISTER_EXPORTED",entityType:"Organization",entityId:context.organizationId,
      newHash:sha256,reason,metadata:{status:filters.status,retention:filters.retention,observedAt:observedAt.toISOString(),recordTypeId:filters.recordTypeId??null,recordId:filters.recordId??null,
        start:filters.start??null,end:filters.end??null,querySha256:filters.query?createHash("sha256").update(filters.query).digest("hex"):null,rowCount:rows.length,sha256}}});
    return {csv,sha256,scopeSha256:createHash("sha256").update(recordQuery(filters,1)).digest("hex"),rowCount:rows.length};
  },{isolationLevel:"RepeatableRead"});
}
