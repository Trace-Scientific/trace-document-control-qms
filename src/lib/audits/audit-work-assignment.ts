import { Prisma } from "@prisma/client";
import { z } from "zod";

/** Calendar dates deliberately use date-only UTC semantics, not browser time zones. */
export const auditAssignmentFields = z.object({
  ownerUserId: z.uuid(), dueOn: z.iso.date().refine(value=>!value.startsWith("0000"),"Date must be in year 1 or later"),
}).strict();
export const auditAssignmentRevision = auditAssignmentFields.extend({
  auditId: z.uuid(), findingId: z.uuid().nullish(), expectedVersion: z.number().int().min(0).max(2147483646),
  reason: z.string().trim().min(1).max(1000),
});
export type AuditAssignmentInput = z.infer<typeof auditAssignmentRevision>;
export type AuditInitialAssignment = z.infer<typeof auditAssignmentFields>;
export type AuditAssignmentEntry = {
  version:number; ownerUserId:string; ownerName:string; ownerActive:boolean; dueOn:string;
  actorName:string; reason:string; recordedAt:string;
};
export type AuditAssignmentOwner={id:string;firstName:string;lastName:string};

/** Authoritative latest revision and history from the same append-only stream. */
export function auditAssignmentHistoryJson(audit:Prisma.Sql,finding:Prisma.Sql){
  return Prisma.sql`COALESCE((
    SELECT json_agg(json_build_object('version',h.version,'ownerUserId',h."ownerUserId",
      'ownerName',concat_ws(' ',u."firstName",u."lastName"),'ownerActive',u.status='ACTIVE',
      'dueOn',h."dueOn"::text,'actorName',concat_ws(' ',actor."firstName",actor."lastName"),
      'reason',h.reason,'recordedAt',h."createdAt") ORDER BY h.version DESC)
    FROM "AuditWorkAssignment" h JOIN "User" u ON u."organizationId"=h."organizationId" AND u.id=h."ownerUserId"
      JOIN "User" actor ON actor."organizationId"=h."organizationId" AND actor.id=h."actorUserId"
    WHERE h."organizationId"=${audit}."organizationId" AND h."auditId"=${audit}.id
      AND h."findingId" IS NOT DISTINCT FROM ${finding}
  ),'[]'::json)`;
}

// Shared latest-revision projection for worklists and aggregate reporting.
// A missing revision is unassigned; a historical owner never becomes current.
export function currentAuditAssignmentJoin(audit:Prisma.Sql,finding:Prisma.Sql|null){
  return Prisma.sql`LEFT JOIN LATERAL (SELECT version,"ownerUserId","dueOn" FROM "AuditWorkAssignment" x
    WHERE x."organizationId"=${audit}."organizationId" AND x."auditId"=${audit}.id
      AND ${finding?Prisma.sql`x."findingId"=${finding}`:Prisma.sql`x."findingId" IS NULL`}
    ORDER BY version DESC LIMIT 1) h ON true
    LEFT JOIN "User" assignment_owner ON assignment_owner."organizationId"=${audit}."organizationId" AND assignment_owner.id=h."ownerUserId"`;
}
