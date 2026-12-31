import { Prisma } from "@prisma/client";
import { z } from "zod";
import { evaluateAuthorization,type AuthorizationContext } from "../security/authorization";

export const ptAssignmentRevision=z.object({
  action:z.literal("revise_assignment"),proficiencyTestingEventId:z.uuid(),
  ownerUserId:z.uuid(),dueAt:z.iso.datetime().optional(),expectedVersion:z.number().int().min(0).max(2147483646),reason:z.string().trim().min(1).max(1000),
}).strict();
export type PtAssignmentEntry={version:number;dueAt:string|null;ownerUserId:string;ownerName:string;ownerActive:boolean;actorName:string;reason:string;recordedAt:string};
export type PtAssignmentOwner={id:string;firstName:string;lastName:string};
export function canAssignPtEvent(context:AuthorizationContext){
  return ["lab_test.read","lab_test.manage"].every(permission=>evaluateAuthorization(context,{organizationId:context.organizationId,permission}).allowed);
}
export function currentPtAssignmentJoin(event:Prisma.Sql){
  return Prisma.sql`LEFT JOIN LATERAL (SELECT version,"ownerUserId","dueAt" FROM "PtEventAssignment" x
    WHERE x."organizationId"=${event}."organizationId" AND x."eventId"=${event}.id ORDER BY version DESC LIMIT 1) h ON true
    LEFT JOIN "User" assignment_owner ON assignment_owner."organizationId"=${event}."organizationId" AND assignment_owner.id=h."ownerUserId"`;
}
export function ptAssignmentHistoryJson(event:Prisma.Sql){
  return Prisma.sql`COALESCE((
    SELECT json_agg(json_build_object('version',h.version,'ownerUserId',h."ownerUserId",
      'dueAt',h."dueAt",'ownerName',concat_ws(' ',u."firstName",u."lastName"),'ownerActive',u.status='ACTIVE',
      'actorName',concat_ws(' ',actor."firstName",actor."lastName"),'reason',h.reason,'recordedAt',h."createdAt") ORDER BY h.version DESC)
    FROM "PtEventAssignment" h JOIN "User" u ON u."organizationId"=h."organizationId" AND u.id=h."ownerUserId"
    JOIN "User" actor ON actor."organizationId"=h."organizationId" AND actor.id=h."actorUserId"
    WHERE h."organizationId"=${event}."organizationId" AND h."eventId"=${event}.id
  ),'[]'::json)`;
}
