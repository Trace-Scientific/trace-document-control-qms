import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthorizationContext } from "@/lib/security/authorization";
import { GET, POST } from "./route";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(), assess: vi.fn(), coverage: vi.fn(), detail: vi.fn(), report: vi.fn(),
}));
vi.mock("@/lib/security/authenticated-request", () => ({
  authenticateRequest: mocks.authenticate, AuthenticationRequiredError: class extends Error {},
}));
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
