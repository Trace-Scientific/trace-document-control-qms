import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { BillingTransactionReference } from "./help-support-request";
import { evaluatePlatformAuthorization, requirePlatformAuthorization, type PlatformAuthorizationContext } from "@/lib/platform/authorization";

export type HelpSupportQueueStatus = "OPEN" | "ACKNOWLEDGED" | "CLOSED";
export type HelpSupportQueueRecord = {
  id: string;
  organizationId: string;
  organizationName: string;
  submittedByUserId: string;
  submittedByName: string;
  subject: string;
  description: string;
  category: string;
  priority: string;
  status: HelpSupportQueueStatus;
  applicationVersion: string | null;
  pageContext: string | null;
  browserFamily: string | null;
  correlationId: string | null;
  submittedAt: Date;
  acknowledgedAt: Date | null;
  closedAt: Date | null;
  assignedToIdentityId: string | null;
  assigneeName: string | null;
  assignedAt: Date | null;
  assignmentRevision: number;
  responseDueAt: Date | null;
  closureDueAt: Date | null;
  responseSlaState: "NONE" | "ON_TRACK" | "OVERDUE" | "MET" | "LATE";
  closureSlaState: "NONE" | "ON_TRACK" | "OVERDUE" | "MET" | "LATE";
  customerResolution: string | null;
  billingInvoiceNumber: string | null;
  billingInvoiceId?: string | null;
  billingTransaction?: BillingTransactionReference | null;
  linkedSupportCaseId: string | null;
  linkedSupportCaseNumber: string | null;
};

export type HelpSupportBillingCustomer = {
  id: string;
  accountCode: string;
  displayName: string;
  legalName: string;
  status: string;
  organizationId: string;
  billingInvoiceId: string | null;
};

export class HelpSupportQueueService {
  async resolveBillingCustomer(context: PlatformAuthorizationContext, requestId: string) {
    requirePlatformAuthorization(context, { permission: "platform.support.request" });
    requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    requirePlatformAuthorization(context, { permission: "platform.organization.read" });
    const customers = await db.$queryRaw<HelpSupportBillingCustomer[]>`
      SELECT account."id", account."accountCode", account."displayName", account."legalName",
             account."status"::text AS "status", account."organizationId", invoice."id" AS "billingInvoiceId"
      FROM "HelpSupportRequest" request
      JOIN "CustomerAccount" account ON account."organizationId" = request."organizationId"
      LEFT JOIN "CommercialInvoice" invoice ON invoice."id" = request."billingInvoiceId"
        AND invoice."customerAccountId" = account."id" AND invoice."issuedAt" IS NOT NULL
      WHERE request."id" = ${requestId}::uuid AND request."category" = 'BILLING'
        AND (request."billingInvoiceId" IS NULL OR invoice."id" IS NOT NULL)
      LIMIT 2
    `;
    return customers.length === 1 ? customers[0] : null;
  }

