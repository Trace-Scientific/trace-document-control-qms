import { PrismaClient, Prisma } from "@prisma/client";

const email = process.env.PLATFORM_RECOVERY_EMAIL?.trim().toLowerCase();
const userId = process.env.PLATFORM_RECOVERY_USER_ID;
const reason = process.env.PLATFORM_RECOVERY_EVIDENCE?.trim();
if (!email || !userId || !/^[0-9a-f-]{36}$/i.test(userId) || !reason || reason.length < 20 || reason.length > 500 ||
    process.env.PLATFORM_RECOVERY_CONFIRM !== "VERIFIED_OWNER_AND_EMAIL") {
  throw new Error("Explicit owner identity, independent verification evidence and confirmation required");
}
const db = new PrismaClient();
try {
  await db.$transaction(async tx => {
    const actors = await tx.$queryRaw`
      SELECT u.id, u."organizationId" FROM "PlatformIdentity" pi
      JOIN "PlatformMembership" pm ON pm."identityId" = pi.id
      JOIN "User" u ON u.id = pi."sourceUserId"
      WHERE u.id = ${userId}::uuid AND u.email = ${email}
      AND pi.status = 'ACTIVE' AND pm.status = 'ACTIVE' LIMIT 2
    `;
    if (actors.length !== 1) throw new Error("Unique active platform identity required");
    const actor = actors[0];
    const user = await tx.user.findUnique({
      where: { organizationId_id: { organizationId: actor.organizationId, id: actor.id } },
      include: { credential: true, organization: true },
    });
    if (!user || user.status !== "ACTIVE" || !user.organization.active || !user.credential || user.credential.disabledAt)
      throw new Error("Active linked credential required");
    const now = new Date();
    await tx.user.update({ where: { organizationId_id: { organizationId: actor.organizationId, id: actor.id } },
      data: { recoveryVerifiedEmail: email, recoveryEmailVerifiedAt: now } });
    await tx.passwordResetToken.updateMany({ where: { organizationId: actor.organizationId, userId: actor.id, consumedAt: null }, data: { consumedAt: now } });
    await tx.auditEvent.create({ data: { organizationId: actor.organizationId, actorUserId: actor.id,
      action: "PLATFORM_RECOVERY_ENROLLED", entityType: "User", entityId: actor.id, reason,
      metadata: { method: "controlled_operator_enrollment" } } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  console.log("Platform recovery enrollment recorded.");
} finally { await db.$disconnect(); }
