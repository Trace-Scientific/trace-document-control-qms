import { Prisma } from "@prisma/client";
import { competencyScopeJoins,competencyScopeLabel } from "./competency-program-scope";

// Shared active employee/program pair resolver. Only the existing matrix
// requests display labels or instrument scope; summaries use opaque IDs.
export function competencyRequirementRowsQuery(organizationId:string,today:Prisma.Sql,includeLabels:boolean,includeEquipment=false){
  return Prisma.sql`
      WITH rules AS (
        SELECT r.* FROM "CompetencyRequirement" r
        WHERE r."organizationId" = ${organizationId}::uuid AND r."retiredAt" IS NULL
      ), current_jobs AS (
        SELECT j.* FROM "EmployeeJobAssignment" j
        WHERE j."organizationId" = ${organizationId}::uuid
          AND j."assignedAt" <= ${today}
          AND (j."endedAt" IS NULL OR j."endedAt" > ${today})
      ), matches AS (
        SELECT r."id", r."programId", r."employeeId",
          (r."createdAt" AT TIME ZONE 'UTC')::date AS "effectiveOn"
        FROM rules r WHERE r."employeeId" IS NOT NULL
        UNION ALL
        SELECT r."id", r."programId", j."employeeId",
          GREATEST((r."createdAt" AT TIME ZONE 'UTC')::date, j."assignedAt")
        FROM rules r
        JOIN current_jobs j ON j."departmentId" = r."departmentId"
        UNION ALL
        SELECT r."id", r."programId", j."employeeId",
          GREATEST((r."createdAt" AT TIME ZONE 'UTC')::date, j."assignedAt")
        FROM rules r
        JOIN current_jobs j ON j."jobDescriptionId" = r."jobDescriptionId"
      ), required_pairs AS (
        SELECT "programId", "employeeId", array_agg(DISTINCT "id" ORDER BY "id") AS "requirementIds",
          MIN("effectiveOn")::text AS "requirementEffectiveOn"
        FROM matches GROUP BY "programId", "employeeId"
      )
      SELECT pair.*, ${includeLabels ? Prisma.sql`
          e."employeeNumber" || ' · ' || e."lastName" || ', ' || e."firstName" AS "employeeLabel",
          concat_ws(' · ', p."code", p."title", ${competencyScopeLabel}) AS "programLabel",`
          : Prisma.empty}
        to_jsonb(a) AS "assessment",
        p."initialDueDays", p."firstReassessmentDays", p."reassessmentIntervalDays",
        COALESCE(q."hasMultipleQualifications", false) AS "hasMultipleQualifications",
        (q."assessedAt" AT TIME ZONE 'UTC')::date::text AS "lastQualifiedAt",
        q."expiresAt"::text AS "lastQualifiedExpiresAt"
      FROM required_pairs pair
      JOIN "Employee" e ON e."organizationId" = ${organizationId}::uuid AND e."id" = pair."employeeId" AND e."status" = 'ACTIVE'
      JOIN "CompetencyProgram" p ON p."organizationId" = ${organizationId}::uuid AND p."id" = pair."programId" AND p."active"
      ${includeLabels ? competencyScopeJoins(includeEquipment) : Prisma.empty}
      LEFT JOIN LATERAL (
        SELECT "id", "employeeId", "programId", "assessedAt", "outcome", "expiresAt"
        FROM "CompetencyAssessment"
        WHERE "organizationId" = ${organizationId}::uuid
          AND "employeeId" = pair."employeeId" AND "programId" = pair."programId"
        ORDER BY "assessedAt" DESC, "createdAt" DESC, "id" DESC LIMIT 1
      ) a ON true
      LEFT JOIN LATERAL (
        SELECT "assessedAt", "expiresAt", count(*) OVER () > 1 AS "hasMultipleQualifications"
        FROM (
          SELECT "assessedAt", "expiresAt", "createdAt", "id" FROM "CompetencyAssessment"
          WHERE "organizationId" = ${organizationId}::uuid
            AND "employeeId" = pair."employeeId" AND "programId" = pair."programId"
            AND "outcome" = 'QUALIFIED'
          ORDER BY "assessedAt" DESC, "createdAt" DESC, "id" DESC LIMIT 2
        ) qualifications
        ORDER BY "assessedAt" DESC, "createdAt" DESC, "id" DESC LIMIT 1
      ) q ON true
      ${includeLabels ? Prisma.sql`ORDER BY e."employeeNumber", p."code",pair."employeeId",pair."programId"` : Prisma.empty}
    `;
}

// SQL equivalent of competencyRollups / competencySchedule. The matrix and
// coverage report share the pair/assessment resolver above; parity tests
// cover deadline boundaries, failed reassessments, and recurring intervals.
// Aggregating here keeps names, assessment content and full pair lists out
// of captured readiness and management review summaries.
export function evaluatedCompetencyRequirementQuery(organizationId:string,today:string){
  const date=Prisma.sql`${today}::date`;
  return Prisma.sql`
    WITH pairs AS MATERIALIZED (${competencyRequirementRowsQuery(organizationId,date,false)}),
    evaluated AS (
      SELECT pairs.*,
        CASE
          WHEN assessment IS NULL THEN 'MISSING_INITIAL'
          WHEN assessment->>'outcome'='NOT_QUALIFIED' THEN 'NOT_QUALIFIED'
          WHEN assessment->>'outcome'='CONDITIONAL' THEN 'CONDITIONAL'
          WHEN (assessment->>'expiresAt')::date<${date} THEN 'EXPIRED'
          WHEN (assessment->>'expiresAt')::date<=${date}+30 THEN 'DUE_SOON'
          ELSE 'CURRENT' END AS status,
        CASE WHEN assessment IS NULL THEN "requirementEffectiveOn"::date+"initialDueDays"
          ELSE LEAST((assessment->>'expiresAt')::date,"lastQualifiedExpiresAt"::date,
            "lastQualifiedAt"::date+CASE WHEN "hasMultipleQualifications" THEN "reassessmentIntervalDays"
              ELSE COALESCE("firstReassessmentDays","reassessmentIntervalDays") END)
        END AS "dueOn"
      FROM pairs
    )
    SELECT *,COALESCE("dueOn"<${date},false) AS overdue,
      COALESCE("dueOn" BETWEEN ${date} AND ${date}+30,false) AS "assessmentDueSoon",
      (status<>'CURRENT' OR COALESCE("dueOn"<=${date}+30,false)) AS "needsAttention"
    FROM evaluated`;
}
