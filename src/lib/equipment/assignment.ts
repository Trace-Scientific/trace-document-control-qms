import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "../db";
import { requireAuthorization,type AuthorizationContext } from "../security/authorization";
import { canAssignOrganizationWork,organizationWorkOwners,type WorkOwner } from "../workspace/work-owners";

const permissions=["equipment.read","equipment.manage"];
export const equipmentAssignmentInput=z.object({ownerUserId:z.uuid(),expectedVersion:z.number().int().min(0).max(2147483646),reason:z.string().trim().min(1).max(1000)}).strict();
export type EquipmentAssignmentEntry={version:number;ownerUserId:string;ownerName:string;ownerActive:boolean;reason:string;actorName:string;recordedAt:string};
export type EquipmentAssignmentDetail={eligible:boolean;history:EquipmentAssignmentEntry[];owners:WorkOwner[]};
export class EquipmentAssignmentError extends Error {}
export function currentEquipmentAssignmentJoin(equipment:Prisma.Sql){
  return Prisma.sql`LEFT JOIN LATERAL (SELECT version,"ownerUserId" FROM "EquipmentAssignment" a
    WHERE a."organizationId"=${equipment}."organizationId" AND a."equipmentId"=${equipment}.id ORDER BY version DESC LIMIT 1) assignment ON true
    LEFT JOIN "User" assignment_owner ON assignment_owner."organizationId"=${equipment}."organizationId" AND assignment_owner.id=assignment."ownerUserId"`;
}
const remainingWork=Prisma.sql`(e.status<>'RETIRED'
  OR EXISTS(SELECT 1 FROM "EquipmentComplianceHold" h WHERE h."organizationId"=e."organizationId" AND h."equipmentId"=e.id AND h."clearedAt" IS NULL)
  OR EXISTS(SELECT 1 FROM "EquipmentRecall" r WHERE r."organizationId"=e."organizationId" AND r."equipmentId"=e.id AND r.status='OPEN'))`;
