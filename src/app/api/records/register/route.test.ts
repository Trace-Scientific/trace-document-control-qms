import {beforeEach,describe,it,expect,vi} from "vitest";
import {NextRequest} from "next/server";
import {GET,POST} from "./route";
const mocks=vi.hoisted(()=>({authenticate:vi.fn(),read:vi.fn(),options:vi.fn(),export:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",async original=>({...await original<typeof import("@/lib/security/authenticated-request")>(),authenticateRequest:mocks.authenticate}));
vi.mock("@/lib/records/register",async original=>({...await original<typeof import("@/lib/records/register")>(),readRecordRegister:mocks.read,readRecordTypeOptions:mocks.options,exportRecordRegister:mocks.export}));
const url="https://qms.example.test/api/records/register",context={organizationId:"tenant"};
const post=(body:object,origin="https://qms.example.test")=>new NextRequest(url,{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(body)});
describe("record register HTTP contract",()=>{
  beforeEach(()=>{vi.resetAllMocks();mocks.authenticate.mockResolvedValue(context);mocks.read.mockResolvedValue({rows:[]});mocks.options.mockResolvedValue([]);mocks.export.mockResolvedValue({csv:"synthetic",sha256:"digest",scopeSha256:"scope"});});
  it("isolates type choice lookup from record data and rejects mixed or repeated filters",async()=>{
    const res=await GET(new NextRequest(url+"?typeOptions=1"));expect(res.status).toBe(200);expect(res.headers.get("cache-control")).toBe("private, no-store");expect(res.headers.get("vary")).toBe("Cookie");expect(mocks.options).toHaveBeenCalledWith(context);
    for(const query of ["typeOptions=1&page=1","typeOptions=0","page=1&page=2","organizationId=foreign"])expect((await GET(new NextRequest(url+"?"+query))).status).toBe(422);
    expect(mocks.read).not.toHaveBeenCalled();
  });
  it("passes normalized exact filters and emits both scope and byte digest receipts",async()=>{
    const recordId="11111111-1111-4111-8111-111111111111";
    expect((await GET(new NextRequest(url+"?recordId="+recordId))).status).toBe(200);
    expect(mocks.read).toHaveBeenCalledWith(context,expect.objectContaining({recordId,page:1}));
    const res=await POST(post({recordId,reason:"  Inspection  "}));
    expect(res.headers.get("x-content-sha256")).toBe("digest");expect(res.headers.get("x-record-register-scope-sha256")).toBe("scope");
    expect(mocks.export).toHaveBeenCalledWith(context,expect.objectContaining({recordId,reason:"Inspection"}));
  });
  it("rejects cross-origin or invalid exports before service invocation",async()=>{
    expect((await POST(post({reason:"Inspection"},"https://foreign.test"))).status).toBe(403);
    expect((await POST(post({reason:""}))).status).toBe(422);
    expect((await POST(post({reason:"Inspection",page:1}))).status).toBe(422);
    expect(mocks.export).not.toHaveBeenCalled();
  });
});
