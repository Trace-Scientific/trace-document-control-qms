import { randomUUID } from "node:crypto";
import { describe,expect,it,vi } from "vitest";
import { stripeSandboxFixture } from "./testing/stripe-sandbox-provider.fixture";
import { stripeFinancialFixture } from "./testing/stripe-sandbox-financial.fixture";
import { stripeSandboxApiVersion } from "./stripe-sandbox-adapter";
import { financialEventFingerprint,intakeStripeSandboxFinancialWebhook,intakeStripeSandboxFinancialWebhookStream,type VerifiedStripeFinancialEvent } from "./stripe-sandbox-financial-webhook";
import { assessStripeFinancialReview,type ReviewReceipt } from "./stripe-sandbox-financial-review";
import { MAX_SANDBOX_WEBHOOK_BYTES } from "./hosted-payment-webhook";
import type { HostedSandboxSession } from "./hosted-payment-checkout";
import type { StripeFinancialEvidence } from "./stripe-sandbox-financial-evidence";

const now=new Date("2026-12-22T16:00:00.000Z"),seconds=now.getTime()/1000;
async function fixture(){
  const f=stripeSandboxFixture(()=>now),adapter=f.adapter();
  const original={provider:"stripe" as const,providerAccountId:f.configuration.providerAccountId,requestId:randomUUID(),providerIdempotencyKey:"a".repeat(64),
    amountCents:1200,currency:"USD" as const,reservedAt:now.toISOString()};
  const s=await adapter.checkout.createHostedCheckout(original) as HostedSandboxSession;
  const records=stripeFinancialFixture(f,s.providerSessionId),refund=records.refund(200,"succeeded"),dispute=records.dispute(600,"needs_response");
  const event=(type:string,object:unknown,patch:Record<string,unknown>={})=>({id:"evt_"+randomUUID().replaceAll("-",""),object:"event",livemode:false,api_version:stripeSandboxApiVersion,
    created:seconds,type,data:{object},...patch});
  const store={recordVerified:vi.fn<(value:VerifiedStripeFinancialEvent)=>Promise<"RECORDED_FOR_REVIEW">>(async () => "RECORDED_FOR_REVIEW")};
  f.calls.length=0;
  const intake=(delivery:{rawBody:Uint8Array;signatureHeaders:Readonly<Record<string,string>>})=>intakeStripeSandboxFinancialWebhook(f.configuration,delivery,{clock:f.clock,adapter:adapter.financialWebhook,store});
  return {...f,adapter,records,refund,dispute,event,store,intake,original,s};
}
describe("signed Stripe refund and dispute receipt intake",()=>{
  it.each([["refund.created","succeeded"],["refund.updated","pending"],["refund.failed","failed"],["refund.updated","canceled"],["refund.updated","requires_action"]])("normalizes %s %s without fabricating tenant identity",async(type,status)=>{
    const f=await fixture(),e=f.event(type,{...f.refund,status,metadata:{requestId:randomUUID(),customer:"private@example.invalid"}}),delivery=f.sign(e);
    expect(await f.intake(delivery)).toEqual({kind:"RECORDED",decision:"RECORDED_FOR_REVIEW"});
    const saved=f.store.recordVerified.mock.calls[0][0];
    expect(saved.event).toMatchObject({eventId:e.id,kind:"REFUND",objectId:f.refund.id,chargeId:f.refund.charge,paymentIntentId:f.refund.payment_intent,currency:"USD",amountCents:200,status});
    expect(saved.eventFingerprint).toBe(financialEventFingerprint(f.configuration.providerAccountId,saved.event));
    expect(JSON.stringify(saved)).not.toMatch(/requestId|private@example|destination_details|stripe-signature/);expect(f.calls).toHaveLength(0);
  });
  it.each([["charge.dispute.created","needs_response"],["charge.dispute.updated","under_review"],["charge.dispute.closed","won"],["charge.dispute.closed","lost"],["charge.dispute.closed","warning_closed"],["charge.dispute.funds_withdrawn","needs_response"],["charge.dispute.funds_reinstated","won"]])("normalizes %s %s as evidence, not an adjustment",async(type,status)=>{
    const f=await fixture();expect(await f.intake(f.sign(f.event(type,{...f.dispute,status})))).toMatchObject({kind:"RECORDED"});
    expect(f.store.recordVerified.mock.calls[0][0].event).toMatchObject({kind:"DISPUTE",eventType:type,amountCents:600,status});
    expect(JSON.stringify(f.store.recordVerified.mock.calls)).not.toMatch(/customer_email_address|private@example/);expect(f.calls).toHaveLength(0);
  });
  it.each([{livemode:true},{account:"acct_other"},{context:"acct_other"},{api_version:"2026-01-01"},{created:seconds+100},{type:"charge.refunded"}])("rejects signed unsupported or live envelope %j",async patch=>{
    const f=await fixture();expect(await f.intake(f.sign(f.event("refund.created",f.refund,patch)))).toEqual({kind:"INVALID_EVENT"});expect(f.store.recordVerified).not.toHaveBeenCalled();
  });
  it.each([{livemode:true},{charge:null},{payment_intent:"pi_wrong/"},{amount:0},{currency:"eur"},{status:"other"},{source_transfer_reversal:"tr_other"},{created:seconds+60}])("rejects unsupported refund object %j",async patch=>{
    const f=await fixture();expect(await f.intake(f.sign(f.event("refund.created",{...f.refund,...patch})))).toEqual({kind:"INVALID_EVENT"});
  });
  it("requires test dispute object and event-specific status consistency",async()=>{
    const f=await fixture();
    expect(await f.intake(f.sign(f.event("charge.dispute.closed",f.dispute)))).toEqual({kind:"INVALID_EVENT"});
    expect(await f.intake(f.sign(f.event("charge.dispute.created",{...f.dispute,livemode:undefined})))).toEqual({kind:"INVALID_EVENT"});
    expect(await f.intake(f.sign(f.event("refund.failed",f.refund)))).toEqual({kind:"INVALID_EVENT"});
  });
  it("rejects tampered bytes, stale signatures, wrong signing key, duplicate headers or oversized input",async()=>{
    const f=await fixture(),event=f.event("refund.created",f.refund),d=f.sign(event),changed={...d,rawBody:Buffer.concat([d.rawBody,Buffer.from(" ")])};
    expect(await f.intake(changed)).toEqual({kind:"UNAUTHENTICATED"});
    expect(await f.intake(f.sign(event,seconds-301))).toEqual({kind:"UNAUTHENTICATED"});
    expect(await f.intake(f.sign(event,seconds+31))).toEqual({kind:"UNAUTHENTICATED"});
    expect(await f.intake(f.sign(event,seconds,"whsec_wrong"))).toEqual({kind:"UNAUTHENTICATED"});
    expect(await f.intake({...d,signatureHeaders:{...d.signatureHeaders,"Stripe-Signature":d.signatureHeaders["stripe-signature"]}})).toEqual({kind:"INVALID_DELIVERY"});
    expect(await f.intake({...d,rawBody:new Uint8Array(MAX_SANDBOX_WEBHOOK_BYTES+1)})).toEqual({kind:"INVALID_DELIVERY"});
    expect(f.store.recordVerified).not.toHaveBeenCalled();
  });
  it("reuses bounded streaming and rejects duplicate raw headers before consuming input",async()=>{
    const f=await fixture(),d=f.sign(f.event("refund.created",f.refund)),header=d.signatureHeaders["stripe-signature"];
    const deps={clock:f.clock,adapter:f.adapter.financialWebhook,store:f.store};let consumed=false;
    async function* body(){consumed=true;yield d.rawBody.subarray(0,8);yield d.rawBody.subarray(8);}
    expect(await intakeStripeSandboxFinancialWebhookStream(f.configuration,{rawHeaders:[["stripe-signature",header],["Stripe-Signature",header]],body:body()},deps)).toEqual({kind:"INVALID_DELIVERY"});
    expect(consumed).toBe(false);
    expect(await intakeStripeSandboxFinancialWebhookStream(f.configuration,{rawHeaders:[["Stripe-Signature",header]],body:body()},deps)).toMatchObject({kind:"RECORDED"});
    expect(consumed).toBe(true);
  });
  it("returns retry for failed durable intake and rejects a false adapter mutating signed bytes",async()=>{
    const f=await fixture(),d=f.sign(f.event("refund.created",f.refund));
    f.store.recordVerified.mockRejectedValueOnce(new Error("synthetic persistence error"));
    expect(await f.intake(d)).toEqual({kind:"RETRY_REQUIRED"});
    const corrupt={verifyAndNormalize:async(input:Parameters<typeof f.adapter.financialWebhook.verifyAndNormalize>[0])=>{input.rawBody[0]^=1;return f.adapter.financialWebhook.verifyAndNormalize(input);}};
    expect(await intakeStripeSandboxFinancialWebhook(f.configuration,d,{clock:f.clock,adapter:corrupt,store:f.store})).toEqual({kind:"UNAUTHENTICATED"});
  });
});

