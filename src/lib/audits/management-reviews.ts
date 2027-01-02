import { Prisma } from "@prisma/client";
import { db } from "../db";
import type { AuthorizationContext } from "../security/authorization";
import { requireAuthorization } from "../security/authorization";
import { authorizeQa } from "../qa/plans";
import { listQaPerformance } from "../qa/performance";
import { sha256Json } from "../reporting/report-integrity";
import { assertLinkedQualityClosed } from "../quality/source-follow-up-store";
import { QualityFollowUpError } from "../quality/source-follow-up";
import { QmsNotificationRouter } from "../notifications/qms-router";
import { collectReviewSnapshot, readableReviewSnapshotSources } from "./management-review-snapshots";
import { reviewEvidenceAccess } from "./management-review-evidence";
import {
  availableReviewActionTransitions, availableReviewTransitions, reviewSnapshotLabels,
  type ReviewStatus, type ReviewActionStatus, type ReviewInputType, type ReviewSnapshotSource,
} from "./management-review-workspace";

export class ManagementReviewError extends Error {}

const notificationRouter=new QmsNotificationRouter();

export class ManagementReviewService {
  async createReview(context:AuthorizationContext,input:{organizationId:string;reviewNumber:string;title:string;scheduledAt?:string|null}){
    requireAuthorization(context,{organizationId:input.organizationId,permission:"management_review.manage"});
    const reviewNumber=input.reviewNumber.trim(),title=input.title.trim();
    if(!reviewNumber||!title)throw new ManagementReviewError("Review number and title are required");
    return db.$transaction(async tx=>{
      const row=(await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`INSERT INTO "ManagementReview" ("organizationId","reviewNumber",title,"scheduledAt","createdByUserId") VALUES (${input.organizationId}::uuid,${reviewNumber},${title},${input.scheduledAt??null}::timestamptz,${context.userId}::uuid) ON CONFLICT ("organizationId","reviewNumber") DO NOTHING RETURNING id`))[0];
      if(!row)throw new ManagementReviewError("This management review number is already in use.");
      await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:context.userId,action:"MANAGEMENT_REVIEW_CREATED",entityType:"ManagementReview",entityId:row.id,metadata:{reviewNumber}}});
      await notificationRouter.publishConfigured(tx,{organizationId:input.organizationId,topicKey:"management_review.created",eventKey:`management-review:${row.id}:created`,payload:{managementReviewId:row.id,reviewNumber,scheduledAt:input.scheduledAt??null}});
      return row;
    });
  }

  private async lockInputReview(tx: Prisma.TransactionClient, organizationId: string, reviewId: string) {
    const [review] = await tx.$queryRaw<Array<{ status: ReviewStatus }>>(Prisma.sql`
      SELECT status FROM "ManagementReview"
      WHERE "organizationId" = ${organizationId}::uuid AND id = ${reviewId}::uuid FOR UPDATE
    `);
    if (!review || !["PLANNED", "IN_PROGRESS"].includes(review.status)) {
      throw new ManagementReviewError("Inputs may only be recorded before review completion");
    }
  }

  private async writeInput(tx: Prisma.TransactionClient, context: AuthorizationContext, input: {
    managementReviewId: string;
    inputType: ReviewInputType;
    summary: string;
    evidenceFileId?: string | null;
    qaSource?: { planId: string; start: string; end: string; digest: string; includesQualityEvents: boolean };
    sourceSnapshot?: { source: ReviewSnapshotSource; capturedAt: string; digest: string };
  }) {
    const [row] = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      INSERT INTO "ManagementReviewInput" ("organizationId", "managementReviewId", "inputType", summary, "evidenceFileId", "recordedByUserId")
      VALUES (${context.organizationId}::uuid, ${input.managementReviewId}::uuid,
        ${input.inputType}::"ManagementReviewInputType", ${input.summary}, ${input.evidenceFileId ?? null}::uuid, ${context.userId}::uuid)
      RETURNING id
    `);
    if (!row) throw new ManagementReviewError("Management review input could not be recorded");
    await tx.auditEvent.create({ data: {
      organizationId: context.organizationId, actorUserId: context.userId,
      action: "MANAGEMENT_REVIEW_INPUT_RECORDED", entityType: "ManagementReview", entityId: input.managementReviewId,
      metadata: { inputId: row.id, inputType: input.inputType, evidenceFileId: input.evidenceFileId ?? null,
        ...(input.qaSource ? { qaSource: input.qaSource } : {}),
        ...(input.sourceSnapshot ? { sourceSnapshot: input.sourceSnapshot } : {}) },
    } });
    return row;
  }

  async addInput(context:AuthorizationContext,input:{organizationId:string;managementReviewId:string;inputType:ReviewInputType;summary:string;evidenceFileId?:string|null}){
    requireAuthorization(context,{organizationId:input.organizationId,permission:"management_review.manage"});
    const summary=input.summary.trim(); if(!summary)throw new ManagementReviewError("Input summary is required");
    return db.$transaction(async tx => {
      await this.lockInputReview(tx, input.organizationId, input.managementReviewId);
      if (input.evidenceFileId) {
        const [file] = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
          SELECT f.id FROM "FileObject" f WHERE f."organizationId" = ${input.organizationId}::uuid
            AND f.id = ${input.evidenceFileId}::uuid AND f.status = 'AVAILABLE' AND ${reviewEvidenceAccess(context)}
          FOR SHARE OF f
        `);
        if (!file) throw new ManagementReviewError("Select permitted evidence that has passed malware scanning.");
      }
      return this.writeInput(tx, context, {
        managementReviewId: input.managementReviewId,
        inputType: input.inputType,
        evidenceFileId: input.evidenceFileId,
        summary,
      });
    });
  }

  async listOpenReviewsForQa(context: AuthorizationContext) {
    authorizeQa(context, "qa.read");
    requireAuthorization(context, { organizationId: context.organizationId, permission: "management_review.manage" });
    return db.$queryRaw<Array<{ id: string; reviewNumber: string; title: string }>>`
      SELECT id, "reviewNumber", title FROM "ManagementReview"
      WHERE "organizationId" = ${context.organizationId}::uuid AND status IN ('PLANNED', 'IN_PROGRESS')
      ORDER BY "createdAt" DESC, id LIMIT 100
    `;
  }

  async addQaPerformanceInput(context: AuthorizationContext, input: {
    managementReviewId: string; planId: string; start: string; end: string;
  }) {
    authorizeQa(context, "qa.read");
    const { organizationId } = context;
    requireAuthorization(context, { organizationId, permission: "management_review.manage" });
    return db.$transaction(async tx => {
      await this.lockInputReview(tx, organizationId, input.managementReviewId);
      const today = new Date().toISOString().slice(0, 10);
      const [row] = await listQaPerformance(context, null, today, input, tx);
      if (!row || !["APPROVED", "CLOSED"].includes(row.status)) {
        throw new ManagementReviewError("Select an approved or closed QA program and a date range within it");
      }
      const lines = [
        `QA program ${row.planNumber} — ${row.title} (${row.status})`,
        `Measurements ending ${input.start} through ${input.end}`,
        `Indicators: ${row.indicatorCount}. Indicators without measurements: ${row.indicatorsWithoutMeasurements}.`,
        `Meets target: ${row.meetsTarget}. Warning: ${row.warnings}. Outside limit: ${row.outsideLimit}. Recorded with no data: ${row.noData}.`,
      ];
      if (row.quality) {
        lines.push(`Linked open events: ${row.quality.openEvents}. Open CAPA: ${row.quality.openActions}. Overdue CAPA: ${row.quality.overdueActions}. Completed CAPA: ${row.quality.completedActions}.`);
      }
      const summary = lines.join("\n");
      const digest = sha256Json({ planId: row.id, start: input.start, end: input.end, summary });
      const [existing] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT metadata->>'inputId' AS id FROM "AuditEvent"
        WHERE "organizationId" = ${organizationId}::uuid AND "entityType" = 'ManagementReview'
          AND "entityId" = ${input.managementReviewId}::uuid AND action = 'MANAGEMENT_REVIEW_INPUT_RECORDED'
          AND metadata #>> '{qaSource,digest}' = ${digest}
        LIMIT 1
      `;
      if (existing) return { ...existing, created: false };
      const recorded = await this.writeInput(tx, context, {
        managementReviewId: input.managementReviewId, inputType: "QUALITY_METRICS",
        summary: `${summary}\nCaptured ${today} UTC.`,
        qaSource: { planId: row.id, start: input.start, end: input.end, digest, includesQualityEvents: row.quality !== null },
      });
      return { ...recorded, created: true };
    });
  }

  async addSourceSnapshot(context: AuthorizationContext, input: { managementReviewId: string; source: ReviewSnapshotSource }) {
    const { organizationId } = context;
    requireAuthorization(context, { organizationId, permission: "management_review.manage" });
    if (!readableReviewSnapshotSources(context).includes(input.source)) throw new Error("Access denied");
    return db.$transaction(async tx => {
      await this.lockInputReview(tx, organizationId, input.managementReviewId);
      const { capturedAt, metrics } = await collectReviewSnapshot(tx, context, input.source);
      const digest = sha256Json({ source: input.source, date: capturedAt.slice(0, 10), metrics });
      const [previous] = await tx.$queryRaw<{ id: string }[]>`
        SELECT metadata->>'inputId' AS id FROM "AuditEvent"
        WHERE "organizationId" = ${organizationId}::uuid AND "entityType" = 'ManagementReview'
          AND "entityId" = ${input.managementReviewId}::uuid AND action = 'MANAGEMENT_REVIEW_INPUT_RECORDED'
          AND metadata #>> '{sourceSnapshot,digest}' = ${digest}
        LIMIT 1
      `;
      if (previous) return { ...previous, created: false };
      const summary = [
        reviewSnapshotLabels[input.source] + " snapshot",
        "Captured " + capturedAt,
        ...Object.entries(metrics).map(([label, count]) => `${label}: ${count}`),
      ].join("\n");
      const record = await this.writeInput(tx, context, {
        managementReviewId: input.managementReviewId,
        inputType: input.source === "AUDITS" ? "AUDIT_SUMMARY" : input.source==="RISK" ? "RISK_TRENDS" : input.source==="QUALITY_CAPA" ? "CAPA_STATUS" : "QUALITY_METRICS",
        summary,
        sourceSnapshot: { source: input.source, capturedAt, digest },
      });
      return { ...record, created: true };
    });
  }

  async addDecision(context:AuthorizationContext,input:{organizationId:string;managementReviewId:string;decision:string;rationale:string}){
    requireAuthorization(context,{organizationId:input.organizationId,permission:"management_review.manage"});
    const decision=input.decision.trim(),rationale=input.rationale.trim();
    if(!decision||!rationale)throw new ManagementReviewError("Decision and rationale are required");
    return db.$transaction(async tx=>{
      const review=(await tx.$queryRaw<Array<{status:ReviewStatus}>>(Prisma.sql`SELECT status FROM "ManagementReview" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.managementReviewId}::uuid FOR UPDATE`))[0];
      if(!review||review.status!=="IN_PROGRESS")throw new ManagementReviewError("Decisions may only be recorded while review is IN_PROGRESS");
      const row=(await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`INSERT INTO "ManagementReviewDecision" ("organizationId","managementReviewId",decision,rationale,"recordedByUserId") VALUES (${input.organizationId}::uuid,${input.managementReviewId}::uuid,${decision},${rationale},${context.userId}::uuid) RETURNING id`))[0];
      if(!row)throw new ManagementReviewError("Management review decision could not be recorded");
      await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:context.userId,action:"MANAGEMENT_REVIEW_DECISION_RECORDED",entityType:"ManagementReview",entityId:input.managementReviewId,metadata:{decisionId:row.id}}});
      return row;
    });
  }

  async addAction(context:AuthorizationContext,input:{organizationId:string;managementReviewId:string;description:string;ownerUserId:string;dueAt?:string|null}){
    requireAuthorization(context,{organizationId:input.organizationId,permission:"management_review.manage"});
    const description=input.description.trim(); if(!description)throw new ManagementReviewError("Action description is required");
    return db.$transaction(async tx=>{
      const review=(await tx.$queryRaw<Array<{status:ReviewStatus}>>(Prisma.sql`SELECT status FROM "ManagementReview" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.managementReviewId}::uuid FOR UPDATE`))[0];
      if(!review||review.status!=="IN_PROGRESS")throw new ManagementReviewError("Actions may only be created while review is IN_PROGRESS");
      const owner=(await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`SELECT id FROM "User" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.ownerUserId}::uuid AND status='ACTIVE'`))[0];
      if(!owner)throw new ManagementReviewError("Action owner must be an active user in the organization");
      const row=(await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`INSERT INTO "ManagementReviewAction" ("organizationId","managementReviewId",description,"ownerUserId","dueAt","createdByUserId") VALUES (${input.organizationId}::uuid,${input.managementReviewId}::uuid,${description},${input.ownerUserId}::uuid,${input.dueAt??null}::timestamptz,${context.userId}::uuid) RETURNING id`))[0];
      if(!row)throw new ManagementReviewError("Management review action could not be created");
      await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:context.userId,action:"MANAGEMENT_REVIEW_ACTION_CREATED",entityType:"ManagementReviewAction",entityId:row.id,metadata:{managementReviewId:input.managementReviewId,ownerUserId:input.ownerUserId,dueAt:input.dueAt??null}}});
      await notificationRouter.publishConfigured(tx,{organizationId:input.organizationId,topicKey:"management_review.action.created",eventKey:`management-review-action:${row.id}:created`,payload:{managementReviewId:input.managementReviewId,managementReviewActionId:row.id,ownerUserId:input.ownerUserId,dueAt:input.dueAt??null}});
      return row;
    });
  }

  async transitionReview(context:AuthorizationContext,input:{organizationId:string;managementReviewId:string;toStatus:"IN_PROGRESS"|"COMPLETED"|"CANCELLED";reason:string}){
    requireAuthorization(context,{organizationId:input.organizationId,permission:"management_review.manage"});
    const reason=input.reason.trim(); if(!reason)throw new ManagementReviewError("Transition reason is required");
    return db.$transaction(async tx=>{
      const current=(await tx.$queryRaw<Array<{status:ReviewStatus}>>(Prisma.sql`SELECT status FROM "ManagementReview" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.managementReviewId}::uuid FOR UPDATE`))[0];
      if(!current)throw new ManagementReviewError("Management review not found");
      if (!availableReviewTransitions(current.status).includes(input.toStatus)) {
        throw new ManagementReviewError("That status change is unavailable for this review.");
      }
      if (input.toStatus === "COMPLETED") {
        const [record] = await tx.$queryRaw<{ hasInput: boolean; hasDecision: boolean }[]>`
          SELECT EXISTS (SELECT 1 FROM "ManagementReviewInput" WHERE "organizationId" = ${input.organizationId}::uuid
            AND "managementReviewId" = ${input.managementReviewId}::uuid) AS "hasInput",
          EXISTS (SELECT 1 FROM "ManagementReviewDecision" WHERE "organizationId" = ${input.organizationId}::uuid
            AND "managementReviewId" = ${input.managementReviewId}::uuid) AS "hasDecision"
        `;
        if (!record?.hasInput || !record.hasDecision) {
          throw new ManagementReviewError("Record at least one input and one decision before completing the review.");
        }
      }
      const stamps=input.toStatus==="IN_PROGRESS"?Prisma.sql`,"startedAt"=COALESCE("startedAt",CURRENT_TIMESTAMP)`:input.toStatus==="COMPLETED"?Prisma.sql`,"completedAt"=CURRENT_TIMESTAMP`:Prisma.empty;
      await tx.$executeRaw(Prisma.sql`UPDATE "ManagementReview" SET status=${input.toStatus}::"ManagementReviewStatus","updatedAt"=CURRENT_TIMESTAMP ${stamps} WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.managementReviewId}::uuid`);
      await tx.$executeRaw(Prisma.sql`INSERT INTO "ManagementReviewStatusChange" ("organizationId","managementReviewId","fromStatus","toStatus",reason,"actorUserId") VALUES (${input.organizationId}::uuid,${input.managementReviewId}::uuid,${current.status}::"ManagementReviewStatus",${input.toStatus}::"ManagementReviewStatus",${reason},${context.userId}::uuid)`);
      await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:context.userId,action:`MANAGEMENT_REVIEW_${input.toStatus}`,entityType:"ManagementReview",entityId:input.managementReviewId,reason,metadata:{fromStatus:current.status,toStatus:input.toStatus}}});
      await notificationRouter.publishConfigured(tx,{organizationId:input.organizationId,topicKey:"management_review.lifecycle",eventKey:`management-review:${input.managementReviewId}:status:${input.toStatus}`,payload:{managementReviewId:input.managementReviewId,fromStatus:current.status,toStatus:input.toStatus}});
      return{status:input.toStatus};
    });
  }

  async reviseActionAssignment(context: AuthorizationContext, input: {
    organizationId: string; managementReviewId: string; managementReviewActionId: string;
    expectedAssignmentVersion: number; ownerUserId: string; dueAt: string | null; reason: string;
  }) {
    requireAuthorization(context, { organizationId: input.organizationId, permission: "management_review.manage" });
    const reason = input.reason.trim();
    const nextDueAt = input.dueAt === null ? null : new Date(input.dueAt);
    if (!reason || reason.length > 1000 || !Number.isInteger(input.expectedAssignmentVersion) ||
        input.expectedAssignmentVersion < 0 || input.expectedAssignmentVersion >= 2147483647 ||
        (nextDueAt && !Number.isFinite(nextDueAt.getTime()))) throw new ManagementReviewError("Valid assignment revision and reason required");
    return db.$transaction(async tx => {
      const [review] = await tx.$queryRaw<{ status: ReviewStatus }[]>`
        SELECT status FROM "ManagementReview" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.managementReviewId}::uuid FOR UPDATE
      `;
      if (!review || !["IN_PROGRESS", "COMPLETED"].includes(review.status)) throw new ManagementReviewError("Review does not permit reassignment");
      const [action] = await tx.$queryRaw<{ status: ReviewActionStatus; ownerUserId: string; dueAt: Date | null; assignmentVersion: number }[]>`
        SELECT status,"ownerUserId","dueAt","assignmentVersion" FROM "ManagementReviewAction"
        WHERE "organizationId"=${input.organizationId}::uuid AND "managementReviewId"=${input.managementReviewId}::uuid
          AND id=${input.managementReviewActionId}::uuid FOR UPDATE
      `;
      if (!action || !["OPEN", "IN_PROGRESS"].includes(action.status) || action.assignmentVersion !== input.expectedAssignmentVersion)
        throw new ManagementReviewError("Action assignment changed or is no longer open. Refresh the review.");
      const [owner] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "User" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.ownerUserId}::uuid AND status='ACTIVE' FOR SHARE
      `;
      if (!owner) throw new ManagementReviewError("Action owner must be an active user in the organization");
      if (action.ownerUserId === owner.id && (action.dueAt?.getTime() ?? null) === (nextDueAt?.getTime() ?? null))
        throw new ManagementReviewError("Change the owner or due date before saving");
      const version = action.assignmentVersion + 1;
      const [change] = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO "ManagementReviewActionAssignmentChange" ("organizationId","managementReviewId","managementReviewActionId","version",
          "previousOwnerUserId","nextOwnerUserId","previousDueAt","nextDueAt","actorUserId","reason")
        VALUES (${input.organizationId}::uuid,${input.managementReviewId}::uuid,${input.managementReviewActionId}::uuid,${version},
          ${action.ownerUserId}::uuid,${owner.id}::uuid,${action.dueAt},${nextDueAt},${context.userId}::uuid,${reason})
        RETURNING id
      `;
      if (!change) throw new ManagementReviewError("Assignment revision could not be recorded");
      await tx.auditEvent.create({ data: { organizationId: input.organizationId, actorUserId: context.userId,
        action: "MANAGEMENT_REVIEW_ACTION_ASSIGNMENT_REVISED", entityType: "ManagementReviewAction", entityId: input.managementReviewActionId, reason,
        metadata: { reviewId: input.managementReviewId, changeId: change.id, version, previousOwnerUserId: action.ownerUserId, nextOwnerUserId: owner.id,
          previousDueAt: action.dueAt?.toISOString() ?? null, nextDueAt: nextDueAt?.toISOString() ?? null } } });
      return { id: change.id, version };
    });
  }

  async transitionAction(context:AuthorizationContext,input:{organizationId:string;managementReviewActionId:string;toStatus:"IN_PROGRESS"|"COMPLETED"|"CANCELLED";reason:string}){
    requireAuthorization(context,{organizationId:input.organizationId,permission:"management_review.manage"});
    const reason=input.reason.trim(); if(!reason)throw new ManagementReviewError("Transition reason is required");
    return db.$transaction(async tx=>{
      const current=(await tx.$queryRaw<Array<{status:ReviewActionStatus}>>(Prisma.sql`SELECT status FROM "ManagementReviewAction" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.managementReviewActionId}::uuid FOR UPDATE`))[0];
      if(!current)throw new ManagementReviewError("Management review action not found");
      if (!availableReviewActionTransitions(current.status).includes(input.toStatus)) {
        throw new ManagementReviewError("That status change is unavailable for this follow-up action.");
      }
      if(input.toStatus==="COMPLETED"){
        try{await assertLinkedQualityClosed(tx,input.organizationId,"MANAGEMENT_REVIEW_ACTION",input.managementReviewActionId);}
        catch(error){if(error instanceof QualityFollowUpError)throw new ManagementReviewError(error.message);throw error;}
      }
      const completed=input.toStatus==="COMPLETED"?Prisma.sql`,"completedAt"=CURRENT_TIMESTAMP`:Prisma.empty;
      await tx.$executeRaw(Prisma.sql`UPDATE "ManagementReviewAction" SET status=${input.toStatus}::"ManagementReviewActionStatus" ${completed} WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.managementReviewActionId}::uuid`);
      await tx.$executeRaw(Prisma.sql`INSERT INTO "ManagementReviewActionStatusChange" ("organizationId","managementReviewActionId","fromStatus","toStatus",reason,"actorUserId") VALUES (${input.organizationId}::uuid,${input.managementReviewActionId}::uuid,${current.status}::"ManagementReviewActionStatus",${input.toStatus}::"ManagementReviewActionStatus",${reason},${context.userId}::uuid)`);
      await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:context.userId,action:`MANAGEMENT_REVIEW_ACTION_${input.toStatus}`,entityType:"ManagementReviewAction",entityId:input.managementReviewActionId,reason,metadata:{fromStatus:current.status,toStatus:input.toStatus}}});
      await notificationRouter.publishConfigured(tx,{organizationId:input.organizationId,topicKey:"management_review.action.lifecycle",eventKey:`management-review-action:${input.managementReviewActionId}:status:${input.toStatus}`,payload:{managementReviewActionId:input.managementReviewActionId,fromStatus:current.status,toStatus:input.toStatus}});
      return{status:input.toStatus};
    });
  }
}
