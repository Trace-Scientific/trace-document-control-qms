import {NextRequest} from "next/server";
import {afterEach,describe,expect,it,vi} from "vitest";
import {AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import type {AuthorizationContext} from "@/lib/security/authorization";
import {GET as list} from "./route";
import {GET as detail,POST as finalize} from "./[executionId]/route";
import {POST as legacyFinalize} from "../finalized/route";

const id="00000000-0000-4000-8000-000000000001",origin="https://example.invalid",path=origin+"/api/reporting/history";
const context:AuthorizationContext={organizationId:id,userId:id,userState:"ACTIVE",grants:["report.read","report.manage"].map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};
const mocks=vi.hoisted(()=>({authenticateRequest:vi.fn(),finalizeExecution:vi.fn(),readReportHistory:vi.fn(),readReportHistoryDetail:vi.fn()}));
vi.mock("@/lib/security/authenticated-request",async importOriginal=>({...await importOriginal<typeof import("@/lib/security/authenticated-request")>(),authenticateRequest:mocks.authenticateRequest}));
vi.mock("@/lib/reporting/report-history",async importOriginal=>({...await importOriginal<typeof import("@/lib/reporting/report-history")>(),readReportHistory:mocks.readReportHistory,readReportHistoryDetail:mocks.readReportHistoryDetail}));
vi.mock("@/lib/reporting/finalized-reports",()=>({FinalizedReportService:class{finalizeExecution=mocks.finalizeExecution;}}));
const params={params:Promise.resolve({executionId:id})},body={expectedResultSha256:"a".repeat(64),reason:"Reviewed"};
const post=(value:unknown,url=path+"/"+id,requestOrigin=origin)=>new NextRequest(url,{method:"POST",headers:{origin:requestOrigin,"content-type":"application/json"},body:JSON.stringify(value)});
afterEach(()=>{vi.resetAllMocks();vi.unstubAllEnvs();});
describe("report history routes",()=>{
  it("requires authentication and rejects duplicate or caller-supplied tenant filters before loading data",async()=>{
    mocks.authenticateRequest.mockRejectedValueOnce(new AuthenticationRequiredError());
    expect((await list(new NextRequest(path))).status).toBe(401);
    mocks.authenticateRequest.mockResolvedValue(context);
    expect((await list(new NextRequest(path+"?page=1&page=2"))).status).toBe(422);
    expect((await list(new NextRequest(path+"?organizationId="+id))).status).toBe(422);
    expect(mocks.readReportHistory).not.toHaveBeenCalled();
    mocks.readReportHistory.mockResolvedValue({rows:[],total:0});
    const response=await list(new NextRequest(path+"?page=3&state=FINALIZED"));
    expect(response.status).toBe(200);expect(response.headers.get("cache-control")).toContain("no-store");
    expect(mocks.readReportHistory).toHaveBeenCalledWith(context,{query:"",page:3,state:"FINALIZED"});
  });
  it("does not distinguish missing and non-owned exact reports",async()=>{
    mocks.authenticateRequest.mockResolvedValue(context);mocks.readReportHistoryDetail.mockResolvedValue(null);
    expect((await detail(new NextRequest(path+"/"+id),params)).status).toBe(404);
    expect((await detail(new NextRequest(path+"/"+id+"?organizationId="+id),params)).status).toBe(422);
    expect(mocks.readReportHistoryDetail).toHaveBeenCalledExactlyOnceWith(context,id);
  });
  it("requires same origin and explicit digest/reason on both finalize endpoints",async()=>{
    vi.stubEnv("QMS_PUBLIC_ORIGIN",origin);
    mocks.authenticateRequest.mockResolvedValue(context);
    expect((await finalize(post(body,path+"/"+id,"https://foreign.invalid"),params)).status).toBe(403);
    expect((await finalize(post({expectedResultSha256:body.expectedResultSha256}),params)).status).toBe(422);
    expect((await legacyFinalize(post({operation:"finalize-execution",reportExecutionId:id},origin+"/api/reporting/finalized"))).status).toBe(422);
    expect(mocks.finalizeExecution).not.toHaveBeenCalled();
    mocks.finalizeExecution.mockResolvedValue({id});
    expect((await finalize(post(body),params)).status).toBe(201);
    expect(mocks.finalizeExecution).toHaveBeenCalledWith(context,{organizationId:id,reportExecutionId:id,...body});
    expect((await legacyFinalize(post({operation:"finalize-execution",reportExecutionId:id,...body},origin+"/api/reporting/finalized"))).status).toBe(200);
    expect(mocks.finalizeExecution).toHaveBeenCalledTimes(2);
  });
});
