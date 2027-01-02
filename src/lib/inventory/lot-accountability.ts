import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "../db";
import { requireAuthorization,type AuthorizationContext } from "../security/authorization";
import { canAssignOrganizationWork,type WorkOwner } from "../workspace/work-owners";
import { canReadQualityFollowUp } from "../quality/source-follow-up";
import type { MaterialLotStatus } from "./inventory";

const permissions=["inventory.read","inventory.manage"];
export const lotAssignmentInput=z.object({ownerUserId:z.uuid(),expectedVersion:z.number().int().min(0).max(2147483646),
  reason:z.string().trim().min(1).max(1000)}).strict();
export type LotAssignmentEntry={version:number;ownerUserId:string;ownerName:string;ownerActive:boolean;reason:string;actorName:string;recordedAt:string};
export type LotAccountabilityDetail={eligible:boolean;lotStatus:MaterialLotStatus;stage:string;dueOn:string|null;openImpacts:number;
  qualityClosurePending:boolean;canManage:boolean;canOpenImpacts:boolean;impacts:{id:string;reference:string}[];
  history:LotAssignmentEntry[];owners:WorkOwner[]};
export class LotAssignmentError extends Error {}

const openImpact=Prisma.sql`NOT EXISTS(SELECT 1 FROM "MaterialRecallImpactActionEvent" a
  WHERE a."organizationId"=i."organizationId" AND a."materialRecallImpactId"=i.id AND a.action='CLOSURE')`;
const eligible=Prisma.sql`(lot.status IN ('RECEIVED','QUARANTINED') OR (lot.status='ACCEPTED' AND lot."expirationDate" IS NOT NULL) OR impacts.total>0)`;
function currentLotAssignmentJoin(){
  return Prisma.sql`LEFT JOIN LATERAL(SELECT version,"ownerUserId" FROM "MaterialLotAssignment" a
    WHERE a."organizationId"=lot."organizationId" AND a."materialLotId"=lot.id ORDER BY version DESC LIMIT 1) assignment ON true
    LEFT JOIN "User" assignment_owner ON assignment_owner."organizationId"=lot."organizationId" AND assignment_owner.id=assignment."ownerUserId"`;
}

/** One row per lot with real remaining work. Terminal lots are retained only
 * while any exact recall impact remains open. No new dates, tasks, evidence or
 * stock mutations are inferred; undated accepted lots are not a deficiency. */
export function lotWorkProjection(org:string,today:string,owner?:string,lotId?:string){
  return Prisma.sql`SELECT lot.id,m."materialNumber"||' · '||lot."lotNumber" AS reference,left(m.name,240) AS title,lot.status,
    assignment."ownerUserId",assignment.version IS NULL OR assignment_owner.status IS DISTINCT FROM 'ACTIVE' AS "assignmentGap",
    impacts.total AS "openImpacts",flags.pending AS "qualityClosurePending",
    CASE WHEN lot.status IN ('RECEIVED','QUARANTINED','ACCEPTED') THEN lot."expirationDate" END AS "dueOn",
    concat_ws(' · ',CASE WHEN assignment.version IS NULL THEN 'Assignment required' WHEN assignment_owner.status IS DISTINCT FROM 'ACTIVE' THEN 'Owner unavailable; reassignment required' END,
      CASE WHEN lot.status='RECEIVED' THEN 'Receipt awaiting disposition'
        WHEN lot.status='QUARANTINED' THEN CASE WHEN flags.pending THEN 'Quarantine; linked signed closure pending' ELSE 'Quarantine awaiting disposition' END END,
      CASE WHEN lot.status IN ('RECEIVED','QUARANTINED','ACCEPTED') AND lot."expirationDate" IS NOT NULL THEN CASE
        WHEN lot."expirationDate"<${today}::date THEN 'Expiry date passed'
        WHEN lot."expirationDate"<=${today}::date+30 THEN 'Expiry within 30 days'
        ELSE 'Scheduled expiry review' END END,
      CASE WHEN impacts.total>0 THEN impacts.total::text||' open recall impact(s)' END) AS stage,
    assignment.version IS NULL OR assignment_owner.status IS DISTINCT FROM 'ACTIVE' OR lot.status IN ('RECEIVED','QUARANTINED') OR impacts.total>0 AS attention
    FROM "MaterialLot" lot JOIN "Material" m ON m."organizationId"=lot."organizationId" AND m.id=lot."materialId"
    ${currentLotAssignmentJoin()}
    CROSS JOIN LATERAL(SELECT count(*)::int AS total FROM "MaterialRecallImpact" i
      WHERE i."organizationId"=lot."organizationId" AND i."materialLotId"=lot.id AND ${openImpact}) impacts
    CROSS JOIN LATERAL(SELECT CASE WHEN lot.status='QUARANTINED' THEN material_lot_quality_closure_pending(lot."organizationId",lot.id) ELSE false END AS pending) flags
    WHERE lot."organizationId"=${org}::uuid AND ${eligible}
      ${owner?Prisma.sql`AND assignment."ownerUserId"=${owner}::uuid AND assignment_owner.status='ACTIVE'`:Prisma.empty}
      ${lotId?Prisma.sql`AND lot.id=${lotId}::uuid`:Prisma.empty}`;
}

