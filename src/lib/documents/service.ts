import {
  requireAuthorization,
  type AuthorizationContext,
} from "../security/authorization";
import { queueWebhookEvent } from "../integrations/webhook-delivery";
import {
  nextDocumentVersionState,
  validateDraftRevision,
  type DocumentCommand,
  type DocumentVersionState,
} from "./lifecycle";

export interface StoredDocumentVersion {
  id: string;
  organizationId: string;
  documentId: string;
  status: DocumentVersionState;
  lockVersion: number;
}

export interface CreateDraftInput {
  organizationId: string;
  documentTypeId: string;
  documentNumber: string;
  title: string;
  versionNumber: number;
  revisionLabel: string;
  contentHash: string;
  contentText?: string;
  changeSummary: string;
  folderId?: string | null;
}

export interface TransitionInput {
  organizationId: string;
  versionId: string;
  command: DocumentCommand;
  expectedLockVersion: number;
  reason?: string;
  assigneeUserId?: string;
  assigneeUserIds?: string[];
  approverUserId?: string;
  dueAt?: Date;
  reviewStages?: Array<{ reviewerUserId: string; dueAt: Date }>;
  workflowTemplateId?: string;
  comment?: string;
}

export interface UpdateDraftInput {
  organizationId: string;
  versionId: string;
  expectedLockVersion: number;
  contentHash: string;
  contentText: string;
  changeSummary: string;
}
export interface CreateRevisionInput {
  organizationId: string;
  sourceVersionId: string;
  revisionLabel: string;
  contentHash: string;
  contentText: string;
  changeSummary: string;
}

export interface DocumentLifecycleStore {
  createDraft(
    input: CreateDraftInput & { actorUserId: string },
  ): Promise<StoredDocumentVersion>;
  createRevision(
    input: CreateRevisionInput & { actorUserId: string; occurredAt: Date },
  ): Promise<StoredDocumentVersion>;
  updateDraft(
    input: UpdateDraftInput & { actorUserId: string; occurredAt: Date },
  ): Promise<boolean>;
  findVersion(
    organizationId: string,
    versionId: string,
  ): Promise<StoredDocumentVersion | null>;
  applyTransition(input: {
    organizationId: string;
    versionId: string;
    documentId: string;
    actorUserId: string;
    from: DocumentVersionState;
    to: DocumentVersionState;
    command: DocumentCommand;
    expectedLockVersion: number;
    reason?: string;
    assigneeUserId?: string;
    assigneeUserIds?: string[];
    approverUserId?: string;
    dueAt?: Date;
    reviewStages?: Array<{ reviewerUserId: string; dueAt: Date }>;
    workflowTemplateId?: string;
    comment?: string;
    occurredAt: Date;
  }): Promise<boolean>;
}

const commandPermissions: Record<DocumentCommand, string> = {
  SUBMIT: "document.submit",
  APPROVE: "document.approve",
  REJECT: "document.review",
  MAKE_EFFECTIVE: "document.make_effective",
  RETIRE: "document.retire",
};

type WebhookPublisher = typeof queueWebhookEvent;

export function documentEffectiveWebhookEvent(input: {
  organizationId: string;
  documentId: string;
  versionId: string;
  occurredAt: Date;
}): Parameters<WebhookPublisher>[0] {
  return {
    organizationId: input.organizationId,
    eventId: `document.effective:${input.versionId}`,
    eventName: "document.effective",
    occurredAt: input.occurredAt,
    data: {
      documentId: input.documentId,
      documentVersionId: input.versionId,
      status: "EFFECTIVE",
      effectiveAt: input.occurredAt.toISOString(),
    },
  };
}

export class DocumentCommandService {
  constructor(
    private readonly store: DocumentLifecycleStore,
    private readonly clock: () => Date = () => new Date(),
    private readonly webhookPublisher: WebhookPublisher = queueWebhookEvent,
  ) {}

  async createDraft(
    context: AuthorizationContext,
    input: CreateDraftInput,
  ): Promise<StoredDocumentVersion> {
    requireAuthorization(context, {
      organizationId: input.organizationId,
      permission: "document.create",
    });
    if(input.folderId)requireAuthorization(context,{organizationId:input.organizationId,permission:"document.read"});
    validateDraftRevision(input);
    if (!input.documentNumber.trim() || !input.title.trim()) {
      throw new DocumentCommandError("Document number and title are required");
    }
    if (!input.contentText?.trim())
      throw new DocumentCommandError("Document content is required");
    if (input.contentText.length > 1_000_000)
      throw new DocumentCommandError("Document content is too large");
    return this.store.createDraft({ ...input, folderId:input.folderId?.toLowerCase()??null, actorUserId: context.userId });
  }

