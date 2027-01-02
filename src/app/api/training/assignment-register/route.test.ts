import {NextRequest} from "next/server";
import {beforeEach,describe,expect,it,vi} from "vitest";
import {GET,POST} from "./route";
const mocks=vi.hoisted(()=>({authenticate:vi.fn(),read:vi.fn(),write:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",async original=>({...await original<typeof import("@/lib/security/authenticated-request")>(),authenticateRequest:mocks.authenticate}));
vi.mock("@/lib/training/assignment-register",async original=>({...await original<typeof import("@/lib/training/assignment-register")>(),readTrainingAssignmentRegister:mocks.read,exportTrainingAssignmentRegister:mocks.write}));
const endpoint="https://qms.example.invalid/api/training/assignment-register",ctx={organizationId:"org",userId:"actor"},id="10000000-0000-4000-8000-000000000001";
const get=(query="")=>GET(new NextRequest(endpoint+query));
const post=(body:object,origin="https://qms.example.invalid")=>POST(new NextRequest(endpoint,{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(body)}));
describe("assignment register API",()=>{
  beforeEach(()=>{vi.resetAllMocks();mocks.authenticate.mockResolvedValue(ctx);mocks.read.mockResolvedValue({rows:[]});mocks.write.mockResolvedValue({csv:"synthetic",sha256:"a".repeat(64)});});
  it("loads exact applied scope, bounded page and private headers",async()=>{
    const r=await get("?status=DUE_SOON&query=%20SOP%20&page=2&employeeId="+id);
    expect(r.status).toBe(200);expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.read).toHaveBeenCalledExactlyOnceWith(ctx,{status:"DUE_SOON",query:"SOP",page:2,employeeId:id});
  });
  it("rejects duplicate or foreign scope and unsupported filters",async()=>{
    for(const query of ["?page=0","?page=1&page=2","?organizationId="+id,"?status=UNKNOWN","?employeeId=invalid","?query="+"x".repeat(201)])expect((await get(query)).status).toBe(422);
    expect(mocks.read).not.toHaveBeenCalled();
  });
  it("exports exact filters with reason and digest but denies cross-origin or page-specific export",async()=>{
    const r=await post({status:"OVERDUE",courseId:id,reason:"Inspection"});
    expect(r.status).toBe(200);expect(r.headers.get("x-content-sha256")).toBe("a".repeat(64));expect(r.headers.get("content-type")).toContain("text/csv");
    expect(mocks.write).toHaveBeenCalledExactlyOnceWith(ctx,{status:"OVERDUE",query:"",courseId:id,reason:"Inspection"});
    expect((await post({reason:"Inspection",page:1})).status).toBe(422);
    expect((await post({reason:"Inspection"},"https://foreign.example.invalid")).status).toBe(403);
    expect(mocks.write).toHaveBeenCalledTimes(1);
  });
  it("denies authorization failures without exposing returned data",async()=>{
    mocks.read.mockRejectedValue(new Error("Access denied"));mocks.write.mockRejectedValue(new Error("Access denied"));
    expect((await get()).status).toBe(403);expect((await post({reason:"Inspection"})).status).toBe(403);
  });
});
