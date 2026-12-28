import { Prisma } from "@prisma/client";
import { buildOnboardingQueue,type OnboardingQueue,type OnboardingQueueFilter } from "./customer-onboarding-readiness";
import { countOccupiedSeats } from "../billing/occupied-seats";
import { db } from "../db";
import {
  evaluatePlatformAuthorization,
  requirePlatformAuthorization,
  type PlatformAuthorizationContext,
} from "./authorization";

export const CUSTOMER_ACCOUNT_STATUSES = [
  "PROSPECT",
  "ONBOARDING",
  "ACTIVE",
  "SUSPENDED",
  "TERMINATED",
] as const;

export type CustomerAccountStatus = (typeof CUSTOMER_ACCOUNT_STATUSES)[number];

export interface CustomerAccount {
  id: string;
  organizationId: string | null;
  accountCode: string;
  legalName: string;
  displayName: string;
  status: CustomerAccountStatus;
  commercialMetadata: Record<string, unknown>;
  leadSource: string | null;
  contractAt: Date | null;
  renewalAt: Date | null;
  onboardingAmountCents: number | null;
  discountBasisPoints: number | null;
  lockVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CustomerOnboardingProgress {
  customerStatus: CustomerAccountStatus;
  laboratoryActive: boolean | null;
  contractDateRecorded: boolean;
  administratorEnrollment: "PENDING" | "EXPIRED" | "COMPLETED" | "REVOKED" | null;
  activationAdministratorReady: boolean | null;
  laboratorySignInRecorded: boolean;
  activeSites: number;
  activeDepartments: number;
  subscription: "ACTIVE" | "PENDING" | "SUSPENDED" | "CONFLICT" | "NONE" | null;
  fullUserCapacity: { occupied: number; allowance: number | null } | null;
  limitedUserCapacity: { occupied: number; allowance: number | null } | null;
  siteCapacity: { occupied: number; allowance: number | null } | null;
  billingContactsRecorded: boolean | null;
}

export interface CreateCustomerAccountInput {
  accountCode: string;
  legalName: string;
  displayName: string;
  organizationId?: string | null;
  commercialMetadata?: Record<string, unknown>;
  leadSource?: string | null;
  contractAt?: Date | null;
  renewalAt?: Date | null;
  onboardingAmountCents?: number | null;
  discountBasisPoints?: number | null;
  reason: string;
}

export interface UpdateCustomerAccountInput {
  customerAccountId: string;
  accountCode?: string;
  legalName?: string;
  displayName?: string;
  organizationId?: string | null;
  commercialMetadata?: Record<string, unknown>;
  leadSource?: string | null;
  contractAt?: Date | null;
  renewalAt?: Date | null;
  onboardingAmountCents?: number | null;
  discountBasisPoints?: number | null;
  expectedLockVersion: number;
  reason: string;
}

export interface TransitionCustomerAccountInput {
  customerAccountId: string;
  toStatus: CustomerAccountStatus;
  expectedLockVersion: number;
  reason: string;
  activateOrganization?: true;
}

interface CustomerAccountRow {
  id: string;
  organizationId: string | null;
  accountCode: string;
  legalName: string;
  displayName: string;
  status: CustomerAccountStatus;
  commercialMetadata: unknown;
  leadSource: string | null;
  contractAt: Date | null;
  renewalAt: Date | null;
  onboardingAmountCents: number | null;
  discountBasisPoints: number | null;
  lockVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

const TRANSITIONS: Readonly<Record<CustomerAccountStatus, readonly CustomerAccountStatus[]>> = {
  PROSPECT: ["ONBOARDING", "TERMINATED"],
  ONBOARDING: ["ACTIVE", "SUSPENDED", "TERMINATED"],
  ACTIVE: ["SUSPENDED", "TERMINATED"],
  SUSPENDED: ["ACTIVE", "TERMINATED"],
  TERMINATED: [],
};

export class CustomerAccountService {
  async list(context: PlatformAuthorizationContext): Promise<CustomerAccount[]> {
    requirePlatformAuthorization(context, { permission: "platform.organization.read" });
    const rows = await db.$queryRaw<CustomerAccountRow[]>(Prisma.sql`
      SELECT
        "id", "organizationId", "accountCode", "legalName", "displayName",
        "status"::text AS "status", "commercialMetadata", "leadSource", "contractAt", "renewalAt", "onboardingAmountCents", "discountBasisPoints", "lockVersion", "createdAt", "updatedAt"
      FROM "CustomerAccount"
      ORDER BY "displayName", "id"
    `);
    return rows.map(mapRow);
  }