  async list(context: PlatformAuthorizationContext, status?: HelpSupportQueueStatus): Promise<HelpSupportQueueRecord[]> {
    requirePlatformAuthorization(context, { permission: "platform.support.request" });
    const showInvoice = evaluatePlatformAuthorization(context, { permission: "platform.subscription.read" }).allowed;
    return db.$queryRaw<HelpSupportQueueRecord[]>(Prisma.sql`
      SELECT h."id", h."organizationId", o."displayName" AS "organizationName",
             h."submittedByUserId", CONCAT_WS(' ', u."firstName", u."lastName") AS "submittedByName",
             h."subject", h."description", h."category", h."priority", h."status"::text AS "status",
             h."applicationVersion", h."pageContext", h."browserFamily", h."correlationId",
             h."submittedAt", h."acknowledgedAt", h."closedAt",
             h."assignedToIdentityId", CONCAT_WS(' ', au."firstName", au."lastName") AS "assigneeName",
             h."assignedAt", h."assignmentRevision", h."responseDueAt", h."closureDueAt",
             CASE
               WHEN h."responseDueAt" IS NULL THEN 'NONE'
               WHEN h."acknowledgedAt" IS NOT NULL THEN CASE WHEN h."acknowledgedAt"<=h."responseDueAt" THEN 'MET' ELSE 'LATE' END
               WHEN h."responseDueAt" < CURRENT_TIMESTAMP THEN 'OVERDUE'
               ELSE 'ON_TRACK'
             END AS "responseSlaState",
             CASE
               WHEN h."closureDueAt" IS NULL THEN 'NONE'
               WHEN h."closedAt" IS NOT NULL THEN CASE WHEN h."closedAt"<=h."closureDueAt" THEN 'MET' ELSE 'LATE' END
               WHEN h."closureDueAt" < CURRENT_TIMESTAMP THEN 'OVERDUE'
               ELSE 'ON_TRACK'
             END AS "closureSlaState",
             resolution."message" AS "customerResolution", invoice."invoiceNumber"::text AS "billingInvoiceNumber",
             invoice."id" AS "billingInvoiceId",
             CASE WHEN invoice."id" IS NOT NULL AND h."billingPaymentId" IS NOT NULL THEN jsonb_build_object('kind','receipt','id',h."billingPaymentId")
                  WHEN invoice."id" IS NOT NULL AND h."billingCreditId" IS NOT NULL THEN jsonb_build_object('kind','credit','id',h."billingCreditId") END AS "billingTransaction",
             sc."id" AS "linkedSupportCaseId",
             sc."caseNumber" AS "linkedSupportCaseNumber"
      FROM "HelpSupportRequest" h
      INNER JOIN "Organization" o ON o."id" = h."organizationId"
      INNER JOIN "User" u ON u."id" = h."submittedByUserId"
      LEFT JOIN "PlatformIdentity" api ON api."id" = h."assignedToIdentityId"
      LEFT JOIN "User" au ON au."id" = api."sourceUserId"
      LEFT JOIN "CommercialInvoice" invoice ON ${showInvoice} AND invoice."id" = h."billingInvoiceId"
        AND invoice."issuedAt" IS NOT NULL AND EXISTS (
          SELECT 1 FROM "CustomerAccount" account
          WHERE account."id" = invoice."customerAccountId" AND account."organizationId" = h."organizationId"
        )
      LEFT JOIN "BillingSupportResolution" resolution ON resolution."requestId" = h."id"
      LEFT JOIN "SupportCase" sc ON sc."sourceHelpSupportRequestId" = h."id"
      WHERE (${status ?? null}::text IS NULL OR h."status"::text = ${status ?? null})
      ORDER BY CASE h."priority" WHEN 'HIGH' THEN 0 WHEN 'NORMAL' THEN 1 ELSE 2 END,
               h."submittedAt" ASC, h."id"
    `);
  }

  async listAssignableOwners(context: PlatformAuthorizationContext, billingOnly = false): Promise<Array<{ platformIdentityId: string; displayName: string; billingEligible: boolean }>> {
    requirePlatformAuthorization(context, { permission: "platform.support.request" });
    if (billingOnly) requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    return db.$queryRaw(Prisma.sql`
      SELECT pi."id" AS "platformIdentityId", CONCAT_WS(' ', u."firstName", u."lastName") AS "displayName",
        EXISTS (SELECT 1 FROM "PlatformMembershipRole" pmr
          JOIN "PlatformRolePermission" prp ON prp."roleId"=pmr."roleId"
          JOIN "PlatformPermission" pp ON pp."id"=prp."permissionId"
          WHERE pmr."membershipId"=pm."id" AND pp."key"='platform.subscription.read') AS "billingEligible"
      FROM "PlatformIdentity" pi
      INNER JOIN "PlatformMembership" pm ON pm."identityId" = pi."id"
      INNER JOIN "User" u ON u."id" = pi."sourceUserId"
      WHERE pi."status" = 'ACTIVE' AND pm."status" = 'ACTIVE'
        AND EXISTS (
          SELECT 1 FROM "PlatformMembershipRole" pmr
          INNER JOIN "PlatformRolePermission" prp ON prp."roleId" = pmr."roleId"
          INNER JOIN "PlatformPermission" pp ON pp."id" = prp."permissionId"
          WHERE pmr."membershipId" = pm."id" AND pp."key" = 'platform.support.request'
        )
        AND (NOT ${billingOnly} OR EXISTS (
          SELECT 1 FROM "PlatformMembershipRole" pmr
          JOIN "PlatformRolePermission" prp ON prp."roleId"=pmr."roleId"
          JOIN "PlatformPermission" pp ON pp."id"=prp."permissionId"
          WHERE pmr."membershipId"=pm."id" AND pp."key"='platform.subscription.read'
        ))
      ORDER BY u."lastName", u."firstName", pi."id"
    `);
  }

