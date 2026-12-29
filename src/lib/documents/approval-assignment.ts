import {
  requireAuthorization,
  type AuthorizationContext,
} from "../security/authorization";

export type ApprovalAssignmentOption = {
  id: string;
  name: string;
};
export type ApprovalAssignmentTask = {
  id: string;
  documentVersionId: string;
  documentNumber: string;
  title: string;
  revisionLabel: string;
  assigneeUserId: string | null;
  authoredByUserId: string;
  assignmentRevision: number;
};
export interface ApprovalAssignmentStore {
  list(organizationId: string): Promise<{
    tasks: ApprovalAssignmentTask[];
    approvers: ApprovalAssignmentOption[];
  }>;
  listApprovers(organizationId: string): Promise<ApprovalAssignmentOption[]>;
  assign(input: {
    organizationId: string;
    workflowTaskId: string;
    actorUserId: string;
    approverUserId: string;
    expectedAssigneeUserId: string | null;
    expectedAssignmentRevision: number;
    reason: string;
    occurredAt: Date;
  }): Promise<boolean>;
}

export class ApprovalAssignmentService {
  constructor(
    private readonly store: ApprovalAssignmentStore,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async list(context: AuthorizationContext, organizationId: string) {
    requireAuthorization(context, {
      organizationId,
      permission: "document.review.manage",
    });
    return { ...await this.store.list(organizationId), assigningUserId: context.userId };
  }

  async listApprovers(context: AuthorizationContext, organizationId: string) {
    requireAuthorization(context, {
      organizationId,
      permission: "document.submit",
    });
    return { approvers: await this.store.listApprovers(organizationId) };
  }

  async assign(
    context: AuthorizationContext,
    input: {
      organizationId: string;
      workflowTaskId: string;
      approverUserId: string;
      expectedAssigneeUserId: string | null;
      expectedAssignmentRevision: number;
      reason: string;
    },
  ) {
    requireAuthorization(context, {
      organizationId: input.organizationId,
      permission: "document.review.manage",
    });
    if (!input.reason.trim() || input.approverUserId === context.userId ||
        input.approverUserId === input.expectedAssigneeUserId ||
        !Number.isSafeInteger(input.expectedAssignmentRevision) || input.expectedAssignmentRevision < 0)
      throw new ApprovalAssignmentValidationError(
        "A different approver and controlled reason are required",
      );
    const changed = await this.store.assign({
      ...input,
      reason: input.reason.trim(),
      actorUserId: context.userId,
      occurredAt: this.clock(),
    });
    if (!changed) throw new ApprovalAssignmentConflictError();
    return { assigned: true } as const;
  }
}

export class ApprovalAssignmentValidationError extends Error {}
export class ApprovalAssignmentConflictError extends Error {
  constructor() {
    super("The approval assignment changed or is no longer eligible; refresh the queue before retrying");
  }
}
