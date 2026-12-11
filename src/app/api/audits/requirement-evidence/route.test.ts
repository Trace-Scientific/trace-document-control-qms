import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashOpaqueToken } from "@/lib/security/crypto";
import type { AuthorizationContext } from "@/lib/security/authorization";
import { GET, POST } from "./route";

const mocks = vi.hoisted(() => ({
  findSession: vi.fn(), refreshSession: vi.fn(), query: vi.fn(), resolveEntitlement: vi.fn(),
  authenticate: vi.fn(), assess: vi.fn(), coverage: vi.fn(), detail: vi.fn(), report: vi.fn(),
}));
vi.mock("@/lib/security/authenticated-request", () => ({
  authenticateRequest: mocks.authenticate, AuthenticationRequiredError: class extends Error {},
}));
vi.mock("@/lib/db", () => ({
  db: { session: { findUnique: mocks.findSession, updateMany: mocks.refreshSession }, $queryRaw: mocks.query },
}));
vi.mock("@/lib/platform/subscriptions", () => ({ resolveCustomerEntitlement: mocks.resolveEntitlement }));
vi.mock("@/lib/audits/requirement-evidence", () => ({
  RequirementEvidenceError: class extends Error {},
  RequirementEvidenceService: class {
    assessRequirement = mocks.assess; listCoverage = mocks.coverage; detail = mocks.detail;
  },
}));
vi.mock("@/lib/audits/accreditation-coverage-export", () => ({ exportAccreditationCoverage: mocks.report }));

const endpoint = "https://qms.example.test/api/audits/requirement-evidence";
const organizationId = "20000000-0000-4000-8000-000000000001";
const programId = "20000000-0000-4000-8000-000000000002";
const requirementId = "20000000-0000-4000-8000-000000000003";

function authorize(...permissions: string[]) {
  const context: AuthorizationContext = {
    organizationId, userId: "20000000-0000-4000-8000-000000000004", userState: "ACTIVE",
    grants: permissions.map(permission => ({ permission, scopeType: "ORGANIZATION", scopeId: null })),
  };
  mocks.authenticate.mockResolvedValue(context);
  return context;
}

function assess(outcome = "COMPLIANT", origin = "https://qms.example.test") {
  return POST(new NextRequest(endpoint, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({
      operation: "assess-requirement", accreditationRequirementId: requirementId, outcome,
      rationale: "Synthetic reason", organizationId: programId,
    }),
  }));
}

describe("accreditation requirement evidence", () => {
  beforeEach(() => vi.resetAllMocks());

  it("does not expose evidence using only an accreditation read grant", async () => {
    authorize("accreditation.read");
    expect((await GET(new NextRequest(endpoint + "?requirementId=" + requirementId))).status).toBe(403);
    expect(mocks.detail).not.toHaveBeenCalled();
  });

  it("requires the Quality Events entitlement for direct evidence requests from linked customers", async () => {
    const { authenticateRequest } = await vi.importActual<typeof import("@/lib/security/authenticated-request")>(
      "@/lib/security/authenticated-request",
    );
    mocks.authenticate.mockImplementation(authenticateRequest);
    const token = "synthetic-accreditation-session";
    const userId = "20000000-0000-4000-8000-000000000004";
    const roleId = "20000000-0000-4000-8000-000000000005";
    mocks.findSession.mockResolvedValue({
      id: "synthetic-session", userId, organizationId, scope: "LABORATORY", tokenHash: hashOpaqueToken(token),
      idleExpiresAt: new Date("2099-01-01"), absoluteExpiresAt: new Date("2099-01-01"), revokedAt: null,
      user: { status: "ACTIVE", roles: [{
        roleId, role: { permissions: ["requirement_evidence.read", "requirement_evidence.manage"]
          .map(key => ({ permission: { key } })) },
      }] },
    });
    mocks.refreshSession.mockResolvedValue({ count: 1 });
    mocks.query.mockImplementation(async ({ strings }) => strings.join("").includes('"CustomerAccount"')
      ? [{ id: "linked-customer" }]
      : [{ roleId, scopeType: "ORGANIZATION", scopeId: null }]);
    mocks.resolveEntitlement.mockResolvedValue({ entitled: false });
    const read = new NextRequest(`${endpoint}?requirementId=${requirementId}`, {
      headers: { Cookie: `qms_session=${token}` },
    });
    const write = new NextRequest(endpoint, {
      method: "POST", headers: { "Content-Type": "application/json", Cookie: `qms_session=${token}` },
      body: JSON.stringify({ operation: "assess-requirement", accreditationRequirementId: requirementId,
        outcome: "COMPLIANT", rationale: "Synthetic reason" }),
    });

    expect((await GET(read)).status).toBe(403);
    expect((await POST(write)).status).toBe(403);
    expect(mocks.detail).not.toHaveBeenCalled();
    expect(mocks.assess).not.toHaveBeenCalled();
    expect(mocks.resolveEntitlement).toHaveBeenCalledWith(organizationId, "quality_events", expect.any(Date));

    mocks.resolveEntitlement.mockResolvedValue({ entitled: true });
    mocks.detail.mockResolvedValue({ id: requirementId });
    expect((await GET(read)).status).toBe(200);
    expect(mocks.detail).toHaveBeenCalledWith(expect.objectContaining({ organizationId }), requirementId);
  });

  it("requires both evidence read access and export permission for the CSV", async () => {
    const request = new NextRequest(endpoint + "?exportProgramId=" + programId);
    authorize("requirement_evidence.read");
    expect((await GET(request)).status).toBe(403);
    expect(mocks.report).not.toHaveBeenCalled();
    const context = authorize("requirement_evidence.read", "report.export");
    mocks.report.mockResolvedValue({ csv: "test,coverage", filename: "coverage.csv" });
    const response = await GET(request);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Content-Disposition")).toContain("attachment");
    expect(mocks.report).toHaveBeenCalledWith(context, programId);
  });

  it("requires managed, well-formed assessments and derives organization from the session", async () => {
    authorize("requirement_evidence.read");
    expect((await assess()).status).toBe(403);
    const context = authorize("requirement_evidence.manage");
    expect((await assess("INVALID")).status).toBe(400);
    expect((await assess("COMPLIANT", "https://unrelated.example.test")).status).toBe(403);
    expect(mocks.assess).not.toHaveBeenCalled();
    mocks.assess.mockResolvedValue({ id: requirementId });
    expect((await assess()).status).toBe(200);
    expect(mocks.assess).toHaveBeenCalledWith(context, expect.objectContaining({ organizationId, accreditationRequirementId: requirementId }));
  });
});
