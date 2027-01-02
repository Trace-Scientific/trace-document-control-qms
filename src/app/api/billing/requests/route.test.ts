import {NextRequest} from "next/server";
import {beforeEach,describe,expect,it,vi} from "vitest";
import {GET,POST} from "./route";
import {ClientBillingAccessDenied} from "@/lib/billing/client-authorization";
import {HelpSupportInvoiceUnavailable,BillingSupportExportLimit} from "@/lib/platform/help-support-request";
const mocks=vi.hoisted(()=>({scope:vi.fn(),read:vi.fn(),detail:vi.fn(),export:vi.fn()}));
vi.mock("@/lib/billing/client-authorization",async original=>({...await original<typeof import("@/lib/billing/client-authorization")>(),withAnyClientBillingGrant:mocks.scope}));
vi.mock("@/lib/platform/help-support-request",async original=>({...await original<typeof import("@/lib/platform/help-support-request")>(),listOwnBillingSupportWorklist:mocks.read,readOwnBillingSupportDetail:mocks.detail,exportOwnBillingSupportWorklist:mocks.export}));
const invoiceId="10000000-0000-4000-8000-000000000001";
const scope={customerAccountId:"customer",organizationId:"org",userId:"actor"},tx={};
const request=(query="")=>new NextRequest("https://qms.example.test/api/billing/requests"+query);
const grant=(permissions:string[])=>mocks.scope.mockImplementation(async(_req,read)=>read(tx,scope,permissions));
describe("billing request worklist API",()=>{
  beforeEach(()=>{vi.resetAllMocks();grant(["billing.read"]);mocks.read.mockResolvedValue({items:[],matched:0});});
  it("reads only authenticated scope with strict bounded filters and no cache",async()=>{
    const response=await GET(request("?status=ACTIVE&search=%20%25%20&page=2&invoiceId="+invoiceId));
    expect(response.status).toBe(200);expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.read).toHaveBeenCalledWith(scope,{tx,customerAccountId:scope.customerAccountId,invoiceId},{status:"ACTIVE",search:"%",page:2});
    expect((await GET(request())).status).toBe(200);
    expect(mocks.read).toHaveBeenLastCalledWith(scope,{tx,customerAccountId:scope.customerAccountId,invoiceId:undefined},{status:"ALL",search:"",page:1});
  });
  it("rejects duplicate, unrecognized, oversized, and caller-selected scope filters",async()=>{
    for(const query of ["?page=0","?page=1.5","?page=10001","?page=2&page=3","?status=UNKNOWN","?invoiceId=bad","?search="+"x".repeat(201),"?customerAccountId=elsewhere","?userId=elsewhere"])
      expect((await GET(request(query))).status).toBe(400);
    expect(mocks.read).not.toHaveBeenCalled();expect(mocks.scope).not.toHaveBeenCalled();
  });
  it("permits settings-only requester history without invoice search or invoice references",async()=>{
    grant(["billing.contacts.manage"]);
    expect((await GET(request())).status).toBe(200);
    expect(mocks.read).toHaveBeenCalledWith(scope,{tx,customerAccountId:undefined,invoiceId:undefined},{status:"ALL",search:"",page:1});
    expect((await GET(request("?invoiceId="+invoiceId))).status).toBe(403);
    expect(mocks.read).toHaveBeenCalledTimes(1);
    grant(["billing.payment.manage"]);expect((await GET(request())).status).toBe(200);
    mocks.scope.mockRejectedValue(new ClientBillingAccessDenied());
    expect((await GET(request())).status).toBe(403);
  });
  it("requires the complete transaction scope and billing read before exact lookup",async()=>{
    const transactionId="10000000-0000-4000-8000-000000000002";
    const exact="?invoiceId="+invoiceId+"&transactionKind=receipt&transactionId="+transactionId;
    for(const query of ["?transactionKind=receipt&transactionId="+transactionId,"?invoiceId="+invoiceId+"&transactionKind=receipt",
      "?invoiceId="+invoiceId+"&transactionId="+transactionId,exact+"&transactionId="+transactionId,exact.replace("receipt","invoice")])
      expect((await GET(request(query))).status).toBe(400);
    expect(mocks.scope).not.toHaveBeenCalled();
    expect((await GET(request(exact))).status).toBe(200);
    expect(mocks.read).toHaveBeenCalledWith(scope,{tx,customerAccountId:scope.customerAccountId,invoiceId,transaction:{kind:"receipt",id:transactionId}},{status:"ALL",search:"",page:1});
    grant(["billing.contacts.manage"]);expect((await GET(request(exact))).status).toBe(403);
    expect(mocks.read).toHaveBeenCalledTimes(1);
  });
  it("does not fall back to account-wide requests if the requested invoice is unavailable",async()=>{
    mocks.read.mockRejectedValue(new HelpSupportInvoiceUnavailable());
    expect((await GET(request("?invoiceId="+invoiceId))).status).toBe(404);
    expect(mocks.read).toHaveBeenCalledTimes(1);
  });
});

