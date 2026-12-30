import { Prisma } from "@prisma/client";

// Exact immutable disposition records. Only a current quarantine or a terminal
// adverse disposition may initiate a new link; existing links remain visible.
export const lotQualityActive = Prisma.sql`(change."toStatus" IN ('REJECTED','RECALLED') OR
  (change."toStatus"='QUARANTINED' AND lot.status='QUARANTINED' AND NOT EXISTS (
    SELECT 1 FROM "MaterialLotStatusChange" newer WHERE newer."organizationId"=change."organizationId"
      AND newer."materialLotId"=change."materialLotId" AND (newer."createdAt",newer.id)>(change."createdAt",change.id))))`;
export const materialLotQualityProjection = Prisma.sql`
  SELECT change.id,change."organizationId",m.name||' · lot '||lot."lotNumber" AS title,
    change."toStatus"::text||' · '||change.reason AS detail,change."createdAt" AS "occurredAt",
    ${lotQualityActive} AS active
  FROM "MaterialLotStatusChange" change JOIN "MaterialLot" lot
    ON lot."organizationId"=change."organizationId" AND lot.id=change."materialLotId"
  JOIN "Material" m ON m."organizationId"=lot."organizationId" AND m.id=lot."materialId"
  WHERE change."toStatus" IN ('QUARANTINED','REJECTED','RECALLED')`;

export const materialRecallQualityProjection = Prisma.sql`
  SELECT i.id,i."organizationId",'Recall '||r."externalReference"||' · lot '||lot."lotNumber" AS title,
    m.name||' · recorded uses: '||i."priorUseCount"||' · affected equipment: '||i."affectedEquipmentCount" AS detail,
    i."createdAt" AS "occurredAt",NOT EXISTS (
      SELECT 1 FROM "MaterialRecallImpactActionEvent" a WHERE a."organizationId"=i."organizationId"
        AND a."materialRecallImpactId"=i.id AND a.action='CLOSURE') AS active
  FROM "MaterialRecallImpact" i JOIN "MaterialRecall" r
    ON r."organizationId"=i."organizationId" AND r.id=i."materialRecallId"
  JOIN "MaterialLot" lot ON lot."organizationId"=i."organizationId" AND lot.id=i."materialLotId"
  JOIN "Material" m ON m."organizationId"=lot."organizationId" AND m.id=lot."materialId"`;
