import { Prisma } from "@prisma/client";
import type { QualityEventSeverity, QualityEventStatus } from "../quality/events";

export const QA_MEASUREMENT_SOURCE = "QA_MEASUREMENT";

type CapaFollowUp = {
  id: string;
  actionType: "CORRECTIVE" | "PREVENTIVE";
  description: string;
  ownerName: string;
  dueAt: string;
  status: "OPEN" | "COMPLETED";
  overdue: boolean;
  effectiveness: "PASS" | "FAIL" | null;
};

export type MeasurementFollowUp = {
  id: string;
  eventNumber: string;
  status: QualityEventStatus;
  severity: QualityEventSeverity;
  ownerName: string | null;
  dueAt: string | null;
  investigation: { method: string; rootCause: string } | null;
  closedAt: string | null;
  actions: CapaFollowUp[];
};

export const measurementFollowUpColumn = Prisma.sql`
  CASE WHEN event.id IS NOT NULL THEN jsonb_build_object(
    'id', event.id, 'eventNumber', event."eventNumber", 'status', event.status,
    'severity', event.severity, 'ownerName', NULLIF(TRIM(CONCAT(owner."firstName", ' ', owner."lastName")), ''),
    'dueAt', to_char(event."dueAt", 'YYYY-MM-DD'), 'investigation', investigation.data,
    'closedAt', to_char(closure."closedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD'),
    'actions', COALESCE(actions.data, '[]'::jsonb)
  ) END AS "qualityEvent"
`;

// The caller must enforce organization-scoped quality_event.read before including these joins.
export function measurementFollowUpJoins(today: string) {
  return Prisma.sql`
    LEFT JOIN "QualityEventSystemTrigger" link
      ON link."organizationId" = measurement."organizationId"
      AND link."sourceSystem" = ${QA_MEASUREMENT_SOURCE}
      AND link."sourceKey" = measurement.id::text
    LEFT JOIN "QualityEvent" event
      ON event."organizationId" = link."organizationId" AND event.id = link."eventId"
    LEFT JOIN "User" owner
      ON owner."organizationId" = event."organizationId" AND owner.id = event."ownerUserId"
    LEFT JOIN "QualityEventClosure" closure
      ON closure."organizationId" = event."organizationId" AND closure."eventId" = event.id
    LEFT JOIN LATERAL (
      SELECT jsonb_build_object('method', i."rootCauseMethod", 'rootCause', i."rootCause") AS data
      FROM "QualityEventInvestigation" i
      WHERE i."organizationId" = event."organizationId" AND i."eventId" = event.id
      ORDER BY i.sequence DESC
      LIMIT 1
    ) investigation ON TRUE
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object(
        'id', action.id, 'actionType', action."actionType", 'description', action.description,
        'ownerName', TRIM(CONCAT(person."firstName", ' ', person."lastName")),
        'dueAt', to_char(action."dueAt", 'YYYY-MM-DD'), 'status', action.status,
        'overdue', action.status = 'OPEN' AND action."dueAt" < ${today}::date,
        'effectiveness', CASE WHEN checks."hasPass" THEN 'PASS' WHEN checks."hasFail" THEN 'FAIL' END
      ) ORDER BY action."dueAt", action.id) AS data
      FROM "QualityCapaAction" action
      JOIN "User" person
        ON person."organizationId" = action."organizationId" AND person.id = action."ownerUserId"
      LEFT JOIN LATERAL (
        SELECT bool_or(checks.result = 'PASS') AS "hasPass", bool_or(checks.result = 'FAIL') AS "hasFail"
        FROM "QualityEffectivenessCheck" checks
        WHERE checks."organizationId" = action."organizationId" AND checks."eventId" = action."eventId"
          AND checks."capaActionId" = action.id
      ) checks ON TRUE
      WHERE action."organizationId" = event."organizationId" AND action."eventId" = event.id
    ) actions ON TRUE
  `;
}
