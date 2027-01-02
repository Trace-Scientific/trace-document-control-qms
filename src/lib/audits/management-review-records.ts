import { Prisma } from "@prisma/client";
import { db } from "../db";
import { evaluateAuthorization, requireAuthorization, type AuthorizationContext } from "../security/authorization";
import { readableReviewSnapshotSources } from "./management-review-snapshots";
import { canLinkQualityFollowUp,canReadQualityFollowUp } from "../quality/source-follow-up";
import { qualitySourceFollowUpJson } from "../quality/source-follow-up-store";
import { reviewEvidenceAccess } from "./management-review-evidence";
import type { AssignedReviewAction, ReviewDetail, ReviewSummary } from "./management-review-workspace";

export function listManagementReviews(context: AuthorizationContext) {
  const { organizationId } = context;
  requireAuthorization(context, { organizationId, permission: "management_review.read" });
  return db.$queryRaw<ReviewSummary[]>`
    SELECT id, "reviewNumber", title, status, "scheduledAt" FROM "ManagementReview"
    WHERE "organizationId" = ${organizationId}::uuid
    ORDER BY (status IN ('PLANNED', 'IN_PROGRESS')) DESC, "scheduledAt" DESC NULLS LAST, "createdAt" DESC, id DESC
  `;
}

export function listManagementReviewOwners(context: AuthorizationContext) {
  const { organizationId } = context;
  requireAuthorization(context, { organizationId, permission: "management_review.manage" });
  return db.user.findMany({
    where: { organizationId, status: "ACTIVE" },
    select: { id: true, firstName: true, lastName: true },
    orderBy: [{ lastName: "asc" }, { firstName: "asc" }, { id: "asc" }],
  });
}

export function listAssignedReviewActions(context: AuthorizationContext) {
  const { organizationId, userId } = context;
  requireAuthorization(context, { organizationId, permission: "management_review.read" });
  return db.$queryRaw<AssignedReviewAction[]>`
    SELECT a.id, r.id AS "reviewId", r."reviewNumber", a.description, a.status, a."dueAt",
      COALESCE(a."dueAt" < CURRENT_TIMESTAMP, false) AS overdue
    FROM "ManagementReviewAction" a
    JOIN "ManagementReview" r ON r."organizationId" = a."organizationId" AND r.id = a."managementReviewId"
    WHERE a."organizationId" = ${organizationId}::uuid AND a."ownerUserId" = ${userId}::uuid
      AND a.status IN ('OPEN', 'IN_PROGRESS')
    ORDER BY overdue DESC, a."dueAt" ASC NULLS LAST, a.id
  `;
}

