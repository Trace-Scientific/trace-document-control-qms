import {beforeEach,describe,it,expect,vi} from "vitest";
import {NextRequest} from "next/server";
import {GET,POST} from "./route";
const mocks=vi.hoisted(()=>({authenticate:vi.fn(),read:vi.fn(),export:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",async original=>({...await original<typeof import("@/lib/security/authenticated-request")>(),authenticateRequest:mocks.authenticate}));
vi.mock("@/lib/equipment/register-store",async original=>({...await original<typeof import("@/lib/equipment/register-store")>(),readEquipmentRegister:mocks.read,exportEquipmentRegister:mocks.export}));
const url="https://qms.example.test/api/equipment/register",context={organizationId:"tenant"};
const post=(body:object,origin="https://qms.example.test",query="")=>new NextRequest(url+query,{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(body)});
describe("equipment register HTTP",()=>{
 beforeEach(()=>{vi.resetAllMocks();mocks.authenticate.mockResolvedValue(context);mocks.read.mockResolvedValue({rows:[]});mocks.export.mockResolvedValue({csv:"synthetic",sha256:"digest",scopeSha256:"scope"});});
 it("rejects repeated, unknown and invalid filters before database reads",async()=>{
  for(const query of ["page=1&page=2","organizationId=foreign","page=0","view=wrong","equipmentId=wrong"])expect((await GET(new NextRequest(url+"?"+query))).status).toBe(422);
  expect(mocks.read).not.toHaveBeenCalled();
 });
 it("reads exact tenant-scoped filters and attaches private response controls",async()=>{
  const equipmentId="11111111-1111-4111-8111-111111111111";
  const r=await GET(new NextRequest(url+"?equipmentId="+equipmentId));expect(r.status).toBe(200);
  expect(r.headers.get("cache-control")).toBe("private, no-store");expect(r.headers.get("vary")).toBe("Cookie");
  expect(mocks.read).toHaveBeenCalledWith(context,expect.objectContaining({equipmentId,page:1}));
 });
 it("requires same origin JSON, a governed reason and matching filter body",async()=>{
  expect((await POST(post({reason:"Inspection"},"https://foreign.test"))).status).toBe(403);
  expect((await POST(post({reason:""}))).status).toBe(422);
  expect((await POST(post({reason:"Inspection",page:1}))).status).toBe(422);
  expect((await POST(post({reason:"Inspection"},undefined,"?view=holds"))).status).toBe(422);
  expect(mocks.export).not.toHaveBeenCalled();
  const res=await POST(post({reason:"  Inspection ",view:"holds"}));
  expect(res.headers.get("x-content-sha256")).toBe("digest");expect(res.headers.get("x-equipment-register-scope-sha256")).toBe("scope");
  expect(mocks.export).toHaveBeenCalledWith(context,expect.objectContaining({reason:"Inspection",view:"holds"}));
 });
 it("returns 403 to a denied read or export without reporting success",async()=>{
  mocks.read.mockRejectedValue(Error("Access denied"));mocks.export.mockRejectedValue(Error("Access denied"));
  expect((await GET(new NextRequest(url))).status).toBe(403);expect((await POST(post({reason:"Inspection"}))).status).toBe(403);
 });
});
