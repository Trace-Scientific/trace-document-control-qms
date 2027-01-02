import {beforeEach,describe,it,expect,vi} from "vitest";
import {NextRequest} from "next/server";
import {POST} from "./route";
const mocks=vi.hoisted(()=>({authenticate:vi.fn(),export:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",async original=>({...await original<typeof import("@/lib/security/authenticated-request")>(),authenticateRequest:mocks.authenticate}));
vi.mock("@/lib/records/export",async original=>({...await original<typeof import("@/lib/records/export")>(),exportQualityRecord:mocks.export}));
const id="11111111-1111-4111-8111-111111111111",context={organizationId:"tenant"},url="https://qms.example.test/api/records/"+id+"/export",params={params:Promise.resolve({recordId:id})};
const post=(body:object,origin="https://qms.example.test",query="")=>new NextRequest(url+query,{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(body)});
describe("exact record file export HTTP contract",()=>{
  beforeEach(()=>{vi.resetAllMocks();mocks.authenticate.mockResolvedValue(context);mocks.export.mockResolvedValue({bytes:Buffer.from("synthetic"),recordId:id,mimeType:"application/pdf",filename:'bad"\\name.pdf',recordNumber:"R-1",status:"ACTIVE",recordTypeCode:"SYNTH",sha256:"digest"});});
  it("binds exact authenticated identity, reason, safe attachment and private scope/digest headers",async()=>{
    const res=await POST(post({reason:" Inspection "}),params);
    expect(res.status).toBe(200);expect(await res.text()).toBe("synthetic");expect(res.headers.get("x-quality-record-id")).toBe(id);expect(res.headers.get("x-content-sha256")).toBe("digest");expect(res.headers.get("cache-control")).toBe("private, no-store");expect(res.headers.get("content-disposition")).toBe('attachment; filename="bad__name.pdf"');
    expect(mocks.export).toHaveBeenCalledWith(context,{organizationId:"tenant",recordId:id,reason:"Inspection"});
  });
  it("denies cross-origin, injected scope, invalid or empty reason",async()=>{
    expect((await POST(post({reason:"Inspection"},"https://foreign.test"),params)).status).toBe(403);
    expect((await POST(post({reason:"Inspection",recordId:id}),params)).status).toBe(422);
    expect((await POST(post({reason:"Inspection"},"https://qms.example.test","?recordId="+id),params)).status).toBe(422);
    expect((await POST(post({reason:" "}),params)).status).toBe(422);
    expect(mocks.export).not.toHaveBeenCalled();
  });
});
