import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthorizationContext } from "@/lib/security/authorization";
import { GET, POST } from "./route";
import { GET as downloadEvidence } from "./[reviewId]/evidence/[inputId]/route";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(), list: vi.fn(), detail: vi.fn(), owners: vi.fn(), assigned: vi.fn(),
  reviseActionAssignment: vi.fn(), addInput: vi.fn(), addSourceSnapshot: vi.fn(), findEvidence: vi.fn(), download: vi.fn(),
}));
vi.mock("@/lib/security/authenticated-request", () => ({
  authenticateRequest: mocks.authenticate, AuthenticationRequiredError: class extends Error {},
}));
vi.mock("@/lib/audits/management-review-records", () => ({
  getManagementReview: mocks.detail, listManagementReviews: mocks.list, listManagementReviewOwners: mocks.owners,
  listAssignedReviewActions: mocks.assigned,
}));
vi.mock("@/lib/audits/management-reviews", () => ({
  ManagementReviewError: class extends Error {},
  ManagementReviewService: class { reviseActionAssignment = mocks.reviseActionAssignment; addInput = mocks.addInput; addSourceSnapshot = mocks.addSourceSnapshot; },
}));
vi.mock("@/lib/audits/management-review-evidence", () => ({ findReviewInputEvidence: mocks.findEvidence }));
vi.mock("@/lib/storage/audited-evidence-download", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/storage/audited-evidence-download")>(),
  downloadAuditedEvidence: mocks.download,
}));

const endpoint = "https://qms.example.test/api/audits/management-reviews";
const organizationId = "20000000-0000-4000-8000-000000000001";
const reviewId = "20000000-0000-4000-8000-000000000002";
const inputId = "20000000-0000-4000-8000-000000000003";

function authorize(...permissions: string[]) {
  const context: AuthorizationContext = {
    organizationId, userId: "20000000-0000-4000-8000-000000000004", userState: "ACTIVE",
    grants: permissions.map(permission => ({ permission, scopeType: "ORGANIZATION", scopeId: null })),
  };
  mocks.authenticate.mockResolvedValue(context);
  return context;
}

function recordInput(type = "AUDIT_SUMMARY", origin = "https://qms.example.test") {
  return POST(new NextRequest(endpoint, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({
      organizationId: inputId, operation: "add-input", managementReviewId: reviewId,
      inputType: type, summary: "Synthetic finding summary",
    }),
  }));
}

