import { NextRequest } from "next/server";
import { beforeEach, afterEach, expect, test, vi } from "vitest";
import { AudienceDistributionConflictError } from "@/lib/acknowledgments/audience-distribution";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { GET, POST } from "./route";

const { authenticate, listOptions, preview, assign } = vi.hoisted(() => ({
  authenticate: vi.fn(), listOptions: vi.fn(), preview: vi.fn(), assign: vi.fn(),
}));
vi.mock("@/lib/security/authenticated-request", () => ({
  authenticateRequest: authenticate, AuthenticationRequiredError: class extends Error {},
}));
vi.mock("@/lib/acknowledgments/audience-distribution-store", () => ({
  PrismaAudienceDistributionStore: class { listOptions = listOptions; preview = preview; assign = assign; },
}));
const organizationId = "19edf975-eb67-47f2-b3bf-b8d20653e72c";
const userId = "387bac9d-a92f-4d34-8f89-3b539ddb2232";
const versionId = "3041aac1-7bc6-43ff-9208-4332d1f876c1";
const audienceId = "625ecb27-ac5e-4b58-b93b-581d5cfa2098";
const submissionId = "1c19edeb-5f63-402d-acc1-02dc8b22b460";
const origin = "https://qms.example.test";
const url = origin + "/api/documents/acknowledgment-distribution";
const context = { organizationId, userId, userState: "ACTIVE", grants: [{ permission: "document.distribute", scopeType: "ORGANIZATION", scopeId: null }] };
const command = { versionId, dueAt: "2099-02-01T00:00:00Z", audiences: [{ type: "ROLE", id: audienceId }] };
const request = (data: object | string, sentOrigin = origin) => new NextRequest(url, {
  method: "POST", headers: { origin: sentOrigin, "content-type": "application/json" },
  body: typeof data === "string" ? data : JSON.stringify(data),
});
beforeEach(() => {
  vi.resetAllMocks(); vi.stubEnv("QMS_PUBLIC_ORIGIN", origin);
  authenticate.mockResolvedValue(context);
  listOptions.mockResolvedValue({ documents: [], audiences: [], recentReceipts: [] });
  preview.mockResolvedValue({ newAssignments: 1 });
  assign.mockResolvedValue({ submissionId, created: 1 });
});
afterEach(() => vi.unstubAllEnvs());

test("uses the signed-in actor and tenant for private options", async () => {
  const response = await GET(new NextRequest(url + "?organizationId=other"));
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(listOptions).toHaveBeenCalledWith(organizationId, userId);
});
test("rejects a foreign origin before authentication or mutation", async () => {
  expect((await POST(request({ operation: "PREVIEW", ...command }, "https://foreign.example.test"))).status).toBe(403);
  expect(authenticate).not.toHaveBeenCalled(); expect(preview).not.toHaveBeenCalled(); expect(assign).not.toHaveBeenCalled();
});
test("requires authentication and an organization-wide grant", async () => {
  authenticate.mockRejectedValueOnce(new AuthenticationRequiredError());
  expect((await POST(request({ operation: "PREVIEW", ...command }))).status).toBe(401);
  authenticate.mockResolvedValue({ ...context, grants: [{ ...context.grants[0], scopeType: "SITE", scopeId: audienceId }] });
  expect((await POST(request({ operation: "PREVIEW", ...command }))).status).toBe(403);
  expect(preview).not.toHaveBeenCalled(); expect(assign).not.toHaveBeenCalled();
});
test("rejects malformed JSON, injected tenant and invalid confirmation", async () => {
  for (const input of ["{", { operation: "PREVIEW", ...command, organizationId }, { operation: "ASSIGN", ...command, submissionId }]) {
    expect((await POST(request(input))).status).toBe(422);
  }
  expect(preview).not.toHaveBeenCalled(); expect(assign).not.toHaveBeenCalled();
});
test("keeps preview read-only and separately validates exact confirmation", async () => {
  expect((await POST(request({ operation: "PREVIEW", ...command }))).status).toBe(200);
  expect(preview).toHaveBeenCalledWith(expect.objectContaining({ organizationId, actorUserId: userId, versionId, dueAt: new Date(command.dueAt) }));
  expect(assign).not.toHaveBeenCalled();
  const previewDigest = "e".repeat(64);
  const response = await POST(request({ operation: "ASSIGN", ...command, previewDigest, submissionId }));
  expect(response.status).toBe(200);
  expect(assign).toHaveBeenCalledWith(expect.objectContaining({ organizationId, actorUserId: userId, submissionId, previewDigest }));
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  assign.mockRejectedValue(new AudienceDistributionConflictError());
  expect((await POST(request({ operation: "ASSIGN", ...command, previewDigest, submissionId }))).status).toBe(409);
});