export class EquipmentAssignmentService {
  async detail(context:AuthorizationContext,equipmentId:string):Promise<EquipmentAssignmentDetail|null>{
    const org=context.organizationId;requireAuthorization(context,{organizationId:org,permission:"equipment.read"});
    const [record]=await db.$queryRaw<Omit<EquipmentAssignmentDetail,"owners">[]>`
      SELECT ${remainingWork} AS eligible,COALESCE((SELECT json_agg(json_build_object(
        'version',a.version,'ownerUserId',a."ownerUserId",'ownerName',concat_ws(' ',u."firstName",u."lastName"),'ownerActive',u.status='ACTIVE',
        'reason',a.reason,'actorName',concat_ws(' ',actor."firstName",actor."lastName"),'recordedAt',a."createdAt") ORDER BY a.version DESC)
        FROM "EquipmentAssignment" a JOIN "User" u ON u."organizationId"=a."organizationId" AND u.id=a."ownerUserId"
        JOIN "User" actor ON actor."organizationId"=a."organizationId" AND actor.id=a."actorUserId"
        WHERE a."organizationId"=e."organizationId" AND a."equipmentId"=e.id),'[]'::json) AS history
      FROM "Equipment" e WHERE e."organizationId"=${org}::uuid AND e.id=${equipmentId}::uuid`;
    if(!record)return null;
    return {...record,owners:record.eligible?await organizationWorkOwners(context,permissions):[]};
  }
  async revise(context:AuthorizationContext,equipmentId:string,input:z.infer<typeof equipmentAssignmentInput>){
    const org=context.organizationId;
    if(!canAssignOrganizationWork(context,permissions))throw new Error("Access denied");
    const parsed=equipmentAssignmentInput.safeParse(input);if(!parsed.success)throw new EquipmentAssignmentError("Invalid equipment assignment");
    const {ownerUserId,expectedVersion,reason}=parsed.data;
    return db.$transaction(async tx=>{
      const [equipment]=await tx.$queryRaw<{id:string}[]>`SELECT e.id FROM "Equipment" e WHERE e."organizationId"=${org}::uuid AND e.id=${equipmentId}::uuid FOR UPDATE`;
      if(!equipment)throw new EquipmentAssignmentError("Equipment unavailable");
      const [state]=await tx.$queryRaw<{eligible:boolean}[]>`SELECT ${remainingWork} AS eligible FROM "Equipment" e WHERE e."organizationId"=${org}::uuid AND e.id=${equipmentId}::uuid`;
      if(!state.eligible)throw new EquipmentAssignmentError("Retired equipment has no remaining assignable work");
      const [previous]=await tx.$queryRaw<{version:number;ownerUserId:string}[]>`SELECT version,"ownerUserId" FROM "EquipmentAssignment"
        WHERE "organizationId"=${org}::uuid AND "equipmentId"=${equipmentId}::uuid ORDER BY version DESC LIMIT 1`;
      if((previous?.version??0)!==expectedVersion)throw new EquipmentAssignmentError("Assignment changed; refresh and review before saving");
      if(previous?.ownerUserId===ownerUserId)throw new EquipmentAssignmentError("Select a different accountable owner");
      const [owner]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM "User" WHERE "organizationId"=${org}::uuid AND id=${ownerUserId}::uuid AND status='ACTIVE' FOR SHARE`;
      if(!owner)throw new EquipmentAssignmentError("Select an active user in this laboratory");
      const [row]=await tx.$queryRaw<{id:string;version:number}[]>`INSERT INTO "EquipmentAssignment" ("organizationId","equipmentId",version,"ownerUserId","actorUserId",reason)
        VALUES (${org}::uuid,${equipmentId}::uuid,${expectedVersion+1},${ownerUserId}::uuid,${context.userId}::uuid,${reason}) RETURNING id,version`;
      await tx.auditEvent.create({data:{organizationId:org,actorUserId:context.userId,action:"EQUIPMENT_ASSIGNMENT_REVISED",entityType:"Equipment",entityId:equipmentId,reason,
        metadata:{assignmentId:row.id,version:row.version,ownerUserId,previousOwnerUserId:previous?.ownerUserId??null}}});
      return row;
    });
  }
}

/** Single row per instrument with outstanding work, not one duplicate task per
 * hold or schedule. The earliest real due date stays authoritative. No raw
 * recall, impact, service or assignment narrative enters this projection. */
export function equipmentWorkProjection(org:string,today:string,owner?:string){
  return Prisma.sql`
    SELECT e.id,e."equipmentNumber",left(e.name,240) AS title,e.status,assignment."ownerUserId",
      assignment.version IS NULL OR assignment_owner.status<>'ACTIVE' AS "assignmentGap",
      holds.total AS "activeHolds",recalls.total AS "openRecalls",
      dates."calibrationDueOn",dates."maintenanceDueOn",
      least(holds."oldestDueOn",dates."calibrationDueOn",dates."maintenanceDueOn") AS "dueOn",
      concat_ws(' · ',CASE WHEN assignment.version IS NULL THEN 'Assignment required' WHEN assignment_owner.status<>'ACTIVE' THEN 'Owner unavailable; reassignment required' END,
        CASE e.status WHEN 'PLANNED' THEN 'Qualification / activation review' WHEN 'OUT_OF_SERVICE' THEN 'Out of service; review disposition' END,
        CASE WHEN holds.total>0 THEN holds.total::text||' active compliance hold(s)' END,
        CASE WHEN recalls.total>0 THEN 'Open recall' END,
        CASE WHEN e.status='ACTIVE' AND e."calibrationRequired" THEN CASE WHEN dates."calibrationDueOn" IS NULL THEN 'Calibration date missing'
          WHEN dates."calibrationDueOn"<${today}::date THEN 'Calibration overdue' WHEN dates."calibrationDueOn"<=${today}::date+30 THEN 'Calibration due within 30 days' ELSE 'Scheduled calibration' END END,
        CASE WHEN e.status='ACTIVE' AND e."maintenanceRequired" THEN CASE WHEN dates."maintenanceDueOn" IS NULL THEN 'Maintenance date missing'
          WHEN dates."maintenanceDueOn"<${today}::date THEN 'Maintenance overdue' WHEN dates."maintenanceDueOn"<=${today}::date+30 THEN 'Maintenance due within 30 days' ELSE 'Scheduled maintenance' END END) AS stage,
      assignment.version IS NULL OR assignment_owner.status<>'ACTIVE' OR holds.total>0 OR recalls.total>0 OR e.status IN ('PLANNED','OUT_OF_SERVICE')
        OR (e.status='ACTIVE' AND (e."calibrationRequired" AND dates."calibrationDueOn" IS NULL OR e."maintenanceRequired" AND dates."maintenanceDueOn" IS NULL)) AS attention
    FROM "Equipment" e ${currentEquipmentAssignmentJoin(Prisma.sql`e`)}
    CROSS JOIN LATERAL(SELECT count(*)::int AS total,min(h."dueAt") AS "oldestDueOn" FROM "EquipmentComplianceHold" h
      WHERE h."organizationId"=e."organizationId" AND h."equipmentId"=e.id AND h."clearedAt" IS NULL) holds
    CROSS JOIN LATERAL(SELECT count(*)::int AS total FROM "EquipmentRecall" r WHERE r."organizationId"=e."organizationId" AND r."equipmentId"=e.id AND r.status='OPEN') recalls
    CROSS JOIN LATERAL(SELECT CASE WHEN e.status='ACTIVE' AND e."calibrationRequired" THEN e."nextCalibrationDueAt" END AS "calibrationDueOn",
      CASE WHEN e.status='ACTIVE' AND e."maintenanceRequired" THEN e."nextMaintenanceDueAt" END AS "maintenanceDueOn") dates
    WHERE e."organizationId"=${org}::uuid AND (holds.total>0 OR recalls.total>0 OR e.status IN ('PLANNED','OUT_OF_SERVICE')
      OR (e.status='ACTIVE' AND (e."calibrationRequired" OR e."maintenanceRequired")))
      ${owner?Prisma.sql`AND assignment."ownerUserId"=${owner}::uuid AND assignment_owner.status='ACTIVE'`:Prisma.empty}`;
}
