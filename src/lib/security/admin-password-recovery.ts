import { Prisma } from "@prisma/client";
import { db } from "../db";
import { requireAuthorization, type AuthorizationContext } from "./authorization";
import { issuePasswordResetToken } from "./password-reset-token";

export async function issueAdministratorRecovery(context: AuthorizationContext, input: {
  userId: string; expectedEmail: string; reason: string;
}) {
  requireAuthorization(context, { organizationId: context.organizationId, permission: "security.password.reset" });
  const reason = input.reason.trim();
  if (reason.length < 10 || reason.length > 500 || context.userId === input.userId) throw new Error("Access denied");
  return db.$transaction(async tx => {
    const subject = { organizationId: context.organizationId, userId: input.userId };
    const linked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM "PlatformIdentity" WHERE "sourceUserId" = ${input.userId}::uuid LIMIT 1
    `);
    if (linked.length) throw new Error("Access denied");
    const user = await tx.user.findUnique({
      where: { organizationId_id: { organizationId: subject.organizationId, id: subject.userId } },
      include: { credential: true, organization: true },
    });
    if (!user || !user.organization.active || user.status !== "ACTIVE" ||
        user.email !== input.expectedEmail || user.recoveryVerifiedEmail !== user.email ||
        !user.recoveryEmailVerifiedAt || !user.credential || user.credential.disabledAt) throw new Error("Access denied");
    const now = new Date();
    const recent = await tx.passwordResetToken.count({ where: { ...subject, issuedAt: { gte: new Date(now.getTime() - 1800000) } } });
    if (recent >= 3) throw new Error("Recovery limit reached");
    const reset = issuePasswordResetToken(now);
    await tx.passwordResetToken.create({ data: {
      ...subject, scope: "LABORATORY", tokenHash: reset.tokenHash,
      credentialVersion: user.credential.version, issuedAt: now, expiresAt: reset.expiresAt,
    } });
    await tx.auditEvent.create({ data: {
      organizationId: subject.organizationId, actorUserId: context.userId,
      action: "ADMIN_PASSWORD_RECOVERY_REQUESTED", entityType: "User", entityId: subject.userId, reason,
    } });
    // Trusted server caller only. Never serialize this result to a browser.
    return { email: user.email, token: reset.token, expiresAt: reset.expiresAt };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
