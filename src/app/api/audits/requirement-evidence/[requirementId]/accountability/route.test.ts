import { NextRequest } from "next/server";
import { beforeEach,describe,expect,it,vi } from "vitest";
import { GET,POST } from "./route";
const mocks=vi.hoisted(()=>({auth:vi.fn(),detail:vi.fn(),revise:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",()=>({authenticateRequest:mocks.auth,AuthenticationRequiredError:class extends Error{}}));
vi.mock("@/lib/audits/requirement-accountability",async original=>({...await original<typeof import("@/lib/audits/requirement-accountability")>(),RequirementAccountabilityService:class {detail=mocks.detail;revise=mocks.revise;}}));
const id="10000000-0000-4000-8000-000000000001",owner="10000000-0000-4000-8000-000000000002";
const params={params:Promise.resolve({requirementId:id})},url="https://qms.example.test/api/audits/requirement-evidence/"+id+"/accountability";
const context={organizationId:"tenant",userId:"actor",userState:"ACTIVE",grants:[]};
const input={ownerUserId:owner,expectedVersion:0,reason:"Assign"};
function mutate(body:object,origin:string|null="https://qms.example.test",contentType="application/json"){
  return POST(new NextRequest(url,{method:"POST",headers:{"content-type":contentType,...(origin?{origin}:{})},body:JSON.stringify(body)}),params);
}
describe("requirement accountability API",()=>{
  beforeEach(()=>{vi.resetAllMocks();mocks.auth.mockResolvedValue(context);});
  it("requires exact record access and never caches private assignment history",async()=>{
    mocks.detail.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("Access denied")).mockResolvedValueOnce({eligible:true,history:[],owners:[]});
    expect((await GET(new NextRequest(url),params)).status).toBe(404);
    expect((await GET(new NextRequest(url),params)).status).toBe(403);
    const response=await GET(new NextRequest(url),params);
    expect(response.status).toBe(200);expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.detail).toHaveBeenCalledWith(context,id);
  });
  it("requires same-origin JSON and exact optimistic revision shape",async()=>{
    vi.stubEnv("QMS_PUBLIC_ORIGIN",undefined);
    try{
      expect((await mutate(input,null)).status).toBe(403);
      expect((await mutate(input,"https://other.example")).status).toBe(403);
      expect((await mutate(input,undefined,"text/plain")).status).toBe(415);
      for(const bad of [{expectedVersion:-1},{expectedVersion:"1"},{reason:" "},{ownerUserId:"bad"},{organizationId:id}])
        expect((await mutate({...input,...bad})).status).toBe(422);
      expect(mocks.revise).not.toHaveBeenCalled();
      mocks.revise.mockRejectedValueOnce(new Error("Access denied")).mockResolvedValueOnce({id,version:1});
      expect((await mutate(input)).status).toBe(403);
      expect((await mutate(input)).status).toBe(200);
      expect(mocks.revise).toHaveBeenCalledWith(context,id,input);
    }finally{vi.unstubAllEnvs();}
  });
});
