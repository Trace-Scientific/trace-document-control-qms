import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthorizationContext } from "@/lib/security/authorization";
import { GET, POST } from "./route";

const mocks = vi.hoisted(() => ({ authenticate: vi.fn(), exists: vi.fn(), list: vi.fn(), search: vi.fn(), link: vi.fn() }));
vi.mock("@/lib/security/authenticated-request", () => ({
  authenticateRequest: mocks.authenticate, AuthenticationRequiredError: class extends Error {},
}));
vi.mock("@/lib/audits/requirement-source-links", () => ({
  RequirementSourceError: class extends Error {}, linkRequirementSource: mocks.link,
  listRequirementSourceLinks: mocks.list, readableRequirementSourceKinds: () => ["QA_PLAN"],
  requirementExists: mocks.exists, searchRequirementSources: mocks.search,
}));

const id = "70000000-0000-4000-8000-000000000001";
const sourceId = "70000000-0000-4000-8000-000000000002";
const url = "https://qms.example.test/api/audits/requirement-evidence/source-records/" + id;
const params = { params: Promise.resolve({ requirementId: id }) };

function grant(...permissions: string[]) {
  const context: AuthorizationContext = {
    organizationId: "70000000-0000-4000-8000-000000000003",
    userId: "70000000-0000-4000-8000-000000000004", userState: "ACTIVE",
    grants: permissions.map(permission => ({ permission, scopeType: "ORGANIZATION", scopeId: null })),
  };
  mocks.authenticate.mockResolvedValue(context);
  return context;
}

function attach(origin = "https://qms.example.test") {
  return POST(new NextRequest(url, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "QA_PLAN", sourceId, note: "Supports this requirement" }),
  }), params);
}

describe("requirement source records route", () => {
  beforeEach(() => vi.resetAllMocks());

  it("restricts linked records to authorized same-tenant requirement readers", async () => {
    grant("qa.read");
    expect((await GET(new NextRequest(url), params)).status).toBe(403);
    expect(mocks.exists).not.toHaveBeenCalled();
    grant("requirement_evidence.read");
    mocks.exists.mockResolvedValueOnce(false);
    expect((await GET(new NextRequest(url), params)).status).toBe(404);
    expect(mocks.list).not.toHaveBeenCalled();
    mocks.exists.mockResolvedValue(true);
    mocks.list.mockResolvedValue([]);
    expect(await (await GET(new NextRequest(url), params)).json()).toEqual({
      data: { links: [], truncated: false, allowedKinds: [] },
    });
  });

  it("blocks cross-origin mutations and binds a link to the route requirement", async () => {
    expect((await attach("https://outside.example.test")).status).toBe(403);
    expect(mocks.authenticate).not.toHaveBeenCalled();
    const context = grant("requirement_evidence.read", "requirement_evidence.manage", "qa.read");
    mocks.link.mockResolvedValueOnce({ id, created: true }).mockResolvedValueOnce({ created: false });
    expect((await attach()).status).toBe(201);
    expect((await attach()).status).toBe(200);
    expect(mocks.link).toHaveBeenCalledWith(context, {
      requirementId: id, kind: "QA_PLAN", sourceId, note: "Supports this requirement",
    });
  });

  it("scopes the eligible source search to the requirement in the route", async () => {
    const context = grant("requirement_evidence.read", "requirement_evidence.manage", "qa.read");
    mocks.exists.mockResolvedValue(true);
    mocks.search.mockResolvedValue([]);
    const response = await GET(new NextRequest(url + "?kind=QA_PLAN&q=%20QA-1%20&requirementId=" + sourceId), params);
    expect(response.status).toBe(200);
    expect(mocks.search).toHaveBeenCalledWith(context, { requirementId: id, kind: "QA_PLAN", query: "QA-1" });
  });
});
