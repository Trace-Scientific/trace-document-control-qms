import { verifyFinancialExport,financialExportHeaders as receiptHeaders } from "@/lib/billing/client-financial-export-scope";
import {createHash} from "node:crypto";
import {NextRequest} from "next/server";
import {beforeEach,describe,it,expect,vi} from "vitest";
import {GET} from "./route";
import {ClientBillingAccessDenied} from "@/lib/billing/client-authorization";
import {AuthenticationRequiredError} from "@/lib/security/authenticated-request";
const mocks=vi.hoisted(()=>({scope:vi.fn(),read:vi.fn(),audit:vi.fn()}));
vi.mock("@/lib/billing/client-authorization",async original=>({...await original<typeof import("@/lib/billing/client-authorization")>(),withClientBillingScope:mocks.scope}));
vi.mock("@/lib/billing/client-contract-schedule",async original=>({...await original<typeof import("@/lib/billing/client-contract-schedule")>(),readClientContractSchedule:mocks.read}));
const id="10000000-0000-4000-8000-000000000001",scope={organizationId:"org",customerAccountId:"account",userId:"actor"},tx={auditEvent:{create:mocks.audit}};
const observedAt="2026-12-31T08:00:00Z",params={params:Promise.resolve({subscriptionId:id})};
const result={contract:{id,planName:"Plan",planVersion:1,status:"ACTIVE"},observedAt,complete:false,periodCount:0,rows:[],total:0,page:1,pageSize:25,hasMore:false};
const url="https://qms.example.test/api/billing/subscription/contracts/"+id+"/schedule",request=(query="")=>new NextRequest(url+query);
describe("contract billing schedule endpoint",()=>{
  beforeEach(()=>{vi.resetAllMocks();mocks.scope.mockImplementation((_request,_permission,read)=>read(tx,scope));mocks.read.mockResolvedValue(result);});
  it("reads only exact tenant billing.read scope and never writes an audit event on preview",async()=>{
    const r=await GET(request("?window=ENDED&page=2"),params);expect(r.status).toBe(200);expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.scope.mock.calls[0][1]).toBe("billing.read");
    expect(mocks.read).toHaveBeenCalledWith(tx,"account",id,{window:"ENDED",invoices:"ALL",page:2},"page");
    expect(mocks.audit).not.toHaveBeenCalled();
    mocks.read.mockResolvedValueOnce(null);expect((await GET(request(),params)).status).toBe(404);
    mocks.scope.mockRejectedValueOnce(new AuthenticationRequiredError()).mockRejectedValueOnce(new ClientBillingAccessDenied());
    expect((await GET(request(),params)).status).toBe(401);expect((await GET(request(),params)).status).toBe(403);
  });
  it("rejects duplicate/query-selected tenant and format or page misuse",async()=>{
    for(const query of ["?format=csv&page=1","?page=6","?window=ENDED&window=ALL","?customerAccountId=other","?subscriptionId="+id,"?invoices=DRAFT","?start=2026-02-29"])
      expect((await GET(request(query),params)).status).toBe(400);
    expect(mocks.scope).not.toHaveBeenCalled();
  });
  it("exports all matching periods with exact scope, completeness, observation and sha256",async()=>{
    const r=await GET(request("?invoices=WITHOUT_HISTORY&format=csv"),params);const verified=await verifyFinancialExport(r.clone(),"/api/billing/subscription/contracts/"+id+"/schedule?invoices=WITHOUT_HISTORY&format=csv"),csv=await r.text();
    expect(r.status).toBe(200);expect(csv).toContain("Calculated base amount (cents, not an invoice)");
    expect(mocks.read).toHaveBeenCalledWith(tx,"account",id,{window:"ALL",invoices:"WITHOUT_HISTORY",page:1},"export");
    expect(mocks.audit).toHaveBeenCalledWith({data:{organizationId:"org",actorUserId:"actor",entityType:"CustomerAccount",entityId:"account",action:"BILLING_DOCUMENT_EXPORTED",newHash:createHash("sha256").update(csv).digest("hex"),
      metadata:{kind:"contract-billing-schedule",format:"csv",subscriptionId:id,window:"ALL",invoices:"WITHOUT_HISTORY",start:null,end:null,complete:false,periodCount:0,rowCount:0,observedAt,sha256:createHash("sha256").update(csv).digest("hex"),
      scopeSha256:r.headers.get(receiptHeaders.scope),exportRecordCount:verified.recordCount,exportByteCount:verified.blob.size,exportObservedAt:new Date(observedAt).toISOString()}}});
    mocks.read.mockResolvedValueOnce(null);expect((await GET(request("?format=csv"),params)).status).toBe(404);expect(mocks.audit).toHaveBeenCalledTimes(1);
  });
});
