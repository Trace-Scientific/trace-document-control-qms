import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthorizationContext } from "./authorization";
const { tx, transaction } = vi.hoisted(() => {
  const tx = { $queryRaw: vi.fn(), user: { findUnique: vi.fn(), update: vi.fn() }, passwordResetToken: { updateMany: vi.fn() }, auditEvent: { create: vi.fn() } };
  return { tx, transaction: vi.fn() };
});
vi.mock("../db", () => ({ db: { $transaction: transaction } }));
import { administerRecoveryEmail } from "./recovery-administration";
const context: AuthorizationContext = {
  organizationId: "synthetic-org", userId: "synthetic-admin", userState: "ACTIVE",
  grants: [{ permission: "security.recovery.verify", scopeType: "ORGANIZATION", scopeId: null }],
};
const input = { userId: "synthetic-user", action: "verify" as const, expectedEmail: "demo@example.invalid", reason: "Identity independently verified" };
beforeEach(() => {
  vi.resetAllMocks();
  transaction.mockImplementation(async fn => fn(tx));
  tx.$queryRaw.mockResolvedValue([]);
  tx.user.findUnique.mockResolvedValue({ status: "ACTIVE", email: input.expectedEmail });
});
describe("recovery administration", () => {
  it("rejects missing permission", async () => {
    await expect(administerRecoveryEmail({ ...context, grants: [] }, input)).rejects.toThrow();
    expect(transaction).not.toHaveBeenCalled();
  });
  it("rejects self verification", async () => {
    await expect(administerRecoveryEmail(context, { ...input, userId: context.userId })).rejects.toThrow();
    expect(transaction).not.toHaveBeenCalled();
  });
  it("protects platform-linked accounts", async () => {
    tx.$queryRaw.mockResolvedValue([{ id: "platform" }]);
    await expect(administerRecoveryEmail(context, input)).rejects.toThrow();
    expect(tx.user.update).not.toHaveBeenCalled();
  });
  it("records verification and invalidates outstanding tokens", async () => {
    expect(await administerRecoveryEmail(context, input)).toEqual({ verified: true });
    expect(tx.user.update).toHaveBeenCalledOnce();
    expect(tx.passwordResetToken.updateMany).toHaveBeenCalledOnce();
    expect(tx.auditEvent.create).toHaveBeenCalledOnce();
  });
});
