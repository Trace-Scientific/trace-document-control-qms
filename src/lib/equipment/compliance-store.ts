import { Prisma } from "@prisma/client";
import { linkedQualityClosure, qualitySourceFollowUpJson } from "../quality/source-follow-up-store";
import { PrismaQualityEventSystemIntakeStore } from "../quality/system-intake-store";
import type { QualitySourceFollowUp } from "../quality/source-follow-up";
import { db } from "../db";
import { equipmentHoldReadiness,EquipmentComplianceValidationError,type EquipmentComplianceStore,type EquipmentHoldRecord,type EquipmentImpactHistoryEntry,type EquipmentImpactRecord } from "./compliance";

export class PrismaEquipmentComplianceStore implements EquipmentComplianceStore{
  async listHolds(organizationId: string, equipmentId: string, includeQuality = false) {
    const rows = await db.$queryRaw<Array<EquipmentHoldRecord & {
      nextCalibrationDueAt: Date | null; nextMaintenanceDueAt: Date | null; qualityFollowUp: QualitySourceFollowUp|null; qualityClosurePending:boolean;
    }>>(Prisma.sql`
      SELECT h.*, e."nextCalibrationDueAt", e."nextMaintenanceDueAt",
        ${qualitySourceFollowUpJson("EQUIPMENT_HOLD",Prisma.sql`h`,includeQuality)} AS "qualityFollowUp",
        EXISTS(SELECT 1 FROM "QualityEventSystemTrigger" t JOIN "QualityEvent" qe ON qe."organizationId"=t."organizationId" AND qe.id=t."eventId"
          WHERE t."organizationId"=h."organizationId" AND t."sourceSystem"='EQUIPMENT_HOLD' AND t."sourceKey"=h.id::text
          AND NOT(qe.status='CLOSED' AND EXISTS(SELECT 1 FROM "QualityEventClosure" c WHERE c."organizationId"=qe."organizationId" AND c."eventId"=qe.id))) AS "qualityClosurePending"
      FROM "EquipmentComplianceHold" h
      JOIN "Equipment" e ON e."organizationId" = h."organizationId" AND e."id" = h."equipmentId"
      WHERE h."organizationId" = ${organizationId}::uuid AND h."equipmentId" = ${equipmentId}::uuid
      ORDER BY h."detectedAt" DESC, h."id" DESC
    `);
    return rows.map(({ nextCalibrationDueAt, nextMaintenanceDueAt, qualityClosurePending, ...hold }) => {
      const readiness=equipmentHoldReadiness(hold,{nextCalibrationDueAt,nextMaintenanceDueAt});
      return {...readiness,qualityClosurePending,canClear:readiness.canClear&&!qualityClosurePending};
    });
  }
  listImpactHistory(organizationId: string, equipmentId: string, includeQualityEvent: boolean) {
    return db.$queryRaw<EquipmentImpactHistoryEntry[]>(Prisma.sql`
      SELECT a."id", a."holdId", a."disposition", a."scopeSummary", a."rationale", a."assessedAt",
             TRIM(CONCAT(u."firstName", ' ', u."lastName")) AS "assessorName",
             q."eventNumber" AS "qualityEventNumber", q.id AS "qualityEventId"
      FROM "EquipmentImpactAssessment" a
      JOIN "User" u ON u."organizationId" = a."organizationId" AND u."id" = a."assessedByUserId"
      LEFT JOIN "QualityEvent" q ON ${includeQualityEvent} AND q."organizationId" = a."organizationId"
        AND q."id" = a."qualityEventId"
      WHERE a."organizationId" = ${organizationId}::uuid AND a."equipmentId" = ${equipmentId}::uuid
      ORDER BY a."assessedAt" DESC, a."id" DESC
    `);
  }