export async function getManagementReview(context: AuthorizationContext, reviewId: string) {
  const { organizationId } = context;
  requireAuthorization(context, { organizationId, permission: "management_review.read" });
  const canReadQa = evaluateAuthorization(context, { organizationId, permission: "qa.read" }).allowed;
  const canReadQualityEvents = evaluateAuthorization(context, { organizationId, permission: "quality_event.read" }).allowed;

  const canReadFollowUp=canReadQualityFollowUp(context,"MANAGEMENT_REVIEW_ACTION");
  const canLinkFollowUp=canLinkQualityFollowUp(context,"MANAGEMENT_REVIEW_ACTION");
  const readableSources = readableReviewSnapshotSources(context);
  const canReadSnapshot = readableSources.length
    ? Prisma.sql`source.metadata #>> '{sourceSnapshot,source}' IN (${Prisma.join(readableSources)})`
    : Prisma.sql`FALSE`;

  const [review] = await db.$queryRaw<ReviewDetail[]>(Prisma.sql`
    SELECT r.id, r."reviewNumber", r.title, r.status, r."scheduledAt", r."startedAt", r."completedAt", ${canLinkFollowUp} AS "canLinkQualityFollowUp",
      EXISTS (SELECT 1 FROM "ManagementReviewInput" i
        WHERE i."organizationId" = r."organizationId" AND i."managementReviewId" = r.id) AS "hasInputs",
      COALESCE((
        SELECT json_agg(json_build_object('id', i.id, 'inputType', i."inputType", 'summary', i.summary,
          'recordedAt', i."recordedAt", 'qaPlanId', source.metadata #>> '{qaSource,planId}',
          'snapshotSource', source.metadata #>> '{sourceSnapshot,source}',
          'evidence', CASE WHEN f.id IS NOT NULL THEN json_build_object(
            'name', f."originalName", 'available', f.status = 'AVAILABLE'
          ) END
        ) ORDER BY i."recordedAt" DESC, i.id DESC)
        FROM "ManagementReviewInput" i
        LEFT JOIN LATERAL (
          SELECT event.metadata FROM "AuditEvent" event
          WHERE event."organizationId" = i."organizationId" AND event."entityId" = i."managementReviewId"
            AND event."entityType" = 'ManagementReview' AND event.action = 'MANAGEMENT_REVIEW_INPUT_RECORDED'
            AND event.metadata->>'inputId' = i.id::text
            AND (event.metadata ? 'qaSource' OR event.metadata ? 'sourceSnapshot')
          ORDER BY event."occurredAt", event.id LIMIT 1
        ) source ON true
        LEFT JOIN "FileObject" f ON f."organizationId" = i."organizationId"
          AND f.id = i."evidenceFileId" AND ${reviewEvidenceAccess(context)}
        WHERE i."organizationId" = r."organizationId" AND i."managementReviewId" = r.id
          AND CASE
            WHEN source.metadata ? 'qaSource' THEN ${canReadQa}
              AND (${canReadQualityEvents} OR source.metadata #>> '{qaSource,includesQualityEvents}' = 'false')
            WHEN source.metadata ? 'sourceSnapshot' THEN ${canReadSnapshot}
            ELSE TRUE
          END
      ), '[]'::json) AS inputs,
      COALESCE((
        SELECT json_agg(json_build_object('id', d.id, 'decision', d.decision, 'rationale', d.rationale,
          'recordedAt', d."recordedAt") ORDER BY d."recordedAt" DESC, d.id DESC)
        FROM "ManagementReviewDecision" d WHERE d."organizationId" = r."organizationId" AND d."managementReviewId" = r.id
      ), '[]'::json) AS decisions,
      COALESCE((
        SELECT json_agg(json_build_object('id', a.id, 'description', a.description, 'status', a.status,
          'ownerName', concat_ws(' ', u."firstName", u."lastName"), 'dueAt', a."dueAt",
          'qualityFollowUp', ${qualitySourceFollowUpJson("MANAGEMENT_REVIEW_ACTION",Prisma.sql`a`,canReadFollowUp)},
          'ownerUserId', a."ownerUserId", 'assignmentVersion', a."assignmentVersion",
          'assignmentHistory', COALESCE((
            SELECT json_agg(json_build_object('id', h.id, 'version', h.version,
              'previousOwnerName', concat_ws(' ', p."firstName", p."lastName"),
              'nextOwnerName', concat_ws(' ', n."firstName", n."lastName"),
              'previousDueAt', h."previousDueAt", 'nextDueAt', h."nextDueAt",
              'reason', h.reason, 'createdAt', h."createdAt") ORDER BY h.version DESC)
            FROM "ManagementReviewActionAssignmentChange" h
            JOIN "User" p ON p."organizationId"=h."organizationId" AND p.id=h."previousOwnerUserId"
            JOIN "User" n ON n."organizationId"=h."organizationId" AND n.id=h."nextOwnerUserId"
            WHERE h."organizationId"=a."organizationId" AND h."managementReviewActionId"=a.id
          ), '[]'::json),
          'overdue', COALESCE(a."dueAt" < CURRENT_TIMESTAMP AND a.status IN ('OPEN', 'IN_PROGRESS'), false),
          'history', COALESCE((
            SELECT json_agg(json_build_object('id', h.id, 'toStatus', h."toStatus", 'reason', h.reason,
              'recordedAt', h."createdAt") ORDER BY h."createdAt" DESC, h.id DESC)
            FROM "ManagementReviewActionStatusChange" h
            WHERE h."organizationId" = a."organizationId" AND h."managementReviewActionId" = a.id
          ), '[]'::json)) ORDER BY (a.status IN ('OPEN', 'IN_PROGRESS')) DESC, a."dueAt" ASC NULLS LAST, a.id)
        FROM "ManagementReviewAction" a
        JOIN "User" u ON u."organizationId" = a."organizationId" AND u.id = a."ownerUserId"
        WHERE a."organizationId" = r."organizationId" AND a."managementReviewId" = r.id
      ), '[]'::json) AS actions,
      COALESCE((
        SELECT json_agg(json_build_object('id', h.id, 'toStatus', h."toStatus", 'reason', h.reason,
          'recordedAt', h."createdAt") ORDER BY h."createdAt" DESC, h.id DESC)
        FROM "ManagementReviewStatusChange" h
        WHERE h."organizationId" = r."organizationId" AND h."managementReviewId" = r.id
      ), '[]'::json) AS history
    FROM "ManagementReview" r WHERE r."organizationId" = ${organizationId}::uuid AND r.id = ${reviewId}::uuid
  `);
  return review ?? null;
}