describe("independent signed-event reconciliation policy",()=>{
  async function reviewFixture(){
    const f=await fixture();
    f.records.refunds.push(f.refund);f.records.charge.amount_refunded=200;f.records.disputes.push(f.dispute);f.records.charge.disputed=true;
    const read=await f.adapter.financialEvidence.observe({...f.original,providerSessionId:f.s.providerSessionId}) as {kind:"OBSERVED";evidence:StripeFinancialEvidence};
    expect(read.kind).toBe("OBSERVED");
    await f.intake(f.sign(f.event("refund.created",f.refund)));await f.intake(f.sign(f.event("charge.dispute.created",f.dispute)));
    const receipts=f.store.recordVerified.mock.calls.map(([v])=>({event:v.event,recordedAt:now.toISOString(),integrity:true,conflict:false}));
    const at=(delta:number)=>new Date(now.getTime()+delta).toISOString();
    const context={startedAt:at(1000),observedAt:at(2000),now:at(3000),bindingConflict:false,truncated:false};
    const assess=(rows:ReviewReceipt[]=receipts,patch:Partial<typeof context>={})=>assessStripeFinancialReview(read.evidence,rows,{...context,...patch});
    return {f,read,receipts,context,assess,at};
  }
  it("matches complete evidence only, with no financial posting or event-derived binding",async()=>{
    const x=await reviewFixture();expect(x.assess()).toEqual({status:"MATCHED",flags:[]});
    expect(x.assess([...x.receipts].reverse())).toEqual({status:"MATCHED",flags:[]});
  });
  it("requires signed events for each independently read refund and dispute",async()=>{
    const x=await reviewFixture();expect(x.assess(x.receipts.slice(0,1))).toMatchObject({status:"HELD",flags:["MISSING_EVENT"]});
  });
  it.each(["conflict","integrity","binding","truncated","late","stale","amount","charge","created","status","parallel","object"] as const)("keeps %s evidence held",async condition=>{
    const x=await reviewFixture(),r=x.receipts[0],rows=[...x.receipts];
    const flags:Record<typeof condition,string>={conflict:"EVENT_CONFLICT",integrity:"INTEGRITY_HOLD",binding:"BINDING_CONFLICT",truncated:"EVENT_LIMIT",late:"NEW_EVENT",stale:"STALE_OBSERVATION",amount:"EVENT_MISMATCH",charge:"EVENT_MISMATCH",created:"EVENT_MISMATCH",status:"EVENT_MISMATCH",parallel:"SAME_TIME_CONFLICT",object:"EVENT_MISMATCH"};
    let patch:Partial<typeof x.context>={};
    if(condition==="conflict")rows[0]={...r,conflict:true};
    if(condition==="integrity")rows[0]={...r,integrity:false};
    if(condition==="binding")patch={bindingConflict:true};
    if(condition==="truncated")patch={truncated:true};
    if(condition==="late")rows[0]={...r,recordedAt:x.at(1500)};
    if(condition==="stale")patch={now:x.at(902000)};
    if(condition==="amount")rows[0]={...r,event:{...r.event,amountCents:201}};
    if(condition==="charge")rows[0]={...r,event:{...r.event,chargeId:"ch_other"}};
    if(condition==="created")rows[0]={...r,event:{...r.event,objectCreated:seconds-1}};
    if(condition==="status"&&r.event.kind==="REFUND")rows[0]={...r,event:{...r.event,status:"pending"}};
    if(condition==="parallel"&&r.event.kind==="REFUND")rows.push({...r,event:{...r.event,status:"pending",eventId:"evt_conflict"}});
    if(condition==="object")rows[0]={...r,event:{...r.event,objectId:"re_other"}};
    expect(x.assess(rows,patch)).toMatchObject({status:"HELD",flags:expect.arrayContaining([flags[condition]])});
  });
  it("keeps old event statuses as history instead of applying an event-order state machine",async()=>{
    const x=await reviewFixture(),r=x.receipts[0];
    if(r.event.kind!=="REFUND")throw new Error("Expected refund");
    const earlier={...r,event:{...r.event,eventId:"evt_earlier",eventCreated:seconds-1,status:"pending" as const}};
    expect(x.assess([r,...x.receipts.slice(1),earlier])).toEqual({status:"MATCHED",flags:[]});
  });
});
