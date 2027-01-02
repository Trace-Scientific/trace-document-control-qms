import { Prisma } from "@prisma/client";
import { db } from "../db";
import type { ApprovalAssignmentOption, ApprovalAssignmentStore } from "./approval-assignment";

// Authorization for final signatures is organization-wide. Use the persisted
// scope columns (not represented in the generated legacy Prisma UserRole model).
async function eligibleApprovers(organizationId: string, client: Prisma.TransactionClient = db, userId?: string) {
  return client.$queryRaw<ApprovalAssignmentOption[]>`
    SELECT u."id", COALESCE(NULLIF(TRIM(CONCAT(u."firstName", ' ', u."lastName")), ''), u."email") AS name
    FROM "User" u
    WHERE u."organizationId" = ${organizationId}::uuid AND u."status" = 'ACTIVE'
      ${userId ? Prisma.sql`AND u."id" = ${userId}::uuid` : Prisma.empty}
      AND EXISTS (
        SELECT 1 FROM "UserRole" ur JOIN "RolePermission" rp ON rp."roleId" = ur."roleId"
        JOIN "Permission" p ON p."id" = rp."permissionId"
        WHERE ur."organizationId" = u."organizationId" AND ur."userId" = u."id"
          AND ur."scopeType" = 'ORGANIZATION' AND ur."scopeId" IS NULL
          AND p."key" = 'document.approve'
      )
    ORDER BY u."lastName", u."firstName", u."id"
  `;
}

class AssignmentRevisionConflict extends Error {}

export class PrismaApprovalAssignmentStore implements ApprovalAssignmentStore {
  listApprovers(organizationId: string) {
    return eligibleApprovers(organizationId);
  }

  async list(organizationId: string) {
    const [tasks, approvers] = await Promise.all([
      db.workflowTask.findMany({
        where: {
          organizationId,
          stepKey: "APPROVAL",
          status: { in: ["PENDING", "IN_PROGRESS"] },
          workflow: {
            status: "ACTIVE",
            state: "APPROVAL",
            entityType: "DocumentVersion",
          },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          assigneeUserId: true,
          workflow: { select: { entityId: true, lockVersion: true } },
        },
      }),
      this.listApprovers(organizationId),
    ]);
    const versionIds = tasks.map((task) => task.workflow.entityId);
    const versions = versionIds.length
      ? await db.documentVersion.findMany({
          where: { organizationId, id: { in: versionIds }, status: "IN_REVIEW" },
          select: {
            id: true,
            revisionLabel: true,
            authoredByUserId: true,
            document: { select: { documentNumber: true, title: true } },
          },
        })
      : [];
    const byId = new Map(versions.map((version) => [version.id, version]));
    return {
      tasks: tasks.flatMap((task) => {
        const version = byId.get(task.workflow.entityId);
        return version
          ? [{
              id: task.id,
              documentVersionId: version.id,
              documentNumber: version.document.documentNumber,
              title: version.document.title,
              revisionLabel: version.revisionLabel,
              assigneeUserId: task.assigneeUserId,
              authoredByUserId: version.authoredByUserId,
              assignmentRevision: task.workflow.lockVersion,
            }]
          : [];
      }),
      approvers,
    };
  }

  async assign(input: Parameters<ApprovalAssignmentStore["assign"]>[0]) {
    return db.$transaction(async (transaction) => {
      const task = await transaction.workflowTask.findFirst({
        where: {
          id: input.workflowTaskId,
          organizationId: input.organizationId,
          stepKey: "APPROVAL",
          status: { in: ["PENDING", "IN_PROGRESS"] },
          workflow: {
            status: "ACTIVE",
            state: "APPROVAL",
            entityType: "DocumentVersion",
          },
        },
        select: {
          id: true,
          assigneeUserId: true,
          workflowInstanceId: true,
          workflow: { select: { entityId: true, lockVersion: true } },
        },
      });
      if (!task || task.assigneeUserId !== input.expectedAssigneeUserId ||
          task.workflow.lockVersion !== input.expectedAssignmentRevision ||
          task.assigneeUserId === input.approverUserId) return false;

      const version = await transaction.documentVersion.findFirst({
        where: {
          organizationId: input.organizationId,
          id: task.workflow.entityId,
          status: "IN_REVIEW",
        },
        select: { authoredByUserId: true },
      });
      if (!version || version.authoredByUserId === input.approverUserId) return false;

      if (!(await eligibleApprovers(input.organizationId, transaction, input.approverUserId)).length) return false;

      const changed = await transaction.workflowTask.updateMany({
        where: {
          id: task.id,
          organizationId: input.organizationId,
          status: { in: ["PENDING", "IN_PROGRESS"] },
          assigneeUserId: task.assigneeUserId,
          stepKey: "APPROVAL",
        },
        data: {
          assigneeUserId: input.approverUserId,
          status: "IN_PROGRESS",
        },
      });
      if (changed.count !== 1) return false;

      // CAS the workflow revision after claiming the task, in the same lock order
      // as final signature completion. Roll back the task if the revision changed,
      // including an A → B → A reassignment since the manager loaded the queue.
      const revised = await transaction.workflowInstance.updateMany({
        where: {
          id: task.workflowInstanceId, organizationId: input.organizationId,
          status: "ACTIVE", state: "APPROVAL", entityType: "DocumentVersion",
          lockVersion: input.expectedAssignmentRevision,
        },
        data: { lockVersion: { increment: 1 } },
      });
      if (revised.count !== 1) throw new AssignmentRevisionConflict();
      const newRevision = input.expectedAssignmentRevision + 1;

      await transaction.notificationOutbox.create({
        data: {
          organizationId: input.organizationId,
          recipientUserId: input.approverUserId,
          eventKey: `document-approval-assigned:${task.id}:revision:${newRevision}`,
          templateKey: "DOCUMENT_APPROVAL_ASSIGNED",
          payload: {
            taskId: task.id,
            documentVersionId: task.workflow.entityId,
          },
        },
      });
      await transaction.auditEvent.create({
        data: {
          organizationId: input.organizationId,
          actorUserId: input.actorUserId,
          action: "DOCUMENT_APPROVAL_ASSIGNED",
          entityType: "WorkflowTask",
          entityId: task.id,
          reason: input.reason,
          occurredAt: input.occurredAt,
          metadata: {
            documentVersionId: task.workflow.entityId,
            previousAssigneeUserId: task.assigneeUserId,
            approverUserId: input.approverUserId,
            previousAssignmentRevision: input.expectedAssignmentRevision,
            assignmentRevision: newRevision,
          },
        },
      });
      return true;
    }).catch(error => {
      if (error instanceof AssignmentRevisionConflict) return false;
      throw error;
    });
  }
}