export class LotAccountabilityService {
  async detail(context:AuthorizationContext,lotId:string):Promise<LotAccountabilityDetail|null>{
    const org=context.organizationId;
    requireAuthorization(context,{organizationId:org,permission:"inventory.read"});
    const canManage=canAssignOrganizationWork(context,permissions),canOpenImpacts=canReadQualityFollowUp(context,"MATERIAL_RECALL_IMPACT");
    return db.$transaction(async tx=>{
      const [lot]=await tx.$queryRaw<{status:MaterialLotStatus}[]>`SELECT status FROM "MaterialLot" WHERE "organizationId"=${org}::uuid AND id=${lotId}::uuid`;
      if(!lot)return null;
      const [clock]=await tx.$queryRaw<{today:string}[]>`SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date::text AS today`;
      const [work]=await tx.$queryRaw<{stage:string;dueOn:string|null;openImpacts:number;qualityClosurePending:boolean}[]>(Prisma.sql`
        SELECT w.stage,w."dueOn"::text,w."openImpacts",w."qualityClosurePending" FROM (${lotWorkProjection(org,clock.today,undefined,lotId)}) w`);
      const history=await tx.$queryRaw<LotAssignmentEntry[]>`SELECT a.version,a."ownerUserId",concat_ws(' ',u."firstName",u."lastName") AS "ownerName",
        u.status='ACTIVE' AS "ownerActive",a.reason,concat_ws(' ',actor."firstName",actor."lastName") AS "actorName",
        to_char(a."createdAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "recordedAt"
        FROM "MaterialLotAssignment" a JOIN "User" u ON u."organizationId"=a."organizationId" AND u.id=a."ownerUserId"
        JOIN "User" actor ON actor."organizationId"=a."organizationId" AND actor.id=a."actorUserId"
        WHERE a."organizationId"=${org}::uuid AND a."materialLotId"=${lotId}::uuid ORDER BY a.version DESC LIMIT 50`;
      const owners=work&&canManage?await tx.user.findMany({where:{organizationId:org,status:"ACTIVE"},select:{id:true,firstName:true,lastName:true},
        orderBy:[{lastName:"asc"},{firstName:"asc"},{id:"asc"}]}):[];
      const impacts=work&&canOpenImpacts&&work.openImpacts>0?await tx.$queryRaw<{id:string;reference:string}[]>(Prisma.sql`
        SELECT i.id,r."externalReference" AS reference FROM "MaterialRecallImpact" i JOIN "MaterialRecall" r
          ON r."organizationId"=i."organizationId" AND r.id=i."materialRecallId"
        WHERE i."organizationId"=${org}::uuid AND i."materialLotId"=${lotId}::uuid AND ${openImpact}
        ORDER BY i."createdAt",i.id LIMIT 50`):[];
      return {eligible:Boolean(work),lotStatus:lot.status,stage:work?.stage??"No remaining assignable work",dueOn:work?.dueOn??null,
        openImpacts:work?.openImpacts??0,qualityClosurePending:work?.qualityClosurePending??false,canManage,canOpenImpacts,impacts,history,owners};
    },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
  }

  async revise(context:AuthorizationContext,lotId:string,input:z.infer<typeof lotAssignmentInput>){
    const org=context.organizationId;
    if(!canAssignOrganizationWork(context,permissions))throw Error("Access denied");
    const parsed=lotAssignmentInput.safeParse(input);if(!parsed.success)throw new LotAssignmentError("Invalid lot assignment");
    const {ownerUserId,expectedVersion,reason}=parsed.data;
    return db.$transaction(async tx=>{
      const [lot]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM "MaterialLot" WHERE "organizationId"=${org}::uuid AND id=${lotId}::uuid FOR UPDATE`;
      if(!lot)throw new LotAssignmentError("Lot unavailable");
      const [clock]=await tx.$queryRaw<{today:string}[]>`SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date::text AS today`;
      const [work]=await tx.$queryRaw<{id:string}[]>(Prisma.sql`SELECT id FROM (${lotWorkProjection(org,clock.today,undefined,lotId)}) w`);
      if(!work)throw new LotAssignmentError("Lot has no remaining assignable work");
      const [previous]=await tx.$queryRaw<{version:number;ownerUserId:string}[]>`SELECT version,"ownerUserId" FROM "MaterialLotAssignment"
        WHERE "organizationId"=${org}::uuid AND "materialLotId"=${lotId}::uuid ORDER BY version DESC LIMIT 1`;
      if((previous?.version??0)!==expectedVersion)throw new LotAssignmentError("Assignment changed; refresh and review before saving");
      if(previous?.ownerUserId===ownerUserId)throw new LotAssignmentError("Select a different accountable owner");
      const [owner]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM "User" WHERE "organizationId"=${org}::uuid AND id=${ownerUserId}::uuid AND status='ACTIVE' FOR SHARE`;
      if(!owner)throw new LotAssignmentError("Select an active user in this laboratory");
      const [row]=await tx.$queryRaw<{id:string;version:number}[]>`INSERT INTO "MaterialLotAssignment" ("organizationId","materialLotId",version,"ownerUserId","actorUserId",reason)
        VALUES (${org}::uuid,${lotId}::uuid,${expectedVersion+1},${ownerUserId}::uuid,${context.userId}::uuid,${reason}) RETURNING id,version`;
      await tx.auditEvent.create({data:{organizationId:org,actorUserId:context.userId,action:"MATERIAL_LOT_ASSIGNMENT_REVISED",entityType:"MaterialLot",
        entityId:lotId,reason,metadata:{assignmentId:row.id,version:row.version,ownerUserId,previousOwnerUserId:previous?.ownerUserId??null}}});
      return row;
    });
  }
}
