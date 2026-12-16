import { Prisma } from "@prisma/client";
import { db } from "../db";
import { hashPassword } from "./crypto";
import { passwordResetTokenHash } from "./password-reset-token";

class ResetRejected extends Error {}

// Internal service only. Public endpoints must add abuse controls and generic responses.
export async function completePasswordReset(input: { token: string; password: string; now?: Date }): Promise<boolean> {
  const now = input.now ?? new Date();
  const tokenHash = passwordResetTokenHash(input.token);
  if (!tokenHash || !Number.isFinite(now.getTime()) || input.password.length < 12 || input.password.length > 1024) return false;
  try {
    return await db.$transaction(async (tx) => {
      const reset = await tx.passwordResetToken.findUnique({
        where: { tokenHash },
        include: { user: { include: { credential: true } }, organization: true },
      });
      if (!reset || reset.consumedAt || reset.expiresAt <= now ||
          !reset.organization.active || reset.user.status !== "ACTIVE" ||
          !reset.user.recoveryEmailVerifiedAt || reset.user.recoveryVerifiedEmail !== reset.user.email ||
          !reset.user.credential || reset.user.credential.disabledAt ||
          reset.user.credential.version !== reset.credentialVersion) return false;
      const linked = await tx.$queryRaw<Array<{ id: string; active: boolean }>>(Prisma.sql`
        SELECT pi.id, (pi.status = 'ACTIVE' AND EXISTS (
          SELECT 1 FROM "PlatformMembership" pm WHERE pm."identityId" = pi.id AND pm.status = 'ACTIVE'
        )) AS active FROM "PlatformIdentity" pi WHERE pi."sourceUserId" = ${reset.userId}::uuid LIMIT 2
      `);
      if (reset.scope === "PLATFORM" ? linked.length !== 1 || !linked[0].active : linked.length !== 0) return false;
      const subject = { organizationId: reset.organizationId, userId: reset.userId };
      const claimed = await tx.passwordResetToken.updateMany({
        where: { id: reset.id, ...subject, consumedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now },
      });
      if (claimed.count !== 1) throw new ResetRejected();
      const updated = await tx.credential.updateMany({
        where: { ...subject, version: reset.credentialVersion, disabledAt: null },
        data: { passwordHash: hashPassword(input.password), algorithm: "scrypt", version: { increment: 1 }, changedAt: now },
      });
      if (updated.count !== 1) throw new ResetRejected();
      await tx.passwordResetToken.updateMany({ where: { ...subject, consumedAt: null }, data: { consumedAt: now } });
      await tx.pendingMfaChallenge.updateMany({ where: { ...subject, consumedAt: null }, data: { consumedAt: now } });
      await tx.session.updateMany({
        where: { ...subject, revokedAt: null },
        data: { revokedAt: now, revocationReason: "PASSWORD_RESET" },
      });
      await tx.authenticationEvent.create({
        data: { ...subject, eventType: "SESSION_REVOKED", outcome: "SUCCESS", method: "RECOVERY", occurredAt: now, metadata: { reason: "password_reset" } },
      });
      return true;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof ResetRejected || (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034")) return false;
    throw error;
  }
}
