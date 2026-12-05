import { beforeEach, describe, expect, it, vi } from "vitest";
import { issuePasswordResetToken } from "./password-reset-token";

const { tx, transaction } = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(),
    passwordResetToken: { findUnique: vi.fn(), updateMany: vi.fn() },
    credential: { updateMany: vi.fn() },
    pendingMfaChallenge: { updateMany: vi.fn() },
    session: { updateMany: vi.fn() },
    authenticationEvent: { create: vi.fn() },
  };
  return { tx, transaction: vi.fn() };
});
vi.mock("../db", () => ({ db: { $transaction: transaction } }));
import { completePasswordReset } from "./password-reset-service";

const now = new Date("2026-12-05T00:00:00Z");
const { token } = issuePasswordResetToken(now);
const input = { token, password: "synthetic-new-password", now };
const subject = { organizationId: "synthetic-org", userId: "synthetic-user" };
const record = {
  ...subject, scope: "LABORATORY", id: "synthetic-reset", consumedAt: null,
  expiresAt: new Date(now.getTime() + 60000), credentialVersion: 1,
  organization: { active: true },
  user: { email: "demo@example.invalid", recoveryVerifiedEmail: "demo@example.invalid", recoveryEmailVerifiedAt: now, status: "ACTIVE", credential: { version: 1, disabledAt: null } },
};

beforeEach(() => {
  vi.resetAllMocks();
  transaction.mockImplementation(async (fn) => fn(tx));
  tx.$queryRaw.mockResolvedValue([]);
  tx.passwordResetToken.findUnique.mockResolvedValue(record);
  tx.passwordResetToken.updateMany.mockResolvedValue({ count: 1 });
  tx.credential.updateMany.mockResolvedValue({ count: 1 });
});

describe("password reset service", () => {
  it.each([
    null,
    { ...record, user: { ...record.user, recoveryEmailVerifiedAt: null } },
    { ...record, user: { ...record.user, email: "changed@example.invalid" } },
    { ...record, consumedAt: now },
    { ...record, expiresAt: now },
    { ...record, organization: { active: false } },
    { ...record, user: { ...record.user, credential: { version: 2, disabledAt: null } } },
  ])("rejects ineligible token without modifying credentials", async (value) => {
    tx.passwordResetToken.findUnique.mockResolvedValue(value);
    expect(await completePasswordReset(input)).toBe(false);
    expect(tx.credential.updateMany).not.toHaveBeenCalled();
  });
  it("rejects laboratory token after platform linkage", async () => {
    tx.$queryRaw.mockResolvedValue([{ id: "platform", active: true }]);
    expect(await completePasswordReset(input)).toBe(false);
    expect(tx.credential.updateMany).not.toHaveBeenCalled();
  });
  it.each([{ rows: [] }, { rows: [{ id: "platform", active: false }] }, { rows: [{ id: "one", active: true }, { id: "two", active: true }] }])("rejects invalid platform membership", async ({ rows }) => {
    tx.passwordResetToken.findUnique.mockResolvedValue({ ...record, scope: "PLATFORM" });
    tx.$queryRaw.mockResolvedValue(rows);
    expect(await completePasswordReset(input)).toBe(false);
    expect(tx.credential.updateMany).not.toHaveBeenCalled();
  });
  it("accepts an active unique platform identity", async () => {
    tx.passwordResetToken.findUnique.mockResolvedValue({ ...record, scope: "PLATFORM" });
    tx.$queryRaw.mockResolvedValue([{ id: "platform", active: true }]);
    expect(await completePasswordReset(input)).toBe(true);
  });
  it("rejects a token that another request has already claimed", async () => {
    tx.passwordResetToken.updateMany.mockResolvedValue({ count: 0 });
    expect(await completePasswordReset(input)).toBe(false);
    expect(tx.credential.updateMany).not.toHaveBeenCalled();
  });
  it("updates credentials and invalidates sessions and challenges for the same subject", async () => {
    expect(await completePasswordReset(input)).toBe(true);
    expect(tx.credential.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { ...subject, version: 1, disabledAt: null },
      data: expect.objectContaining({ version: { increment: 1 }, passwordHash: expect.stringMatching(/^scrypt\$/) }),
    }));
    expect(tx.session.updateMany).toHaveBeenCalledWith({
      where: { ...subject, revokedAt: null },
      data: { revokedAt: now, revocationReason: "PASSWORD_RESET" },
    });
    expect(tx.pendingMfaChallenge.updateMany).toHaveBeenCalledWith({
      where: { ...subject, consumedAt: null }, data: { consumedAt: now },
    });
    expect(tx.authenticationEvent.create).toHaveBeenCalledOnce();
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "Serializable" });
  });
});
