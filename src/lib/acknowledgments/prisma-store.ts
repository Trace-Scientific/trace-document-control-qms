import { db } from "../db";
import { AcknowledgmentAttachmentRequiredError } from "./service";
import { ACKNOWLEDGMENT_MEANING, type AcknowledgmentPayload } from "./payload";
import type { AcknowledgmentStore, AssignmentEvidence, AcknowledgmentDueState } from "./service";

const DAY_MS = 24 * 60 * 60 * 1000;

function dueState(dueAt: Date | null, now: Date): { dueState: AcknowledgmentDueState; daysUntilDue: number | null } {
  if (!dueAt) return { dueState: "UPCOMING", daysUntilDue: null };
  const delta = dueAt.getTime() - now.getTime();
  const daysUntilDue = Math.ceil(delta / DAY_MS);
  if (delta < 0) return { dueState: "OVERDUE", daysUntilDue };
  if (daysUntilDue <= 0) return { dueState: "DUE", daysUntilDue: 0 };
  return { dueState: "UPCOMING", daysUntilDue };
}

export class PrismaAcknowledgmentStore implements AcknowledgmentStore {
  async listOutstanding(organizationId: string, now: Date) {
    const rows=await db.acknowledgmentAssignment.findMany({where:{organizationId,status:"ASSIGNED"},select:{id:true,documentVersionId:true,assignedToUserId:true,dueAt:true},orderBy:{dueAt:"asc"}});
    return rows.map(row=>({assignmentId:row.id,documentVersionId:row.documentVersionId,recipientUserId:row.assignedToUserId,dueAt:row.dueAt,overdue:Boolean(row.dueAt&&row.dueAt<now)}));
  }
  async listMine(organizationId: string, userId: string, now: Date) {
    const rows = await db.acknowledgmentAssignment.findMany({
      where: { organizationId, assignedToUserId: userId, status: "ASSIGNED" },
      select: {
        id: true,
        documentId: true,
        documentVersionId: true,
        assignedAt: true,
        dueAt: true,
        document: { select: { documentNumber: true, title: true } },
        documentVersion: { select: { revisionLabel: true, contentHash: true, status: true } },
      },
      orderBy: [{ dueAt: "asc" }, { assignedAt: "asc" }],
    });
    return rows
      .filter((row) => row.documentVersion.status === "EFFECTIVE")
      .map((row) => ({
        assignmentId: row.id,
        documentId: row.documentId,
        documentVersionId: row.documentVersionId,
        documentNumber: row.document.documentNumber,
        title: row.document.title,
        revisionLabel: row.documentVersion.revisionLabel,
        contentHash: row.documentVersion.contentHash,
        dueAt: row.dueAt,
        assignedAt: row.assignedAt,
        ...dueState(row.dueAt, now),
      }));
  }
  async assign(input: { organizationId: string; versionId: string; recipientUserIds: string[]; assignedByUserId: string; dueAt: Date; assignedAt: Date }) {
    return db.$transaction(async tx => {
      const version = await tx.documentVersion.findFirst({ where: { organizationId: input.organizationId, id: input.versionId, status: "EFFECTIVE" }, select: { id: true, documentId: true } });
      if (!version) throw new DistributionValidationError("Only an effective version can be distributed");
      const active = await tx.user.count({ where: { organizationId: input.organizationId, id: { in: input.recipientUserIds }, status: "ACTIVE" } });
      if (active !== input.recipientUserIds.length) throw new DistributionValidationError("Every recipient must be an active tenant user");
      try {
        await tx.acknowledgmentAssignment.createMany({ data: input.recipientUserIds.map(userId => ({ organizationId: input.organizationId, documentId: version.documentId, documentVersionId: version.id, assignedToUserId: userId, assignedByUserId: input.assignedByUserId, assignedAt: input.assignedAt, dueAt: input.dueAt })) });
      } catch { throw new DistributionValidationError("A recipient is already assigned this version"); }
      await tx.auditEvent.create({ data: { organizationId: input.organizationId, actorUserId: input.assignedByUserId, action: "DOCUMENT_ACKNOWLEDGMENTS_ASSIGNED", entityType: "DocumentVersion", entityId: version.id, occurredAt: input.assignedAt, metadata: { recipientUserIds: input.recipientUserIds, dueAt: input.dueAt.toISOString() } } });
      return { created: input.recipientUserIds.length };
    });
  }
  async loadAssignment(organizationId: string, assignmentId: string, userId: string): Promise<AssignmentEvidence | null> {
    const row = await db.acknowledgmentAssignment.findFirst({ where: { organizationId, id: assignmentId, assignedToUserId: userId }, include: { recipient: { select: { status: true, credential: { select: { passwordHash: true, disabledAt: true } } } }, documentVersion: { select: { status: true, revisionLabel: true, contentHash: true } } } });
    if (!row?.recipient.credential || row.recipient.credential.disabledAt) return null;
    return { organizationId, userId, assignmentId: row.id, documentId: row.documentId, documentVersionId: row.documentVersionId, revisionLabel: row.documentVersion.revisionLabel, contentHash: row.documentVersion.contentHash, passwordHash: row.recipient.credential.passwordHash, assignmentStatus: row.status, documentStatus: row.documentVersion.status, recipientStatus: row.recipient.status };
  }
  async recentFailures(organizationId: string, userId: string, since: Date) { return db.authenticationEvent.count({ where: { organizationId, userId, eventType: "REAUTHENTICATION", outcome: "FAILURE", occurredAt: { gte: since }, metadata: { path: ["purpose"], equals: "DOCUMENT_ACKNOWLEDGMENT" } } }); }
  async recordFailure(e: AssignmentEvidence, at: Date) { await db.$transaction([db.authenticationEvent.create({ data: { organizationId:e.organizationId,userId:e.userId,eventType:"REAUTHENTICATION",outcome:"FAILURE",method:"PASSWORD",occurredAt:at,metadata:{purpose:"DOCUMENT_ACKNOWLEDGMENT"} } }),db.auditEvent.create({data:{organizationId:e.organizationId,actorUserId:e.userId,action:"DOCUMENT_ACKNOWLEDGMENT_REAUTHENTICATION_FAILED",entityType:"AcknowledgmentAssignment",entityId:e.assignmentId,occurredAt:at,metadata:{}}})]); }
  async complete(input: AcknowledgmentPayload & { payloadHash: string; authenticationValidUntil: Date }) {
    return db.$transaction(async tx => {
      const revision = {
        status: "EFFECTIVE" as const,
        revisionLabel: input.revisionLabel,
        contentHash: input.contentHash,
      };
      const assignment = {
        organizationId: input.organizationId,
        id: input.assignmentId,
        assignedToUserId: input.userId,
        documentId: input.documentId,
        documentVersionId: input.documentVersionId,
        status: "ASSIGNED" as const,
        recipient: { status: "ACTIVE" as const },
        documentVersion: revision,
      };
      const current = await tx.acknowledgmentAssignment.findFirst({
        where: assignment,
        select: { documentVersion: { select: {
          file: { select: { id: true, sha256: true, status: true } },
        } } },
      });
      if (!current) return null;
      const file = current.documentVersion.file;
      let attachmentDownloadAuditEventId: string | undefined;
      if (file) {
        if (file.status !== "AVAILABLE") throw new AcknowledgmentAttachmentRequiredError();
        const download = await tx.auditEvent.findFirst({
          where: {
            organizationId: input.organizationId,
            actorUserId: input.userId,
            action: "FILE_DOWNLOADED",
            entityType: "FileObject",
            entityId: file.id,
            correlationId: input.assignmentId,
            newHash: file.sha256,
            AND: [
              { metadata: { path: ["purpose"], equals: "DOCUMENT_ACKNOWLEDGMENT" } },
              { metadata: { path: ["documentVersionId"], equals: input.documentVersionId } },
            ],
          },
          select: { id: true },
          orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
        });
        if (!download) throw new AcknowledgmentAttachmentRequiredError();
        attachmentDownloadAuditEventId = download.id;
      }

      const changed = await tx.acknowledgmentAssignment.updateMany({
        where: {
          ...assignment,
          documentVersion: {
            ...revision,
            fileId: file?.id ?? null,
            ...(file ? { file: { sha256: file.sha256, status: "AVAILABLE" } } : {}),
          },
        },
        data: { status: "COMPLETED" },
      });
      if (changed.count !== 1) return null;

      const auth = await tx.authenticationEvent.create({
        data: {
          organizationId: input.organizationId, userId: input.userId, eventType: "REAUTHENTICATION",
          outcome: "SUCCESS", method: "PASSWORD", occurredAt: input.signedAt,
          validUntil: input.authenticationValidUntil, metadata: { purpose: "DOCUMENT_ACKNOWLEDGMENT" },
        },
      });
      const signature = await tx.electronicSignature.create({
        data: {
          organizationId: input.organizationId, signerUserId: input.userId,
          documentVersionId: input.documentVersionId, entityType: "DocumentVersion",
          entityId: input.documentVersionId, entityVersion: input.revisionLabel,
          meaning: "ACKNOWLEDGED", meaningText: ACKNOWLEDGMENT_MEANING,
          authenticationEventId: auth.id, payloadHash: input.payloadHash, signedAt: input.signedAt,
        },
      });
      const completion = await tx.acknowledgmentCompletion.create({
        data: {
          organizationId: input.organizationId, assignmentId: input.assignmentId,
          signatureId: signature.id, completedAt: input.signedAt,
        },
      });
      await tx.auditEvent.create({
        data: {
          organizationId: input.organizationId, actorUserId: input.userId,
          action: "DOCUMENT_VERSION_ACKNOWLEDGED", entityType: "AcknowledgmentAssignment",
          entityId: input.assignmentId, occurredAt: input.signedAt,
          metadata: {
            documentVersionId: input.documentVersionId, signatureId: signature.id,
            payloadHash: input.payloadHash,
            ...(attachmentDownloadAuditEventId ? { attachmentDownloadAuditEventId } : {}),
          },
        },
      });
      return { completionId: completion.id };
    });
  }
}
export class DistributionValidationError extends Error {}
