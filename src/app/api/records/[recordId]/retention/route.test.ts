import {beforeEach,describe,it,expect,vi} from "vitest";
import {NextRequest} from "next/server";
import { GET,POST } from "./route";
import {AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import type {AuthorizationContext} from "@/lib/security/authorization";
const mocks=vi.hoisted(()=>({authenticate:vi.fn(),detail:vi.fn(),create:vi.fn(),release:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",async original=>({...await original<typeof import("@/lib/security/authenticated-request")>(),authenticateRequest:mocks.authenticate}));
vi.mock("@/lib/retention/prisma-store",()=>({PrismaRetentionStore:class{},readQualityRecordRetentionDetail:mocks.detail}));
vi.mock("@/lib/retention/service",async original=>({...await original<typeof import("@/lib/retention/service")>(),RetentionService:class{createHold=mocks.create;releaseHold=mocks.release;}}));
const recordId="11111111-1111-4111-8111-111111111111",holdId="22222222-2222-4222-8222-222222222222";
const context:AuthorizationContext={organizationId:"org",userId:"user",userState:"ACTIVE",grants:["record.read","administration.manage"].map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};
const params={params:Promise.resolve({recordId})},url="https://qms.example.test/api/records/"+recordId+"/retention";
function post(input:object,origin="https://qms.example.test"){return new NextRequest(url,{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(input)});}
describe("exact selected-record retention control",()=>{
  beforeEach(()=>{vi.resetAllMocks();mocks.authenticate.mockResolvedValue(context);mocks.detail.mockResolvedValue({state:"HELD"});mocks.create.mockResolvedValue({id:holdId});});
  it("uses the selected path ID, no cache, and rejects arbitrary query parameters",async()=>{
    const r=await GET(new NextRequest(url),params);expect(r.status).toBe(200);expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.detail).toHaveBeenCalledWith(context,recordId);
    expect((await GET(new NextRequest(url+"?organizationId=elsewhere"),params)).status).toBe(422);
    mocks.authenticate.mockRejectedValueOnce(new AuthenticationRequiredError());expect((await GET(new NextRequest(url),params)).status).toBe(401);
  });
  it("binds hold placement and release to the exact authenticated record",async()=>{
    expect((await POST(post({operation:"CREATE_HOLD",reason:"  Preservation  "}),params)).status).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith(context,{organizationId:"org",entityType:"QualityRecord",entityId:recordId,reason:"Preservation"});
    const r=await POST(post({operation:"RELEASE_HOLD",holdId,reason:"Approved release"}),params);
    expect(r.status).toBe(200);expect(await r.json()).toEqual({data:{id:holdId,released:true}});
    expect(mocks.release).toHaveBeenCalledWith(context,{organizationId:"org",holdId,expectedRecordId:recordId,reason:"Approved release"});
  });
  it("rejects cross-origin, unauthorized, blank reason and injected identity",async()=>{
    const input={operation:"CREATE_HOLD",reason:"Preservation"};
    expect((await POST(post(input,"https://foreign.invalid"),params)).status).toBe(403);
    for(const grants of [context.grants.slice(0,1),context.grants.slice(1)]){
      mocks.authenticate.mockResolvedValueOnce({...context,grants});
      expect((await POST(post(input),params)).status).toBe(403);
    }
    expect((await POST(post({...input,reason:" "}),params)).status).toBe(422);
    expect((await POST(post({...input,entityId:holdId}),params)).status).toBe(422);
    expect(mocks.create).not.toHaveBeenCalled();expect(mocks.release).not.toHaveBeenCalled();
  });
});
