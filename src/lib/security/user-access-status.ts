import type { Prisma } from "@prisma/client";
import { requireLicenseCapacity } from "@/lib/billing/license-capacity";
import { SubscriptionConflictError } from "@/lib/platform/subscriptions";

export class UserAccessConflict extends Error {}

export async function lockOrganizationForAccessChange(
  tx: Prisma.TransactionClient,
  actor: { organizationId: string; userId: string },
) {
  const { organizationId } = actor;
  // Serialize with other seat and access changes while allowing sign-in records to reference the organization.
  await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id"=${organizationId}::uuid FOR NO KEY UPDATE`;
  const grants = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT u."id" FROM "User" u JOIN "Organization" o ON o."id"=u."organizationId"
    JOIN "UserRole" ur ON ur."organizationId"=u."organizationId" AND ur."userId"=u."id"
    JOIN "RolePermission" rp ON rp."roleId"=ur."roleId"
    JOIN "Permission" p ON p."id"=rp."permissionId"
    WHERE u."id"=${actor.userId}::uuid AND u."organizationId"=${organizationId}::uuid
      AND u."status"='ACTIVE' AND o."active"=true
      AND ur."scopeType"='ORGANIZATION' AND ur."scopeId" IS NULL AND p."key"='administration.manage'
    LIMIT 1
  `;
  if (!grants.length) throw new Error("Access denied");
}

export async function changeUserAccessStatus(
  tx: Prisma.TransactionClient,
  actor: { organizationId: string; userId: string },
  input: { userId: string; status: "ACTIVE" | "INACTIVE"; reason: string },
) {
  const { organizationId } = actor;
  const subject = { organizationId, userId: input.userId };
  if (actor.userId === input.userId) throw new UserAccessConflict("Ask another administrator to change your account access.");

  await lockOrganizationForAccessChange(tx, actor);

  const [user] = await tx.$queryRaw<Array<{
    status: string;
    licenseClass: "FULL" | "LIMITED" | "NON_BILLABLE" | null;
    platformUser: boolean;
  }>>`
    SELECT u."status"::text AS "status", u."commercialLicenseClass" AS "licenseClass",
      EXISTS (SELECT 1 FROM "PlatformIdentity" pi WHERE pi."sourceUserId"=u."id") AS "platformUser"
    FROM "User" u WHERE u."id"=${subject.userId}::uuid AND u."organizationId"=${organizationId}::uuid
    FOR UPDATE OF u
  `;
  if (!user || user.platformUser) throw new Error("Access denied");
  const priorStatus = input.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
  if (user.status !== priorStatus) throw new UserAccessConflict("Account status has changed. Refresh Users & Access and try again.");

  if (input.status === "ACTIVE") {
    const accounts = await tx.$queryRaw<Array<{ id: string; status: string }>>`
      SELECT "id","status"::text AS "status" FROM "CustomerAccount"
      WHERE "organizationId"=${organizationId}::uuid FOR UPDATE
    `;
    if (accounts.length > 1 || (accounts.length === 1 && accounts[0].status !== "ACTIVE")) {
      throw new UserAccessConflict("The customer account must be active before restoring access.");
    }
    if (accounts.length) {
      try {
        await requireLicenseCapacity(tx, accounts[0].id, "NON_BILLABLE", user.licenseClass);
      } catch (error) {
        if (!(error instanceof SubscriptionConflictError)) throw error;
        const seat = user.licenseClass === "LIMITED" ? "limited-user" : "full-user";
        throw new UserAccessConflict(`Reactivation requires an available ${seat} seat on the active subscription.`);
      }
    }
  }

  await tx.user.update({
    where: { organizationId_id: { organizationId, id: subject.userId } },
    data: { status: input.status },
  });
  let sessionsRevoked = 0;
  if (input.status === "INACTIVE") {
    const now = new Date();
    const result = await tx.session.updateMany({
      where: { ...subject, revokedAt: null },
      data: { revokedAt: now, revokedByUserId: actor.userId, revocationReason: "USER_DEACTIVATED" },
    });
    sessionsRevoked = result.count;
    await tx.pendingMfaChallenge.updateMany({ where: { ...subject, consumedAt: null }, data: { consumedAt: now } });
    await tx.passwordResetToken.updateMany({ where: { ...subject, consumedAt: null }, data: { consumedAt: now } });
  }
  return { priorStatus, status: input.status, reason: input.reason, sessionsRevoked };
}
