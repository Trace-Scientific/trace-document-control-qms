import { verifyFinancialExport,financialExportHeaders as receiptHeaders } from "@/lib/billing/client-financial-export-scope";
import {createHash} from "node:crypto";
import {NextRequest} from "next/server";
import {beforeEach,describe,it,expect,vi} from "vitest";
import {GET} from "./route";
import {ClientBillingAccessDenied} from "@/lib/billing/client-authorization";
import {AuthenticationRequiredError} from "@/lib/security/authenticated-request";
const mocks=vi.hoisted(()=>({scope:vi.fn(),read:vi.fn(),audit:vi.fn()}));
vi.mock("@/lib/billing/client-authorization",async original=>({...await original<typeof import("@/lib/billing/client-authorization")>(),withClientBillingScope:mocks.scope}));
vi.mock("@/lib/billing/client-contract-history",async original=>({...await original<typeof import("@/lib/billing/client-contract-history")>(),readClientContractHistory:mocks.read}));
const scope={organizationId:"org",customerAccountId:"account",userId:"actor"},tx={auditEvent:{create:mocks.audit}},observedAt="2026-12-31T07:30:00Z";
const request=(query="")=>new NextRequest("https://qms.example.test/api/billing/subscription/contracts"+query);
describe("client contract history endpoint",()=>{
  beforeEach(()=>{vi.resetAllMocks();mocks.scope.mockImplementation(async(_request,_permission,read)=>read(tx,scope));mocks.read.mockResolvedValue({rows:[],total:0,page:1,pageSize:25,hasMore:false,observedAt});});
  it("uses only authenticated billing.read scope and no cache; reads do not write audit events",async()=>{
    const r=await GET(request("?status=EXPIRED&page=2&start=2026-01-01"));
    expect(r.status).toBe(200);expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.scope.mock.calls[0][1]).toBe("billing.read");
    expect(mocks.read).toHaveBeenCalledWith(tx,"account",{status:"EXPIRED",page:2,start:"2026-01-01"},"page");
    expect(mocks.audit).not.toHaveBeenCalled();
    mocks.scope.mockRejectedValueOnce(new AuthenticationRequiredError()).mockRejectedValueOnce(new ClientBillingAccessDenied());
    expect((await GET(request())).status).toBe(401);expect((await GET(request())).status).toBe(403);
  });
  it("fails closed on duplicate or caller-supplied scope, draft status and export pagination",async()=>{
    for(const query of ["?status=PENDING","?page=10001","?status=ACTIVE&status=ALL","?organizationId=elsewhere","?customerAccountId=elsewhere","?format=csv&page=1","?start=2026-02-29","?format=pdf"])
      expect((await GET(request(query))).status).toBe(400);
    expect(mocks.scope).not.toHaveBeenCalled();expect(mocks.audit).not.toHaveBeenCalled();
  });
  it("exports full matching scope and records exact digest, but rejects over-limit exports without a receipt",async()=>{
    const r=await GET(request("?status=CANCELLED&format=csv"));const verified=await verifyFinancialExport(r.clone(),"/api/billing/subscription/contracts?status=CANCELLED&format=csv"),csv=await r.text();
    expect(r.status).toBe(200);expect(r.headers.get("content-type")).toContain("text/csv");
    expect(csv).toContain("Last recorded base amount");
    expect(mocks.read).toHaveBeenCalledWith(tx,"account",{status:"CANCELLED",page:1},"export");
    expect(mocks.audit).toHaveBeenCalledWith({data:{organizationId:"org",actorUserId:"actor",entityType:"CustomerAccount",entityId:"account",action:"BILLING_DOCUMENT_EXPORTED",newHash:createHash("sha256").update(csv).digest("hex"),
      metadata:{kind:"subscription-contract-history",format:"csv",status:"CANCELLED",start:null,end:null,observedAt,rowCount:0,sha256:createHash("sha256").update(csv).digest("hex"),
      scopeSha256:r.headers.get(receiptHeaders.scope),exportRecordCount:verified.recordCount,exportByteCount:verified.blob.size,exportObservedAt:new Date(observedAt).toISOString()}}});
    mocks.read.mockResolvedValueOnce({rows:[],total:10001,hasMore:true,observedAt});
    expect((await GET(request("?format=csv"))).status).toBe(422);expect(mocks.audit).toHaveBeenCalledTimes(1);
  });
});
