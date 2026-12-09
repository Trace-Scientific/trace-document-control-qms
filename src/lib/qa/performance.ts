import { Prisma } from "@prisma/client";
import { db } from "../db";
import { evaluateAuthorization, type AuthorizationContext } from "../security/authorization";
import { QA_MEASUREMENT_SOURCE } from "./measurement-follow-up";
import { authorizeQa } from "./plans";

export type QaPeriodType = "ANNUAL" | "MONTHLY" | "CUSTOM";

export type QaPerformanceRow = {
  id: string;
  planNumber: string;
  title: string;
  periodType: QaPeriodType;
  periodStart: string;
  periodEnd: string;
  status: "DRAFT" | "IN_REVIEW" | "APPROVED" | "CLOSED" | "CANCELLED";
  indicatorCount: number;
  meetsTarget: number;
  warnings: number;
  outsideLimit: number;
  noData: number;
  indicatorsWithoutMeasurements: number;
  overdueObjectiveReviews: number | null;
  quality: { openEvents: number; openActions: number; overdueActions: number; completedActions: number } | null;
};

type ReportPeriod = { planId: string; start: string; end: string };

export async function listQaPerformance(
  context: AuthorizationContext,
  periodType: QaPeriodType | null,
  today: string,
  report?: ReportPeriod,
  client: Prisma.TransactionClient = db,
) {
  authorizeQa(context, "qa.read");
  const canReadQuality = evaluateAuthorization(context, {
    organizationId: context.organizationId, permission: "quality_event.read",
  }).allowed;
  const typeFilter = periodType ? Prisma.sql`AND "periodType" = ${periodType}` : Prisma.empty;

  const planFilter = report ? Prisma.sql`AND id = ${report.planId}::uuid
    AND "periodStart" <= ${report.start}::date AND "periodEnd" >= ${report.end}::date` : Prisma.empty;
  const measurementFilter = report ? Prisma.sql`AND m."periodEnd" BETWEEN ${report.start}::date AND ${report.end}::date` : Prisma.empty;

  return client.$queryRaw<QaPerformanceRow[]>(Prisma.sql`
    WITH plans AS (
      SELECT "organizationId", id, "planNumber", title, "periodType", "periodStart", "periodEnd", status
      FROM "QaPlan"
      WHERE "organizationId" = ${context.organizationId}::uuid ${typeFilter} ${planFilter}
      ORDER BY "periodStart" DESC, id
      LIMIT 100
    )
    SELECT plan.id, plan."planNumber", plan.title, plan."periodType", plan.status,
      to_char(plan."periodStart", 'YYYY-MM-DD') AS "periodStart",
      to_char(plan."periodEnd", 'YYYY-MM-DD') AS "periodEnd",
      performance.*,
      CASE WHEN plan.status = 'APPROVED' THEN (
        SELECT count(*)::int FROM "QaObjective" objective
        WHERE objective."organizationId" = plan."organizationId" AND objective."planId" = plan.id
          AND objective."reviewDueOn" < ${today}::date AND NOT EXISTS (
            SELECT 1 FROM "QaObjectiveReview" review
            WHERE review."organizationId" = objective."organizationId" AND review."objectiveId" = objective.id
          )
      ) END AS "overdueObjectiveReviews",
      ${canReadQuality ? Prisma.sql`quality.data` : Prisma.sql`NULL`} AS quality
    FROM plans plan
    CROSS JOIN LATERAL (
      SELECT count(DISTINCT indicator.id)::int AS "indicatorCount",
        count(*) FILTER (WHERE m.classification = 'MEETS_TARGET')::int AS "meetsTarget",
        count(*) FILTER (WHERE m.classification = 'WARNING')::int AS "warnings",
        count(*) FILTER (WHERE m.classification = 'OUTSIDE_LIMIT')::int AS "outsideLimit",
        count(*) FILTER (WHERE m.classification = 'NO_DATA')::int AS "noData",
        count(*) FILTER (WHERE m.id IS NULL)::int AS "indicatorsWithoutMeasurements"
      FROM "QaIndicator" indicator
      LEFT JOIN "QaMeasurement" m
        ON m."organizationId" = indicator."organizationId" AND m."indicatorId" = indicator.id ${measurementFilter}
      WHERE indicator."organizationId" = plan."organizationId" AND indicator."planId" = plan.id
    ) performance
    ${canReadQuality ? Prisma.sql`
      CROSS JOIN LATERAL (
        SELECT jsonb_build_object(
          'openEvents', count(DISTINCT event.id) FILTER (WHERE event.status <> 'CLOSED'),
          'openActions', count(action.id) FILTER (WHERE action.status = 'OPEN'),
          'overdueActions', count(action.id) FILTER (WHERE action.status = 'OPEN' AND action."dueAt" < ${today}::date),
          'completedActions', count(action.id) FILTER (WHERE action.status = 'COMPLETED')
        ) AS data
        FROM (
          SELECT DISTINCT link."organizationId", link."eventId"
          FROM "QaIndicator" indicator
          JOIN "QaMeasurement" m ON m."organizationId" = indicator."organizationId" AND m."indicatorId" = indicator.id ${measurementFilter}
          JOIN "QualityEventSystemTrigger" link ON link."organizationId" = m."organizationId"
            AND link."sourceSystem" = ${QA_MEASUREMENT_SOURCE} AND link."sourceKey" = m.id::text
          WHERE indicator."organizationId" = plan."organizationId" AND indicator."planId" = plan.id
        ) linked
        JOIN "QualityEvent" event ON event."organizationId" = linked."organizationId" AND event.id = linked."eventId"
        LEFT JOIN "QualityCapaAction" action ON action."organizationId" = event."organizationId" AND action."eventId" = event.id
      ) quality
    ` : Prisma.empty}
    ORDER BY plan."periodStart" DESC, plan.id
  `);
}
