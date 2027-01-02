import { NextRequest } from "next/server";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { GET,POST } from "./route";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { ClientBillingAccessDenied } from "@/lib/billing/client-authorization";

const { read,mutate }=vi.hoisted(()=>({read:vi.fn(),mutate:vi.fn()}));
vi.mock("@/lib/billing/stripe-sandbox-workbench",()=>({readSandboxWorkbench:read,mutateSandboxWorkbench:mutate}));
vi.mock("@/lib/security/authenticated-request",()=>({AuthenticationRequiredError:class extends Error{}}));
vi.mock("@/lib/billing/client-authorization",()=>({ClientBillingAccessDenied:class extends Error{}}));
const origin="http://localhost",url=origin+"/api/billing/sandbox-workbench";
const id="b11d8713-5f75-4d98-a510-01b0d0547974",other="b11d8713-5f75-4d98-a510-01b0d0547975",key="b11d8713-5f75-4d98-a510-01b0d0547976";
const issue={action:"issue",requestId:id,collectorId:other,issuanceId:key,attestation:"SYNTHETIC_READ_ONLY_ACCEPTANCE",minutes:5};
function post(body:unknown,headers:Record<string,string>={origin,"content-type":"application/json"}){
  return new NextRequest(url,{method:"POST",headers,body:JSON.stringify(body)});
}
beforeEach(()=>{vi.resetAllMocks();vi.stubEnv("QMS_PUBLIC_ORIGIN",undefined);});
afterEach(()=>vi.unstubAllEnvs());
describe("sandbox workbench HTTP boundary",()=>{
  it.each(["?view=list&customerAccountId=x","?view=list&offset=-1","?view=list&offset=10001","?view=list&offset=0&offset=1","?view=detail&requestId=invalid","?view=history&requestId="+id+"&history=raw","?view=list&providerAccountId=acct_other","?view=operations&invoiceId=invalid","?view=operations&invoiceId="+id+"&invoiceId="+other,"?view=operations&organizationId="+id,"?view=operationsExport&providerAccountId=private","?view=operationsExport&invoiceId=bad"])("rejects arbitrary scope, invalid or duplicate query fields %s",async query=>{
    expect((await GET(new NextRequest(url+query))).status).toBe(400);expect(read).not.toHaveBeenCalled();
  });
  it("passes only normalized query fields; protects private responses",async()=>{
    read.mockResolvedValue({rows:[],offset:0,hasMore:false});
    const req=new NextRequest(url+"?view=list");
    const res=await GET(req);expect(res.status).toBe(200);expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(read).toHaveBeenCalledWith(req,{view:"list",offset:0});
    const focused=new NextRequest(url+"?view=operations&invoiceId="+id+"&offset=10");
    expect((await GET(focused)).status).toBe(200);
    expect(read).toHaveBeenCalledWith(focused,{view:"operations",offset:10,invoiceId:id});
  });
  it("normalizes reviewer directory queries and preserves the private authorization boundary",async()=>{
    const prefix=url+"?view=reviewers&requestId="+id;
    read.mockResolvedValue({rows:[{id:other,name:"Synthetic reviewer"}],offset:50,hasMore:true});
    const req=new NextRequest(prefix+"&role=collector&search=%20Synthetic%20&offset=50");
    const res=await GET(req);expect(res.status).toBe(200);expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(read).toHaveBeenCalledWith(req,{view:"reviewers",requestId:id,role:"collector",search:"Synthetic",offset:50});
    expect(await res.json()).toEqual({data:{rows:[{id:other,name:"Synthetic reviewer"}],offset:50,hasMore:true}});
    read.mockResolvedValue(null);
    const defaults=new NextRequest(prefix+"&role=assignee");expect((await GET(defaults)).status).toBe(403);
    expect(read).toHaveBeenCalledWith(defaults,{view:"reviewers",requestId:id,role:"assignee",search:"",offset:0});
    read.mockClear();
    for(const suffix of ["&role=administrator","&role=collector&search=a&search=b","&role=collector&organizationId="+other,"&role=collector&offset=10001","&role=collector&search="+"x".repeat(121),"&role=collector&search=ab%00cd","&role=collector&search=ab%0Acd"]){
      expect((await GET(new NextRequest(prefix+suffix))).status).toBe(400);
    }
    expect(read).not.toHaveBeenCalled();
  });
  it("returns only the scoped audited export payload as a private CSV",async()=>{
    read.mockResolvedValue({exportCsv:"SANDBOX ONLY"});
    const req=new NextRequest(url+"?view=operationsExport&offset=10&invoiceId="+id);
    const res=await GET(req);
    expect(res.status).toBe(200);expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("content-disposition")).toContain("sandbox-payments-offset-10.csv");
    expect(await res.text()).toBe("SANDBOX ONLY");
    expect(read).toHaveBeenCalledWith(req,{view:"operationsExport",offset:10,invoiceId:id});
    read.mockResolvedValue({rows:[]});expect((await GET(req)).status).toBe(403);
  });
  it("does not distinguish inaccessible records from absent or revoked scope",async()=>{
    read.mockResolvedValue(null);expect((await GET(new NextRequest(url+"?view=detail&requestId="+id))).status).toBe(403);
    read.mockRejectedValue(new ClientBillingAccessDenied());expect((await GET(new NextRequest(url+"?view=list"))).status).toBe(403);
    read.mockRejectedValue(new AuthenticationRequiredError());expect((await GET(new NextRequest(url+"?view=list"))).status).toBe(401);
  });
  it.each([{...issue,actorUserId:other},{...issue,providerAccountId:"acct_other"},{...issue,customerAccountId:other},{...issue,attestation:"LIVE"},{...issue,minutes:60},{action:"checkout",requestId:id},{action:"collect",requestId:id},{action:"release",requestId:id},{action:"post",requestId:id},{action:"refund",requestId:id}])("rejects unsupported or caller-selected scope actions",async body=>{
    expect((await POST(post(body))).status).toBe(400);expect(mutate).not.toHaveBeenCalled();
  });
  it("rejects cross-origin, missing origin, non-JSON and overlong input before mutation",async()=>{
    expect((await POST(post(issue,{origin:"https://wrong.example","content-type":"application/json"}))).status).toBe(403);
    expect((await POST(post(issue,{"content-type":"application/json"}))).status).toBe(403);
    expect((await POST(post(issue,{origin,"content-type":"text/plain"}))).status).toBe(403);
    expect((await POST(post({...issue,extra:"x".repeat(5000)}))).status).toBe(400);
    expect(mutate).not.toHaveBeenCalled();
  });
  it("returns only a confirmed disposition, including exact duplicate issuance retry",async()=>{
    mutate.mockResolvedValue("ALREADY_ISSUED");
    const req=post(issue),res=await POST(req);
    expect(res.status).toBe(200);expect(await res.json()).toEqual({data:{outcome:"ALREADY_ISSUED"}});
    expect(mutate).toHaveBeenCalledWith(req,issue);
  });
  it.each(["STALE","CONFLICT","HELD","NOT_REQUIRED"])("does not report a successful mutation for %s",async outcome=>{
    mutate.mockResolvedValue(outcome);expect((await POST(post(issue))).status).toBe(409);
  });
  it("accepts only an exact synthetic rehearsal confirmation and never browser-provided money or actor data",async()=>{
    const command={action:"confirmSettlement",requestId:id,proposalId:other,revision:"a".repeat(64),attestation:"SYNTHETIC_SETTLEMENT_REHEARSAL"};
    for(const invalid of [{...command,amountCents:1200},{...command,actorUserId:other},{...command,attestation:"LIVE"},{...command,revision:"stale"}]){
      expect((await POST(post(invalid))).status).toBe(400);
    }
    expect(mutate).not.toHaveBeenCalled();
    mutate.mockResolvedValue("CONFIRMED");
    const request=post(command),response=await POST(request);
    expect(response.status).toBe(200);expect(await response.json()).toEqual({data:{outcome:"CONFIRMED"}});
    expect(mutate).toHaveBeenCalledWith(request,command);
  });
  it("handles unauthorized and uncertain outcomes without exposing errors",async()=>{
    mutate.mockResolvedValue("DENIED");expect((await POST(post(issue))).status).toBe(403);
    mutate.mockRejectedValue(new Error("private provider or database evidence"));
    const res=await POST(post(issue));expect(res.status).toBe(503);expect(JSON.stringify(await res.json())).not.toContain("private");
  });
});