  async get(context: PlatformAuthorizationContext, customerAccountId: string): Promise<CustomerAccount> {
    requirePlatformAuthorization(context, { permission: "platform.organization.read" });
    const rows = await db.$queryRaw<CustomerAccountRow[]>(Prisma.sql`
      SELECT
        "id", "organizationId", "accountCode", "legalName", "displayName",
        "status"::text AS "status", "commercialMetadata", "leadSource", "contractAt", "renewalAt", "onboardingAmountCents", "discountBasisPoints", "lockVersion", "createdAt", "updatedAt"
      FROM "CustomerAccount"
      WHERE "id" = ${customerAccountId}::uuid
      LIMIT 1
    `);
    if (rows.length !== 1) throw new CustomerAccountNotFoundError();
    return mapRow(rows[0]);
  }

  async getOnboardingProgress(context: PlatformAuthorizationContext, customerAccountId: string): Promise<CustomerOnboardingProgress> {
    const [row] = await readOnboardingRows(context, Prisma.sql`ca."id" = ${customerAccountId}::uuid`, 1);
    if (!row) throw new CustomerAccountNotFoundError();
    return omitOnboardingIdentity(row);
  }

  async getOnboardingQueue(context: PlatformAuthorizationContext, filter: OnboardingQueueFilter): Promise<OnboardingQueue> {
    const where = Prisma.sql`
      ca."status" IN ('PROSPECT','ONBOARDING','ACTIVE')
      AND (${filter.status} = 'ALL' OR ca."status"::text = ${filter.status})
      AND (${filter.search} = '' OR POSITION(LOWER(${filter.search}) IN LOWER(ca."displayName")) > 0
        OR POSITION(LOWER(${filter.search}) IN LOWER(ca."accountCode")) > 0
        OR POSITION(LOWER(${filter.search}) IN LOWER(ca."legalName")) > 0)
    `;
    const rows = await readOnboardingRows(context, where, 1001);
    if (rows.length > 1000) throw new CustomerAccountValidationError("Narrow the customer search or status to at most 1,000 accounts.");
    return buildOnboardingQueue(rows.map(row=>({id:row.id,accountCode:row.accountCode,displayName:row.displayName,lockVersion:row.lockVersion,
      progress:omitOnboardingIdentity(row)})), filter, (rows[0]?.observedAt??new Date()).toISOString());
  }

  async create(
    context: PlatformAuthorizationContext,
    input: CreateCustomerAccountInput,
  ): Promise<CustomerAccount> {
    requirePlatformAuthorization(context, { permission: "platform.organization.manage" });
    validateReason(input.reason);
    validateText(input.accountCode, "Account code", 120);
    validateText(input.legalName, "Legal name", 300);
    validateText(input.displayName, "Display name", 300);
    validateCommercialProfile(input);

    const created = await db.$transaction(async (tx) => {
      if (input.organizationId) await ensureOrganizationAvailable(tx, input.organizationId, null);
      await ensureAccountCodeAvailable(tx, input.accountCode.trim(), null);

      const rows = await tx.$queryRaw<CustomerAccountRow[]>(Prisma.sql`
        INSERT INTO "CustomerAccount" (
          "id", "organizationId", "accountCode", "legalName", "displayName",
          "status", "commercialMetadata", "leadSource", "contractAt", "renewalAt", "onboardingAmountCents", "discountBasisPoints", "updatedAt"
        ) VALUES (
          gen_random_uuid(), ${input.organizationId ?? null}::uuid, ${input.accountCode.trim()},
          ${input.legalName.trim()}, ${input.displayName.trim()}, 'PROSPECT',
          ${JSON.stringify(input.commercialMetadata ?? {})}::jsonb, ${input.leadSource?.trim() || null}, ${input.contractAt ?? null}, ${input.renewalAt ?? null}, ${input.onboardingAmountCents ?? null}, ${input.discountBasisPoints ?? null}, CURRENT_TIMESTAMP
        )
        RETURNING
          "id", "organizationId", "accountCode", "legalName", "displayName",
          "status"::text AS "status", "commercialMetadata", "leadSource", "contractAt", "renewalAt", "onboardingAmountCents", "discountBasisPoints", "lockVersion", "createdAt", "updatedAt"
      `);
      const row = rows[0];

      await tx.$executeRaw(Prisma.sql`
        INSERT INTO "CustomerAccountStatusEvent" (
          "id", "customerAccountId", "fromStatus", "toStatus", "actorIdentityId",
          "actorMembershipId", "reason"
        ) VALUES (
          gen_random_uuid(), ${row.id}::uuid, NULL, 'PROSPECT', ${context.platformIdentityId}::uuid,
          ${context.platformMembershipId}::uuid, ${input.reason.trim()}
        )
      `);
      await writePlatformAudit(tx, context, {
        action: "customer_account.created",
        entityId: row.id,
        entityVersion: String(row.lockVersion),
        reason: input.reason,
        metadata: { accountCode: row.accountCode, organizationId: row.organizationId, status: "PROSPECT" },
      });
      return row;
    });

    return mapRow(created);
  }

