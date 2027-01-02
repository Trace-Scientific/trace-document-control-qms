import {createHash} from "node:crypto";
import {Prisma} from "@prisma/client";
import {db} from "../db";
import {evaluateAuthorization,requireAuthorization,type AuthorizationContext} from "../security/authorization";
import {financialCsv} from "../billing/financial-download";
import {equipmentRegisterProjection,PrismaEquipmentOperationsStore} from "./operations-store";
import type {EquipmentWorkspaceItem} from "./operations";
import {equipmentFilters,equipmentQuery,equipmentPageInput,equipmentExportInput,equipmentPageSize,type EquipmentFilters} from "./register-scope";
import type {z} from "zod";

const utcDay=Prisma.sql`(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date`;
function schedule(flag:Prisma.Sql,due:Prisma.Sql){
 return Prisma.sql`CASE WHEN NOT ${flag} THEN 'not-required' WHEN status<>'ACTIVE' THEN 'inactive'
 WHEN ${due} IS NULL THEN 'missing-date' WHEN ${due}<${utcDay} THEN 'overdue'
 WHEN ${due}<=${utcDay}+30 THEN 'due-soon' ELSE 'scheduled' END`;
}
const attention=Prisma.sql`('overdue','missing-date','due-soon')`;
function projection(organizationId:string,equipmentId?:string){
 return Prisma.sql`WITH projected AS (${equipmentRegisterProjection(organizationId,utcDay,equipmentId)}),
 classified AS (SELECT *,${schedule(Prisma.sql`"calibrationRequired"`,Prisma.sql`"nextCalibrationDueAt"`)} AS calibration,${schedule(Prisma.sql`"maintenanceRequired"`,Prisma.sql`"nextMaintenanceDueAt"`)} AS maintenance FROM projected)`;
}
function where(f:EquipmentFilters){
 const view=(()=>{
 switch(f.view){
 case "all": return Prisma.empty;
 case "holds":return Prisma.sql`AND "activeHoldCount">0`;
 case "clearance-ready":return Prisma.sql`AND "readyHoldCount">0`;
 case "recalls":return Prisma.sql`AND "openRecallCount">0`;
 case "unavailable":return Prisma.sql`AND status<>'RETIRED' AND usable IS NOT TRUE`;
 case "calibration-attention":return Prisma.sql`AND calibration IN ${attention}`;
 case "maintenance-attention":return Prisma.sql`AND maintenance IN ${attention}`;
 default:return Prisma.sql`AND (calibration=${f.view} OR maintenance=${f.view})`;
 }})();
 return Prisma.sql`WHERE TRUE
 ${f.status==="NON_RETIRED"?Prisma.sql`AND status<>'RETIRED'`:f.status?Prisma.sql`AND status::text=${f.status}`:Prisma.empty}
 ${f.query?Prisma.sql`AND (strpos(lower("equipmentNumber"),lower(${f.query}))>0 OR strpos(lower(name),lower(${f.query}))>0)`:Prisma.empty} ${view}`;
}
function order(f:EquipmentFilters){
 if(f.view==="calibration-attention")return Prisma.sql`CASE calibration WHEN 'overdue' THEN 0 WHEN 'missing-date' THEN 1 ELSE 2 END,"nextCalibrationDueAt" NULLS FIRST,"equipmentNumber",id`;
 if(f.view==="maintenance-attention")return Prisma.sql`CASE maintenance WHEN 'overdue' THEN 0 WHEN 'missing-date' THEN 1 ELSE 2 END,"nextMaintenanceDueAt" NULLS FIRST,"equipmentNumber",id`;
 return Prisma.sql`"equipmentNumber",id`;
}
const columns=Prisma.sql`id,"equipmentNumber",name,status,"calibrationRequired","maintenanceRequired","nextCalibrationDueAt","nextMaintenanceDueAt","activeHoldCount","readyHoldCount","firstReadyHoldId","openRecallCount",usable`;
function access(context:AuthorizationContext){
 requireAuthorization(context,{organizationId:context.organizationId,permission:"equipment.read"});
 return evaluateAuthorization(context,{organizationId:context.organizationId,permission:"equipment.manage"}).allowed;
}
export async function readEquipmentRegister(context:AuthorizationContext,input:z.infer<typeof equipmentPageInput>){
 const canManage=access(context),{page,...rest}=equipmentPageInput.parse(input),filters=equipmentFilters.parse(rest),org=context.organizationId,offset=(page-1)*equipmentPageSize;
 return db.$transaction(async tx=>{
   const [summary]=await tx.$queryRaw<{total:number;observedAt:Date}[]>(Prisma.sql`${projection(org,filters.equipmentId)} SELECT count(*)::int AS total,CURRENT_TIMESTAMP AS "observedAt" FROM classified ${where(filters)}`);
   const rows=await tx.$queryRaw<EquipmentWorkspaceItem[]>(Prisma.sql`${projection(org,filters.equipmentId)} SELECT ${columns} FROM classified ${where(filters)} ORDER BY ${order(filters)} LIMIT ${equipmentPageSize} OFFSET ${offset}`);
   if(filters.equipmentId)return {filters,page,pageSize:equipmentPageSize,rows,total:summary.total,hasMore:offset+rows.length<summary.total,observedAt:summary.observedAt,today:summary.observedAt.toISOString().slice(0,10),canManage,analytics:null,shortcuts:null};
   const [shortcuts]=await tx.$queryRaw<{calibration:number;maintenance:number;holds:number}[]>(Prisma.sql`${projection(org)} SELECT count(*) FILTER(WHERE calibration IN ${attention})::int AS calibration,count(*) FILTER(WHERE maintenance IN ${attention})::int AS maintenance,count(*) FILTER(WHERE "activeHoldCount">0)::int AS holds FROM classified`);
   const analytics=await new PrismaEquipmentOperationsStore().analytics(org,tx,utcDay);
   return {filters,page,pageSize:equipmentPageSize,rows,total:summary.total,hasMore:offset+rows.length<summary.total,observedAt:summary.observedAt,today:summary.observedAt.toISOString().slice(0,10),canManage,analytics,shortcuts};
 },{isolationLevel:"RepeatableRead"});
}
export class EquipmentRegisterExportLimit extends Error{}
export async function exportEquipmentRegister(context:AuthorizationContext,input:z.infer<typeof equipmentExportInput>){
 if(!access(context))throw Error("Access denied");
 const {reason,...rest}=equipmentExportInput.parse(input),filters=equipmentFilters.parse(rest),org=context.organizationId;
 return db.$transaction(async tx=>{
  const rows=await tx.$queryRaw<(EquipmentWorkspaceItem&{calibration:string;maintenance:string})[]>(Prisma.sql`${projection(org,filters.equipmentId)} SELECT ${columns},calibration,maintenance FROM classified ${where(filters)} ORDER BY ${order(filters)} LIMIT 10001`);
  if(rows.length>10000)throw new EquipmentRegisterExportLimit("More than 10,000 matching equipment records; narrow the filters.");
  const [{observedAt}]=await tx.$queryRaw<{observedAt:Date}[]>(Prisma.sql`SELECT CURRENT_TIMESTAMP AS "observedAt"`);
  const csv=financialCsv([["Equipment number","Name","Status","Usable at observation","Calibration due (UTC)","Calibration state","Maintenance due (UTC)","Maintenance state","Active holds","Ready holds","Open recalls","Observed at (UTC)"],...rows.map(r=>[r.equipmentNumber,r.name,r.status,r.usable?"Yes":"No",r.nextCalibrationDueAt?.toISOString()??null,r.calibration,r.nextMaintenanceDueAt?.toISOString()??null,r.maintenance,r.activeHoldCount,r.readyHoldCount,r.openRecallCount,observedAt])]);
  const sha256=createHash("sha256").update(csv).digest("hex"),scopeSha256=createHash("sha256").update(equipmentQuery(filters,1)).digest("hex");
  await tx.auditEvent.create({data:{organizationId:org,actorUserId:context.userId,action:"EQUIPMENT_REGISTER_EXPORTED",entityType:"Organization",entityId:org,newHash:sha256,reason,metadata:{scopeSha256,sha256,rowCount:rows.length,view:filters.view,status:filters.status,equipmentId:filters.equipmentId??null,querySha256:createHash("sha256").update(filters.query).digest("hex"),observedAt:observedAt.toISOString()}}});
  return {csv,sha256,scopeSha256,rowCount:rows.length};
 },{isolationLevel:"RepeatableRead"});
}
