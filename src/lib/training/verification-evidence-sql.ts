import {Prisma} from "@prisma/client";

/** Exact assignment, employee, course and pinned publication. The latest
 * passing attempt takes precedence over a later failure, matching completion. */
export function trainingVerificationEvidenceJoin(optional=false){
  return Prisma.sql`${optional?Prisma.sql`LEFT JOIN LATERAL`:Prisma.sql`JOIN LATERAL`} (
    SELECT t."submittedAt",t."passed",t."scorePercent"::float8 AS "scorePercent"
    FROM "TrainingAssessmentAttempt" t
    WHERE t."organizationId"=a."organizationId" AND t."assignmentId"=a.id
      AND t."employeeId"=a."employeeId" AND t."courseId"=a."courseId"
      AND t."publishedVersionId"=a."publishedVersionId" AND a.status='ASSIGNED'
    ORDER BY t.passed DESC,t."submittedAt" DESC,t.id DESC LIMIT 1
  ) evidence ON TRUE`;
}