  async update(
    context: PlatformAuthorizationContext,
    input: UpdateCustomerAccountInput,
  ): Promise<CustomerAccount> {
    requirePlatformAuthorization(context, { permission: "platform.organization.manage" });
    validateReason(input.reason);
    if (input.accountCode !== undefined) validateText(input.accountCode, "Account code", 120);
    if (input.legalName !== undefined) validateText(input.legalName, "Legal name", 300);
    if (input.displayName !== undefined) validateText(input.displayName, "Display name", 300);
    validateCommercialProfile(input);
    if (
      input.accountCode === undefined &&
      input.legalName === undefined &&
      input.displayName === undefined &&
      input.organizationId === undefined &&
      input.commercialMetadata === undefined &&
      input.leadSource === undefined &&
      input.contractAt === undefined &&
      input.renewalAt === undefined &&
      input.onboardingAmountCents === undefined &&
      input.discountBasisPoints === undefined
    ) {
      throw new CustomerAccountValidationError("At least one customer account field must be changed");
    }

    const updated = await db.$transaction(async (tx) => {
      const existing = await lockAccount(tx, input.customerAccountId);
      if (existing.lockVersion !== input.expectedLockVersion) throw new CustomerAccountConflictError();
      if (existing.status === "TERMINATED") {
        throw new CustomerAccountValidationError("Terminated customer accounts cannot be edited");
      }
      if (
        existing.organizationId !== null &&
        input.organizationId !== undefined &&
        input.organizationId !== existing.organizationId
      ) {
        throw new CustomerAccountValidationError("A bound tenant organization cannot be reassigned or cleared");
      }

      const nextAccountCode = input.accountCode?.trim() ?? existing.accountCode;
      const nextLegalName = input.legalName?.trim() ?? existing.legalName;
      const nextDisplayName = input.displayName?.trim() ?? existing.displayName;
      const nextOrganizationId = input.organizationId === undefined ? existing.organizationId : input.organizationId;
      const nextMetadata = input.commercialMetadata === undefined
        ? asMetadata(existing.commercialMetadata)
        : input.commercialMetadata;
      const nextLeadSource = input.leadSource === undefined ? existing.leadSource : input.leadSource?.trim() || null;
      const nextContractAt = input.contractAt === undefined ? existing.contractAt : input.contractAt;
      const nextRenewalAt = input.renewalAt === undefined ? existing.renewalAt : input.renewalAt;
      const nextOnboardingAmountCents = input.onboardingAmountCents === undefined ? existing.onboardingAmountCents : input.onboardingAmountCents;
      const nextDiscountBasisPoints = input.discountBasisPoints === undefined ? existing.discountBasisPoints : input.discountBasisPoints;
      validateCommercialProfile({ leadSource: nextLeadSource, contractAt: nextContractAt, renewalAt: nextRenewalAt, onboardingAmountCents: nextOnboardingAmountCents, discountBasisPoints: nextDiscountBasisPoints });

      if (nextOrganizationId && nextOrganizationId !== existing.organizationId) {
        await ensureOrganizationAvailable(tx, nextOrganizationId, existing.id);
      }
      if (nextAccountCode !== existing.accountCode) {
        await ensureAccountCodeAvailable(tx, nextAccountCode, existing.id);
      }

      const rows = await tx.$queryRaw<CustomerAccountRow[]>(Prisma.sql`
        UPDATE "CustomerAccount"
        SET
          "organizationId" = ${nextOrganizationId}::uuid,
          "accountCode" = ${nextAccountCode},
          "legalName" = ${nextLegalName},
          "displayName" = ${nextDisplayName},
          "commercialMetadata" = ${JSON.stringify(nextMetadata)}::jsonb,
          "leadSource" = ${nextLeadSource},
          "contractAt" = ${nextContractAt},
          "renewalAt" = ${nextRenewalAt},
          "onboardingAmountCents" = ${nextOnboardingAmountCents},
          "discountBasisPoints" = ${nextDiscountBasisPoints},
          "lockVersion" = "lockVersion" + 1,
          "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = ${existing.id}::uuid AND "lockVersion" = ${input.expectedLockVersion}
        RETURNING
          "id", "organizationId", "accountCode", "legalName", "displayName",
          "status"::text AS "status", "commercialMetadata", "leadSource", "contractAt", "renewalAt", "onboardingAmountCents", "discountBasisPoints", "lockVersion", "createdAt", "updatedAt"
      `);
      if (rows.length !== 1) throw new CustomerAccountConflictError();

      await writePlatformAudit(tx, context, {
        action: "customer_account.updated",
        entityId: existing.id,
        entityVersion: String(rows[0].lockVersion),
        reason: input.reason,
        metadata: {
          previousLockVersion: existing.lockVersion,
          organizationId: rows[0].organizationId,
          accountCode: rows[0].accountCode,
        },
      });
      return rows[0];
    });

    return mapRow(updated);
  }