it("downloads only tenant-scoped synthetic receipts with private attachment headers",async()=>{
  read.mockResolvedValue({mode:"SANDBOX",invoiceNumber:"TS-100",currency:"USD",receipt:{receiptNumber:"SBX-test",createdAt:"2026-12-22T12:00:00Z",originalCents:1200,deltaCapturedCents:1200,deltaRefundedCents:0,deltaDisputedLossCents:0,balanceBeforeCents:1200,balanceAfterCents:0,netCents:1200}});
  const req=new NextRequest(url+"?view=ledgerReceipt&requestId="+id+"&receiptId="+other);
  const res=await GET(req);expect(res.status).toBe(200);expect(res.headers.get("cache-control")).toBe("private, no-store");expect(res.headers.get("content-disposition")).toContain("attachment");expect(await res.text()).toContain("NOT PROOF OF PAYMENT");
  read.mockResolvedValue(null);expect((await GET(req)).status).toBe(403);
});
it("accepts only explicit readiness or shadow posting attestations, never supplied financial values",async()=>{
  for(const command of [{action:"postLedger",requestId:id,confirmationId:other,revision:"a".repeat(64),attestation:"SYNTHETIC_LEDGER_POSTING"},{action:"recordRecoveryDisposition",requestId:id,lookupId:other,revision:"a".repeat(64),attestation:"READINESS_ONLY_RESERVATION_RETAINED"}]){
    for(const invalid of [{...command,amountCents:1},{...command,actorUserId:id},{...command,attestation:"LIVE"}])expect((await POST(post(invalid))).status).toBe(400);
    mutate.mockResolvedValue("RECORDED");expect((await POST(post(command))).status).toBe(200);
  }
});

