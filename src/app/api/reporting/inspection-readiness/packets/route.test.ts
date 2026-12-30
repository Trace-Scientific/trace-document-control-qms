import { NextRequest } from "next/server";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { GET,POST } from "./route";
const { auth,capture,list,exportPacket }=vi.hoisted(()=>({auth:vi.fn(),capture:vi.fn(),list:vi.fn(),exportPacket:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",()=>({authenticateRequest:auth,AuthenticationRequiredError:class extends Error{}}));
vi.mock("@/lib/reporting/inspection-readiness-packet",()=>({captureInspectionReadinessPacket:capture,listInspectionReadinessPackets:list,
  exportInspectionReadinessPacket:exportPacket,ReadinessPacketError:class extends Error{}}));
const origin="https://qms.example.test",url=origin+"/api/reporting/inspection-readiness/packets",id="b1234567-1234-4234-8234-123456789012",context={organizationId:"tenant",userId:"actor"};
const body={requestId:id,sourceKeys:["QUALITY_CAPA","PT"]};
const post=(input:unknown,requestOrigin=origin,contentType="application/json")=>new NextRequest(url,{method:"POST",headers:{origin:requestOrigin,"content-type":contentType},body:JSON.stringify(input)});
beforeEach(()=>{vi.resetAllMocks();vi.stubEnv("QMS_PUBLIC_ORIGIN",origin);auth.mockResolvedValue(context);capture.mockResolvedValue({id,created:true});list.mockResolvedValue({rows:[]});});
afterEach(()=>vi.unstubAllEnvs());
describe("inspection packet route",()=>{
  it("requires strict same-origin JSON and permits only explicit valid source keys with session scope",async()=>{
    expect((await POST(post(body,"https://evil.example.test"))).status).toBe(403);
    expect((await POST(post(body,origin,"text/plain"))).status).toBe(415);
    for(const invalid of [{...body,organizationId:"foreign"},{...body,sourceKeys:[]},{...body,sourceKeys:["PT","PT"]},{...body,sourceKeys:["OTHER"]}])
      expect((await POST(post(invalid))).status).toBe(422);
    expect(capture).not.toHaveBeenCalled();
    const response=await POST(post(body));expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(capture).toHaveBeenCalledWith(context,id,body.sourceKeys);
    capture.mockResolvedValue({id,created:false});expect((await POST(post(body))).status).toBe(200);
  });
  it("returns unavailable across scope boundaries and validates private ZIP delivery",async()=>{
    exportPacket.mockResolvedValue(null);
    expect((await GET(new NextRequest(url+"?packetId="+id))).status).toBe(404);
    expect((await GET(new NextRequest(url+"?packetId=bad"))).status).toBe(422);
    expect(exportPacket).toHaveBeenCalledWith(context,id);
    exportPacket.mockResolvedValue({bytes:Buffer.from("ZIP"),filename:"inspection-test.zip"});
    const response=await GET(new NextRequest(url+"?packetId="+id));
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="inspection-test.zip"');
    expect(response.headers.get("content-type")).toBe("application/zip");
    expect(await response.text()).toBe("ZIP");
    expect((await GET(new NextRequest(url+"?page=2"))).status).toBe(200);
    expect(list).toHaveBeenCalledWith(context,2);
  });
});
