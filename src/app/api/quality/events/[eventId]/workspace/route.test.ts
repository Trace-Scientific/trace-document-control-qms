import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { GET } from "./route";
const {authenticate,load}=vi.hoisted(()=>({authenticate:vi.fn(),load:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",()=>({authenticateRequest:authenticate,AuthenticationRequiredError:class extends Error{}}));
vi.mock("@/lib/quality/event-workspace-store",()=>({PrismaQualityEventWorkspaceStore:class{load=load;}}));
const organizationId="19edf975-eb67-47f2-b3bf-b8d20653e72c";
const eventId="3041aac1-7bc6-43ff-9208-4332d1f876c1";
const context={organizationId,userId:"actor",userState:"ACTIVE",grants:[{permission:"quality_event.read",scopeType:"ORGANIZATION",scopeId:null}]};
const request=new NextRequest("https://qms.example.test/api/quality/events/"+eventId+"/workspace?organizationId=foreign");
const params={params:Promise.resolve({eventId})};
beforeEach(()=>{vi.resetAllMocks();authenticate.mockResolvedValue(context);load.mockResolvedValue({event:{id:eventId},owners:[]});});
it("returns a private snapshot bound to the session tenant",async()=>{
  const response=await GET(request,params);
  expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(load).toHaveBeenCalledWith(organizationId,eventId,false,["RISK_RECORD"]);
});
it("fails closed for unknown or inaccessible records",async()=>{
  load.mockResolvedValue(null);expect((await GET(request,params)).status).toBe(404);
  load.mockClear();authenticate.mockResolvedValue({...context,grants:[]});expect((await GET(request,params)).status).toBe(403);expect(load).not.toHaveBeenCalled();
  authenticate.mockRejectedValue(new AuthenticationRequiredError());expect((await GET(request,params)).status).toBe(401);
});
it("rejects malformed id without querying tenant records",async()=>{
  expect((await GET(request,{params:Promise.resolve({eventId:"foreign"})})).status).toBe(422);
  expect(load).not.toHaveBeenCalled();
});
