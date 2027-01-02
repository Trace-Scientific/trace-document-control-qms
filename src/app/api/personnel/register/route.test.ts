import {NextRequest} from "next/server";
import {beforeEach,describe,expect,it,vi} from "vitest";
import {GET,POST} from "./route";
const mocks=vi.hoisted(()=>({auth:vi.fn(),list:vi.fn(),detail:vi.fn(),options:vi.fn(),save:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",async original=>({...await original<typeof import("@/lib/security/authenticated-request")>(),authenticateRequest:mocks.auth}));
vi.mock("@/lib/personnel/personnel-register",async original=>({...await original<typeof import("@/lib/personnel/personnel-register")>(),readPersonnelRegister:mocks.list,readPersonnelDetail:mocks.detail,readPersonnelJobOptions:mocks.options,exportPersonnelRegister:mocks.save}));
const url="https://qms.example.invalid/api/personnel/register",ctx={organizationId:"org",userId:"actor"},id="10000000-0000-4000-8000-000000000001";
const get=(query="")=>GET(new NextRequest(url+query));
const post=(body:object,origin="https://qms.example.invalid")=>POST(new NextRequest(url,{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(body)}));
describe("personnel register API",()=>{
  beforeEach(()=>{vi.resetAllMocks();mocks.auth.mockResolvedValue(ctx);mocks.list.mockResolvedValue({rows:[]});mocks.detail.mockResolvedValue({rows:[]});mocks.options.mockResolvedValue([]);mocks.save.mockResolvedValue({csv:"synthetic",sha256:"a".repeat(64)});});
  it("reads exact scoped register and history without caching",async()=>{
    const r=await get("?status=ACTIVE&assignment=MISSING_PRIMARY&page=2");expect(r.status).toBe(200);expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.list).toHaveBeenCalledWith(ctx,{status:"ACTIVE",assignment:"MISSING_PRIMARY",query:"",page:2});
    expect((await get("?detailId="+id+"&view=ALL&page=2")).status).toBe(200);
    expect(mocks.detail).toHaveBeenCalledWith(ctx,{detailId:id,view:"ALL",page:2});
    expect((await get("?jobOptions=1")).status).toBe(200);expect(mocks.options).toHaveBeenCalledWith(ctx);
  });
  it("rejects duplicate and mixed scope before reading",async()=>{
    for(const q of ["?page=1&page=2","?organizationId="+id,"?detailId="+id+"&status=ACTIVE","?jobOptions=1&page=2","?view=ALL","?page=01"])expect((await get(q)).status).toBe(422);
    expect(mocks.list).not.toHaveBeenCalled();expect(mocks.detail).not.toHaveBeenCalled();expect(mocks.options).not.toHaveBeenCalled();
  });
  it("exports only the matching scope with reason and digest",async()=>{
    const r=await post({assignment:"UNASSIGNED",reason:"Audit"});expect(r.status).toBe(200);expect(r.headers.get("x-content-sha256")).toBe("a".repeat(64));
    expect(mocks.save).toHaveBeenCalledWith(ctx,{status:"ALL",assignment:"UNASSIGNED",query:"",reason:"Audit"});
    expect((await post({reason:"Audit",page:2})).status).toBe(422);expect((await post({reason:"Audit"},"https://foreign.example.invalid")).status).toBe(403);
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });
  it("does not expose unavailable detail or unauthorized operations",async()=>{
    const {PersonnelNotFound}=await import("@/lib/personnel/personnel-register");mocks.detail.mockRejectedValue(new PersonnelNotFound());mocks.list.mockRejectedValue(Error("Access denied"));mocks.options.mockRejectedValue(Error("Access denied"));mocks.save.mockRejectedValue(Error("Access denied"));
    expect((await get("?detailId="+id)).status).toBe(404);expect((await get()).status).toBe(403);expect((await get("?jobOptions=1")).status).toBe(403);expect((await post({reason:"Audit"})).status).toBe(403);
  });
});