  async assign(
    context: PlatformAuthorizationContext,
    requestId: string,
    input: { assignedToIdentityId: string; responseDueAt?: string | null; closureDueAt?: string | null; expectedAssignmentRevision?: number; reason: string },
  ): Promise<void> {
    requirePlatformAuthorization(context, { permission: "platform.support.request" });
    validateReason(input.reason);
    await db.$transaction(async (tx) => {
      const [previous] = await tx.$queryRaw<{ assignmentRevision: number; category: string; assignedToIdentityId: string | null; acknowledgedAt: Date | null; responseDueAt: Date | null; closureDueAt: Date | null }[]>`
        SELECT "assignmentRevision","category","assignedToIdentityId","acknowledgedAt","responseDueAt","closureDueAt"
        FROM "HelpSupportRequest" WHERE "id"=${requestId}::uuid AND "status"<>'CLOSED' FOR UPDATE
      `;
      if (!previous || (previous.category === "BILLING" && input.expectedAssignmentRevision === undefined) || (input.expectedAssignmentRevision !== undefined && input.expectedAssignmentRevision !== previous.assignmentRevision)) {
        throw new HelpSupportQueueConflictError("Support assignment changed or request closed; refresh before editing.");
      }
      // Reassignment can preserve an old deadline; it need not erase missed SLA evidence.
      const responseDueAt = parseFutureDueAt(input.responseDueAt, "responseDueAt", previous.responseDueAt);
      const closureDueAt = parseFutureDueAt(input.closureDueAt, "closureDueAt", previous.closureDueAt);
      if (previous.category === "BILLING" && previous.acknowledgedAt &&
          responseDueAt?.getTime() !== previous.responseDueAt?.getTime()) {
        throw new HelpSupportQueueConflictError("A completed billing response SLA target cannot be changed.");
      }
      if (responseDueAt && closureDueAt && closureDueAt < responseDueAt) {
        throw new HelpSupportQueueValidationError("Closure due time cannot be earlier than response due time");
      }
      const owners = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT pi."id"
        FROM "PlatformIdentity" pi
        INNER JOIN "PlatformMembership" pm ON pm."identityId" = pi."id"
        WHERE pi."id" = ${input.assignedToIdentityId}::uuid
          AND pi."status" = 'ACTIVE' AND pm."status" = 'ACTIVE'
          AND EXISTS (
            SELECT 1 FROM "PlatformMembershipRole" pmr
            INNER JOIN "PlatformRolePermission" prp ON prp."roleId" = pmr."roleId"
            INNER JOIN "PlatformPermission" pp ON pp."id" = prp."permissionId"
            WHERE pmr."membershipId" = pm."id" AND pp."key" = 'platform.support.request'
          )
          AND (${previous.category !== "BILLING"} OR EXISTS (
            SELECT 1 FROM "PlatformMembershipRole" pmr
            JOIN "PlatformRolePermission" prp ON prp."roleId"=pmr."roleId"
            JOIN "PlatformPermission" pp ON pp."id"=prp."permissionId"
            WHERE pmr."membershipId"=pm."id" AND pp."key"='platform.subscription.read'
          ))
      `);
      if (owners.length !== 1) throw new HelpSupportQueueValidationError("Assignee must be an active platform support member with billing read access for billing requests");
      const [changed] = await tx.$queryRaw<{ assignmentRevision: number; assignedAt: Date }[]>(Prisma.sql`
        UPDATE "HelpSupportRequest"
        SET "assignedToIdentityId"=${input.assignedToIdentityId}::uuid,
            "assignedAt"=CURRENT_TIMESTAMP,
            "responseDueAt"=${responseDueAt},
            "closureDueAt"=${closureDueAt}
        WHERE "id"=${requestId}::uuid AND "status" <> 'CLOSED'
        RETURNING "assignmentRevision","assignedAt"
      `);
      if (!changed) throw new HelpSupportQueueConflictError("Only active support requests can be assigned");
      await writeAudit(tx, context, "help_support_request.assigned", requestId, input.reason, {
        assignmentRevision: changed.assignmentRevision,
        assignedAt: changed.assignedAt.toISOString(),
        previousAssignmentRevision: previous.assignmentRevision,
        previousAssignedToIdentityId: previous.assignedToIdentityId,
        previousResponseDueAt: previous.responseDueAt?.toISOString() ?? null,
        previousClosureDueAt: previous.closureDueAt?.toISOString() ?? null,
        assignedToIdentityId: input.assignedToIdentityId,
        responseDueAt: responseDueAt?.toISOString() ?? null,
        closureDueAt: closureDueAt?.toISOString() ?? null,
      });
    });
  }

  async createLinkedSupportCase(
    context: PlatformAuthorizationContext,
    requestId: string,
    reason: string,
  ): Promise<{ supportCaseId: string; caseNumber: string }> {
    requirePlatformAuthorization(context, { permission: "platform.support.request" });
    validateReason(reason);

    return db.$transaction(async (tx) => {
      const requests = await tx.$queryRaw<Array<{
        id: string;
        organizationId: string;
        subject: string;
        status: HelpSupportQueueStatus;
      }>>(Prisma.sql`
        SELECT "id","organizationId","subject","status"::text AS "status"
        FROM "HelpSupportRequest"
        WHERE "id"=${requestId}::uuid
        FOR UPDATE
      `);
      const request = requests[0];
      if (!request) throw new HelpSupportQueueConflictError("Support request was not found");
      if (request.status === "CLOSED") throw new HelpSupportQueueConflictError("Closed support requests cannot create a new controlled support case");

      const existing = await tx.$queryRaw<Array<{ id: string; caseNumber: string }>>(Prisma.sql`
        SELECT "id","caseNumber" FROM "SupportCase"
        WHERE "sourceHelpSupportRequestId"=${request.id}::uuid
      `);
      if (existing[0]) return { supportCaseId: existing[0].id, caseNumber: existing[0].caseNumber };

      const customers = await tx.$queryRaw<Array<{ id: string; status: string }>>(Prisma.sql`
        SELECT "id","status"::text AS "status"
        FROM "CustomerAccount"
        WHERE "organizationId"=${request.organizationId}::uuid
        FOR SHARE
      `);
      const customer = customers[0];
      if (!customer) throw new HelpSupportQueueValidationError("Tenant organization must be linked to a customer account before controlled support access can be requested");
      if (customer.status === "TERMINATED") throw new HelpSupportQueueValidationError("Terminated customer accounts cannot receive new controlled support cases");

      const caseNumber = `HELP-${request.id}`;
      const rows = await tx.$queryRaw<Array<{ id: string; caseNumber: string }>>(Prisma.sql`
        INSERT INTO "SupportCase" (
          "id","customerAccountId","targetOrganizationId","caseNumber","title","description",
          "openedByMembershipId","sourceHelpSupportRequestId"
        ) VALUES (
          gen_random_uuid(),${customer.id}::uuid,${request.organizationId}::uuid,
          ${caseNumber},${request.subject},NULL,${context.platformMembershipId}::uuid,${request.id}::uuid
        )
        RETURNING "id","caseNumber"
      `);
      const supportCase = rows[0];
      if (!supportCase) throw new Error("Controlled support case could not be created");

      await writeAudit(tx, context, "help_support_request.support_case_linked", request.id, reason, {
        supportCaseId: supportCase.id,
        caseNumber: supportCase.caseNumber,
        targetOrganizationId: request.organizationId,
      });
      return { supportCaseId: supportCase.id, caseNumber: supportCase.caseNumber };
    });
  }

  async acknowledge(context: PlatformAuthorizationContext, requestId: string, reason: string): Promise<void> {
    requirePlatformAuthorization(context, { permission: "platform.support.request" });
    validateReason(reason);
    await db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string; organizationId: string; submittedByUserId: string; subject: string }>>(Prisma.sql`
        UPDATE "HelpSupportRequest"
        SET "status" = 'ACKNOWLEDGED', "acknowledgedAt" = COALESCE("acknowledgedAt", CURRENT_TIMESTAMP)
        WHERE "id" = ${requestId}::uuid AND "status" = 'OPEN'
        RETURNING "id","organizationId","submittedByUserId","subject"
      `);
      const row = rows[0];
      if (!row) throw new HelpSupportQueueConflictError("Only open support requests can be acknowledged");
      await enqueueCustomerStatusNotification(tx, row, "ACKNOWLEDGED");
      await writeAudit(tx, context, "help_support_request.acknowledged", requestId, reason);
    });
  }

  async close(context: PlatformAuthorizationContext, requestId: string, reason: string, customerResolution?: string): Promise<void> {
    requirePlatformAuthorization(context, { permission: "platform.support.request" });
    validateReason(reason);
    const message = customerResolution?.trim();
    if (message !== undefined) {
      requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
      if (!message || message.length > 1500) throw new HelpSupportQueueValidationError("Enter a customer response of up to 1,500 characters");
    }
    await db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string; organizationId: string; submittedByUserId: string; subject: string }>>(Prisma.sql`
        UPDATE "HelpSupportRequest"
        SET "status" = 'CLOSED', "closedAt" = CURRENT_TIMESTAMP,
            "acknowledgedAt" = COALESCE("acknowledgedAt", CURRENT_TIMESTAMP)
        WHERE "id" = ${requestId}::uuid AND "status" IN ('OPEN', 'ACKNOWLEDGED')
          ${message === undefined ? Prisma.empty : Prisma.sql`AND "category" = 'BILLING'`}
        RETURNING "id","organizationId","submittedByUserId","subject"
      `);
      const row = rows[0];
      if (!row) {
        if (message !== undefined) {
          const [previous] = await tx.$queryRaw<{ requestId: string }[]>`
            SELECT "requestId" FROM "BillingSupportResolution"
            WHERE "requestId" = ${requestId}::uuid AND "message" = ${message}
              AND "publishedByIdentityId" = ${context.platformIdentityId}::uuid
          `;
          if (previous) return;
        }
        throw new HelpSupportQueueConflictError(message === undefined
          ? "Support request is already closed or was not found" : "Billing request cannot be resolved or is already closed");
      }
      if (message !== undefined) {
        await tx.$executeRaw`
          INSERT INTO "BillingSupportResolution" ("requestId", "publishedByIdentityId", "message")
          VALUES (${requestId}::uuid, ${context.platformIdentityId}::uuid, ${message})
        `;
      }
      await enqueueCustomerStatusNotification(tx, row, "CLOSED");
      await writeAudit(tx, context, "help_support_request.closed", requestId, reason,
        message === undefined ? {} : { customerResolutionPublished: true });
    });
  }
}

async function enqueueCustomerStatusNotification(
  tx: Prisma.TransactionClient,
  request: { id: string; organizationId: string; submittedByUserId: string; subject: string },
  status: "ACKNOWLEDGED" | "CLOSED",
) {
  await tx.notificationOutbox.create({
    data: {
      organizationId: request.organizationId,
      recipientUserId: request.submittedByUserId,
      channel: "IN_APP",
      eventKey: `help-support-request:${request.id}:status:${status.toLowerCase()}`,
      templateKey: status === "ACKNOWLEDGED" ? "HELP_SUPPORT_ACKNOWLEDGED" : "HELP_SUPPORT_CLOSED",
      payload: {
        supportRequestId: request.id,
        reference: request.id.slice(0, 8),
        subject: request.subject,
        status,
        helpPath: "/help",
      },
    },
  });
}

async function writeAudit(tx: Prisma.TransactionClient, context: PlatformAuthorizationContext, action: string, requestId: string, reason: string, extraMetadata: Prisma.InputJsonObject = {}) {
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO "PlatformAuditEvent" ("id","actorIdentityId","actorMembershipId","action","entityType","entityId","reason","metadata")
    SELECT gen_random_uuid(), ${context.platformIdentityId}::uuid, ${context.platformMembershipId}::uuid,
           ${action}, 'HelpSupportRequest', h."id", ${reason.trim()},
           jsonb_build_object('targetOrganizationId', h."organizationId", 'status', h."status") || ${JSON.stringify(extraMetadata)}::jsonb
    FROM "HelpSupportRequest" h WHERE h."id" = ${requestId}::uuid
  `);
}

function parseFutureDueAt(value: string | null | undefined, field: string, previous: Date | null): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime()) || (parsed.getTime() <= Date.now() && parsed.getTime() !== previous?.getTime())) {
    throw new HelpSupportQueueValidationError(`${field} must be a future timestamp`);
  }
  return parsed;
}

function validateReason(reason: string) {
  if (!reason.trim() || reason.length > 1000) throw new HelpSupportQueueValidationError("A reason between 1 and 1000 characters is required");
}

export class HelpSupportQueueValidationError extends Error {
  constructor(message: string) { super(message); this.name = "HelpSupportQueueValidationError"; }
}
export class HelpSupportQueueConflictError extends Error {
  constructor(message: string) { super(message); this.name = "HelpSupportQueueConflictError"; }
}
