import {NextRequest} from "next/server";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {GET,POST} from "./route";
const {scope,store,page,history,consent,mandate,schedule,outcome,notice,followup}=vi.hoisted(()=>({scope:vi.fn(),store:vi.fn(),page:vi.fn(),history:vi.fn(),consent:vi.fn(),mandate:vi.fn(),schedule:vi.fn(),outcome:vi.fn(),notice:vi.fn(),followup:vi.fn()}));
vi.mock("@/lib/db",()=>({db:{}}));
vi.mock("@/lib/billing/stripe-sandbox-workbench",()=>({sandboxWorkbenchScope:scope}));
vi.mock("@/lib/billing/stripe-sandbox-autopay-postgres",()=>({createPostgresStripeSandboxAutopayStore:store}));
vi.mock("@/lib/security/authenticated-request",()=>({AuthenticationRequiredError:class extends Error{}}));
vi.mock("@/lib/billing/client-authorization",()=>({ClientBillingAccessDenied:class extends Error{}}));
const origin="http://localhost",url=origin+"/api/billing/sandbox-autopay",id="b11d8713-5f75-4d98-a510-01b0d0547974",other="b11d8713-5f75-4d98-a510-01b0d0547975";
const attestation="SYNTHETIC_AUTOPAY_ONLY_NO_CHARGE",policy={mode:"SANDBOX"},actor={customerAccountId:id,userId:other};
function post(body:unknown,headers:Record<string,string>={origin,"content-type":"application/json"}){
  return new NextRequest(url,{method:"POST",headers,body:JSON.stringify(body)});
}
beforeEach(()=>{vi.resetAllMocks();vi.stubEnv("QMS_PUBLIC_ORIGIN",undefined);scope.mockResolvedValue({policy,scope:actor});store.mockReturnValue({page,failureHistory:history,recordConsent:consent,approveMandate:mandate,scheduleInvoice:schedule,recordOutcome:outcome,recordNotice:notice,reviewFailure:followup});});
afterEach(()=>vi.unstubAllEnvs());
it("accepts only bounded private queries using the server-resolved scope",async()=>{
  for(const query of ["?offset=0&offset=1","?customerAccountId="+id,"?historyOffset=-1","?offset=10001","?filter=live","?invoiceId=invalid","?filter=all&filter=failed","?format=pdf","?format=csv&format=csv"])expect((await GET(new NextRequest(url+query))).status).toBe(400);
  expect(scope).not.toHaveBeenCalled();
  page.mockResolvedValue({mode:"SANDBOX",rows:[]});
  const res=await GET(new NextRequest(url+"?offset=10"));expect(res.status).toBe(200);expect(res.headers.get("cache-control")).toBe("private, no-store");
  expect(store).toHaveBeenCalledWith({},policy,actor);expect(page).toHaveBeenCalledWith(10,0);
  expect((await GET(new NextRequest(url+"?invoiceId="+id+"&filter=failed"))).status).toBe(200);
  expect(page).toHaveBeenCalledWith(0,0,{invoiceId:id,filter:"failed"});
  page.mockResolvedValue(null);expect((await GET(new NextRequest(url))).status).toBe(403);
});
it("returns only a scope-bound synthetic page export",async()=>{
  page.mockResolvedValue({exportCsv:"SANDBOX ONLY"});
  const req=new NextRequest(url+"?offset=10&filter=failed&invoiceId="+id+"&format=csv");
  const res=await GET(req);expect(res.status).toBe(200);expect(res.headers.get("cache-control")).toBe("private, no-store");
  expect(res.headers.get("content-disposition")).toContain("sandbox-autopay-offset-10.csv");expect(await res.text()).toBe("SANDBOX ONLY");
  expect(page).toHaveBeenCalledWith(10,0,{invoiceId:id,filter:"failed",exportRequested:true});
  page.mockResolvedValue({rows:[]});expect((await GET(req)).status).toBe(403);
});
it("rejects charge operations, supplied actor/amount, live attestation and cross-origin mutations",async()=>{
  const input={action:"schedule",invoiceId:id,consentId:other,revision:"a".repeat(64),attestation};
  for(const invalid of [{...input,amountCents:100},{...input,customerAccountId:id},{...input,actorUserId:other},{...input,attestation:"LIVE"},{...input,cardNumber:"synthetic"},{action:"charge",invoiceId:id},{...input,extra:"x".repeat(5000)}])
    expect((await POST(post(invalid))).status).toBe(400);
  expect((await POST(post(input,{origin:"https://wrong.example","content-type":"application/json"}))).status).toBe(403);
  expect(scope).not.toHaveBeenCalled();
});
it("dispatches exact consent, mandate, schedule and outcome inputs without financial data",async()=>{
  consent.mockResolvedValue("RECORDED");mandate.mockResolvedValue("RECORDED");schedule.mockResolvedValue("RECORDED");outcome.mockResolvedValue("RECORDED");
  for(const cmd of [
    {action:"consent",id,previousId:null,decision:"ACCEPTED",attestation},
    {action:"mandate",consentId:id,attestation},
    {action:"schedule",invoiceId:id,consentId:other,revision:"a".repeat(64),attestation},
    {action:"outcome",scheduleId:id,outcome:"FAILED_MANUAL_FALLBACK",attestation}
  ]){const res=await POST(post(cmd));expect(res.status).toBe(200);expect(await res.json()).toEqual({data:{outcome:"RECORDED"}});}
  expect(consent).toHaveBeenCalledWith(id,null,"ACCEPTED");expect(mandate).toHaveBeenCalledWith(id);expect(schedule).toHaveBeenCalledWith(id,other,"a".repeat(64));expect(outcome).toHaveBeenCalledWith(id,"FAILED_MANUAL_FALLBACK");
});
it("preserves denied and held dispositions without exposing private errors",async()=>{
  const cmd={action:"outcome",scheduleId:id,outcome:"SIMULATED_SUCCESS",attestation};
  outcome.mockResolvedValue("DENIED");expect((await POST(post(cmd))).status).toBe(403);
  outcome.mockResolvedValue("HELD");expect((await POST(post(cmd))).status).toBe(409);
  outcome.mockRejectedValue(new Error("private evidence"));const res=await POST(post(cmd));expect(res.status).toBe(503);expect(JSON.stringify(await res.json())).not.toContain("private evidence");
});

