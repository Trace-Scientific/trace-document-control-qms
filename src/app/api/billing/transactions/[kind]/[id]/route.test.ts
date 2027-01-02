import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "./route";
import { ClientBillingAccessDenied } from "@/lib/billing/client-authorization";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";

const mocks = vi.hoisted(() => ({ scope: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/billing/client-authorization", async original => ({
  ...await original<typeof import("@/lib/billing/client-authorization")>(), withClientBillingScope: mocks.scope,
}));
vi.mock("@/lib/billing/client-financial-document", async original => ({
  ...await original<typeof import("@/lib/billing/client-financial-document")>(), readClientSettlementDetail: mocks.read,
}));
const id = "12345678-1234-4234-8234-123456789abc";
const tx = {}, scope = { customerAccountId: "account" };
function request(kind = "receipt", identifier = id, query = "") {
  return GET(new NextRequest("https://qms.example.test/api/billing/transactions/" + kind + "/" + identifier + query),
    { params: Promise.resolve({ kind, id: identifier }) });
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.scope.mockImplementation(async (_request, _permission, read) => read(tx, scope));
});
it("requires billing.read, derives tenant from authenticated scope and disables caching", async () => {
  mocks.read.mockResolvedValue({ kind: "receipt", id });
  const response = await request();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(mocks.scope.mock.calls[0][1]).toBe("billing.read");
  expect(mocks.read).toHaveBeenCalledWith(tx, "account", { kind: "receipt", id });
  expect(await response.json()).toEqual({ data: { kind: "receipt", id } });
});
it("denies invalid identifiers and caller-provided customer scope before reading", async () => {
  expect((await request("invoice")).status).toBe(400);
  expect((await request("receipt", "invalid")).status).toBe(400);
  expect((await request("credit", id, "?customerAccountId=foreign")).status).toBe(400);
  expect(mocks.scope).not.toHaveBeenCalled();
});
it("returns indistinguishable missing and foreign responses and denies unauthenticated or ungranted actors", async () => {
  mocks.read.mockResolvedValue(null);
  const missing = await request("credit");
  expect(missing.status).toBe(404);
  expect(await missing.json()).toEqual({ error: "Transaction not found" });
  mocks.scope.mockRejectedValueOnce(new AuthenticationRequiredError()).mockRejectedValueOnce(new ClientBillingAccessDenied());
  expect((await request()).status).toBe(401);
  expect((await request()).status).toBe(403);
  mocks.scope.mockRejectedValueOnce(new Error("internal secret"));
  expect(await (await request()).json()).toEqual({ error: "Transaction unavailable" });
});
