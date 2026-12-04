import { NextRequest } from "next/server";
import { beforeEach, expect, test, vi } from "vitest";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { GET } from "./route";

const { authenticate, findFirst, findMany, authorize } = vi.hoisted(() => ({
  authenticate: vi.fn(),
  findFirst: vi.fn(),
  findMany: vi.fn(),
  authorize: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: { acknowledgmentCompletion: { findFirst, findMany } } }));
vi.mock("@/lib/security/authenticated-request", () => ({
  authenticateRequest: authenticate,
  AuthenticationRequiredError: class extends Error {},
}));
vi.mock("@/lib/security/authorization", () => ({ requireAuthorization: authorize }));

const organizationId = "19edf975-eb67-47f2-b3bf-b8d20653e72c";
const userId = "387bac9d-a92f-4d34-8f89-3b539ddb2232";
const context = { organizationId, userId };
const request = (cursor?: string) => {
  const url = new URL("https://qms.example.test/api/documents/acknowledgments/history");
  url.searchParams.set("organizationId", organizationId);
  if (cursor !== undefined) url.searchParams.set("cursor", cursor);
  return new NextRequest(url);
};
const completedAt = new Date("2026-12-04T12:00:00Z");
const row = (id: string) => ({
  id,
  completedAt: completedAt,
  assignment: {
    document: { documentNumber: "SOP-001", title: "Synthetic procedure" },
    documentVersion: { revisionLabel: "1.0" },
  },
});
const scope = { organizationId, assignment: { organizationId, assignedToUserId: userId, status: "COMPLETED" } };

beforeEach(() => {
  vi.resetAllMocks();
  authenticate.mockResolvedValue(context);
  findFirst.mockResolvedValue(null);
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
  findMany.mockResolvedValue([row("completion")]);
  const response = await GET(request());
  expect(response.status).toBe(200);
  expect(authorize).toHaveBeenCalledWith(context, { organizationId, permission: "document.acknowledge" });
  expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
    where: scope,
    take: 101,
  }));
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await response.json()).toEqual({ data: [{ completionId: "completion", completedAt: "2026-12-04T12:00:00.000Z", documentNumber: "SOP-001", title: "Synthetic procedure", revisionLabel: "1.0" }], nextCursor: null });
});

test("returns at most 100 records and uses the last returned record as the cursor", async () => {
  const rows = Array.from({ length: 101 }, (_, index) => row(
    `70000000-0000-4000-8000-${String(101 - index).padStart(12, "0")}`,
  ));
  findMany.mockResolvedValue(rows);
  const body = await (await GET(request())).json();
  expect(body.data).toHaveLength(100);
  expect(body.nextCursor).toBe(rows[99].id);
  expect(body.data.at(-1).completionId).toBe(rows[99].id);
  expect(findFirst).not.toHaveBeenCalled();

  findFirst.mockResolvedValue({ id: body.nextCursor, completedAt: completedAt });
  findMany.mockResolvedValue([rows[100]]);
  const nextPage = await (await GET(request(body.nextCursor))).json();
  expect(findFirst).toHaveBeenCalledWith({
    where: { ...scope, id: body.nextCursor },
    select: { id: true, completedAt: true },
  });
  expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({
    where: { ...scope, OR: [
      { completedAt: { lt: completedAt } },
      { completedAt: completedAt, id: { lt: body.nextCursor } },
    ] },
    orderBy: [{ completedAt: "desc" }, { id: "desc" }],
  }));
  expect(nextPage.data.map((entry: { completionId: string }) => entry.completionId)).toEqual([rows[100].id]);
  expect(nextPage.nextCursor).toBeNull();
});

test("rejects malformed cursors before querying the database", async () => {
  expect((await GET(request("malformed"))).status).toBe(422);
  expect(findFirst).not.toHaveBeenCalled();
  expect(findMany).not.toHaveBeenCalled();
});

test("rejects a cursor outside the employee's completed history", async () => {
  const cursor = "1f402851-3244-4e3f-8c92-5de96fed0f7b";
  expect((await GET(request(cursor))).status).toBe(422);
  expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { ...scope, id: cursor } }));
  expect(findMany).not.toHaveBeenCalled();
});
