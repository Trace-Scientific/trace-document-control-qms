import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ClientBillingAccessDenied, getClientBillingPermissions, withClientBillingScope } from "./client-authorization";

const { authenticate, query, transaction } = vi.hoisted(() => ({
  authenticate: vi.fn(), query: vi.fn(), transaction: vi.fn(),
}));
vi.mock("../security/authenticated-request", () => ({ authenticateRequest: authenticate }));
vi.mock("../db", () => ({ db: { $transaction: transaction } }));

const organizationId = "20000000-0000-4000-8000-000000000001";
const userId = "20000000-0000-4000-8000-000000000002";
const request = new NextRequest("http://localhost/billing");

describe("client billing permissions", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    authenticate.mockResolvedValue({ organizationId, userId });
    transaction.mockImplementation(async run => run({ $queryRaw: query }));
  });

  it("reads only persisted organization grants for the active customer account", async () => {
    query.mockResolvedValueOnce([{ key: "billing.contacts.manage" }])
      .mockResolvedValueOnce([{ id: "customer", status: "ACTIVE" }]);
    await expect(getClientBillingPermissions(request)).resolves.toEqual(["billing.contacts.manage"]);
    expect(authenticate).toHaveBeenCalledWith(request, "LABORATORY");
    const [sql, user, organization, permissions] = query.mock.calls[0];
    expect(sql.join("")).toContain('ur."scopeType"=\'ORGANIZATION\' AND ur."scopeId" IS NULL');
    expect([user, organization]).toEqual([userId, organizationId]);
    expect(permissions.values).toEqual(["billing.read", "billing.contacts.manage", "billing.payment.manage"]);
    expect(query.mock.calls[1][1]).toBe(organizationId);
  });

  it("rejects missing grants, inactive customer accounts, and ambiguous customer accounts", async () => {
    query.mockResolvedValueOnce([]);
    await expect(getClientBillingPermissions(request)).rejects.toBeInstanceOf(ClientBillingAccessDenied);
    expect(query).toHaveBeenCalledTimes(1);
    query.mockResolvedValueOnce([{ key: "billing.read" }]).mockResolvedValueOnce([{ id: "inactive", status: "CLOSED" }]);
    await expect(getClientBillingPermissions(request)).rejects.toBeInstanceOf(ClientBillingAccessDenied);
    query.mockResolvedValueOnce([{ key: "billing.read" }]).mockResolvedValueOnce([{ id: "a", status: "ACTIVE" }, { id: "b", status: "ACTIVE" }]);
    await expect(getClientBillingPermissions(request)).rejects.toBeInstanceOf(ClientBillingAccessDenied);
  });

  it("keeps each data request scoped to the one permission it requires", async () => {
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ key: "billing.contacts.manage" }])
      .mockResolvedValueOnce([{ id: "customer", status: "ACTIVE" }]);
    const read = vi.fn(async () => "scoped data");
    await expect(withClientBillingScope(request, "billing.read", read)).rejects.toBeInstanceOf(ClientBillingAccessDenied);
    expect(read).not.toHaveBeenCalled();
    await expect(withClientBillingScope(request, "billing.contacts.manage", read)).resolves.toBe("scoped data");
    expect(query.mock.calls[0][3].values).toEqual(["billing.read"]);
    expect(read).toHaveBeenCalledWith({ $queryRaw: query }, { customerAccountId: "customer", organizationId, userId });
  });
});
