import { Prisma } from "@prisma/client";
import { db } from "../db";
import { requireAuthorization, type AuthorizationContext } from "./authorization";

export async function administerRecoveryEmail(context: AuthorizationContext, input: {
  userId: string;
  action: "verify" | "revoke";
  expectedEmail: string;
  reason: string;
}) {
  requireAuthorization(context, {
    organizationId: context.organizationId,
    permission: input.action === "verify" ? "security.recovery.verify" : "security.recovery.revoke",
  });
  const reason = input.reason.trim();
  if (reason.length < 10 || reason.length > 500 || context.userId === input.userId) throw new Error("Access denied");
  return db.$transaction(async tx => {
    const subject = { organizationId: context.organizationId, userId: input.userId };
    // A linked platform identity must be managed through a separate platform process.
    const linked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM "PlatformIdentity" WHERE "sourceUserId" = ${input.userId}::uuid LIMIT 1
    `);
    if (linked.length) throw new Error("Access denied");
    const user = await tx.user.findUnique({
      where: { organizationId_id: { organizationId: subject.organizationId, id: subject.userId } },
    });
    if (!user || user.status !== "ACTIVE" || user.email !== input.expectedEmail) throw new Error("Access denied");
    const now = new Date();
    await tx.user.update({
      where: { organizationId_id: { organizationId: subject.organizationId, id: subject.userId } },
      data: { recoveryVerifiedEmail: input.action === "verify" ? user.email : null,
        recoveryEmailVerifiedAt: input.action === "verify" ? now : null },
    });
    await tx.passwordResetToken.updateMany({ where: { ...subject, consumedAt: null }, data: { consumedAt: now } });
    await tx.auditEvent.create({ data: {
      organizationId: subject.organizationId, actorUserId: context.userId,
      action: input.action === "verify" ? "RECOVERY_EMAIL_VERIFIED" : "RECOVERY_EMAIL_REVOKED",
      entityType: "User", entityId: subject.userId, reason,
    } });
    return { verified: input.action === "verify" };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
