import {NextRequest} from "next/server";
import {beforeEach,describe,expect,it,vi} from "vitest";
import {GET,POST} from "./route";
import {RiskRegisterExportLimit} from "@/lib/quality/risk-register";
import {AuthenticationRequiredError} from "@/lib/security/authenticated-request";
const mocks=vi.hoisted(()=>({auth:vi.fn(),list:vi.fn(),detail:vi.fn(),options:vi.fn(),export:vi.fn(),create:vi.fn(),revise:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",async original=>({...await original<typeof import("@/lib/security/authenticated-request")>(),authenticateRequest:mocks.auth}));
vi.mock("@/lib/quality/risk-register-store",()=>({PrismaRiskRegisterStore:class{list=mocks.list;detail=mocks.detail;options=mocks.options;export=mocks.export;create=mocks.create;revise=mocks.revise;}}));
const id="10000000-0000-4000-8000-000000000001",org="org",actor="actor",origin="https://qms.example.test",base=origin+"/api/quality/risks";
const permissions=(...keys:string[])=>mocks.auth.mockResolvedValue({organizationId:org,userId:actor,userState:"ACTIVE",grants:keys.map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))});
const get=(query="")=>new NextRequest(base+query);
const post=(body:object,requestOrigin=origin,query="")=>new NextRequest(base+query,{method:"POST",headers:{origin:requestOrigin,"content-type":"application/json"},body:JSON.stringify(body)});
describe("risk register paging and export API",()=>{
  beforeEach(()=>{vi.resetAllMocks();permissions("quality_event.read","quality_event.manage");mocks.list.mockResolvedValue({rows:[]});mocks.detail.mockResolvedValue({id});mocks.options.mockResolvedValue({canManage:true,owners:[]});mocks.export.mockResolvedValue({csv:"header\r\n",sha256:"a".repeat(64),rowCount:0});});
  it("binds default and applied filters to the authenticated tenant and actor",async()=>{
    expect((await GET(get())).status).toBe(200);
    expect(mocks.list).toHaveBeenCalledWith(org,actor,true,{view:"CURRENT",owner:"ALL",search:"",page:1});
    const response=await GET(get("?view=DUE_SOON&owner=MINE&search=%20%25%20&page=2"));
    expect(response.status).toBe(200);expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.list).toHaveBeenLastCalledWith(org,actor,true,{view:"DUE_SOON",owner:"MINE",search:"%",page:2});
  });
  it("loads exact detail and editor options separately",async()=>{
    expect((await GET(get("?riskId="+id))).status).toBe(200);
    expect(mocks.detail).toHaveBeenCalledWith(org,id);
    expect((await GET(get("?editOptions=1"))).status).toBe(200);expect(mocks.options).toHaveBeenCalledWith(org,true);
    permissions("quality_event.read");expect((await GET(get("?editOptions=1"))).status).toBe(200);expect(mocks.options).toHaveBeenLastCalledWith(org,false);
    expect(mocks.list).not.toHaveBeenCalled();mocks.detail.mockResolvedValue(null);
    expect((await GET(get("?riskId="+id))).status).toBe(404);
  });
  it("rejects duplicate, invalid, mixed or foreign-scope inputs",async()=>{
    for(const query of ["?page=0","?page=2&page=3","?view=OTHER","?owner="+id,"?organizationId="+id,"?riskId="+id+"&page=1","?editOptions=1&riskId="+id,"?riskId=bad","?editOptions=0"])
      expect((await GET(get(query))).status).toBe(422);
    expect(mocks.list).not.toHaveBeenCalled();expect(mocks.detail).not.toHaveBeenCalled();expect(mocks.options).not.toHaveBeenCalled();
  });
  it("requires read/manage, same-origin reason and strict applied export scope",async()=>{
    const response=await POST(post({operation:"EXPORT",reason:" Review ",view:"HIGH",search:" % ",owner:"MINE"}));
    expect(response.status).toBe(200);expect(response.headers.get("x-content-sha256")).toBe("a".repeat(64));expect(response.headers.get("x-row-count")).toBe("0");
    expect(response.headers.get("cache-control")).toBe("private, no-store");expect(await response.text()).toBe("header\r\n");
    expect(mocks.export).toHaveBeenCalledWith(org,actor,{view:"HIGH",owner:"MINE",search:"%"},"Review");
    for(const body of [{operation:"EXPORT",reason:" "},{operation:"EXPORT",reason:"Review",page:1},{operation:"EXPORT",reason:"Review",organizationId:id}])
      expect((await POST(post(body))).status).toBe(422);
    expect((await POST(post({operation:"EXPORT",reason:"Review"},"https://other.example.test"))).status).toBe(403);
    permissions("quality_event.read");expect((await POST(post({operation:"EXPORT",reason:"Review"}))).status).toBe(403);
    permissions("quality_event.manage");expect((await POST(post({operation:"EXPORT",reason:"Review"}))).status).toBe(403);
    expect(mocks.export).toHaveBeenCalledTimes(1);expect(mocks.create).not.toHaveBeenCalled();
  });
  it("preserves governed create and reassessment routes",async()=>{
    const assessment={likelihood:4,impact:4,controls:"Synthetic controls",rationale:"Synthetic rationale",ownerUserId:id,reviewDueAt:"2027-01-01"};
    mocks.create.mockResolvedValue({id,revision:1});mocks.revise.mockResolvedValue({id,revision:2});
    expect((await POST(post({operation:"CREATE",...assessment,riskNumber:"R-1",title:"Test",process:"Lab",description:"Synthetic"}))).status).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith(org,actor,expect.objectContaining({riskNumber:"R-1",disposition:"OPEN"}));
    expect((await POST(post({operation:"ASSESS",...assessment,riskId:id,expectedRevision:1,disposition:"MONITORING"}))).status).toBe(201);
    expect(mocks.revise).toHaveBeenCalledWith(org,actor,expect.objectContaining({riskId:id,expectedRevision:1,disposition:"MONITORING"}));
    permissions("quality_event.read");expect((await POST(post({operation:"ASSESS",...assessment,riskId:id,expectedRevision:1,disposition:"MONITORING"}))).status).toBe(403);
  });
  it("fails closed for missing authentication, scope-only access and excessive matching records",async()=>{
    mocks.auth.mockRejectedValueOnce(new AuthenticationRequiredError());expect((await GET(get())).status).toBe(401);
    mocks.auth.mockResolvedValueOnce({organizationId:org,userId:actor,userState:"ACTIVE",grants:[{permission:"quality_event.read",scopeType:"SITE",scopeId:id}]});
    expect((await GET(get())).status).toBe(403);
    mocks.export.mockRejectedValueOnce(new RiskRegisterExportLimit("Narrow the register"));expect((await POST(post({operation:"EXPORT",reason:"Review"}))).status).toBe(422);
  });
});
