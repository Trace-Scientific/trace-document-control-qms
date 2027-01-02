import { randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { stripeSandboxFixture } from "./testing/stripe-sandbox-provider.fixture";
import { stripeFinancialFixture } from "./testing/stripe-sandbox-financial.fixture";
import { summarizeStripeFinancialEvidence, validateStripeFinancialObservation, type StripeFinancialTarget } from "./stripe-sandbox-financial-evidence";
import type { HostedSandboxSession } from "./hosted-payment-checkout";

async function fixture(paid=true){
  let time=new Date("2026-12-22T16:00:00.000Z").getTime();
  const provider=stripeSandboxFixture(()=>new Date(time)),adapter=provider.adapter();
  const original={provider:"stripe" as const,providerAccountId:provider.configuration.providerAccountId,requestId:randomUUID(),
    providerIdempotencyKey:randomBytes(32).toString("hex"),amountCents:1200,currency:"USD" as const,reservedAt:provider.clock().toISOString()};
  const s=await adapter.checkout.createHostedCheckout(original) as HostedSandboxSession;
  const target:StripeFinancialTarget={...original,providerSessionId:s.providerSessionId};
  const records=stripeFinancialFixture(provider,s.providerSessionId);
  if(!paid)provider.sessions.set(s.providerSessionId,{...provider.sessions.get(s.providerSessionId)!,status:"open",payment_status:"unpaid",payment_intent:null,url:s.checkoutUrl});
  const observe=async()=>validateStripeFinancialObservation(await adapter.financialEvidence.observe(target),target);
  const evidence=async()=>{const result=await observe();if(result.kind!=="OBSERVED")throw new Error(JSON.stringify(result));return result.evidence;};
  provider.calls.length=0;
  return {...provider,adapter,target,records,observe,evidence,advance(ms:number){time+=ms;}};
}
describe("Stripe read-only financial reconciliation",()=>{
  it("binds exact session, intent and captured card charge; does two complete reads with no mutations or raw details",async()=>{
    const f=await fixture(),e=await f.evidence();
    expect(e).toMatchObject({requestId:f.target.requestId,providerSessionId:f.target.providerSessionId,paymentIntentId:f.records.intent.id,
      chargeId:f.records.charge.id,capturedCents:1200,refundedCents:0,refunds:[],disputes:[]});
    expect(summarizeStripeFinancialEvidence(e)).toEqual({payment:"CAPTURED_FOR_REVIEW",refund:"NONE_SUCCEEDED",refundActivity:"NONE_OBSERVED",dispute:"NONE_OBSERVED"});
    expect(f.calls).toHaveLength(12);
    expect(f.calls.every(c=>c.method==="GET"&&!c.headers.has("idempotency-key")&&c.redirect==="error"&&c.url.origin==="https://api.stripe.com")).toBe(true);
    expect(JSON.stringify(e)).not.toMatch(/secret|private@example|checkoutUrl|last4|binding/);
  });
  it("holds incomplete payment without fetching a charge or inferring nonpayment",async()=>{
    const f=await fixture(false);expect(await f.observe()).toEqual({kind:"HELD",reason:"NOT_SETTLED"});
    expect(f.calls.map(c=>c.url.pathname)).toEqual(["/v1/account","/v1/checkout/sessions/"+f.target.providerSessionId]);
  });
  it("refuses malformed target or wrong merchant before network, and wrong account before session",async()=>{
    const f=await fixture();
    for(const patch of [{providerSessionId:"cs_live_bad"},{requestId:"bogus"},{providerAccountId:"acct_other"},{amountCents:49},{customerEmail:"private@example.invalid"}])
      expect(await f.adapter.financialEvidence.observe({...f.target,...patch})).toMatchObject({kind:"HELD"});
    expect(f.calls).toHaveLength(0);f.wrongAccount();
    expect(await f.observe()).toEqual({kind:"HELD",reason:"UNAVAILABLE"});expect(f.calls).toHaveLength(1);
  });
  it.each([
    ["intent",{id:"pi_wrong"}],["intent",{livemode:true}],["intent",{amount_received:1199}],["intent",{transfer_data:{destination:"acct_other"}}],
    ["charge",{payment_intent:"pi_wrong"}],["charge",{livemode:true}],["charge",{captured:false}],["charge",{amount_captured:1199}],["charge",{source_transfer:"tr_other"}],
    ["charge",{payment_method_details:{type:"bank_account"}}],["charge",{refunded:true}],["charge",{created:1}],
  ] as const)("holds inconsistent %s %j",async(which,patch)=>{
    const f=await fixture();Object.assign(f.records[which],patch);
    expect(await f.observe()).toEqual({kind:"HELD",reason:"BINDING_MISMATCH"});
  });
  it.each(["pi_bad/../../account","pi_bad?redirect=1","pi_bad#fragment","pi_bad\n","https://evil.example.invalid/steal"])("rejects a provider-supplied invalid PaymentIntent ID %s before any follow-up request",async id=>{
    const f=await fixture(),s=f.sessions.get(f.target.providerSessionId)!;
    f.sessions.set(s.id,{...s,payment_intent:id});
    expect(await f.observe()).toEqual({kind:"HELD",reason:"BINDING_MISMATCH"});
    expect(f.calls.map(c=>c.url.pathname)).toEqual(["/v1/account","/v1/checkout/sessions/"+s.id]);
    expect(f.calls.every(c=>c.url.origin==="https://api.stripe.com"&&c.redirect==="error")).toBe(true);
  });
  it.each(["ch_bad/../../account","ch_bad?redirect=1","ch_bad#fragment","ch_bad\n","//evil.example.invalid/steal"])("rejects an invalid Charge ID %s before retrieving it",async id=>{
    const f=await fixture();
    f.records.intent.latest_charge=id;
    expect(await f.observe()).toEqual({kind:"HELD",reason:"BINDING_MISMATCH"});
    expect(f.calls.map(c=>c.url.pathname)).toEqual(["/v1/account","/v1/checkout/sessions/"+f.target.providerSessionId,"/v1/payment_intents/"+f.records.intent.id]);
    expect(f.calls.every(c=>c.url.origin==="https://api.stripe.com"&&c.redirect==="error")).toBe(true);
  });
  it("refuses mismatched session metadata even when the downstream charge is valid",async()=>{
    const f=await fixture(),s=f.sessions.get(f.target.providerSessionId)!;
    f.sessions.set(s.id,{...s,metadata:{...s.metadata,trace_qms_binding:"a".repeat(64)}});
    expect(await f.observe()).toEqual({kind:"HELD",reason:"BINDING_MISMATCH"});
    expect(f.calls).toHaveLength(2);
  });
  it("separates succeeded partial refunds, pending refunds, and open disputes, not a net balance",async()=>{
    const f=await fixture();f.records.refunds.push(f.records.refund(200),f.records.refund(100,"pending"),f.records.refund(500,"failed"));
    f.records.charge.amount_refunded=200;f.records.charge.disputed=true;f.records.disputes.push(f.records.dispute(600));
    const e=await f.evidence();expect(e.refundedCents).toBe(200);expect(e.refunds).toHaveLength(3);expect(e.disputes).toHaveLength(1);
    expect(summarizeStripeFinancialEvidence(e)).toEqual({payment:"CAPTURED_FOR_REVIEW",refund:"PARTIAL",refundActivity:"PENDING",dispute:"OPEN"});
    expect(JSON.stringify(e)).not.toMatch(/destination_details|customer_email_address|private@example/);
  });
  it("recognizes full refund and a closed dispute without adding overlapping amounts",async()=>{
    const f=await fixture();f.records.refunds.push(f.records.refund(1200));f.records.charge.amount_refunded=1200;f.records.charge.refunded=true;
    f.records.disputes.push(f.records.dispute(1200,"won"));const e=await f.evidence();
    expect(summarizeStripeFinancialEvidence(e)).toMatchObject({refund:"FULL",refundActivity:"HISTORY",dispute:"HISTORY"});expect(e.refundedCents).toBe(1200);
  });
  it.each(["wrong charge","wrong intent","duplicate","sum mismatch","unsupported status","future","before charge","live","missing page"] as const)("holds invalid refund evidence: %s",async variant=>{
    const f=await fixture(),r=f.records.refund(100);f.records.refunds.push(r);f.records.charge.amount_refunded=100;
    if(variant==="wrong charge")r.charge="ch_wrong";
    if(variant==="wrong intent")r.payment_intent="pi_wrong";
    if(variant==="duplicate")f.records.refunds.push({...r});
    if(variant==="sum mismatch")f.records.charge.amount_refunded=99;
    if(variant==="unsupported status")r.status="other";
    if(variant==="future")r.created+=10000;
    if(variant==="before charge")r.created-=1;
    if(variant==="live")Object.assign(r,{livemode:true});
    if(variant==="missing page")f.records.replace(url=>url.pathname==="/v1/refunds"?Response.json({object:"list",url:url.pathname,has_more:true,data:[]}):undefined);
    expect(await f.observe()).toMatchObject({kind:"HELD"});
  });
  it("holds a disputed charge with missing disputes or cross-payment dispute evidence",async()=>{
    const f=await fixture();f.records.charge.disputed=true;
    expect(await f.observe()).toEqual({kind:"HELD",reason:"INCOMPLETE"});
    f.records.disputes.push({...f.records.dispute(1200),payment_intent:"pi_other"});expect(await f.observe()).toEqual({kind:"HELD",reason:"BINDING_MISMATCH"});
  });
  it("holds a refund total beyond capture or a contradictory active dispute flag",async()=>{
    const f=await fixture();f.records.refunds.push(f.records.refund(1000),f.records.refund(300,"pending"));f.records.charge.amount_refunded=1000;
    expect(await f.observe()).toEqual({kind:"HELD",reason:"BINDING_MISMATCH"});
    f.records.refunds.pop();f.records.disputes.push(f.records.dispute(100));
    expect(await f.observe()).toEqual({kind:"HELD",reason:"BINDING_MISMATCH"});
  });
  it("paginates both reads, canonicalizes order, and holds scan exhaustion",async()=>{
    const f=await fixture();
    for(let i=0;i<51;i++)f.records.refunds.push(f.records.refund(1,"failed"));
    expect((await f.evidence()).refunds).toHaveLength(51);expect(f.calls.filter(c=>c.url.searchParams.has("starting_after"))).toHaveLength(2);
    for(let i=0;i<200;i++)f.records.refunds.push(f.records.refund(1,"failed"));
    expect(await f.observe()).toEqual({kind:"HELD",reason:"INCOMPLETE"});
  });
  it("holds two individually valid but different snapshots",async()=>{
    const f=await fixture();let reads=0;
    f.records.replace(url=>{if(url.pathname.startsWith("/v1/charges/")&&++reads===2){f.records.charge.amount_refunded=100;f.records.refunds.push(f.records.refund(100));}return undefined;});
    expect(await f.observe()).toEqual({kind:"HELD",reason:"CHANGED"});
  });
  it("holds timeout and unavailable provider responses, and sanitizes errors",async()=>{
    const f=await fixture();f.records.replace(url=>url.pathname.startsWith("/v1/charges/")?new Response("raw secret error",{status:503}):undefined);
    expect(await f.observe()).toEqual({kind:"HELD",reason:"UNAVAILABLE"});
    f.records.replace(url=>{if(url.pathname.startsWith("/v1/charges/"))f.advance(121000);return undefined;});
    expect(await f.observe()).toEqual({kind:"HELD",reason:"STALE"});
  });
  it("rechecks normalized evidence at the durable boundary",async()=>{
    const f=await fixture(),e=await f.evidence();
    for(const patch of [{providerSessionId:"cs_test_othersession"},{amountCents:99},{refundedCents:100},{customerEmail:"private@example.invalid"}])
      expect(validateStripeFinancialObservation({kind:"OBSERVED",evidence:{...e,...patch}},f.target)).toMatchObject({kind:"HELD"});
  });
});
