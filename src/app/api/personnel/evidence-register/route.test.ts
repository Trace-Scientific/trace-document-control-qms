import {NextRequest} from "next/server";
import {beforeEach,describe,expect,it,vi} from "vitest";
import {GET,POST} from "./route";
const mocks=vi.hoisted(()=>({auth:vi.fn(),list:vi.fn(),download:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",async original=>({...await original<typeof import("@/lib/security/authenticated-request")>(),authenticateRequest:mocks.auth}));
vi.mock("@/lib/personnel/evidence-register",async original=>({...await original<typeof import("@/lib/personnel/evidence-register")>(),readEvidenceRegister:mocks.list,exportEvidenceRegister:mocks.download}));
const url="https://qms.example.invalid/api/personnel/evidence-register",ctx={organizationId:"org",userId:"actor"},id="10000000-0000-4000-8000-000000000001";
const get=(query="")=>GET(new NextRequest(url+query));
const post=(body:object,origin="https://qms.example.invalid")=>POST(new NextRequest(url,{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(body)}));
describe("personnel evidence register API",()=>{
  beforeEach(()=>{vi.resetAllMocks();mocks.auth.mockResolvedValue(ctx);mocks.list.mockResolvedValue({rows:[]});mocks.download.mockResolvedValue({csv:"synthetic",sha256:"a".repeat(64)});});
  it("reads bounded register and exact record with private headers",async()=>{
    const r=await get("?kind=credential&view=DUE&query=License&page=2");expect(r.status).toBe(200);expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.list).toHaveBeenCalledWith(ctx,{kind:"credential",view:"DUE",query:"License",page:2});
    expect((await get("?kind=qualification&view=ALL&recordId="+id)).status).toBe(200);
    expect(mocks.list).toHaveBeenCalledWith(ctx,{kind:"qualification",view:"ALL",query:"",recordId:id,page:1});
  });
  it("rejects ambiguous/foreign operands before reading",async()=>{
    for(const q of ["?kind=credential&kind=qualification","?kind=credential&organizationId="+id,"?kind=credential&page=01","?kind=credential&recordId="+id,"?kind=qualification&view=ALL&recordId="+id+"&page=2","?kind=credential&employeeId=invalid","?kind=unknown"])expect((await get(q)).status).toBe(422);
    expect(mocks.list).not.toHaveBeenCalled();
  });
  it("exports only exact applied list filters with audit reason, digest and same origin",async()=>{
    const r=await post({kind:"qualification",view:"DUE",employeeId:id,reason:"Inspection"});
    expect(r.status).toBe(200);expect(r.headers.get("x-content-sha256")).toBe("a".repeat(64));expect(r.headers.get("content-disposition")).toContain("qualifications.csv");
    expect(mocks.download).toHaveBeenCalledWith(ctx,{kind:"qualification",view:"DUE",query:"",employeeId:id,reason:"Inspection"});
    expect((await post({kind:"credential",reason:"Inspection",page:1})).status).toBe(422);
    expect((await post({kind:"credential",reason:"Inspection"},"https://other.example.invalid")).status).toBe(403);
    expect(mocks.download).toHaveBeenCalledTimes(1);
  });
  it("denies grants without exposing data",async()=>{
    mocks.list.mockRejectedValue(Error("Access denied"));mocks.download.mockRejectedValue(Error("Access denied"));
    expect((await get("?kind=credential")).status).toBe(403);expect((await post({kind:"credential",reason:"Inspection"})).status).toBe(403);
  });
});
