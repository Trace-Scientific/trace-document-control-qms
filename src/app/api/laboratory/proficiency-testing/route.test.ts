import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthorizationContext, RoleGrant } from "@/lib/security/authorization";
import { GET, POST } from "./route";

const { authenticate, list, catalog, eventRecord, transition,owners,revise,createEvent } = vi.hoisted(() => ({
  authenticate: vi.fn(), list: vi.fn(), catalog: vi.fn(), eventRecord: vi.fn(), transition: vi.fn(),owners:vi.fn(),revise:vi.fn(),createEvent:vi.fn(),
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
    assignmentOwners=owners;
    reviseAssignment=revise;
    createEvent=createEvent;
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
    expect(await response.json()).toEqual({ data: { programs: [], catalog: { tests: [], methods: [], versions: [] }, canEscalate: false,canAssign:false,assignmentOwners:[] } });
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

  it("reveals the active-owner directory only to paired read/manage access",async()=>{
    const initial=useGrant("lab_test.read");list.mockResolvedValue([]);catalog.mockResolvedValue({});
    await GET(new NextRequest(url+"?view=workspace"));expect(owners).not.toHaveBeenCalled();
    const context:AuthorizationContext={...initial,grants:[...initial.grants,{permission:"lab_test.manage",scopeType:"ORGANIZATION",scopeId:null}]};authenticate.mockResolvedValue(context);
    owners.mockResolvedValue([{id:eventId,firstName:"Synthetic",lastName:"Reviewer"}]);
    expect(await (await GET(new NextRequest(url+"?view=workspace"))).json()).toMatchObject({data:{canAssign:true,assignmentOwners:[{id:eventId}]}});
    expect(owners).toHaveBeenCalledWith(context);
  });

  it("requires paired grants, same origin, exact revision and strict assignment payload",async()=>{
    vi.stubEnv("QMS_PUBLIC_ORIGIN",undefined);
    try{
      const initial=useGrant("lab_test.manage");
      const command={action:"revise_assignment",proficiencyTestingEventId:eventId,ownerUserId:initial.userId,expectedVersion:1,reason:"Reasoned revision",dueAt:"2027-01-05T12:30:00Z"};
      const request=(body:unknown,origin:string|null="https://qms.example")=>new NextRequest(url,{method:"POST",headers:{"Content-Type":"application/json",...(origin?{Origin:origin}:{})},body:JSON.stringify(body)});
      expect((await POST(request(command))).status).toBe(403);
      const context:AuthorizationContext={...initial,grants:[...initial.grants,{permission:"lab_test.read",scopeType:"ORGANIZATION",scopeId:null}]};authenticate.mockResolvedValue(context);
      expect((await POST(request(command,null))).status).toBe(403);
      expect((await POST(request(command,"https://foreign.example"))).status).toBe(403);
      for(const value of [{...command,organizationId:eventId},{...command,expectedVersion:-1},{...command,dueAt:"2027-01-05"},{...command,reason:"   "},{...command,ownerUserId:"bad"}])expect((await POST(request(value))).status).toBe(422);
      expect(revise).not.toHaveBeenCalled();
      revise.mockResolvedValue({id:eventId,version:2});
      expect((await POST(request(command))).status).toBe(200);
      expect(revise).toHaveBeenCalledWith(context,{...command,organizationId});
      createEvent.mockResolvedValue({id:eventId});
      const schedule={action:"create_event",eventCode:"PT-1",proficiencyTestingProgramId:eventId,laboratoryMethodVersionId:eventId,ownerUserId:context.userId};
      expect((await POST(request(schedule))).status).toBe(201);
      expect(createEvent).toHaveBeenCalledWith(context,{...schedule,organizationId});
    }finally{vi.unstubAllEnvs();}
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
