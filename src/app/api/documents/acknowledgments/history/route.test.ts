import { NextRequest } from "next/server";
import { beforeEach, expect, test, vi } from "vitest";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { GET } from "./route";

const { authenticate, findMany, authorize } = vi.hoisted(() => ({
  authenticate: vi.fn(),
  findMany: vi.fn(),
  authorize: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: { acknowledgmentCompletion: { findMany } } }));
vi.mock("@/lib/security/authenticated-request", () => ({
  authenticateRequest: authenticate,
  AuthenticationRequiredError: class extends Error {},
}));
vi.mock("@/lib/security/authorization", () => ({ requireAuthorization: authorize }));

const organizationId = "19edf975-eb67-47f2-b3bf-b8d20653e72c";
const userId = "387bac9d-a92f-4d34-8f89-3b539ddb2232";
const context = { organizationId, userId };
const request = () => new NextRequest(`https://qms.example.test/api/documents/acknowledgments/history?organizationId=${organizationId}`);

beforeEach(() => {
  vi.resetAllMocks();
  authenticate.mockResolvedValue(context);
  findMany.mockResolvedValue([]);
});

test("requires authentication before querying history", async () => {
  authenticate.mockRejectedValue(new AuthenticationRequiredError());
  expect((await GET(request())).status).toBe(401);
  expect(findMany).not.toHaveBeenCalled();
});

test("requires acknowledgment authorization before querying history", async () => {
  authorize.mockImplementation(() => { throw new Error("Access denied"); });
  expect((await GET(request())).status).toBe(403);
  expect(findMany).not.toHaveBeenCalled();
});

test("queries only completed records belonging to the authenticated recipient and tenant", async () => {
  findMany.mockResolvedValue([{ id: "completion", completedAt: new Date("2026-12-04T12:00:00Z"), assignment: {
    document: { documentNumber: "SOP-001", title: "Synthetic procedure" },
    documentVersion: { revisionLabel: "1.0" },
  } }]);
  const response = await GET(request());
  expect(response.status).toBe(200);
  expect(authorize).toHaveBeenCalledWith(context, { organizationId, permission: "document.acknowledge" });
  expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
    where: { organizationId, assignment: { organizationId, assignedToUserId: userId, status: "COMPLETED" } },
    take: 100,
  }));
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await response.json()).toEqual({ data: [{ completionId: "completion", completedAt: "2026-12-04T12:00:00.000Z", documentNumber: "SOP-001", title: "Synthetic procedure", revisionLabel: "1.0" }] });
});
