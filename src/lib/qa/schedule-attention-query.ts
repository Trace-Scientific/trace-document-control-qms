import { Prisma } from "@prisma/client";

// Equivalent UTC calendar boundaries to expectedQaWindows. Compute one
// earliest incomplete matured window per approved indicator, even across
// prior years. Multirange subtraction covers adjacent/overlapping records,
// including NO_DATA (recorded, not evidence of satisfactory performance),
// without generating one row per day or per historical scheduled window.
// Work queues can also ask for the next scheduled window (one per indicator),
// scoped to the exact recorded owner for personal work. Readiness retains
// the matured-only default.
export function qaScheduleAttentionQuery(organizationId: string, today: string, options: {includeUpcoming?:boolean;ownerUserId?:string}={}) {
  const upcoming=options.includeUpcoming===true,owner=options.ownerUserId;
  return Prisma.sql`
    WITH indicators AS (
      SELECT i.id, i."planId", p."periodStart", p."periodEnd", i."indicatorNumber", i.title, i."ownerUserId",
        CASE i.frequency WHEN 'WEEKLY' THEN 'week' WHEN 'MONTHLY' THEN 'month'
          WHEN 'QUARTERLY' THEN 'quarter' ELSE 'year' END AS unit,
        CASE i.frequency WHEN 'WEEKLY' THEN interval '1 week' WHEN 'MONTHLY' THEN interval '1 month'
          WHEN 'QUARTERLY' THEN interval '3 months' ELSE interval '1 year' END AS step
      FROM "QaIndicator" i JOIN "QaPlan" p ON p."organizationId"=i."organizationId" AND p.id=i."planId"
      WHERE i."organizationId"=${organizationId}::uuid AND p.status='APPROVED'
        AND (${upcoming} OR p."periodStart"<=${today}::date)
        ${owner?Prisma.sql`AND i."ownerUserId"=${owner}::uuid`:Prisma.empty}
    ), matured AS (
      SELECT i.*, CASE WHEN ${upcoming} OR "periodEnd"<=${today}::date THEN "periodEnd"
        WHEN (date_trunc(unit,${today}::date::timestamp)+step)::date-1=${today}::date THEN ${today}::date
        ELSE date_trunc(unit,${today}::date::timestamp)::date-1 END AS cutoff
      FROM indicators i
    ), gaps AS (
      SELECT i.*, CASE WHEN cutoff>="periodStart" THEN lower(
        datemultirange(daterange("periodStart",cutoff,'[]'))-COALESCE(covered.ranges,'{}'::datemultirange)
      ) END AS first_missing
      FROM matured i LEFT JOIN LATERAL (
        SELECT range_agg(daterange(m."periodStart",m."periodEnd",'[]')) AS ranges
        FROM "QaMeasurement" m WHERE m."organizationId"=${organizationId}::uuid AND m."indicatorId"=i.id
          AND m."periodStart"<=i.cutoff AND m."periodEnd">=i."periodStart"
      ) covered ON i.cutoff>=i."periodStart"
    ), missing_windows AS (
      SELECT id,"planId","indicatorNumber",title,"ownerUserId",
        LEAST("periodEnd",(date_trunc(unit,first_missing::timestamp)+step)::date-1) AS due
      FROM gaps WHERE first_missing IS NOT NULL
    )
    SELECT o.id, p.id AS "planId", NULL::uuid AS "indicatorId",
      'Objective '||o.id::text AS reference, o."reviewDueOn" AS "dueOn",
      'OBJECTIVE' AS kind, p."planNumber" AS "workReference", left(o.title,240) AS title, o."ownerUserId"
    FROM "QaObjective" o JOIN "QaPlan" p ON p."organizationId"=o."organizationId" AND p.id=o."planId"
    WHERE o."organizationId"=${organizationId}::uuid AND p.status='APPROVED' AND (${upcoming} OR o."reviewDueOn"<=${today}::date)
      ${owner?Prisma.sql`AND o."ownerUserId"=${owner}::uuid`:Prisma.empty}
      AND NOT EXISTS (SELECT 1 FROM "QaObjectiveReview" r WHERE r."organizationId"=o."organizationId" AND r."objectiveId"=o.id)
    UNION ALL
    SELECT id,"planId",id,"indicatorNumber",due,'MEASUREMENT',"indicatorNumber",left(title,240),"ownerUserId" FROM missing_windows
  `;
}
