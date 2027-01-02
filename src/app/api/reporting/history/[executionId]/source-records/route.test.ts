import {NextRequest} from "next/server";
import {beforeEach,describe,expect,it,vi} from "vitest";
import {AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import {ReportingError} from "@/lib/reporting/reporting";
import {GET} from "./route";
const {auth,read}=vi.hoisted(()=>({auth:vi.fn(),read:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",async original=>({...await original<typeof import("@/lib/security/authenticated-request")>(),authenticateRequest:auth}));
vi.mock("@/lib/reporting/report-source-follow-up",async original=>({...await original<typeof import("@/lib/reporting/report-source-follow-up")>(),readCurrentSourceRecords:read}));
const id="00000000-0000-4000-8000-000000000001",hash="a".repeat(64),context={organizationId:id};
const endpoint="https://example.invalid/api/reporting/history/"+id+"/source-records";
const query="?status=OPEN&expectedResultSha256="+hash;
const request=(suffix=query,executionId=id)=>GET(new NextRequest(endpoint+suffix),{params:Promise.resolve({executionId})});
describe("current report source records route",()=>{
  beforeEach(()=>{auth.mockReset().mockResolvedValue(context);read.mockReset().mockResolvedValue({rows:[],total:0});});
  it("binds authentication, exact execution, group, digest and page; prevents caching",async()=>{
    const result=await request(query+"&page=2");
    expect(result.status).toBe(200);expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(read).toHaveBeenCalledWith(context,id,{status:"OPEN",expectedResultSha256:hash,page:"2"});
    expect(await result.json()).toEqual({data:{rows:[],total:0}});
  });
  it("rejects invalid IDs, missing digest, unknown, duplicate and noncanonical parameters before data reads",async()=>{
    for(const suffix of ["?status=OPEN",query+"&status=OPEN",query+"&tenantId="+id,query+"&page=1e2",query+"&page=0"])
      expect((await request(suffix)).status).toBe(422);
    expect((await request(query,"not-a-uuid")).status).toBe(422);
    expect(read).not.toHaveBeenCalled();
  });
  it("distinguishes authentication, grants, hidden execution, failed integrity and unexpected errors",async()=>{
    auth.mockRejectedValueOnce(new AuthenticationRequiredError());expect((await request()).status).toBe(401);
    for(const [error,status] of [[Error("Access denied"),403],[new ReportingError("Report execution not found"),404],[new ReportingError("Refresh the verified stored report before reviewing current records"),409],[Error("private error detail"),500]] as const){
      read.mockRejectedValueOnce(error);const response=await request();
      expect(response.status).toBe(status);expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(JSON.stringify(await response.json())).not.toContain("private error detail");
    }
  });
});
