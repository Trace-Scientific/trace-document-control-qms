import { createHash } from "node:crypto";
import { requireAuthorization, type AuthorizationContext } from "../security/authorization";

export const MAX_DISTRIBUTION_AUDIENCES = 20;
export const MAX_DISTRIBUTION_RECIPIENTS = 2000;
export const DISTRIBUTION_ACTION = "DOCUMENT_ACKNOWLEDGMENT_AUDIENCES_ASSIGNED";

export type AudienceType = "ROLE" | "SITE" | "DEPARTMENT";
export type AudienceReference = { type: AudienceType; id: string };
export type AudienceOption = AudienceReference & { name: string; memberCount: number };
export type DistributionDocument = { versionId: string; documentNumber: string; title: string; revisionLabel: string };
export type AudienceGroup = AudienceReference & { name: string; userIds: string[] };
export type DistributionCommand = { organizationId: string; versionId: string; audiences: AudienceReference[]; dueAt: Date };
export type ScopedDistributionCommand = DistributionCommand & { actorUserId: string };
export type DistributionSnapshot = {
  document: DistributionDocument; contentHash: string; groups: AudienceGroup[]; existingUserIds: string[];
};
export type DistributionPreview = {
  document: DistributionDocument; audiences: AudienceOption[]; dueAt: string;
  uniqueRecipients: number; overlappingMemberships: number; skippedExisting: number; newAssignments: number;
  previewDigest: string;
};
export type DistributionReceipt = {
  submissionId: string; document: DistributionDocument; audiences: AudienceOption[];
  assignedAt: string; dueAt: string; created: number; skippedExisting: number; replayed: boolean;
};
export type DistributionConfirmation = ScopedDistributionCommand & { previewDigest: string; submissionId: string; assignedAt: Date };
export type DistributionOptions = { documents: DistributionDocument[]; audiences: AudienceOption[]; recentReceipts: DistributionReceipt[] };

export class AudienceDistributionValidationError extends Error {}
export class AudienceDistributionConflictError extends Error {
  constructor(message = "The distribution preview has changed. Review the current recipients before confirming again.") { super(message); }
}

export function audienceReferenceKey(audience: AudienceReference) {
  return `${audience.type}:${audience.id}`;
}

function sha(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function normalizeDistributionCommand<T extends DistributionCommand>(command: T): T {
  if (!Number.isFinite(command.dueAt.getTime())) throw new AudienceDistributionValidationError("Enter a valid due date.");
  const audiences = command.audiences.map(audience => ({ type: audience.type, id: audience.id.toLowerCase() }))
    .sort((a, b) => audienceReferenceKey(a).localeCompare(audienceReferenceKey(b)));
  if (!audiences.length || audiences.length > MAX_DISTRIBUTION_AUDIENCES ||
      new Set(audiences.map(audienceReferenceKey)).size !== audiences.length ||
      audiences.some(audience => !["ROLE", "SITE", "DEPARTMENT"].includes(audience.type))) {
    throw new AudienceDistributionValidationError(`Select 1–${MAX_DISTRIBUTION_AUDIENCES} distinct audiences.`);
  }
  return { ...command, versionId: command.versionId.toLowerCase(), audiences };
}

export function distributionRequestDigest(command: DistributionConfirmation) {
  // Includes actor and exact preview; the same key may not authorize a different operation.
  return sha(["acknowledgment-distribution-v1", command.organizationId, command.actorUserId,
    command.versionId, command.dueAt.toISOString(), command.audiences, command.previewDigest]);
}

export function buildDistributionPreview(command: ScopedDistributionCommand, snapshot: DistributionSnapshot) {
  const expected = command.audiences.map(audienceReferenceKey);
  const groups = snapshot.groups.map(group => ({ ...group, userIds: [...new Set(group.userIds)].sort() }))
    .sort((a, b) => audienceReferenceKey(a).localeCompare(audienceReferenceKey(b)));
  if (snapshot.document.versionId !== command.versionId || groups.length !== expected.length ||
      groups.some((group, index) => audienceReferenceKey(group) !== expected[index] || !group.userIds.length)) {
    throw new AudienceDistributionValidationError("Every selected audience must exist and contain active acknowledgment-enabled members.");
  }
  const recipientUserIds = [...new Set(groups.flatMap(group => group.userIds))].sort();
  if (recipientUserIds.length > MAX_DISTRIBUTION_RECIPIENTS)
    throw new AudienceDistributionValidationError(`Select audiences totaling no more than ${MAX_DISTRIBUTION_RECIPIENTS} distinct recipients.`);
  const existing = new Set(snapshot.existingUserIds);
  const existingUserIds = recipientUserIds.filter(id => existing.has(id));
  const newRecipientUserIds = recipientUserIds.filter(id => !existing.has(id));
  const audiences = groups.map(({ type, id, name, userIds }) => ({ type, id, name, memberCount: userIds.length }));
  const preview: DistributionPreview = {
    document: snapshot.document, dueAt: command.dueAt.toISOString(), audiences,
    uniqueRecipients: recipientUserIds.length,
    overlappingMemberships: groups.reduce((total, group) => total + group.userIds.length, 0) - recipientUserIds.length,
    skippedExisting: existingUserIds.length, newAssignments: newRecipientUserIds.length,
    previewDigest: sha(["acknowledgment-distribution-preview-v1", command.organizationId, command.actorUserId,
      command.versionId, command.dueAt.toISOString(), snapshot.document, snapshot.contentHash, groups, existingUserIds]),
  };
  return { preview, recipientUserIds, newRecipientUserIds };
}

export interface AudienceDistributionStore {
  listOptions(organizationId: string, actorUserId: string): Promise<DistributionOptions>;
  preview(command: ScopedDistributionCommand): Promise<DistributionPreview>;
  assign(command: DistributionConfirmation): Promise<DistributionReceipt>;
}

export class AudienceDistributionService {
  constructor(private readonly store: AudienceDistributionStore, private readonly clock = () => new Date()) {}
  listOptions(context: AuthorizationContext) {
    requireAuthorization(context, { organizationId: context.organizationId, permission: "document.distribute" });
    return this.store.listOptions(context.organizationId, context.userId);
  }
  async preview(context: AuthorizationContext, input: DistributionCommand) {
    requireAuthorization(context, { organizationId: input.organizationId, permission: "document.distribute" });
    const command = normalizeDistributionCommand({ ...input, actorUserId: context.userId });
    if (command.dueAt <= this.clock()) throw new AudienceDistributionValidationError("Due date must be in the future.");
    return this.store.preview(command);
  }
  async assign(context: AuthorizationContext, input: DistributionCommand & { previewDigest: string; submissionId: string }) {
    requireAuthorization(context, { organizationId: input.organizationId, permission: "document.distribute" });
    const command = normalizeDistributionCommand({ ...input, actorUserId: context.userId,
      assignedAt: this.clock(), submissionId: input.submissionId.toLowerCase() });
    // The store checks the exact recorded receipt before testing the due date:
    // an identical retry after a deadline or supersession may confirm history only.
    return this.store.assign(command);
  }
}
