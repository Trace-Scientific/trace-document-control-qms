import { NextRequest } from "next/server";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { POST } from "./route";
const { authenticate,disposition,close,evaluate }=vi.hoisted(()=>({authenticate:vi.fn(),disposition:vi.fn(),close:vi.fn(),evaluate:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",()=>({authenticateRequest:authenticate,AuthenticationRequiredError:class extends Error{}}));
vi.mock("@/lib/inventory/inventory-recall-controls",()=>({InventoryRecallControlService:class{
  dispositionImpact=disposition;closeImpact=close;evaluateEscalations=evaluate;
}}));
const origin="https://qms.example.test";
const id="b1234567-1234-4234-8234-123456789012";
const ctx={organizationId:"tenant",userId:"actor",userState:"ACTIVE",grants:[]};
function request(body:unknown,requestOrigin=origin,contentType="application/json"){
  return new NextRequest(origin+"/api/inventory/recall-controls",{method:"POST",headers:{origin:requestOrigin,"content-type":contentType},body:JSON.stringify(body)});
}
beforeEach(()=>{vi.resetAllMocks();vi.stubEnv("QMS_PUBLIC_ORIGIN",origin);authenticate.mockResolvedValue(ctx);close.mockResolvedValue({id});disposition.mockResolvedValue({id});});
afterEach(()=>vi.unstubAllEnvs());
describe("recall review mutation boundary",()=>{
  it("requires same-origin strict JSON and session-derived scope",async()=>{
    const body={action:"close",impactId:id,reason:"  Reviewed  "};
    expect((await POST(request(body,"https://other.example.test"))).status).toBe(403);
    expect((await POST(request(body,origin,"text/plain"))).status).toBe(415);
    expect((await POST(request({...body,organizationId:"foreign"}))).status).toBe(422);
    expect((await POST(request({...body,reason:" "}))).status).toBe(422);
    expect(close).not.toHaveBeenCalled();
    const result=await POST(request(body));
    expect(result.status).toBe(201);expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(close).toHaveBeenCalledWith(ctx,{...body,reason:"Reviewed",organizationId:"tenant"});
  });
  it("returns a controlled forbidden result and never sends an external notification",async()=>{
    disposition.mockRejectedValue(new Error("Access denied"));
    expect((await POST(request({action:"disposition",impactId:id,disposition:"NO_IMPACT",reason:"Reviewed"}))).status).toBe(403);
    expect(evaluate).not.toHaveBeenCalled();
  });
});
