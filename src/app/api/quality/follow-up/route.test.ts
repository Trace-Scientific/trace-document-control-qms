import { NextRequest } from "next/server";
import { beforeEach,describe,expect,it,vi } from "vitest";
import { GET,POST } from "./route";
import type { AuthorizationContext } from "@/lib/security/authorization";
const { authenticate,options,link }=vi.hoisted(()=>({authenticate:vi.fn(),options:vi.fn(),link:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",()=>({authenticateRequest:authenticate,AuthenticationRequiredError:class extends Error{}}));
vi.mock("@/lib/quality/source-follow-up-store",()=>({PrismaQualityFollowUpStore:class{options=options;link=link;}}));
const origin="https://qms.example.test",endpoint=origin+"/api/quality/follow-up";
const organizationId="a1234567-1234-4234-8234-123456789012",sourceId="b1234567-1234-4234-8234-123456789012",eventId="c1234567-1234-4234-8234-123456789012";
const context:AuthorizationContext={organizationId,userId:"actor",userState:"ACTIVE",grants:[
  "qa.read","qa.manage","quality_event.read","quality_event.manage",
].map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};
const command={source:"QA_MEASUREMENT",sourceId,operation:"REUSE",eventId,reason:"Same cause"};
const request=(body:unknown,requestOrigin=origin,contentType="application/json")=>new NextRequest(endpoint,{method:"POST",headers:{origin:requestOrigin,"content-type":contentType},body:JSON.stringify(body)});
beforeEach(()=>{vi.resetAllMocks();vi.stubEnv("QMS_PUBLIC_ORIGIN",origin);authenticate.mockResolvedValue(context);link.mockResolvedValue({followUp:{eventId},created:false,linked:true});options.mockResolvedValue({followUp:null,candidates:[],canLink:true});});
describe("shared quality source follow-up API",()=>{
  it("uses the authenticated tenant and exact source, and returns a private receipt",async()=>{
    const response=await POST(request(command));
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(link).toHaveBeenCalledWith(organizationId,"actor",command);
    link.mockResolvedValue({followUp:{eventId},created:false,linked:false});
    expect((await POST(request(command))).status).toBe(200);
  });
  it("rejects injected tenant, invalid origin, non-JSON and invalid create severity",async()=>{
    expect((await POST(request({...command,organizationId:"foreign"}))).status).toBe(422);
    expect((await POST(request(command,"https://other.example.test"))).status).toBe(403);
    expect((await POST(request(command,origin,"text/plain"))).status).toBe(415);
    const create={source:command.source,sourceId,operation:"CREATE",reason:"Create"};
    expect((await POST(request(create))).status).toBe(409);
    expect((await POST(request({...create,severity:"UNKNOWN"}))).status).toBe(422);
    expect(link).not.toHaveBeenCalled();
  });
  it("enforces source and quality permissions before candidate search or linking",async()=>{
    const target=endpoint+`?source=QA_MEASUREMENT&sourceId=${sourceId}&query=QE-1`;
    expect((await GET(new NextRequest(target))).status).toBe(200);
    expect(options).toHaveBeenCalledWith(organizationId,"QA_MEASUREMENT",sourceId,true,"QE-1");
    authenticate.mockResolvedValue({...context,grants:context.grants.filter(g=>g.permission.startsWith("quality_event."))});
    expect((await GET(new NextRequest(target))).status).toBe(403);
    expect((await POST(request(command))).status).toBe(403);
    expect(link).not.toHaveBeenCalled();
  });
});
