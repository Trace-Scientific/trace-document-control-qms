import {NextRequest} from "next/server";
import {afterEach,describe,expect,it,vi} from "vitest";
import {GET,POST} from "./route";
import type {AuthorizationContext} from "@/lib/security/authorization";
const {authenticateRequest}=vi.hoisted(()=>({authenticateRequest:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",async importOriginal=>({...await importOriginal<typeof import("@/lib/security/authenticated-request")>(),authenticateRequest}));
const root="https://example.invalid",url=root+"/api/reporting",id="00000000-0000-4000-8000-000000000001";
const context=(...permissions:string[]):AuthorizationContext=>({organizationId:id,userId:id,userState:"ACTIVE",grants:permissions.map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))});
const get=()=>GET(new NextRequest(url+"?catalog=1"));
const post=(body:unknown,origin=root)=>POST(new NextRequest(url,{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(body)}));
afterEach(()=>{vi.resetAllMocks();vi.unstubAllEnvs();});
describe("approved reporting catalog route",()=>{
  it("returns only authorized source keys, including module entitlement restrictions",async()=>{
    authenticateRequest.mockResolvedValue(context("report.read","training.read"));
    const response=await get();expect(response.status).toBe(200);expect((await response.json()).data).toEqual(["TRAINING_ASSIGNMENT_SUMMARY"]);
    expect(response.headers.get("cache-control")).toContain("no-store");
    authenticateRequest.mockResolvedValue(context("report.read"));expect((await (await get()).json()).data).toEqual([]);
    authenticateRequest.mockResolvedValue(context("training.read"));expect((await get()).status).toBe(403);
  });
  it("rejects unsupported sources, tenant overrides, origin and missing module grants",async()=>{
    vi.stubEnv("QMS_PUBLIC_ORIGIN",root);authenticateRequest.mockResolvedValue(context("report.read","report.manage"));
    const input={operation:"ensure-standard-definition",sourceKey:"TRAINING_ASSIGNMENT_SUMMARY"};
    expect((await post({...input,sourceKey:"User"})).status).toBe(422);
    expect((await post({...input,organizationId:id})).status).toBe(422);
    expect((await post(input,"https://foreign.invalid")).status).toBe(403);
    expect((await post(input)).status).toBe(403);
    expect((await GET(new NextRequest(url+"?catalog=1&reportDefinitionId="+id))).status).toBe(422);
  });
});