describe("management review workspace routes", () => {
  beforeEach(() => vi.resetAllMocks());

  it("keeps the action owner directory behind the manage grant", async () => {
    const context = authorize("management_review.read");
    mocks.list.mockResolvedValue([]);
    const response = await GET(new NextRequest(endpoint));
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ data: { canManage: false, reviews: [], owners: [], snapshotSources: [] } });
    expect(mocks.list).toHaveBeenCalledWith(context);
    expect(mocks.owners).not.toHaveBeenCalled();
    expect(mocks.assigned).not.toHaveBeenCalled();
  });

  it("uses the authenticated reader for personal follow-ups without loading management controls", async () => {
    const request = new NextRequest(endpoint + "?assignedToMe=1&userId=" + inputId);
    authorize("management_review.manage");
    expect((await GET(request)).status).toBe(403);
    expect(mocks.assigned).not.toHaveBeenCalled();
    const context = authorize("management_review.read");
    const assigned = [{ id: inputId, reviewId, status: "OPEN" }];
    mocks.list.mockResolvedValue([]);
    mocks.assigned.mockResolvedValue(assigned);
    const response = await GET(request);
    expect(await response.json()).toEqual({ data: {
      reviews: [], owners: [], canManage: false, assignedActions: assigned, snapshotSources: [],
    } });
    expect(mocks.assigned).toHaveBeenCalledWith(context);
    expect(mocks.owners).not.toHaveBeenCalled();
  });

  it("requires organization review read access and hides unavailable reviews", async () => {
    const request = new NextRequest(endpoint + "?reviewId=" + reviewId);
    authorize("qa.read", "management_review.manage");
    expect((await GET(request)).status).toBe(403);
    expect(mocks.detail).not.toHaveBeenCalled();
    const context = authorize("management_review.read");
    mocks.detail.mockResolvedValue(null);
    expect((await GET(request)).status).toBe(404);
    expect(mocks.detail).toHaveBeenCalledWith(context, reviewId);
  });

  it("validates inputs and derives the review organization from the session", async () => {
    authorize("management_review.read");
    expect((await recordInput()).status).toBe(403);
    const context = authorize("management_review.manage");
    expect((await recordInput("UNKNOWN")).status).toBe(400);
    expect((await recordInput("AUDIT_SUMMARY", "https://different.example.test")).status).toBe(403);
    expect(mocks.addInput).not.toHaveBeenCalled();
    mocks.addInput.mockResolvedValue({ id: inputId });
    expect((await recordInput()).status).toBe(200);
    expect(mocks.addInput).toHaveBeenCalledWith(context, expect.objectContaining({
      organizationId, managementReviewId: reviewId, inputType: "AUDIT_SUMMARY",
    }));
  });

  it("requires management authority, explicit origin and revision for assignment changes", async () => {
    const payload = { operation: "revise-action-assignment", managementReviewId: reviewId, managementReviewActionId: inputId,
      ownerUserId: inputId, expectedAssignmentVersion: 0, dueAt: null, reason: "Synthetic reassignment" };
    const send = (body: object, origin?: string) => POST(new NextRequest(endpoint, {
      method: "POST", headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
      body: JSON.stringify(body),
    }));
    const sameOrigin = "https://qms.example.test";
    authorize("management_review.read");
    expect((await send(payload, sameOrigin)).status).toBe(403);
    const context = authorize("management_review.manage");
    expect((await send(payload)).status).toBe(403);
    expect((await send({ ...payload, expectedAssignmentVersion: -1 }, sameOrigin)).status).toBe(400);
    expect(mocks.reviseActionAssignment).not.toHaveBeenCalled();
    mocks.reviseActionAssignment.mockResolvedValue({ id: inputId, version: 1 });
    expect((await send({ ...payload, organizationId: inputId }, sameOrigin)).status).toBe(201);
    expect(mocks.reviseActionAssignment).toHaveBeenCalledWith(context, expect.objectContaining({ organizationId, dueAt: null, expectedAssignmentVersion: 0 }));
  });

  it("requires read access to the captured module and a same-origin request", async () => {
    const request = (origin?: string) => new NextRequest(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...origin ? { Origin: origin } : {} },
      body: JSON.stringify({ operation: "add-source-snapshot", managementReviewId: reviewId, source: "PT" }),
    });
    authorize("management_review.manage");
    expect((await POST(request("https://qms.example.test"))).status).toBe(403);
    const context = authorize("management_review.manage", "lab_test.read");
    expect((await POST(request())).status).toBe(403);
    expect(mocks.addSourceSnapshot).not.toHaveBeenCalled();
    mocks.addSourceSnapshot.mockResolvedValue({ id: inputId, created: true });
    expect((await POST(request("https://qms.example.test"))).status).toBe(201);
    expect(mocks.addSourceSnapshot).toHaveBeenCalledWith(context, expect.objectContaining({
      managementReviewId: reviewId, source: "PT",
    }));
  });

  it("audits downloads only for an available file on an authorized review input", async () => {
    const request = new NextRequest(endpoint + "/" + reviewId + "/evidence/" + inputId);
    const params = Promise.resolve({ reviewId, inputId });
    authorize("document.read");
    expect((await downloadEvidence(request, { params })).status).toBe(403);
    expect(mocks.findEvidence).not.toHaveBeenCalled();
    const context = authorize("management_review.read");
    mocks.findEvidence.mockResolvedValueOnce(null);
    expect((await downloadEvidence(request, { params })).status).toBe(404);
    expect(mocks.download).not.toHaveBeenCalled();
    const file = { id: inputId, storageKey: "private/evidence", sha256: "hash", originalName: "inputs.pdf" };
    mocks.findEvidence.mockResolvedValue(file);
    mocks.download.mockResolvedValue(new Response("evidence"));
    expect((await downloadEvidence(request, { params })).status).toBe(200);
    expect(mocks.findEvidence).toHaveBeenCalledWith(context, reviewId, inputId);
    expect(mocks.download).toHaveBeenCalledWith(context, file, {
      evidenceDomain: "MANAGEMENT-REVIEW", managementReviewId: reviewId, managementReviewInputId: inputId,
    }, "management-review-evidence");
  });
});
