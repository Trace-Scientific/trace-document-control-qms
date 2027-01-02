import { Prisma } from "@prisma/client";
import { db } from "../db";
import { recordAcceptanceCertificate } from "./acceptance-certificate";
import { findAttachableInventoryEvidence } from "./lot-evidence-policy";
import type { ListedMaterialLot } from "./inventory";
import { QmsNotificationRouter } from "../notifications/qms-router";
import { InventoryValidationError,type InventoryBalanceRecord,type InventoryStore,type InventoryTransactionRecord,type InventoryTransferResult,type MaterialLotRecord,type MaterialLotStatus,type MaterialRecord } from "./inventory";
const transitions:Record<MaterialLotStatus,readonly MaterialLotStatus[]>={RECEIVED:["ACCEPTED","QUARANTINED","REJECTED"],ACCEPTED:["QUARANTINED","RECALLED","DEPLETED","EXPIRED"],QUARANTINED:["ACCEPTED","REJECTED","RECALLED","EXPIRED"],REJECTED:[],EXPIRED:[],RECALLED:[],DEPLETED:[]};
const notificationRouter=new QmsNotificationRouter();
export class PrismaInventoryStore implements InventoryStore{
 listMaterials(organizationId:string){return db.$queryRaw<MaterialRecord[]>(Prisma.sql`SELECT * FROM "Material" WHERE "organizationId"=${organizationId}::uuid ORDER BY "materialNumber"`);}
 async createMaterial(input:Parameters<InventoryStore["createMaterial"]>[0]){return db.$transaction(async tx=>{const material=(await tx.$queryRaw<MaterialRecord[]>(Prisma.sql`INSERT INTO "Material" ("organizationId","materialNumber","name","manufacturer","catalogNumber","description","createdByUserId") VALUES (${input.organizationId}::uuid,${input.materialNumber},${input.name},${input.manufacturer},${input.catalogNumber},${input.description},${input.actorUserId}::uuid) RETURNING *`))[0];if(!material)throw new InventoryValidationError("Material could not be created");await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:input.actorUserId,action:"MATERIAL_CREATED",entityType:"Material",entityId:material.id,metadata:{materialNumber:material.materialNumber,name:material.name}}});return material;});}
 listLots(organizationId: string, materialId?: string) {
  return db.$queryRaw<ListedMaterialLot[]>(Prisma.sql`
    SELECT lot.*, EXISTS (
      SELECT 1 FROM "MaterialLotAcceptanceCertificate" certificate
      WHERE certificate."organizationId" = lot."organizationId" AND certificate."materialLotId" = lot.id
    ) AS "hasAcceptanceCertificate",
    CASE WHEN lot.status='QUARANTINED' THEN material_lot_quality_closure_pending(lot."organizationId",lot.id) ELSE false END AS "qualityClosurePending"
    FROM "MaterialLot" lot
    WHERE lot."organizationId" = ${organizationId}::uuid
      ${materialId ? Prisma.sql`AND lot."materialId" = ${materialId}::uuid` : Prisma.empty}
    ORDER BY lot."receivedAt" DESC, lot."createdAt" DESC
  `);
 }
 async receiveLot(input: Parameters<InventoryStore["receiveLot"]>[0]) {
  return db.$transaction(async tx => {
   const { organizationId, siteId, departmentId, evidenceFileId, barcodeValue, actorUserId } = input;
   const [material] = await tx.$queryRaw<{ status: string }[]>`
     SELECT status FROM "Material"
     WHERE "organizationId" = ${organizationId}::uuid AND id = ${input.materialId}::uuid
   `;
   if (material?.status !== "ACTIVE") throw new InventoryValidationError("Active material not found");
   if (siteId) {
    const site = await tx.site.findFirst({ where: { organizationId, id: siteId, active: true }, select: { id: true } });
    if (!site) throw new Error("Access denied");
   }
   if (departmentId) {
    const department = await tx.department.findFirst({
     where: { organizationId, id: departmentId, active: true }, select: { siteId: true },
    });
    if (!department || (siteId && department.siteId !== siteId)) throw new Error("Access denied");
   }
   if (evidenceFileId) {
    const file = await findAttachableInventoryEvidence(tx, organizationId, evidenceFileId, input.canReadLegacyEvidence);
    if (!file) throw new Error("Access denied");
   }
   // Both database columns are dates. Sending timestamps lets the session time zone shift the calendar day.
   const receivedDay = input.receivedAt.toISOString().slice(0, 10);
   const expirationDay = input.expirationDate?.toISOString().slice(0, 10) ?? null;
   const [lot] = await tx.$queryRaw<MaterialLotRecord[]>`
     INSERT INTO "MaterialLot" ("organizationId", "materialId", "lotNumber", "receivedAt", "expirationDate",
       "quantityReceived", "unitOfMeasure", "siteId", "departmentId", "evidenceFileId", "barcodeValue", "createdByUserId")
     VALUES (${organizationId}::uuid, ${input.materialId}::uuid, ${input.lotNumber}, ${receivedDay}::date,
       ${expirationDay}::date, ${input.quantityReceived}, ${input.unitOfMeasure},
       ${siteId}::uuid, ${departmentId}::uuid, ${evidenceFileId}::uuid, ${barcodeValue}, ${actorUserId}::uuid)
     ON CONFLICT ("organizationId", "barcodeValue") WHERE "barcodeValue" IS NOT NULL DO NOTHING
     RETURNING *
   `;
   if (!lot) throw new InventoryValidationError(barcodeValue ? "That barcode is already assigned to a lot." : "Material lot could not be received");
   const expirationDate = lot.expirationDate?.toISOString() ?? null;
   await tx.auditEvent.create({ data: {
    organizationId, actorUserId, action: "MATERIAL_LOT_RECEIVED", entityType: "MaterialLot", entityId: lot.id,
    metadata: {
     materialId: lot.materialId, lotNumber: lot.lotNumber, expirationDate,
     siteId: lot.siteId, departmentId: lot.departmentId, evidenceFileId: lot.evidenceFileId,
    },
   } });
   if (barcodeValue) {
    await tx.auditEvent.create({ data: {
     organizationId, actorUserId, action: "MATERIAL_LOT_BARCODE_ASSIGNED", entityType: "MaterialLot", entityId: lot.id,
     metadata: { barcodeValue },
    } });
   }
   await notificationRouter.publishConfigured(tx, {
    organizationId, topicKey: "inventory.material_lot.received", eventKey: `material-lot:${lot.id}:received`,
    payload: {
     materialLotId: lot.id, materialId: lot.materialId, lotNumber: lot.lotNumber,
     receivedAt: lot.receivedAt.toISOString(), expirationDate, siteId: lot.siteId, departmentId: lot.departmentId,
    },
   });
   return lot;
  });
 }
 async transitionLot(input:Parameters<InventoryStore["transitionLot"]>[0]){return db.$transaction(async tx=>{const lot=(await tx.$queryRaw<MaterialLotRecord[]>(Prisma.sql`SELECT * FROM "MaterialLot" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.lotId}::uuid FOR UPDATE`))[0];if(!lot)throw new InventoryValidationError("Material lot not found");if(!transitions[lot.status].includes(input.status))throw new InventoryValidationError(`Invalid material lot status transition from ${lot.status}`);if(input.status==="ACCEPTED"&&lot.expirationDate&&lot.expirationDate<new Date(new Date().toISOString().slice(0,10)))throw new InventoryValidationError("Expired material lot cannot be accepted");
  if (input.status === "ACCEPTED") {
   if(lot.status==="QUARANTINED"){
    const [gate]=await tx.$queryRaw<{pending:boolean}[]>`SELECT material_lot_quality_closure_pending(${input.organizationId}::uuid,${input.lotId}::uuid) AS pending`;
    if(gate.pending)throw new InventoryValidationError("The linked quality follow-up requires signed closure before release from quarantine");
   }
   if (input.acceptanceEvidenceFileId) {
    await recordAcceptanceCertificate(tx, { ...input, evidenceFileId: input.acceptanceEvidenceFileId, summary: input.reason });
   } else {
    const [certificate] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "MaterialLotAcceptanceCertificate"
      WHERE "organizationId" = ${input.organizationId}::uuid AND "materialLotId" = ${input.lotId}::uuid
    `;
    if (!certificate) throw new InventoryValidationError("Material lot acceptance requires governed acceptance certificate evidence");
   }
  }
  let updated=(await tx.$queryRaw<MaterialLotRecord[]>(Prisma.sql`UPDATE "MaterialLot" SET status=${input.status}::"MaterialLotStatus","updatedAt"=CURRENT_TIMESTAMP WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.lotId}::uuid RETURNING *`))[0];if(!updated)throw new InventoryValidationError("Material lot status could not be updated");await tx.$executeRaw(Prisma.sql`INSERT INTO "MaterialLotStatusChange" ("organizationId","materialLotId","fromStatus","toStatus","reason","actorUserId") VALUES (${input.organizationId}::uuid,${input.lotId}::uuid,${lot.status}::"MaterialLotStatus",${input.status}::"MaterialLotStatus",${input.reason},${input.actorUserId}::uuid)`);if(input.status==="ACCEPTED"&&!lot.receiptPostedAt&&lot.quantityReceived&&Number(lot.quantityReceived)>0&&lot.unitOfMeasure){await tx.$executeRaw(Prisma.sql`INSERT INTO "InventoryBalance" ("organizationId","materialLotId","siteId","departmentId","quantityOnHand","unitOfMeasure") VALUES (${input.organizationId}::uuid,${lot.id}::uuid,${lot.siteId}::uuid,${lot.departmentId}::uuid,${Number(lot.quantityReceived)},${lot.unitOfMeasure}) ON CONFLICT ON CONSTRAINT "InventoryBalance_location_unique" DO UPDATE SET "quantityOnHand"="InventoryBalance"."quantityOnHand"+EXCLUDED."quantityOnHand","updatedAt"=CURRENT_TIMESTAMP`);const receipt=(await tx.$queryRaw<InventoryTransactionRecord[]>(Prisma.sql`INSERT INTO "InventoryTransaction" ("organizationId","materialLotId","transactionType","quantity","unitOfMeasure","siteId","departmentId","reason","referenceKey","actorUserId","occurredAt") VALUES (${input.organizationId}::uuid,${lot.id}::uuid,'RECEIPT'::"InventoryTransactionType",${Number(lot.quantityReceived)},${lot.unitOfMeasure},${lot.siteId}::uuid,${lot.departmentId}::uuid,'Automatic receipt posting on lot acceptance',${`lot-receipt:${lot.id}`},${input.actorUserId}::uuid,CURRENT_TIMESTAMP) RETURNING *`))[0];updated=(await tx.$queryRaw<MaterialLotRecord[]>(Prisma.sql`UPDATE "MaterialLot" SET "receiptPostedAt"=CURRENT_TIMESTAMP WHERE "organizationId"=${input.organizationId}::uuid AND id=${lot.id}::uuid RETURNING *`))[0]??updated;await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:input.actorUserId,action:"MATERIAL_LOT_RECEIPT_POSTED",entityType:"MaterialLot",entityId:lot.id,metadata:{transactionId:receipt?.id??null,quantity:lot.quantityReceived,unitOfMeasure:lot.unitOfMeasure,siteId:lot.siteId,departmentId:lot.departmentId}}});}await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:input.actorUserId,action:"MATERIAL_LOT_STATUS_CHANGED",entityType:"MaterialLot",entityId:input.lotId,reason:input.reason,metadata:{materialId:lot.materialId,lotNumber:lot.lotNumber,fromStatus:lot.status,toStatus:input.status}}});await notificationRouter.publishConfigured(tx,{organizationId:input.organizationId,topicKey:"inventory.material_lot.status",eventKey:`material-lot:${input.lotId}:status:${input.status}`,payload:{materialLotId:input.lotId,materialId:lot.materialId,lotNumber:lot.lotNumber,fromStatus:lot.status,toStatus:input.status,reason:input.reason,siteId:lot.siteId,departmentId:lot.departmentId}});return updated;});}
 listBalances(organizationId:string,lotId?:string){return db.$queryRaw<InventoryBalanceRecord[]>(Prisma.sql`SELECT * FROM "InventoryBalance" WHERE "organizationId"=${organizationId}::uuid ${lotId?Prisma.sql`AND "materialLotId"=${lotId}::uuid`:Prisma.empty} ORDER BY "materialLotId","siteId","departmentId"`);}
 async transact(input:Parameters<InventoryStore["transact"]>[0]){return db.$transaction(async tx=>{const lot=(await tx.$queryRaw<MaterialLotRecord[]>(Prisma.sql`SELECT * FROM "MaterialLot" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.lotId}::uuid FOR UPDATE`))[0];if(!lot)throw new InventoryValidationError("Material lot not found");if(lot.status!=="ACCEPTED")throw new InventoryValidationError("Inventory transactions require an accepted material lot");const today=new Date(new Date().toISOString().slice(0,10));if(lot.expirationDate&&lot.expirationDate<today)throw new InventoryValidationError("Expired material lot cannot be transacted");if(input.siteId){const site=await tx.site.findFirst({where:{organizationId:input.organizationId,id:input.siteId,active:true},select:{id:true}});if(!site)throw new Error("Access denied");}if(input.departmentId){const department=await tx.department.findFirst({where:{organizationId:input.organizationId,id:input.departmentId,active:true},select:{id:true,siteId:true}});if(!department||input.siteId&&department.siteId!==input.siteId)throw new Error("Access denied");}const existing=(await tx.$queryRaw<InventoryBalanceRecord[]>(Prisma.sql`SELECT * FROM "InventoryBalance" WHERE "organizationId"=${input.organizationId}::uuid AND "materialLotId"=${input.lotId}::uuid AND "siteId" IS NOT DISTINCT FROM ${input.siteId}::uuid AND "departmentId" IS NOT DISTINCT FROM ${input.departmentId}::uuid FOR UPDATE`))[0];const current=existing?Number(existing.quantityOnHand):0;if(existing&&existing.unitOfMeasure!==input.unitOfMeasure)throw new InventoryValidationError("Inventory unit of measure does not match the existing balance");const outbound=input.transactionType==="ADJUSTMENT_OUT"||input.transactionType==="CONSUMPTION";const next=current+(outbound?-input.quantity:input.quantity);if(next<0)throw new InventoryValidationError("Inventory transaction would create negative stock");if(existing){await tx.$executeRaw(Prisma.sql`UPDATE "InventoryBalance" SET "quantityOnHand"=${next},"updatedAt"=CURRENT_TIMESTAMP WHERE "organizationId"=${input.organizationId}::uuid AND "materialLotId"=${input.lotId}::uuid AND "siteId" IS NOT DISTINCT FROM ${input.siteId}::uuid AND "departmentId" IS NOT DISTINCT FROM ${input.departmentId}::uuid`);}else{if(outbound)throw new InventoryValidationError("Inventory transaction would create negative stock");await tx.$executeRaw(Prisma.sql`INSERT INTO "InventoryBalance" ("organizationId","materialLotId","siteId","departmentId","quantityOnHand","unitOfMeasure") VALUES (${input.organizationId}::uuid,${input.lotId}::uuid,${input.siteId}::uuid,${input.departmentId}::uuid,${next},${input.unitOfMeasure})`);}const transaction=(await tx.$queryRaw<InventoryTransactionRecord[]>(Prisma.sql`INSERT INTO "InventoryTransaction" ("organizationId","materialLotId","transactionType","quantity","unitOfMeasure","siteId","departmentId","reason","referenceKey","actorUserId","occurredAt") VALUES (${input.organizationId}::uuid,${input.lotId}::uuid,${input.transactionType}::"InventoryTransactionType",${input.quantity},${input.unitOfMeasure},${input.siteId}::uuid,${input.departmentId}::uuid,${input.reason},${input.referenceKey},${input.actorUserId}::uuid,${input.occurredAt}) RETURNING *`))[0];if(!transaction)throw new InventoryValidationError("Inventory transaction could not be recorded");await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:input.actorUserId,action:"INVENTORY_TRANSACTION_RECORDED",entityType:"MaterialLot",entityId:input.lotId,reason:input.reason,metadata:{transactionId:transaction.id,transactionType:transaction.transactionType,quantity:transaction.quantity,unitOfMeasure:transaction.unitOfMeasure,siteId:transaction.siteId,departmentId:transaction.departmentId,quantityOnHand:String(next),referenceKey:transaction.referenceKey}}});return transaction;});}
 async transfer(input:Parameters<InventoryStore["transfer"]>[0]):Promise<InventoryTransferResult>{return db.$transaction(async tx=>{const lot=(await tx.$queryRaw<MaterialLotRecord[]>(Prisma.sql`SELECT * FROM "MaterialLot" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.lotId}::uuid FOR UPDATE`))[0];if(!lot||lot.status!=="ACCEPTED")throw new InventoryValidationError("Transfers require an accepted material lot");const today=new Date(new Date().toISOString().slice(0,10));if(lot.expirationDate&&lot.expirationDate<today)throw new InventoryValidationError("Expired material lot cannot be transferred");for(const [siteId,departmentId] of [[input.fromSiteId,input.fromDepartmentId],[input.toSiteId,input.toDepartmentId]] as const){if(siteId){const site=await tx.site.findFirst({where:{organizationId:input.organizationId,id:siteId,active:true},select:{id:true}});if(!site)throw new Error("Access denied");}if(departmentId){const department=await tx.department.findFirst({where:{organizationId:input.organizationId,id:departmentId,active:true},select:{id:true,siteId:true}});if(!department||siteId&&department.siteId!==siteId)throw new Error("Access denied");}}
 const source=(await tx.$queryRaw<InventoryBalanceRecord[]>(Prisma.sql`SELECT * FROM "InventoryBalance" WHERE "organizationId"=${input.organizationId}::uuid AND "materialLotId"=${input.lotId}::uuid AND "siteId" IS NOT DISTINCT FROM ${input.fromSiteId}::uuid AND "departmentId" IS NOT DISTINCT FROM ${input.fromDepartmentId}::uuid FOR UPDATE`))[0];if(!source||source.unitOfMeasure!==input.unitOfMeasure||Number(source.quantityOnHand)<input.quantity)throw new InventoryValidationError("Insufficient source inventory for transfer");const destination=(await tx.$queryRaw<InventoryBalanceRecord[]>(Prisma.sql`SELECT * FROM "InventoryBalance" WHERE "organizationId"=${input.organizationId}::uuid AND "materialLotId"=${input.lotId}::uuid AND "siteId" IS NOT DISTINCT FROM ${input.toSiteId}::uuid AND "departmentId" IS NOT DISTINCT FROM ${input.toDepartmentId}::uuid FOR UPDATE`))[0];if(destination&&destination.unitOfMeasure!==input.unitOfMeasure)throw new InventoryValidationError("Destination inventory unit of measure does not match transfer");await tx.$executeRaw(Prisma.sql`UPDATE "InventoryBalance" SET "quantityOnHand"="quantityOnHand"-${input.quantity},"updatedAt"=CURRENT_TIMESTAMP WHERE "organizationId"=${input.organizationId}::uuid AND "materialLotId"=${input.lotId}::uuid AND "siteId" IS NOT DISTINCT FROM ${input.fromSiteId}::uuid AND "departmentId" IS NOT DISTINCT FROM ${input.fromDepartmentId}::uuid`);if(destination){await tx.$executeRaw(Prisma.sql`UPDATE "InventoryBalance" SET "quantityOnHand"="quantityOnHand"+${input.quantity},"updatedAt"=CURRENT_TIMESTAMP WHERE "organizationId"=${input.organizationId}::uuid AND "materialLotId"=${input.lotId}::uuid AND "siteId" IS NOT DISTINCT FROM ${input.toSiteId}::uuid AND "departmentId" IS NOT DISTINCT FROM ${input.toDepartmentId}::uuid`);}else{await tx.$executeRaw(Prisma.sql`INSERT INTO "InventoryBalance" ("organizationId","materialLotId","siteId","departmentId","quantityOnHand","unitOfMeasure") VALUES (${input.organizationId}::uuid,${input.lotId}::uuid,${input.toSiteId}::uuid,${input.toDepartmentId}::uuid,${input.quantity},${input.unitOfMeasure})`);}const outbound=(await tx.$queryRaw<InventoryTransactionRecord[]>(Prisma.sql`INSERT INTO "InventoryTransaction" ("organizationId","materialLotId","transactionType","quantity","unitOfMeasure","siteId","departmentId","reason","transferKey","actorUserId","occurredAt") VALUES (${input.organizationId}::uuid,${input.lotId}::uuid,'TRANSFER_OUT'::"InventoryTransactionType",${input.quantity},${input.unitOfMeasure},${input.fromSiteId}::uuid,${input.fromDepartmentId}::uuid,${input.reason},${input.transferKey},${input.actorUserId}::uuid,${input.occurredAt}) RETURNING *`))[0];const inbound=(await tx.$queryRaw<InventoryTransactionRecord[]>(Prisma.sql`INSERT INTO "InventoryTransaction" ("organizationId","materialLotId","transactionType","quantity","unitOfMeasure","siteId","departmentId","reason","transferKey","actorUserId","occurredAt") VALUES (${input.organizationId}::uuid,${input.lotId}::uuid,'TRANSFER_IN'::"InventoryTransactionType",${input.quantity},${input.unitOfMeasure},${input.toSiteId}::uuid,${input.toDepartmentId}::uuid,${input.reason},${input.transferKey},${input.actorUserId}::uuid,${input.occurredAt}) RETURNING *`))[0];if(!outbound||!inbound)throw new InventoryValidationError("Inventory transfer could not be recorded");await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:input.actorUserId,action:"INVENTORY_TRANSFER_RECORDED",entityType:"MaterialLot",entityId:input.lotId,reason:input.reason,metadata:{transferKey:input.transferKey,quantity:String(input.quantity),unitOfMeasure:input.unitOfMeasure,fromSiteId:input.fromSiteId,fromDepartmentId:input.fromDepartmentId,toSiteId:input.toSiteId,toDepartmentId:input.toDepartmentId,outboundTransactionId:outbound.id,inboundTransactionId:inbound.id}}});return{transferKey:input.transferKey,outbound,inbound};});}
}