  async provisionInactiveOrganization(context: PlatformAuthorizationContext, input: {
    customerAccountId:string; expectedLockVersion:number; loginCode:string; reason:string;
  }): Promise<CustomerAccount> {
    requirePlatformAuthorization(context,{permission:"platform.organization.manage"});
    validateReason(input.reason);
    if(!/^[a-z0-9][a-z0-9-]{2,62}$/.test(input.loginCode)||input.loginCode==="trace-qms") {
      throw new CustomerAccountValidationError("Invalid or reserved organization login code");
    }
    return db.$transaction(async tx=>{
      const existing=await lockAccount(tx,input.customerAccountId);
      if(existing.lockVersion!==input.expectedLockVersion)throw new CustomerAccountConflictError();
      if(existing.organizationId!==null||!["PROSPECT","ONBOARDING"].includes(existing.status))throw new CustomerAccountValidationError("Only unbound prospect or onboarding accounts can provision a tenant");
      const organization=await tx.organization.create({data:{loginCode:input.loginCode,legalName:existing.legalName,displayName:existing.displayName,active:false},select:{id:true}});
      const rows=await tx.$queryRaw<CustomerAccountRow[]>(Prisma.sql`
        UPDATE "CustomerAccount" SET "organizationId"=${organization.id}::uuid,
          "lockVersion"="lockVersion"+1,"updatedAt"=CURRENT_TIMESTAMP
        WHERE "id"=${existing.id}::uuid AND "lockVersion"=${input.expectedLockVersion}
        RETURNING "id","organizationId","accountCode","legalName","displayName","status"::text AS "status",
          "commercialMetadata","leadSource","contractAt","renewalAt","onboardingAmountCents","discountBasisPoints","lockVersion","createdAt","updatedAt"
      `);
      if(rows.length!==1)throw new CustomerAccountConflictError();
      await writePlatformAudit(tx,context,{action:"customer_account.organization_provisioned",entityId:existing.id,entityVersion:String(rows[0].lockVersion),reason:input.reason,metadata:{organizationId:organization.id,loginCode:input.loginCode,active:false}});
      return mapRow(rows[0]);
    });
  }

