import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthorizationContext } from "./authorization";
const { tx, transaction } = vi.hoisted(() => {
  const tx = { $queryRaw: vi.fn(), user: { findUnique: vi.fn() }, passwordResetToken: { count: vi.fn(), create: vi.fn() }, auditEvent: { create: vi.fn() } };
  return { tx, transaction: vi.fn() };
});
vi.mock("../db", () => ({ db: { $transaction: transaction } }));
import { issueAdministratorRecovery } from "./admin-password-recovery";
const context: AuthorizationContext = { organizationId: "synthetic-org", userId: "synthetic-admin", userState: "ACTIVE", grants: [{ permission: "security.password.reset", scopeType: "ORGANIZATION", scopeId: null }] };
const input = { userId: "synthetic-user", expectedEmail: "demo@example.invalid", reason: "Verified user requested assistance" };
beforeEach(() => {
  vi.resetAllMocks();
  transaction.mockImplementation(async fn => fn(tx));
  tx.$queryRaw.mockResolvedValue([]);
  tx.user.findUnique.mockResolvedValue({ email: input.expectedEmail, recoveryVerifiedEmail: input.expectedEmail, recoveryEmailVerifiedAt: new Date(), status: "ACTIVE", organization: { active: true }, credential: { version: 1, disabledAt: null } });
  tx.passwordResetToken.count.mockResolvedValue(0);
});
describe("administrator assisted recovery", () => {
  it("denies unprivileged actors", async () => {
    await expect(issueAdministratorRecovery({ ...context, grants: [] }, input)).rejects.toThrow();
    expect(transaction).not.toHaveBeenCalled();
  });
  it("denies platform-linked users", async () => {
    tx.$queryRaw.mockResolvedValue([{ id: "platform" }]);
    await expect(issueAdministratorRecovery(context, input)).rejects.toThrow();
    expect(tx.passwordResetToken.create).not.toHaveBeenCalled();
  });
  it("enforces account rate limit", async () => {
    tx.passwordResetToken.count.mockResolvedValue(3);
    await expect(issueAdministratorRecovery(context, input)).rejects.toThrow();
    expect(tx.passwordResetToken.create).not.toHaveBeenCalled();
  });
  it("issues a scoped token and audits the request", async () => {
    const result = await issueAdministratorRecovery(context, input);
    expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tx.passwordResetToken.create).toHaveBeenCalledOnce();
    expect(tx.auditEvent.create).toHaveBeenCalledOnce();
  });
});
