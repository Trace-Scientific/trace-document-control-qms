import { expect, it, vi } from "vitest";
import { db } from "../db";
import { authenticateSession } from "./authenticated-request";
import { hashOpaqueToken } from "./crypto";

vi.mock("../db", () => ({
  db: {
    session: { findUnique: vi.fn(), updateMany: vi.fn() },
    $queryRaw: vi.fn(),
  },
}));

it("omits a role removed between loading the session and reading current assignment scopes", async () => {
  const token = "synthetic-session-token";
  const expiration = new Date(Date.now() + 60_000);
  vi.mocked(db.session.findUnique).mockResolvedValue({
    id: "session", organizationId: "laboratory", userId: "delegate", tokenHash: hashOpaqueToken(token),
    scope: "LABORATORY", idleExpiresAt: expiration, absoluteExpiresAt: expiration, revokedAt: null,
    user: {
      status: "ACTIVE",
      roles: [
        { roleId: "removed", role: { permissions: [{ permission: { key: "administration.manage" } }] } },
        { roleId: "retained", role: { permissions: [{ permission: { key: "billing.read" } }] } },
      ],
    },
  } as unknown as Awaited<ReturnType<typeof db.session.findUnique>>);
  vi.mocked(db.$queryRaw).mockResolvedValueOnce([{ roleId: "retained", scopeType: "SITE", scopeId: "site" }]);
  vi.mocked(db.session.updateMany).mockResolvedValue({ count: 1 });

  expect((await authenticateSession(token, "LABORATORY")).grants).toEqual([
    { permission: "billing.read", scopeType: "SITE", scopeId: "site" },
  ]);
});
