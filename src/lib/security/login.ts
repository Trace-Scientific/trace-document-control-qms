import { Prisma } from "@prisma/client";
import { classifyLoginContext } from "./login-context";
import { db } from "../db";
import { startMfaChallenge } from "./mfa-challenge-issuance";
import { generateOpaqueToken, hashOpaqueToken, verifyPassword } from "./crypto";

const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 5;
const IDLE_MS = 30 * 60 * 1000;
const ABSOLUTE_MS = 12 * 60 * 60 * 1000;

export class LoginRejectedError extends Error {
  constructor(public readonly throttled = false) {
    super("Sign-in failed");
    this.name = "LoginRejectedError";
  }
}

export async function login(input: {
  organizationCode: string;
  email: string;
  password: string;
  ipAddressHash?: string;
  userAgentHash?: string;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  let context: ReturnType<typeof classifyLoginContext>;
  try { context = classifyLoginContext(input.organizationCode); } catch { throw new LoginRejectedError(); }
  const email = input.email.trim().toLowerCase();
  const platformActors = context.scope === "PLATFORM" ? await db.$queryRaw<Array<{ userId: string; organizationId: string }>>(Prisma.sql`
    SELECT u.id AS "userId", u."organizationId"
    FROM "PlatformIdentity" pi
    JOIN "PlatformMembership" pm ON pm."identityId" = pi.id
    JOIN "User" u ON u.id = pi."sourceUserId"
    WHERE u.email = ${email} AND pi.status = 'ACTIVE' AND pm.status = 'ACTIVE'
    LIMIT 2
  `) : [];
  if (context.scope === "PLATFORM" && platformActors.length !== 1) throw new LoginRejectedError();
  const organization = await db.organization.findUnique({
    where: context.scope === "PLATFORM" ? { id: platformActors[0].organizationId } : { loginCode: context.loginCode },
  });
  if (!organization?.active) throw new LoginRejectedError();

  const user = await db.user.findUnique({
    where: {
      organizationId_email: {
        organizationId: organization.id,
        email: input.email.trim().toLowerCase(),
      },
    },
    include: { credential: true },
  });

  if (context.scope === "PLATFORM" && user?.id !== platformActors[0].userId) throw new LoginRejectedError();

  const commonEvent = {
    organizationId: organization.id,
    userId: user?.id,
    method: "PASSWORD" as const,
    ipAddressHash: input.ipAddressHash,
    userAgentHash: input.userAgentHash,
  };
  const recentFailures = user
    ? await db.authenticationEvent.count({
        where: {
          organizationId: organization.id,
          userId: user.id,
          eventType: "LOGIN_FAILURE",
          occurredAt: { gte: new Date(now.getTime() - FAILURE_WINDOW_MS) },
        },
      })
    : 0;

  if (recentFailures >= MAX_FAILURES) {
    await db.authenticationEvent.create({
      data: { ...commonEvent, eventType: "LOGIN_FAILURE", outcome: "FAILURE", occurredAt: now, metadata: { reason: "throttled" } },
    });
    throw new LoginRejectedError(true);
  }

  if (!user || user.status !== "ACTIVE" || !user.credential || user.credential.disabledAt || !verifyPassword(input.password, user.credential.passwordHash)) {
    await db.authenticationEvent.create({
      data: { ...commonEvent, eventType: "LOGIN_FAILURE", outcome: "FAILURE", occurredAt: now, metadata: { reason: "invalid_credentials" } },
    });
    throw new LoginRejectedError();
  }

  // Lock the account before issuing a session or challenge, so deactivation
  // can either prevent issuance or revoke the new record in the same transaction.
  async function lockActiveUser(transaction: Prisma.TransactionClient, organizationId: string, userId: string) {
    const rows = await transaction.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "User" WHERE "organizationId"=${organizationId}::uuid
      AND "id"=${userId}::uuid AND "status"='ACTIVE' FOR UPDATE
    `;
    if (!rows.length) throw new LoginRejectedError();
  }

  // An MFA account receives only a short-lived challenge, never a session.
  // Enrollment is required before a challenge can be issued.
  if (user.mfaEnabled) {
    const factor = await db.mfaTotpFactor.findUnique({
      where: { organizationId_userId: { organizationId: organization.id, userId: user.id } },
    });
    if (!factor?.verifiedAt || factor.disabledAt) {
      await db.authenticationEvent.create({
        data: { ...commonEvent, eventType: "LOGIN_FAILURE", outcome: "FAILURE", occurredAt: now, metadata: { reason: "mfa_unavailable" } },
      });
      throw new LoginRejectedError();
    }
    const challenge = await db.$transaction(async (transaction) => {
      await lockActiveUser(transaction, organization.id, user.id);
      return startMfaChallenge({ transaction, organizationId: organization.id, userId: user.id, now, scope: context.scope });
    });
    return { mfaRequired: true as const, token: undefined, absoluteExpiresAt: undefined, ...challenge, user: { id: user.id, firstName: user.firstName, lastName: user.lastName } };
  }

  const token = generateOpaqueToken();
  const absoluteExpiresAt = new Date(now.getTime() + ABSOLUTE_MS);
  await db.$transaction(async (transaction) => {
    await lockActiveUser(transaction, organization.id, user.id);
    const event = await transaction.authenticationEvent.create({
      data: { ...commonEvent, userId: user.id, eventType: "LOGIN", outcome: "SUCCESS", occurredAt: now, validUntil: absoluteExpiresAt },
    });
    await transaction.session.create({
      data: {
        organizationId: organization.id,
        userId: user.id,
        authenticationEventId: event.id,
        tokenHash: hashOpaqueToken(token),
        createdAt: now,
        lastSeenAt: now,
        idleExpiresAt: new Date(now.getTime() + IDLE_MS),
        absoluteExpiresAt,
        scope: context.scope,
      },
    });
    await transaction.user.update({ where: { id: user.id }, data: { lastLoginAt: now } });
  });

  return { mfaRequired: false as const, token, absoluteExpiresAt, user: { id: user.id, firstName: user.firstName, lastName: user.lastName } };
}

