import { Prisma } from "@prisma/client";
import { db } from "../db";
import { classifyLoginContext } from "./login-context";
import { issuePasswordResetToken } from "./password-reset-token";

// Internal only: caller must enforce IP/global rate limits, verify delivery
// address eligibility, and never return the token to the requesting browser.
export async function issueAccountRecovery(input: {
  organizationCode: string; email: string; now?: Date;
}): Promise<{ token: string; email: string; expiresAt: Date } | null> {
  const now = input.now ?? new Date();
  const email = input.email.trim().toLowerCase();
  if (!Number.isFinite(now.getTime()) || email.length > 254) return null;
  let context: ReturnType<typeof classifyLoginContext>;
  try { context = classifyLoginContext(input.organizationCode); } catch { return null; }
  try {
    return await db.$transaction(async (tx) => {
      const actors = context.scope === "PLATFORM" ? await tx.$queryRaw<Array<{ userId: string; organizationId: string }>>(Prisma.sql`
        SELECT u.id AS "userId", u."organizationId"
        FROM "PlatformIdentity" pi
        JOIN "PlatformMembership" pm ON pm."identityId" = pi.id
        JOIN "User" u ON u.id = pi."sourceUserId"
        WHERE u.email = ${email} AND pi.status = 'ACTIVE' AND pm.status = 'ACTIVE'
        LIMIT 2
      `) : [];
      if (context.scope === "PLATFORM" && actors.length !== 1) return null;
      const org = await tx.organization.findUnique({
        where: context.scope === "PLATFORM" ? { id: actors[0].organizationId } : { loginCode: context.loginCode },
      });
      if (!org?.active) return null;
      const user = await tx.user.findUnique({
        where: { organizationId_email: { organizationId: org.id, email } },
        include: { credential: true },
      });
      if (!user || user.status !== "ACTIVE" || !user.credential || user.credential.disabledAt ||
          !user.recoveryEmailVerifiedAt || user.recoveryVerifiedEmail !== user.email ||
          (context.scope === "PLATFORM" && user.id !== actors[0].userId)) return null;
      if (context.scope === "LABORATORY") {
        const linked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT id FROM "PlatformIdentity" WHERE "sourceUserId" = ${user.id}::uuid LIMIT 1
        `);
        if (linked.length) return null;
      }
      const subject = { organizationId: org.id, userId: user.id };
      const recent = await tx.passwordResetToken.count({
        where: { ...subject, issuedAt: { gte: new Date(now.getTime() - 30 * 60 * 1000) } },
      });
      if (recent >= 3) return null;
      const reset = issuePasswordResetToken(now);
      await tx.passwordResetToken.create({
        data: { ...subject, scope: context.scope, tokenHash: reset.tokenHash, credentialVersion: user.credential.version,
          issuedAt: now, expiresAt: reset.expiresAt },
      });
      return { token: reset.token, email: user.email, expiresAt: reset.expiresAt };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") return null;
    throw error;
  }
}
