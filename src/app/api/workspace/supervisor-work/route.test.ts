import { NextRequest } from "next/server";
import { beforeEach,describe,expect,it,vi } from "vitest";
import { GET } from "./route";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";
const { authenticate,list }=vi.hoisted(()=>({authenticate:vi.fn(),list:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",()=>({
  authenticateRequest:authenticate,AuthenticationRequiredError:class AuthenticationRequiredError extends Error{},
}));
vi.mock("@/lib/workspace/my-work-store",()=>({listSupervisorWork:list}));
const context={organizationId:"org",userId:"user",userState:"ACTIVE",grants:[]};
const request=(query="")=>new NextRequest("http://localhost/api/workspace/supervisor-work"+query);
beforeEach(()=>{vi.resetAllMocks();authenticate.mockResolvedValue(context);list.mockResolvedValue({total:0});});
describe("supervisor work request boundary",()=>{
  it("derives identity from session and accepts only bounded queue filters",async()=>{
    const response=await GET(request("?source=CAPA&priority=OVERDUE&page=2&search=ref"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(list).toHaveBeenCalledWith(context,{source:"CAPA",priority:"OVERDUE",page:2,search:"ref"});
  });
  it("passes validated personnel filters but derives organization identity exclusively from the session",async()=>{
    const id="11111111-1111-4111-8111-111111111111";
    expect((await GET(request(`?siteId=${id}&departmentId=${id}&employeeId=${id}`))).status).toBe(200);
    expect(list).toHaveBeenCalledWith(context,{source:"ALL",priority:"ALL",search:"",page:1,siteId:id,departmentId:id,employeeId:id});
  });
  it.each(["?userId=someone","?organizationId=other","?employeeId=other","?siteId=bad","?departmentId=bad","?siteId=11111111-1111-4111-8111-111111111111&siteId=11111111-1111-4111-8111-111111111111","?page=10001","?page=1&page=2","?source=UNKNOWN"])("rejects untrusted filter %s",async query=>{
    expect((await GET(request(query))).status).toBe(422);
    expect(list).not.toHaveBeenCalled();
  });
  it("does not disclose source access or unauthenticated data",async()=>{
    authenticate.mockRejectedValueOnce(new AuthenticationRequiredError());
    expect((await GET(request())).status).toBe(401);
    expect(list).not.toHaveBeenCalled();
    list.mockRejectedValueOnce(new Error("Access denied"));
    expect((await GET(request("?source=CAPA"))).status).toBe(403);
  });
});