  async detectOverdue(){
    return db.$transaction(async tx=>{
      const rows=await tx.$queryRaw<Array<{organizationId:string;equipmentId:string;equipmentNumber:string;kind:string;dueAt:Date}>>(Prisma.sql`
        SELECT "organizationId",id AS "equipmentId","equipmentNumber",'CALIBRATION_OVERDUE' AS kind,"nextCalibrationDueAt" AS "dueAt" FROM "Equipment" WHERE status='ACTIVE' AND "calibrationRequired"=true AND "nextCalibrationDueAt"<CURRENT_DATE
        UNION ALL
        SELECT "organizationId",id AS "equipmentId","equipmentNumber",'MAINTENANCE_OVERDUE' AS kind,"nextMaintenanceDueAt" AS "dueAt" FROM "Equipment" WHERE status='ACTIVE' AND "maintenanceRequired"=true AND "nextMaintenanceDueAt"<CURRENT_DATE
      `);
      let created=0;
      for(const row of rows){
        const inserted=await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`INSERT INTO "EquipmentComplianceHold" ("organizationId","equipmentId","kind","dueAt") VALUES (${row.organizationId}::uuid,${row.equipmentId}::uuid,${row.kind}::"EquipmentComplianceKind",${row.dueAt}) ON CONFLICT ("organizationId","equipmentId","kind","dueAt") DO NOTHING RETURNING id`);
        if(!inserted[0])continue; created++;
        const recipients=await tx.$queryRaw<Array<{userId:string}>>(Prisma.sql`
          SELECT DISTINCT ur."userId" FROM "UserRole" ur
          JOIN "User" u ON u."organizationId"=ur."organizationId" AND u.id=ur."userId" AND u.status='ACTIVE'
          JOIN "RolePermission" rp ON rp."roleId"=ur."roleId"
          JOIN "Permission" p ON p.id=rp."permissionId" AND p.key='equipment.manage'
          WHERE ur."organizationId"=${row.organizationId}::uuid
        `);
        if(recipients.length)await tx.notificationOutbox.createMany({data:recipients.map(({userId})=>({organizationId:row.organizationId,recipientUserId:userId,eventKey:`equipment-hold:${inserted[0].id}`,templateKey:"equipment-compliance-hold",payload:{equipmentId:row.equipmentId,equipmentNumber:row.equipmentNumber,kind:row.kind,dueAt:row.dueAt.toISOString().slice(0,10)}})),skipDuplicates:true});
      }
      return created;
    });
  }
  async clearHold(input:Parameters<EquipmentComplianceStore["clearHold"]>[0]){
    return db.$transaction(async tx=>{
      const hold=(await tx.$queryRaw<EquipmentHoldRecord[]>(Prisma.sql`SELECT * FROM "EquipmentComplianceHold" WHERE "organizationId"=${input.organizationId}::uuid AND "equipmentId"=${input.equipmentId}::uuid AND "id"=${input.holdId}::uuid FOR UPDATE`))[0];
      if(!hold)throw new EquipmentComplianceValidationError("Compliance hold not found");if(hold.clearedAt)throw new EquipmentComplianceValidationError("Compliance hold is already cleared");
      if(await linkedQualityClosure(tx,input.organizationId,"EQUIPMENT_HOLD",input.holdId,true)==="AWAITING_CLOSURE")
        throw new EquipmentComplianceValidationError("Resolve the linked quality follow-up before clearing this hold");
      const equipment=(await tx.$queryRaw<Array<{nextCalibrationDueAt:Date|null;nextMaintenanceDueAt:Date|null}>>(Prisma.sql`SELECT "nextCalibrationDueAt","nextMaintenanceDueAt" FROM "Equipment" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.equipmentId}::uuid`))[0];
      if (!equipmentHoldReadiness(hold, equipment).canClear) {
        throw new EquipmentComplianceValidationError("Current compliance evidence does not support clearing this hold");
      }
      const updated=(await tx.$queryRaw<EquipmentHoldRecord[]>(Prisma.sql`UPDATE "EquipmentComplianceHold" SET "clearedAt"=CURRENT_TIMESTAMP,"clearedByUserId"=${input.actorUserId}::uuid,"clearanceReason"=${input.reason} WHERE id=${input.holdId}::uuid RETURNING *`))[0];
      if(!updated)throw new EquipmentComplianceValidationError("Compliance hold could not be cleared");
      await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:input.actorUserId,action:"EQUIPMENT_COMPLIANCE_HOLD_CLEARED",entityType:"Equipment",entityId:input.equipmentId,reason:input.reason,metadata:{holdId:input.holdId,kind:hold.kind,dueAt:hold.dueAt.toISOString()}}});return updated;
    });
  }
  async createImpact(input:Parameters<EquipmentComplianceStore["createImpact"]>[0]){
    return db.$transaction(async tx=>{
      const equipment=await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`SELECT id FROM "Equipment" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.equipmentId}::uuid`);if(!equipment[0])throw new EquipmentComplianceValidationError("Equipment not found");
      if(input.holdId){const hold=await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`SELECT id FROM "EquipmentComplianceHold" WHERE "organizationId"=${input.organizationId}::uuid AND "equipmentId"=${input.equipmentId}::uuid AND id=${input.holdId}::uuid FOR UPDATE`);if(!hold[0])throw new EquipmentComplianceValidationError("Compliance hold not found");}
      let qualityEventId=input.qualityEventId;
      if(input.intake){
        // Reuse an explicitly linked OPEN event for this hold. A later impact
        // finding after signed closure must have its own investigation.
        const [linked]=input.holdId?await tx.$queryRaw<{id:string;status:string}[]>`
          SELECT e.id,e.status FROM "QualityEventSystemTrigger" t JOIN "QualityEvent" e ON e."organizationId"=t."organizationId" AND e.id=t."eventId"
          WHERE t."organizationId"=${input.organizationId}::uuid AND t."sourceSystem"='EQUIPMENT_HOLD' AND t."sourceKey"=${input.holdId.toLowerCase()}
          FOR UPDATE OF e
        `:[];
        qualityEventId=linked&&linked.status!=="CLOSED"?linked.id:
          (await new PrismaQualityEventSystemIntakeStore().ingestInTransaction(tx,input.intake)).event.id;
      }
      const record=(await tx.$queryRaw<EquipmentImpactRecord[]>(Prisma.sql`INSERT INTO "EquipmentImpactAssessment" ("organizationId","equipmentId","holdId","disposition","scopeSummary","rationale","qualityEventId","assessedByUserId") VALUES (${input.organizationId}::uuid,${input.equipmentId}::uuid,${input.holdId}::uuid,${input.disposition}::"EquipmentImpactDisposition",${input.scopeSummary},${input.rationale},${qualityEventId}::uuid,${input.actorUserId}::uuid) RETURNING *`))[0];if(!record)throw new EquipmentComplianceValidationError("Impact assessment could not be recorded");
      await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:input.actorUserId,action:"EQUIPMENT_IMPACT_ASSESSED",entityType:"Equipment",entityId:input.equipmentId,metadata:{assessmentId:record.id,holdId:record.holdId,disposition:record.disposition,qualityEventId:record.qualityEventId}}});return record;
    });
  }
  async getEquipment(organizationId:string,equipmentId:string){return (await db.$queryRaw<Array<{equipmentNumber:string;name:string}>>(Prisma.sql`SELECT "equipmentNumber",name FROM "Equipment" WHERE "organizationId"=${organizationId}::uuid AND id=${equipmentId}::uuid`))[0]??null;}
}
