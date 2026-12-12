import type { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "../db";
import { resolveCustomerEntitlement } from "../platform/subscriptions";
import { filterLicensedPermissions, moduleForPermission } from "./module-entitlements";
import { hashOpaqueToken } from "./crypto";
import { nextIdleExpiration, validateSession } from "./session";
import type { AuthorizationContext, ScopeType } from "./authorization";

const IDLE_TIMEOUT_MS = 30 * 60 * 1000;

export async function authenticateRequest(request: NextRequest, expectedScope: "LABORATORY" | "PLATFORM" = "LABORATORY"): Promise<AuthorizationContext> {
  return authenticateSession(request.cookies.get("qms_session")?.value, expectedScope);
}

export async function authenticateSession(
  token: string | undefined,
  expectedScope: "LABORATORY" | "PLATFORM",
): Promise<AuthorizationContext> {
  if (!token) throw new AuthenticationRequiredError();

  const record = await db.session.findUnique({
    where: { tokenHash: hashOpaqueToken(token) },
    include: {
      authenticationEvent: { select: { method: true } },
      user: {
        include: {
          roles: {
            include: {
              role: {
                include: {
                  permissions: { include: { permission: true } },
                },
              },
            },
          },
        },
      },
    },
  });
  if (!record || record.scope !== expectedScope) throw new AuthenticationRequiredError();

  const now = new Date();
  const validation = validateSession(token, record, now);
  if (!validation.valid || record.user.status !== "ACTIVE") {
    throw new AuthenticationRequiredError();
  }

  if (expectedScope === "PLATFORM") {
    if (record.user.mfaEnabled && record.authenticationEvent.method !== "MFA") {
      throw new AuthenticationRequiredError();
    }
    const refreshed = await db.session.updateMany({
      where: { id: record.id, organizationId: record.organizationId, revokedAt: null },
      data: { lastSeenAt: now, idleExpiresAt: nextIdleExpiration(now, record.absoluteExpiresAt, IDLE_TIMEOUT_MS) },
    });
    if (refreshed.count !== 1) throw new AuthenticationRequiredError();
    return { userId: record.userId, organizationId: record.organizationId, userState: "ACTIVE", grants: [] };
  }

  const scopedAssignments = await db.$queryRaw<Array<{ roleId: string; scopeType: ScopeType; scopeId: string | null }>>(Prisma.sql`
    SELECT "roleId", "scopeType", "scopeId"
    FROM "UserRole"
    WHERE "organizationId"=${record.organizationId}::uuid AND "userId"=${record.userId}::uuid
  `);
  const scopeByRole = new Map(scopedAssignments.map((row) => [row.roleId, row]));

  const grants = record.user.roles.flatMap(({ roleId, role }) => {
    const scope = scopeByRole.get(roleId) ?? { scopeType: "ORGANIZATION" as const, scopeId: null };
    return role.permissions.map(({ permission }) => ({
      permission: permission.key,
      scopeType: scope.scopeType,
      scopeId: scope.scopeId,
    }));
  });
  let licensedGrants = grants;
  let competencyEntitled = true;
  if (grants.some(grant => moduleForPermission(grant.permission))) {
    const linked = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT "id" FROM "CustomerAccount"
      WHERE "organizationId" = ${record.organizationId}::uuid LIMIT 1
    `);
    if (linked.length > 0 && grants.some(grant => grant.permission.startsWith("training."))) {
      competencyEntitled = (await resolveCustomerEntitlement(record.organizationId, "competency", now)).entitled;
    }
    licensedGrants = await filterLicensedPermissions(
      grants, grant => grant.permission, linked.length > 0,
      async module => (await resolveCustomerEntitlement(record.organizationId, module, now)).entitled,
    );
  }

  const refreshed = await db.session.updateMany({
    where: { id: record.id, organizationId: record.organizationId, revokedAt: null },
    data: {
      lastSeenAt: now,
      idleExpiresAt: nextIdleExpiration(now, record.absoluteExpiresAt, IDLE_TIMEOUT_MS),
    },
  });

  if (refreshed.count !== 1) throw new AuthenticationRequiredError();
  return {
    userId: record.userId,
    organizationId: record.organizationId,
    userState: "ACTIVE",
    grants: licensedGrants,
    competencyEntitled,
  };
}

export class AuthenticationRequiredError extends Error {
  constructor() {
    super("Authentication required");
    this.name = "AuthenticationRequiredError";
  }
}