  async transition(
    context: AuthorizationContext,
    input: TransitionInput,
  ): Promise<StoredDocumentVersion> {
    if (input.command === "APPROVE") {
      throw new DocumentSignatureRequiredError();
    }
    requireAuthorization(context, {
      organizationId: input.organizationId,
      permission: commandPermissions[input.command],
    });

    const version = await this.store.findVersion(
      input.organizationId,
      input.versionId,
    );
    if (!version) throw new Error("Access denied");
    if (version.lockVersion !== input.expectedLockVersion) {
      throw new DocumentConcurrencyError();
    }
    const legacyReviewers = input.assigneeUserIds?.length
      ? input.assigneeUserIds
      : input.assigneeUserId
        ? [input.assigneeUserId]
        : [];
    if (
      input.workflowTemplateId &&
      (input.reviewStages?.length || input.dueAt || !legacyReviewers.length)
    )
      throw new DocumentCommandError(
        "A template requires reviewers and cannot be combined with explicit deadlines",
      );
    const reviewStages = input.reviewStages?.length
      ? input.reviewStages
      : legacyReviewers.map((reviewerUserId) => ({
          reviewerUserId,
          dueAt: input.dueAt!,
        }));
    const reviewers = input.workflowTemplateId
      ? legacyReviewers
      : reviewStages.map((stage) => stage.reviewerUserId);
    if (
      (legacyReviewers.length &&
        !input.dueAt &&
        !input.reviewStages?.length &&
        !input.workflowTemplateId) ||
      (!legacyReviewers.length && input.dueAt && !input.reviewStages?.length)
    )
      throw new DocumentCommandError(
        "Reviewer and due date must be provided together",
      );
    if (new Set(reviewers).size !== reviewers.length || reviewers.length > 10)
      throw new DocumentCommandError(
        "Reviewers must be unique and limited to ten stages",
      );
    if (reviewStages.some((stage) => stage.dueAt <= this.clock()))
      throw new DocumentCommandError("Review due date must be in the future");
    if (input.command === "SUBMIT") {
      if (!input.approverUserId)
        throw new DocumentCommandError("A final approver is required");
      if (reviewers.includes(input.approverUserId))
        throw new DocumentCommandError(
          "The final approver must be distinct from the reviewers",
        );
    }

    const next = nextDocumentVersionState(
      version.status,
      input.command,
      input.reason,
    );
    const occurredAt = this.clock();
    const changed = await this.store.applyTransition({
      organizationId: input.organizationId,
      versionId: version.id,
      documentId: version.documentId,
      actorUserId: context.userId,
      from: version.status,
      to: next,
      command: input.command,
      expectedLockVersion: input.expectedLockVersion,
      reason: input.reason?.trim() || undefined,
      assigneeUserId: input.assigneeUserId,
      assigneeUserIds: reviewers,
      approverUserId: input.approverUserId,
      dueAt: input.dueAt,
      reviewStages,
      workflowTemplateId: input.workflowTemplateId,
      comment: input.comment?.trim() || undefined,
      occurredAt,
    });
    if (!changed) throw new DocumentConcurrencyError();

    if (input.command === "MAKE_EFFECTIVE") {
      await this.webhookPublisher(
        documentEffectiveWebhookEvent({
          organizationId: input.organizationId,
          documentId: version.documentId,
          versionId: version.id,
          occurredAt,
        }),
      );
    }

    return { ...version, status: next, lockVersion: version.lockVersion + 1 };
  }

  async updateDraft(
    context: AuthorizationContext,
    input: UpdateDraftInput,
  ): Promise<{ status: "DRAFT"; lockVersion: number }> {
    requireAuthorization(context, {
      organizationId: input.organizationId,
      permission: "document.create",
    });
    if (
      !Number.isSafeInteger(input.expectedLockVersion) ||
      input.expectedLockVersion < 0
    )
      throw new DocumentCommandError("Invalid lock version");
    if (!/^[a-f0-9]{64}$/.test(input.contentHash))
      throw new DocumentCommandError("Invalid content hash");
    if (!input.contentText.trim())
      throw new DocumentCommandError("Document content is required");
    if (input.contentText.length > 1_000_000)
      throw new DocumentCommandError("Document content is too large");
    if (!input.changeSummary.trim())
      throw new DocumentCommandError("Change summary is required");
    const changed = await this.store.updateDraft({
      ...input,
      actorUserId: context.userId,
      occurredAt: this.clock(),
    });
    if (!changed) throw new DocumentConcurrencyError();
    return { status: "DRAFT", lockVersion: input.expectedLockVersion + 1 };
  }

  async createRevision(
    context: AuthorizationContext,
    input: CreateRevisionInput,
  ) {
    requireAuthorization(context, {
      organizationId: input.organizationId,
      permission: "document.revise",
    });
    if (!input.revisionLabel.trim())
      throw new DocumentCommandError("Revision label is required");
    if (!/^[a-f0-9]{64}$/.test(input.contentHash))
      throw new DocumentCommandError("Invalid content hash");
    if (!input.contentText.trim() || input.contentText.length > 1_000_000)
      throw new DocumentCommandError("Valid document content is required");
    if (!input.changeSummary.trim())
      throw new DocumentCommandError("Change summary is required");
    return this.store.createRevision({
      ...input,
      actorUserId: context.userId,
      occurredAt: this.clock(),
    });
  }
}

export class DocumentConcurrencyError extends Error {
  constructor() {
    super("The document version changed; reload before retrying");
    this.name = "DocumentConcurrencyError";
  }
}

export class DocumentCommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DocumentCommandError";
  }
}

export class DocumentSignatureRequiredError extends Error {
  constructor() {
    super("Electronic signature is required for approval");
    this.name = "DocumentSignatureRequiredError";
  }
}
