import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthorizationContext, RoleGrant } from "@/lib/security/authorization";
import { GET, POST } from "./route";

const { authenticate, list, catalog, eventRecord, transition } = vi.hoisted(() => ({
  authenticate: vi.fn(), list: vi.fn(), catalog: vi.fn(), eventRecord: vi.fn(), transition: vi.fn(),
}));
vi.mock("@/lib/security/authenticated-request", () => ({
  authenticateRequest: authenticate,
  AuthenticationRequiredError: class extends Error {},
}));
vi.mock("@/lib/laboratory/proficiency-testing", () => ({
  ProficiencyTestingError: class extends Error {},
  ProficiencyTestingService: class {
    list = list;
    catalog = catalog;
    eventRecord = eventRecord;
    transitionEvent = transition;
  },
}));

const url = "https://qms.example/api/laboratory/proficiency-testing";
const organizationId = "11111111-1111-4111-8111-111111111111";
const eventId = "22222222-2222-4222-8222-222222222222";

function useGrant(permission: string, scopeType: RoleGrant["scopeType"] = "ORGANIZATION") {
  const context: AuthorizationContext = {
    organizationId,
    userId: "33333333-3333-4333-8333-333333333333",
    userState: "ACTIVE",
    grants: [{ permission, scopeType, scopeId: scopeType === "ORGANIZATION" ? null : eventId }],
  };
  authenticate.mockResolvedValue(context);
  return context;
}

function closeRequest(origin = "https://qms.example") {
  return new NextRequest(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({
      action: "transition_event", proficiencyTestingEventId: eventId, toStatus: "CLOSED",
      reason: "Verified provider record", organizationId: eventId,
    }),
  });
}

describe("proficiency testing workspace routes", () => {
  beforeEach(() => vi.resetAllMocks());

  it("preserves the existing list response and adds catalog data on request", async () => {
    const context = useGrant("lab_test.read");
    list.mockResolvedValue([]);
    catalog.mockResolvedValue({ tests: [], methods: [], versions: [] });
    expect(await (await GET(new NextRequest(url))).json()).toEqual({ data: [] });
    expect(catalog).not.toHaveBeenCalled();
    const response = await GET(new NextRequest(url + "?view=workspace"));
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ data: { programs: [], catalog: { tests: [], methods: [], versions: [] }, canEscalate: false } });
    expect(list).toHaveBeenCalledWith(context, organizationId);
  });

  it("passes authenticated scope to event history and uses 404 for an unavailable event", async () => {
    const context = useGrant("lab_test.read");
    eventRecord.mockResolvedValue(null);
    const response = await GET(new NextRequest(url + "?eventId=" + eventId));
    expect(response.status).toBe(404);
    expect(eventRecord).toHaveBeenCalledWith(context, eventId);
  });

  it("rejects site-scoped read access to organization-wide PT history", async () => {
    useGrant("lab_test.read", "SITE");
    expect((await GET(new NextRequest(url + "?eventId=" + eventId))).status).toBe(403);
    expect(eventRecord).not.toHaveBeenCalled();
  });

  it("rejects changes by read-only users and cross-origin clients", async () => {
    useGrant("lab_test.read");
    expect((await POST(closeRequest())).status).toBe(403);
    useGrant("lab_test.manage");
    expect((await POST(closeRequest("https://other.example"))).status).toBe(403);
    expect(transition).not.toHaveBeenCalled();
  });

  it("uses the session organization for governed transitions", async () => {
    const context = useGrant("lab_test.manage");
    transition.mockResolvedValue({ status: "CLOSED" });
    expect((await POST(closeRequest())).status).toBe(200);
    expect(transition).toHaveBeenCalledWith(context, expect.objectContaining({
      organizationId, proficiencyTestingEventId: eventId, toStatus: "CLOSED",
    }));
  });
});