  async transitionStatus(
    context: PlatformAuthorizationContext,
    input: TransitionCustomerAccountInput,
  ): Promise<CustomerAccount> {
    validateReason(input.reason);

    const updated = await db.$transaction(async (tx) => {
      const existing = await lockAccount(tx, input.customerAccountId);
      requireTransitionAuthorization(context, existing.status, input.toStatus);
      if (existing.lockVersion !== input.expectedLockVersion) throw new CustomerAccountConflictError();
      if (!TRANSITIONS[existing.status].includes(input.toStatus)) {
        throw new CustomerAccountTransitionError(existing.status, input.toStatus);
      }
      if (input.activateOrganization && !(existing.status === "ONBOARDING" && input.toStatus === "ACTIVE")) {
        throw new CustomerAccountValidationError("Laboratory activation is only available during customer onboarding");
      }
      let activatedOrganizationId: string | null = null;
      if (input.toStatus === "ACTIVE") {
        if (existing.organizationId === null) {
          throw new CustomerAccountValidationError("An active customer account must be bound to a tenant organization");
        }
        const organizations = await tx.$queryRaw<{ active: boolean }[]>(Prisma.sql`
          SELECT "active" FROM "Organization"
          WHERE "id" = ${existing.organizationId}::uuid FOR UPDATE
        `);
        if (organizations.length !== 1) {
          throw new CustomerAccountValidationError("The linked laboratory organization could not be found");
        }
        if (!organizations[0].active) {
          if (!input.activateOrganization) {
            throw new CustomerAccountValidationError("Activate the laboratory organization before marking its customer account active");
          }
          await activateEnrolledLaboratory(tx, existing.id, existing.organizationId);
          activatedOrganizationId = existing.organizationId;
        }
      }

      const rows = await tx.$queryRaw<CustomerAccountRow[]>(Prisma.sql`
        UPDATE "CustomerAccount"
        SET "status" = ${input.toStatus}::"CustomerAccountStatus",
            "lockVersion" = "lockVersion" + 1,
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = ${existing.id}::uuid AND "lockVersion" = ${input.expectedLockVersion}
        RETURNING
          "id", "organizationId", "accountCode", "legalName", "displayName",
          "status"::text AS "status", "commercialMetadata", "leadSource", "contractAt", "renewalAt", "onboardingAmountCents", "discountBasisPoints", "lockVersion", "createdAt", "updatedAt"
      `);
      if (rows.length !== 1) throw new CustomerAccountConflictError();

      await tx.$executeRaw(Prisma.sql`
        INSERT INTO "CustomerAccountStatusEvent" (
          "id", "customerAccountId", "fromStatus", "toStatus", "actorIdentityId",
          "actorMembershipId", "reason"
        ) VALUES (
          gen_random_uuid(), ${existing.id}::uuid, ${existing.status}::"CustomerAccountStatus",
          ${input.toStatus}::"CustomerAccountStatus", ${context.platformIdentityId}::uuid,
          ${context.platformMembershipId}::uuid, ${input.reason.trim()}
        )
      `);
      await writePlatformAudit(tx, context, {
        action: "customer_account.status_changed",
        entityId: existing.id,
        entityVersion: String(rows[0].lockVersion),
        reason: input.reason,
        metadata: {
          fromStatus: existing.status,
          toStatus: input.toStatus,
          ...(activatedOrganizationId && { activatedOrganizationId }),
        },
      });
      return rows[0];
    });

    return mapRow(updated);
  }
}

type OnboardingRow = CustomerOnboardingProgress & { id:string; accountCode:string; displayName:string; lockVersion:number; observedAt:Date };
function omitOnboardingIdentity(row:OnboardingRow): CustomerOnboardingProgress {
  return {
    customerStatus:row.customerStatus,laboratoryActive:row.laboratoryActive,contractDateRecorded:row.contractDateRecorded,
    administratorEnrollment:row.administratorEnrollment,activationAdministratorReady:row.activationAdministratorReady,
    laboratorySignInRecorded:row.laboratorySignInRecorded,activeSites:row.activeSites,activeDepartments:row.activeDepartments,
    subscription:row.subscription,fullUserCapacity:row.fullUserCapacity,limitedUserCapacity:row.limitedUserCapacity,
    siteCapacity:row.siteCapacity,billingContactsRecorded:row.billingContactsRecorded,
  };
}
function eligibleEnrolledAdministratorSql(accountId:Prisma.Sql, organizationId:Prisma.Sql) {
  return Prisma.sql`
    SELECT u."id" FROM "AdministratorEnrollment" e
    JOIN "User" u ON u."organizationId" = e."organizationId" AND u."email" = e."email"
    JOIN "Credential" c ON c."organizationId" = u."organizationId" AND c."userId" = u."id"
    JOIN "UserRole" ur ON ur."organizationId" = u."organizationId" AND ur."userId" = u."id"
    JOIN "Role" r ON r."organizationId" = ur."organizationId" AND r."id" = ur."roleId"
    WHERE e."customerAccountId" = ${accountId} AND e."organizationId" = ${organizationId}
      AND e."consumedAt" IS NOT NULL AND e."revokedAt" IS NULL
      AND u."status" = 'ACTIVE' AND c."disabledAt" IS NULL
      AND ur."scopeType" = 'ORGANIZATION' AND ur."scopeId" IS NULL
      AND r."systemRole" AND r."name" = 'System Administrator'
      AND EXISTS (
        SELECT 1 FROM "RolePermission" rp JOIN "Permission" p ON p."id" = rp."permissionId"
        WHERE rp."roleId" = r."id" AND p."key" = 'administration.manage'
      )
  `;
}
async function readOnboardingRows(context:PlatformAuthorizationContext,where:Prisma.Sql,limit:number):Promise<OnboardingRow[]> {
  requirePlatformAuthorization(context, { permission: "platform.organization.read" });
  const canReadSubscriptions = evaluatePlatformAuthorization(context, { permission: "platform.subscription.read" }).allowed;
  return db.$queryRaw<OnboardingRow[]>`
      WITH candidates AS MATERIALIZED (
        SELECT ca.* FROM "CustomerAccount" ca WHERE ${where}
        ORDER BY ca."displayName", ca."id" LIMIT ${limit}
      )
      SELECT ca."id", ca."accountCode", ca."displayName", ca."lockVersion", CURRENT_TIMESTAMP AS "observedAt", ca."status"::text AS "customerStatus", o."active" AS "laboratoryActive",
        (ca."contractAt" IS NOT NULL) AS "contractDateRecorded",
        enrollment.status AS "administratorEnrollment",
        CASE WHEN o."id" IS NOT NULL AND NOT o."active" THEN EXISTS (
          ${eligibleEnrolledAdministratorSql(Prisma.sql`ca."id"`, Prisma.sql`o."id"`)}
        ) END AS "activationAdministratorReady",
        EXISTS (
          SELECT 1 FROM "User" u WHERE u."organizationId" = o."id" AND u."lastLoginAt" IS NOT NULL
        ) AS "laboratorySignInRecorded",
        (SELECT COUNT(*)::int FROM "Site" WHERE "organizationId" = o."id" AND "active") AS "activeSites",
        (SELECT COUNT(*)::int FROM "Department" WHERE "organizationId" = o."id" AND "active") AS "activeDepartments",
        CASE WHEN ${canReadSubscriptions} THEN
          CASE WHEN current_contracts."activeCount" + current_contracts."suspendedCount" > 1 THEN 'CONFLICT'
          WHEN current_contracts."activeCount" = 1 THEN 'ACTIVE'
          WHEN current_contracts."suspendedCount" > 0 THEN 'SUSPENDED'
          WHEN EXISTS (
            SELECT 1 FROM "Subscription" s WHERE s."customerAccountId" = ca."id"
              AND (s."status" = 'PENDING' OR (s."status" = 'ACTIVE' AND s."startsAt" > CURRENT_TIMESTAMP))
              AND (s."endsAt" IS NULL OR s."endsAt" > CURRENT_TIMESTAMP)
          ) THEN 'PENDING'
          ELSE 'NONE' END
        END AS subscription,
        CASE WHEN ${canReadSubscriptions} AND current_contracts."activeCount" = 1 AND current_contracts."suspendedCount" = 0 AND o."id" IS NOT NULL THEN
          jsonb_build_object('allowance', current_contracts."fullUserAllowance", 'occupied', (
            SELECT COUNT(*)::int FROM "User" u
            WHERE u."organizationId" = o."id" AND u."status" IN ('ACTIVE','PENDING','LOCKED')
              AND COALESCE(u."commercialLicenseClass", 'FULL') = 'FULL'
          ))
        END AS "fullUserCapacity",
        CASE WHEN ${canReadSubscriptions} AND current_contracts."activeCount" = 1 AND current_contracts."suspendedCount" = 0 AND o."id" IS NOT NULL THEN
          jsonb_build_object('allowance', current_contracts."limitedUserAllowance", 'occupied', (
            SELECT COUNT(*)::int FROM "User" u WHERE u."organizationId" = o."id"
              AND u."status" IN ('ACTIVE','PENDING','LOCKED') AND COALESCE(u."commercialLicenseClass", 'FULL') = 'LIMITED'
          ))
        END AS "limitedUserCapacity",
        CASE WHEN ${canReadSubscriptions} AND current_contracts."activeCount" = 1 AND current_contracts."suspendedCount" = 0 AND o."id" IS NOT NULL THEN
          jsonb_build_object('allowance', current_contracts."siteAllowance", 'occupied', (
            SELECT COUNT(*)::int FROM "Site" WHERE "organizationId" = o."id" AND "active"
          ))
        END AS "siteCapacity",
        CASE WHEN ${canReadSubscriptions} THEN EXISTS (
          SELECT 1 FROM "ClientBillingContacts" c WHERE c."customerAccountId" = ca."id"
            AND jsonb_array_length(c."contacts") > 0
        ) END AS "billingContactsRecorded"
      FROM candidates ca
      LEFT JOIN "Organization" o ON o."id" = ca."organizationId"
      LEFT JOIN LATERAL (
        SELECT COUNT(*) FILTER (WHERE s."status" = 'ACTIVE') AS "activeCount",
          COUNT(*) FILTER (WHERE s."status" = 'SUSPENDED') AS "suspendedCount",
          MIN(COALESCE(s."contractIncludedFullUsers", pv."includedFullUsers"))
            FILTER (WHERE s."status" = 'ACTIVE') AS "fullUserAllowance",
          MIN(s."contractIncludedLimitedUsers") FILTER (WHERE s."status" = 'ACTIVE') AS "limitedUserAllowance",
          MIN(s."contractIncludedSites") FILTER (WHERE s."status" = 'ACTIVE') AS "siteAllowance"
        FROM "Subscription" s JOIN "PlanVersion" pv ON pv."id" = s."planVersionId"
        WHERE ${canReadSubscriptions} AND s."customerAccountId" = ca."id"
          AND s."status" IN ('ACTIVE','SUSPENDED') AND s."startsAt" <= CURRENT_TIMESTAMP
          AND (s."endsAt" IS NULL OR s."endsAt" > CURRENT_TIMESTAMP)
      ) current_contracts ON true
      LEFT JOIN LATERAL (
        SELECT CASE WHEN e."consumedAt" IS NOT NULL THEN 'COMPLETED'
          WHEN e."revokedAt" IS NOT NULL THEN 'REVOKED'
          WHEN e."expiresAt" <= CURRENT_TIMESTAMP THEN 'EXPIRED'
          ELSE 'PENDING' END AS status
        FROM "AdministratorEnrollment" e
        WHERE e."customerAccountId" = ca."id" AND e."organizationId" = o."id"
        ORDER BY e."issuedAt" DESC, e."id" DESC
        LIMIT 1
      ) enrollment ON TRUE
      ORDER BY ca."displayName", ca."id"
    `;
}

async function activateEnrolledLaboratory(
  tx: Prisma.TransactionClient,
  customerAccountId: string,
  organizationId: string,
): Promise<void> {
  const [administrator] = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    ${eligibleEnrolledAdministratorSql(Prisma.sql`${customerAccountId}::uuid`,Prisma.sql`${organizationId}::uuid`)}
    LIMIT 1 FOR UPDATE OF u, c, ur
  `);
  if (!administrator) {
    throw new CustomerAccountValidationError("Complete first administrator enrollment before activating the laboratory");
  }
  const active = await tx.$queryRaw<Array<{ fullUsers: number | null }>>`
    SELECT COALESCE(s."contractIncludedFullUsers", pv."includedFullUsers") AS "fullUsers"
    FROM "Subscription" s JOIN "PlanVersion" pv ON pv."id" = s."planVersionId"
    WHERE s."customerAccountId" = ${customerAccountId}::uuid AND s."status" = 'ACTIVE'
      AND s."startsAt" <= CURRENT_TIMESTAMP AND (s."endsAt" IS NULL OR s."endsAt" > CURRENT_TIMESTAMP)
    ORDER BY s."id"
    FOR SHARE OF s
  `;
  if (active.length > 1) {
    throw new CustomerAccountValidationError("Resolve the overlapping active subscriptions before activating the laboratory");
  }
  const allowance = active[0]?.fullUsers;
  if (allowance != null && await countOccupiedSeats(tx, customerAccountId, "FULL") > allowance) {
    throw new CustomerAccountValidationError("The active subscription needs an allowance that covers the laboratory's full users before activation");
  }
  await tx.organization.update({ where: { id: organizationId }, data: { active: true } });
}

function requireTransitionAuthorization(
  context: PlatformAuthorizationContext,
  fromStatus: CustomerAccountStatus,
  toStatus: CustomerAccountStatus,
): void {
  const sensitive = toStatus === "SUSPENDED" || toStatus === "TERMINATED" || fromStatus === "SUSPENDED";
  requirePlatformAuthorization(context, {
    permission: sensitive ? "platform.organization.suspend" : "platform.organization.manage",
  });
}

async function lockAccount(
  tx: Prisma.TransactionClient,
  customerAccountId: string,
): Promise<CustomerAccountRow> {
  const rows = await tx.$queryRaw<CustomerAccountRow[]>(Prisma.sql`
    SELECT
      "id", "organizationId", "accountCode", "legalName", "displayName",
      "status"::text AS "status", "commercialMetadata", "leadSource", "contractAt", "renewalAt", "onboardingAmountCents", "discountBasisPoints", "lockVersion", "createdAt", "updatedAt"
    FROM "CustomerAccount"
    WHERE "id" = ${customerAccountId}::uuid
    FOR UPDATE
  `);
  if (rows.length !== 1) throw new CustomerAccountNotFoundError();
  return rows[0];
}

async function ensureOrganizationAvailable(
  tx: Prisma.TransactionClient,
  organizationId: string,
  currentCustomerAccountId: string | null,
): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ organizationExists: boolean; assignedCustomerAccountId: string | null }>>(Prisma.sql`
    SELECT
      TRUE AS "organizationExists",
      ca."id" AS "assignedCustomerAccountId"
    FROM "Organization" o
    LEFT JOIN "CustomerAccount" ca ON ca."organizationId" = o."id"
    WHERE o."id" = ${organizationId}::uuid AND o."active" = TRUE
    LIMIT 1
  `);
  if (rows.length !== 1) throw new CustomerAccountValidationError("Tenant organization does not exist or is inactive");
  const assigned = rows[0].assignedCustomerAccountId;
  if (assigned !== null && assigned !== currentCustomerAccountId) {
    throw new CustomerAccountConflictError("Tenant organization is already bound to another customer account");
  }
}

async function ensureAccountCodeAvailable(
  tx: Prisma.TransactionClient,
  accountCode: string,
  currentCustomerAccountId: string | null,
): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT "id"
    FROM "CustomerAccount"
    WHERE "accountCode" = ${accountCode}
    LIMIT 1
  `);
  if (rows.length === 1 && rows[0].id !== currentCustomerAccountId) {
    throw new CustomerAccountConflictError("Customer account code is already in use");
  }
}

async function writePlatformAudit(
  tx: Prisma.TransactionClient,
  context: PlatformAuthorizationContext,
  event: {
    action: string;
    entityId: string;
    entityVersion: string;
    reason: string;
    metadata: Record<string, unknown>;
  },
): Promise<void> {
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO "PlatformAuditEvent" (
      "id", "actorIdentityId", "actorMembershipId", "action", "entityType",
      "entityId", "entityVersion", "reason", "metadata"
    ) VALUES (
      gen_random_uuid(), ${context.platformIdentityId}::uuid, ${context.platformMembershipId}::uuid,
      ${event.action}, 'CustomerAccount', ${event.entityId}::uuid, ${event.entityVersion},
      ${event.reason.trim()}, ${JSON.stringify(event.metadata)}::jsonb
    )
  `);
}

function mapRow(row: CustomerAccountRow): CustomerAccount {
  return {
    ...row,
    commercialMetadata: asMetadata(row.commercialMetadata),
  };
}

function asMetadata(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}

function validateReason(reason: string): void {
  if (!reason.trim() || reason.length > 1000) {
    throw new CustomerAccountValidationError("A reason between 1 and 1000 characters is required");
  }
}

function validateText(value: string, label: string, max: number): void {
  if (!value.trim() || value.length > max) {
    throw new CustomerAccountValidationError(`${label} is required and must be ${max} characters or fewer`);
  }
}

export class CustomerAccountNotFoundError extends Error {
  constructor() {
    super("Customer account not found");
    this.name = "CustomerAccountNotFoundError";
  }
}

export class CustomerAccountConflictError extends Error {
  constructor(message = "Customer account changed since it was loaded") {
    super(message);
    this.name = "CustomerAccountConflictError";
  }
}

export class CustomerAccountValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CustomerAccountValidationError";
  }
}

export class CustomerAccountTransitionError extends Error {
  constructor(fromStatus: CustomerAccountStatus, toStatus: CustomerAccountStatus) {
    super(`Customer account cannot transition from ${fromStatus} to ${toStatus}`);
    this.name = "CustomerAccountTransitionError";
  }
}
function validateCommercialProfile(input: {
  leadSource?: string | null;
  contractAt?: Date | null;
  renewalAt?: Date | null;
  onboardingAmountCents?: number | null;
  discountBasisPoints?: number | null;
}): void {
  if (input.leadSource != null && input.leadSource.trim().length > 300) {
    throw new CustomerAccountValidationError("Lead/source must be 300 characters or fewer");
  }
  if (input.contractAt && Number.isNaN(input.contractAt.getTime())) {
    throw new CustomerAccountValidationError("Contract date is invalid");
  }
  if (input.renewalAt && Number.isNaN(input.renewalAt.getTime())) {
    throw new CustomerAccountValidationError("Renewal date is invalid");
  }
  if (input.contractAt && input.renewalAt && input.renewalAt <= input.contractAt) {
    throw new CustomerAccountValidationError("Renewal date must be after contract date");
  }
  if (input.onboardingAmountCents != null && (!Number.isInteger(input.onboardingAmountCents) || input.onboardingAmountCents < 0)) {
    throw new CustomerAccountValidationError("Onboarding amount must be a non-negative integer");
  }
  if (input.discountBasisPoints != null && (!Number.isInteger(input.discountBasisPoints) || input.discountBasisPoints < 0 || input.discountBasisPoints > 10000)) {
    throw new CustomerAccountValidationError("Discount basis points must be between 0 and 10000");
  }
}
