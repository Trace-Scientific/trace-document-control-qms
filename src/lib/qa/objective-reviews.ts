import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "../db";
import type { AuthorizationContext } from "../security/authorization";
import { authorizeQa, QaConflict } from "./plans";

export type ObjectiveReviewStatus = "NOT_OPEN" | "SCHEDULED" | "DUE" | "OVERDUE" | "REVIEWED" | "UNRECORDED";
export type ObjectiveReview = { reviewedAt: string; reviewer: string; notes: string };

export function objectiveReviewStatus(planStatus: string, dueOn: string, asOf: string, reviewed: boolean): ObjectiveReviewStatus {
  if (reviewed) return "REVIEWED";
  if (planStatus === "CLOSED") return "UNRECORDED";
  if (planStatus !== "APPROVED") return "NOT_OPEN";
  if (dueOn < asOf) return "OVERDUE";
  if (dueOn === asOf) return "DUE";
  return "SCHEDULED";
}

export type QaObjectiveRecord = {
  id: string; title: string; description: string; phase: string; ownerUserId: string;
  reviewDueOn: string; firstName: string; lastName: string; review: ObjectiveReview | null;
};

export function listQaObjectiveRecords(client: Prisma.TransactionClient, organizationId: string, planId: string) {
  return client.$queryRaw<QaObjectiveRecord[]>`
    SELECT o.id, o.title, o.description, o.phase, o."ownerUserId", o."reviewDueOn"::text AS "reviewDueOn",
      owner."firstName", owner."lastName",
      CASE WHEN review."objectiveId" IS NOT NULL THEN json_build_object('reviewedAt', review."reviewedAt",
        'notes', review.notes, 'reviewer', concat_ws(' ', reviewer."firstName", reviewer."lastName")) END AS review
    FROM "QaObjective" o
    JOIN "User" owner ON owner."organizationId" = o."organizationId" AND owner.id = o."ownerUserId"
    LEFT JOIN "QaObjectiveReview" review ON review."organizationId" = o."organizationId" AND review."objectiveId" = o.id
    LEFT JOIN "User" reviewer ON reviewer."organizationId" = review."organizationId" AND reviewer.id = review."reviewedByUserId"
    WHERE o."organizationId" = ${organizationId}::uuid AND o."planId" = ${planId}::uuid
    ORDER BY o."reviewDueOn", o.id
  `;
}

const reviewInput = z.object({ notes: z.string().trim().min(1).max(4000) }).strict();

export async function recordQaObjectiveReview(context: AuthorizationContext, planId: string, objectiveId: string, raw: unknown) {
  authorizeQa(context, "qa.manage");
  const { notes } = reviewInput.parse(raw);
  const { organizationId, userId } = context;
  return db.$transaction(async tx => {
    const [objective] = await tx.$queryRaw<{ status: string }[]>`
      SELECT p.status FROM "QaObjective" o JOIN "QaPlan" p ON p."organizationId" = o."organizationId" AND p.id = o."planId"
      WHERE o."organizationId" = ${organizationId}::uuid AND o.id = ${objectiveId}::uuid AND p.id = ${planId}::uuid
      FOR UPDATE OF p
    `;
    if (!objective) throw new QaConflict("QA objective unavailable on this plan.");
    const [previous] = await tx.$queryRaw<{ reviewedByUserId: string; reviewedAt: Date; notes: string }[]>`
      SELECT "reviewedByUserId", "reviewedAt", notes FROM "QaObjectiveReview"
      WHERE "organizationId" = ${organizationId}::uuid AND "objectiveId" = ${objectiveId}::uuid
    `;
    if (previous) {
      if (previous.reviewedByUserId === userId && previous.notes === notes) {
        return { objectiveId, reviewedAt: previous.reviewedAt, created: false };
      }
      throw new QaConflict("This objective already has a recorded review.");
    }
    if (objective.status !== "APPROVED") throw new QaConflict("Objective reviews can only be recorded on approved plans.");

    const [review] = await tx.$queryRaw<{ reviewedAt: Date }[]>`
      INSERT INTO "QaObjectiveReview" ("organizationId", "objectiveId", "reviewedByUserId", notes)
      VALUES (${organizationId}::uuid, ${objectiveId}::uuid, ${userId}::uuid, ${notes}) RETURNING "reviewedAt"
    `;
    await tx.auditEvent.create({ data: {
      organizationId, actorUserId: userId, action: "QA_OBJECTIVE_REVIEW_RECORDED",
      entityType: "QaPlan", entityId: planId, metadata: { objectiveId, reviewedAt: review.reviewedAt.toISOString() },
    } });
    return { objectiveId, reviewedAt: review.reviewedAt, created: true };
  });
}