describe("exact billing request detail API",()=>{
  const id="10000000-0000-4000-8000-000000000004",transactionId="10000000-0000-4000-8000-000000000003";
  const exact="?requestId="+id,linked=exact+"&invoiceId="+invoiceId+"&transactionKind=receipt&transactionId="+transactionId;
  beforeEach(()=>{vi.resetAllMocks();grant(["billing.read"]);mocks.detail.mockResolvedValue({id,description:"Original synthetic billing request."});});
  it("returns a single exact requester detail with private no-store and verified financial scope",async()=>{
    const response=await GET(request(linked));
    expect(response.status).toBe(200);expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({data:{id,description:"Original synthetic billing request."}});
    expect(mocks.detail).toHaveBeenCalledExactlyOnceWith(scope,{tx,customerAccountId:scope.customerAccountId,invoiceId,transaction:{kind:"receipt",id:transactionId}},id);
    expect(mocks.read).not.toHaveBeenCalled();
  });
  it("rejects ambiguous filters, duplicate or incomplete IDs and caller-supplied scope",async()=>{
    for(const query of [exact+"&page=1",exact+"&status=ALL",exact+"&search=abc",exact+"&requestId="+id,
      "?requestId=invalid",exact+"&transactionId="+transactionId,exact+"&transactionKind=credit",exact+"&userId="+id,linked+"&invoiceId="+invoiceId])
      expect((await GET(request(query))).status).toBe(400);
    expect(mocks.scope).not.toHaveBeenCalled();expect(mocks.detail).not.toHaveBeenCalled();
  });
  it("denies scoped detail without invoice read, and allows unscoped own detail without invoice projection",async()=>{
    grant(["billing.contacts.manage"]);
    expect((await GET(request(linked))).status).toBe(403);expect(mocks.detail).not.toHaveBeenCalled();
    expect((await GET(request(exact))).status).toBe(200);
    expect(mocks.detail).toHaveBeenCalledWith(scope,{tx,customerAccountId:undefined,invoiceId:undefined,transaction:undefined},id);
    mocks.scope.mockRejectedValue(new ClientBillingAccessDenied());
    expect((await GET(request(exact))).status).toBe(403);
  });
  it("is unavailable for an absent request or inaccessible associated financial record",async()=>{
    mocks.detail.mockResolvedValueOnce(null).mockRejectedValueOnce(new HelpSupportInvoiceUnavailable());
    expect((await GET(request(exact))).status).toBe(404);
    expect((await GET(request(linked))).status).toBe(404);
    expect(mocks.read).not.toHaveBeenCalled();
  });
});

describe("dated requester history and metadata export",()=>{
  const post=(body:object,origin="https://qms.example.test",query="")=>new NextRequest("https://qms.example.test/api/billing/requests"+query,{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(body)});
  const reason="Monthly support reconciliation",digest="a".repeat(64);
  beforeEach(()=>{vi.resetAllMocks();grant(["billing.read"]);mocks.read.mockResolvedValue({items:[],matched:0});mocks.export.mockResolvedValue({csv:"header\r\n",sha256:digest,rowCount:0});});
  it("shares strict inclusive UTC submission dates with list and export",async()=>{
    expect((await GET(request("?start=2026-12-01&end=2026-12-31"))).status).toBe(200);
    expect(mocks.read).toHaveBeenCalledWith(scope,expect.anything(),{status:"ALL",search:"",page:1,start:"2026-12-01",end:"2026-12-31"});
    const response=await POST(post({reason,invoiceId,transactionKind:"receipt",transactionId:invoiceId,status:"ACTIVE",search:" % ",start:"2026-12-01",end:"2026-12-31"}));
    expect(response.status).toBe(200);expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-content-sha256")).toBe(digest);expect(response.headers.get("x-row-count")).toBe("0");
    expect(await response.text()).toBe("header\r\n");
    expect(mocks.export).toHaveBeenCalledWith(scope,{tx,customerAccountId:scope.customerAccountId,invoiceId,transaction:{kind:"receipt",id:invoiceId}},{status:"ACTIVE",search:"%",start:"2026-12-01",end:"2026-12-31"},reason);
  });
  it("rejects impossible or reversed dates, caller-scoped IDs, pages, and unsafe origins",async()=>{
    for(const query of ["?start=2026-02-30","?start=2026-12-02&end=2026-12-01","?start=2026-12-01&start=2026-12-01"])expect((await GET(request(query))).status).toBe(400);
    for(const body of [{reason:" "},{reason,page:1},{reason,userId:invoiceId},{reason,start:"2026-02-30"},{reason,start:"2026-12-02",end:"2026-12-01"},{reason,transactionId:invoiceId}])expect((await POST(post(body))).status).toBe(400);
    expect((await POST(post({reason},"https://foreign.example.test"))).status).toBe(403);
    expect((await POST(post({reason},undefined,"?page=1"))).status).toBe(400);
    expect(mocks.scope).not.toHaveBeenCalled();
  });
  it("permits own redacted metadata only for settings grants and fails closed on unavailable scope or excess records",async()=>{
    grant(["billing.contacts.manage"]);expect((await POST(post({reason}))).status).toBe(200);
    expect(mocks.export).toHaveBeenCalledWith(scope,{tx,customerAccountId:undefined,invoiceId:undefined,transaction:undefined},{status:"ALL",search:""},reason);
    expect((await POST(post({reason,invoiceId}))).status).toBe(403);
    grant(["billing.read"]);mocks.export.mockRejectedValueOnce(new HelpSupportInvoiceUnavailable()).mockRejectedValueOnce(new BillingSupportExportLimit("Narrow filters"));
    expect((await POST(post({reason,invoiceId}))).status).toBe(404);expect((await POST(post({reason}))).status).toBe(422);
    mocks.scope.mockRejectedValue(new ClientBillingAccessDenied());expect((await POST(post({reason}))).status).toBe(403);
  });
});