it("dispatches only exact non-delivery notice and independent follow-up actions",async()=>{
  const revision="a".repeat(64),cmd={action:"notice",scheduleId:id,kind:"DUE",revision,attestation};
  for(const extra of [{recipient:"someone@example.invalid"},{message:"text"},{send:true},{amountCents:1200}])expect((await POST(post({...cmd,...extra}))).status).toBe(400);
  expect(scope).not.toHaveBeenCalled();
  notice.mockResolvedValue("RECORDED");followup.mockResolvedValue("RECORDED");
  expect((await POST(post(cmd))).status).toBe(200);
  expect(notice).toHaveBeenCalledWith(id,"DUE",revision);
  expect((await POST(post({action:"reviewFailure",scheduleId:id,revision,attestation}))).status).toBe(200);
  expect(followup).toHaveBeenCalledWith(id,revision);
});

it("reads only an exact scoped failed-rehearsal history page with a valid cursor",async()=>{
  const base="?view=failureHistory&scheduleId="+id,cursor="v2:"+"a".repeat(64);
  for(const suffix of ["&before=bad","&before="+cursor+"&before="+cursor,"&offset=10","&format=csv","&customerAccountId="+other]){
    expect((await GET(new NextRequest(url+base+suffix))).status).toBe(400);
  }
  expect((await GET(new NextRequest(url+"?view=failureHistory"))).status).toBe(400);
  expect(scope).not.toHaveBeenCalled();
  history.mockResolvedValue({history:[],nextBefore:null});
  const res=await GET(new NextRequest(url+base+"&before="+cursor));
  expect(res.status).toBe(200);expect(res.headers.get("cache-control")).toBe("private, no-store");
  expect(store).toHaveBeenCalledWith({},policy,actor);
  expect(history).toHaveBeenCalledWith(id,cursor);
  expect(page).not.toHaveBeenCalled();
  history.mockResolvedValue(null);
  expect((await GET(new NextRequest(url+base))).status).toBe(403);
});
