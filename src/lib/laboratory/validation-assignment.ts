import { Prisma } from "@prisma/client";
import { z } from "zod";

export const validationAssignmentFields=z.object({ownerUserId:z.uuid(),dueOn:z.iso.date().refine(date=>!date.startsWith("0000"))}).strict();
export const validationAssignmentRevision=validationAssignmentFields.extend({operation:z.literal("revise-assignment"),
  validationProjectId:z.uuid(),expectedVersion:z.number().int().min(0).max(2147483646),reason:z.string().trim().min(1).max(1000)}).strict();
export type ValidationAssignmentInput=z.infer<typeof validationAssignmentFields>;
export type ValidationAssignmentEntry={version:number;dueOn:string;ownerUserId:string;ownerName:string;ownerActive:boolean;reason:string;actorName:string;recordedAt:string};
export function validationAssignmentHistoryJson(project:Prisma.Sql){
  return Prisma.sql`COALESCE((
    SELECT json_agg(json_build_object('version',h.version,'ownerUserId',h."ownerUserId",'dueOn',h."dueOn"::text,
      'ownerName',concat_ws(' ',u."firstName",u."lastName"),'ownerActive',u.status='ACTIVE',
      'actorName',concat_ws(' ',actor."firstName",actor."lastName"),'reason',h.reason,'recordedAt',h."createdAt") ORDER BY h.version DESC)
    FROM "ValidationProjectAssignment" h JOIN "User" u ON u."organizationId"=h."organizationId" AND u.id=h."ownerUserId"
      JOIN "User" actor ON actor."organizationId"=h."organizationId" AND actor.id=h."actorUserId"
    WHERE h."organizationId"=${project}."organizationId" AND h."projectId"=${project}.id
  ),'[]'::json)`;
}
/** One current project row, shared across personal work, oversight and both reports.
 * Never projects criterion text, results, evidence or assignment reasons. */
export function validationWorkProjection(organizationId:string,ownerUserId?:string){
  return Prisma.sql`
    SELECT p.id,p."projectNumber",left(p.title,240) AS title,p.status,h."ownerUserId",h."dueOn",
      h.version IS NULL OR assignment_owner.status<>'ACTIVE' AS "assignmentGap",
      results.total,results.recorded,results.failed,
      CASE WHEN h.version IS NULL THEN 'Assignment required'
        WHEN assignment_owner.status<>'ACTIVE' THEN 'Owner unavailable; reassignment required'
        WHEN p.status='DRAFT' AND results.total=0 THEN 'Prepare acceptance criteria'
        WHEN p.status='DRAFT' THEN 'Draft validation ready to start'
        WHEN results.failed>0 THEN 'Failed validation criterion'
        WHEN results.total=0 OR results.recorded<results.total THEN 'Incomplete acceptance criteria'
        ELSE 'Passing results awaiting completion' END AS stage,
      h.version IS NULL OR assignment_owner.status<>'ACTIVE' OR results.total=0 OR results.failed>0
        OR (p.status='IN_PROGRESS' AND results.total>0 AND results.recorded=results.total) AS attention
    FROM "ValidationProject" p
    LEFT JOIN LATERAL (SELECT version,"ownerUserId","dueOn" FROM "ValidationProjectAssignment" x
      WHERE x."organizationId"=p."organizationId" AND x."projectId"=p.id ORDER BY version DESC LIMIT 1) h ON true
    LEFT JOIN "User" assignment_owner ON assignment_owner."organizationId"=p."organizationId" AND assignment_owner.id=h."ownerUserId"
    CROSS JOIN LATERAL (SELECT count(c.id)::int AS total,count(r.id)::int AS recorded,count(r.id) FILTER(WHERE r.outcome='FAIL')::int AS failed
      FROM "ValidationCriterion" c LEFT JOIN "ValidationResult" r ON r."organizationId"=c."organizationId"
        AND r."validationCriterionId"=c.id AND r."validationProjectId"=c."validationProjectId"
      WHERE c."organizationId"=p."organizationId" AND c."validationProjectId"=p.id) results
    WHERE p."organizationId"=${organizationId}::uuid AND p.status IN ('DRAFT','IN_PROGRESS')
      ${ownerUserId?Prisma.sql`AND h."ownerUserId"=${ownerUserId}::uuid AND assignment_owner.status='ACTIVE'`:Prisma.empty}`;
}