it("authorizes only an exact one-time replacement attestation without exposing a retry key or executing a checkout",async()=>{
  const command={action:"authorizeRetry",requestId:id,dispositionId:other,revision:"a".repeat(64),attestation:"ONE_SYNTHETIC_REPLACEMENT_ORIGINAL_RETAINED"};
  for(const invalid of [{...command,attestation:"LIVE"},{...command,idempotencyKey:key},{...command,amountCents:1200},{...command,actorUserId:other},{action:"retryCheckout",requestId:id}]){
    expect((await POST(post(invalid))).status).toBe(400);
  }
  expect(mutate).not.toHaveBeenCalled();
  mutate.mockResolvedValue("AUTHORIZED");
  const req=post(command),res=await POST(req);expect(res.status).toBe(200);expect(await res.json()).toEqual({data:{outcome:"AUTHORIZED"}});
  expect(mutate).toHaveBeenCalledWith(req,command);
});

it("accepts a synthetic reconciliation closeout without accepting tenant, actor, or amount overrides",async()=>{
  const command={action:"closeReconciliation",requestId:id,postingId:other,revision:"a".repeat(64),attestation:"SYNTHETIC_RECONCILIATION_ONLY"};
  for(const invalid of [{...command,attestation:"LIVE"},{...command,customerAccountId:key},{...command,actorUserId:id},{...command,balanceCents:0},{...command,revision:"stale"}])
    expect((await POST(post(invalid))).status).toBe(400);
  expect(mutate).not.toHaveBeenCalled();
  mutate.mockResolvedValue("CLOSED");
  const req=post(command),res=await POST(req);
  expect(res.status).toBe(200);expect(await res.json()).toEqual({data:{outcome:"CLOSED"}});
  expect(mutate).toHaveBeenCalledWith(req,command);
  mutate.mockResolvedValue("HELD");expect((await POST(post(command))).status).toBe(409);
  read.mockResolvedValue({rows:[],offset:0,hasMore:false});
  const history=new NextRequest(url+"?view=reconciliationHistory&requestId="+id);
  expect((await GET(history)).status).toBe(200);
  expect(read).toHaveBeenCalledWith(history,{view:"reconciliationHistory",requestId:id,offset:0});
});
