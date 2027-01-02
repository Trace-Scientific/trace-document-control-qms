import { randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createStripeSandboxAdapter, stripeSandboxApiVersion } from "./stripe-sandbox-adapter";
import { stripeSandboxFixture, type StripeFixtureSession } from "./testing/stripe-sandbox-provider.fixture";
import { intakeHostedSandboxWebhook, type VerifiedSettlementObservation } from "./hosted-payment-webhook";
import { intakeHostedSandboxWebhookStream } from "./hosted-payment-webhook-stream";
import { checkoutAddressAllowed } from "./hosted-payment-connection";
import type { HostedSandboxSession } from "./hosted-payment-checkout";

const date=new Date("2026-12-22T16:00:00.000Z");
function testFixture(){
  const f=stripeSandboxFixture(()=>date),adapter=f.adapter();
  const target={provider:"stripe",providerAccountId:f.configuration.providerAccountId,requestId:randomUUID(),providerIdempotencyKey:randomBytes(32).toString("hex"),amountCents:1200,currency:"USD"};
  const create=()=>adapter.checkout.createHostedCheckout({...target,reservedAt:date.toISOString()}) as Promise<HostedSandboxSession>;
  const lookup=()=>adapter.recovery.lookupExisting(target,date.toISOString());
  return {...f,adapter,target,create,lookup};
}
const paid=(s:StripeFixtureSession):StripeFixtureSession=>({...s,status:"complete",payment_status:"paid",payment_intent:"pi_syntheticPayment",url:null});

describe("Stripe test-mode REST adapter",()=>{
  it("uses fixed host and API version, verifies account first, preserves the idempotency key and exact form",async()=>{
    const f=testFixture(),session=await f.create(),again=await f.create();
    expect(session).toEqual(again);expect(f.sessions.size).toBe(1);expect(session.providerPaymentId).toBe(session.providerSessionId);
    expect(f.calls.map(c=>[c.method,c.url.pathname])).toEqual([["GET","/v1/account"],["POST","/v1/checkout/sessions"],["GET","/v1/account"],["POST","/v1/checkout/sessions"]]);
    const c=f.calls[1];expect(c.redirect).toBe("error");expect(c.headers.get("stripe-version")).toBe(stripeSandboxApiVersion);
    expect(c.headers.get("idempotency-key")).toBe(f.target.providerIdempotencyKey);expect(c.headers.has("stripe-account")).toBe(false);
    expect(c.form.get("mode")).toBe("payment");expect(c.form.get("payment_method_types[0]")).toBe("card");expect(c.form.get("automatic_tax[enabled]")).toBe("false");
    expect(c.form.get("adaptive_pricing[enabled]")).toBe("false");expect(c.form.get("line_items[0][price_data][unit_amount]")).toBe("1200");expect(c.form.get("expires_at")).toBe(String(date.getTime()/1000+2095));
    expect(c.form.get("success_url")).toBe(f.credentials.returnUrl);expect(c.form.get("cancel_url")).toBe(f.credentials.returnUrl);expect(c.form.get("metadata[trace_qms_binding]")).not.toBe(f.target.providerIdempotencyKey);
    expect(c.form.toString()).not.toMatch(/customer_email|setup_future_usage|card_number|subscription_data|payment_method_data/);expect(f.calls[3].form.toString()).toBe(c.form.toString());
    expect(session.checkoutUrl).toContain("#fidSynthetic%2Ftoken");
  });
  it.each([{mode:"LIVE"},{provider:"synthetic"},{currencies:["EUR"]},{checkoutOrigins:["https://example.invalid"]},{maxSessionSeconds:1800},{maxWebhookAgeSeconds:301}])("rejects incompatible sandbox policy %j",patch=>{
    const f=testFixture();expect(()=>createStripeSandboxAdapter({...f.configuration,...patch},f.credentials,{clock:f.clock,fetch:f.fetcher})).toThrow("Invalid explicit Stripe sandbox policy");expect(f.calls).toHaveLength(0);
  });
  it.each(["sk_live_","rk_live_","pk_test_"])("rejects non-test secret key prefix %s",prefix=>{
    const f=testFixture();expect(()=>createStripeSandboxAdapter(f.configuration,{...f.credentials,apiKey:prefix+"a".repeat(32)},{clock:f.clock,fetch:f.fetcher})).toThrow();expect(f.calls).toHaveLength(0);
  });
  it("rejects caller metadata, missing/stale timestamps, wrong account and an insufficient amount before creating",async()=>{
    const f=testFixture();
    for(const value of [f.target,{...f.target,reservedAt:new Date(date.getTime()-100000).toISOString()},{...f.target,reservedAt:date.toISOString(),customerEmail:"private@example.invalid"},{...f.target,reservedAt:date.toISOString(),amountCents:49}]){
      await expect(f.adapter.checkout.createHostedCheckout(value)).rejects.toThrow();
    }
    expect(f.calls).toHaveLength(0);f.wrongAccount();await expect(f.create()).rejects.toThrow("account does not match");expect(f.calls.map(c=>c.method)).toEqual(["GET"]);
  });
  it.each(["http://checkout.stripe.com/c/pay/cs_test_A","https://checkout.stripe.com.evil.invalid/c/pay/cs_test_A","https://evil.invalid/https://checkout.stripe.com/c/pay/cs_test_A","https://checkout.stripe.com@evil.invalid/c/pay/cs_test_A","https://evil.invalid@checkout.stripe.com/c/pay/cs_test_A","https://checkout.stripe.com:444/c/pay/cs_test_A","https://checkout.stripe.com/c/pay/cs_live_A","https://checkout.stripe.com/c/pay/cs_test_B","https://checkout.stripe.com/c/pay/cs_test_A?redirect=evil","https://checkout.stripe.com/c/pay/cs_test_A#bad","https://checkout.stripe.com/c/pay/cs_test_A#fid%XX"])("rejects unsafe or unbound hosted URL %s",url=>{
    const f=testFixture();expect(checkoutAddressAllowed(f.configuration,url,"cs_test_A")).toBe(false);
  });
  it("rejects mismatched amount, metadata, live response, wrong expiry and payment-identity URL",async()=>{
    for(const patch of [{amount_total:1},{livemode:true},{expires_at:date.getTime()/1000+2000},{url:"https://checkout.stripe.com/c/pay/cs_test_Other"},{metadata:{trace_qms_request:randomUUID()}}]){
      const f=testFixture();
      const session=await f.create();const original=f.sessions.get(session.providerSessionId)!;
      f.setOverride((url,init)=>url.pathname==="/v1/checkout/sessions"&&init.method==="POST"?Response.json({...original,...patch}):undefined);
      await expect(f.create()).rejects.toThrow("unusable or mismatched");
      expect(f.sessions.size).toBe(1);
    }
  });
  it("bounds provider responses and does not retry or expose transport errors",async()=>{
    const f=testFixture();
    f.setOverride((url,init)=>url.pathname==="/v1/checkout/sessions"&&init.method==="POST"?new Response("secret provider message",{status:503}):undefined);
    await expect(f.create()).rejects.toThrow("Stripe sandbox request or response unavailable");expect(f.calls.filter(c=>c.method==="POST")).toHaveLength(1);
    f.setOverride((url,init)=>url.pathname==="/v1/checkout/sessions"&&init.method==="POST"?new Response("{}",{headers:{"content-type":"application/json","content-length":String(3*1024*1024)}}):undefined);
    await expect(f.create()).rejects.toThrow("Stripe sandbox request or response unavailable");
    f.setOverride((url,init)=>url.pathname==="/v1/checkout/sessions"&&init.method==="POST"?Response.redirect("https://evil.example.invalid"):undefined);
    await expect(f.create()).rejects.toThrow();expect(f.calls.every(c=>c.redirect==="error")).toBe(true);
  });
});

describe("Stripe read-only reconciliation",()=>{
  it("marks terminal unpaid only for an expired test session beyond expiration with no payment intent",async()=>{
    let current=date;const f=stripeSandboxFixture(()=>current),adapter=f.adapter(),target={provider:"stripe",providerAccountId:f.configuration.providerAccountId,requestId:randomUUID(),providerIdempotencyKey:randomBytes(32).toString("hex"),amountCents:1200,currency:"USD"};
    const created=await adapter.checkout.createHostedCheckout({...target,reservedAt:date.toISOString()}) as HostedSandboxSession;
    const expired:StripeFixtureSession={...f.sessions.get(created.providerSessionId)!,status:"expired",payment_status:"unpaid",payment_intent:null,url:null};
    f.sessions.set(expired.id,expired);
    const lookup=()=>adapter.recovery.lookupExisting(target,date.toISOString());
    expect(await lookup()).not.toHaveProperty("terminalUnpaid");
    current=new Date(date.getTime()+2200000);
    expect(await lookup()).toMatchObject({status:"EXPIRED",terminalUnpaid:true});
    f.sessions.set(expired.id,{...expired,payment_intent:"pi_synthetic"});
    expect(await lookup()).not.toHaveProperty("terminalUnpaid");
    expect(f.calls.filter(c=>c.method==="POST")).toHaveLength(1);
  });
  it("finds the exact lost checkout without a second POST, retrieves the identified session and recognizes settlement",async()=>{
    const f=testFixture();f.loseNextCreate();await expect(f.create()).rejects.toThrow();expect(f.sessions.size).toBe(1);
    const s=[...f.sessions.values()][0];const recovered=await f.lookup();
    expect(recovered).toMatchObject({...f.target,status:"OPEN",session:{providerPaymentId:s.id,checkoutUrl:s.url}});
    expect(f.calls.filter(c=>c.method==="POST")).toHaveLength(1);expect(f.calls.at(-1)?.url.pathname).toBe("/v1/checkout/sessions/"+s.id);
    f.sessions.set(s.id,paid(s));expect(await f.lookup()).toEqual({...f.target,status:"SETTLED",providerPaymentId:s.id});
  });
  it("does not treat absence, malformed response, or bounded scan exhaustion as non-payment proof",async()=>{
    const f=testFixture();expect(await f.lookup()).toEqual({...f.target,status:"UNKNOWN"});
    f.setOverride(url=>url.pathname==="/v1/checkout/sessions"?Response.json({object:"list",url:"/v1/checkout/sessions",has_more:true,data:[]}):undefined);
    expect(await f.lookup()).toEqual({...f.target,status:"UNKNOWN"});expect(f.calls.every(c=>c.method==="GET")).toBe(true);
  });
  it("holds a found candidate if the bounded scan cannot rule out a duplicate",async()=>{
    const f=testFixture(),s=await f.create(),original=f.sessions.get(s.providerSessionId)!;
    // Put the candidate on the first page, but leave more than five pages to scan.
    f.sessions.delete(s.providerSessionId);
    for(let i=0;i<251;i++){const id="cs_test_"+randomUUID().replaceAll("-","");f.sessions.set(id,{...original,id,client_reference_id:randomUUID(),metadata:{}});}
    f.sessions.set(s.providerSessionId,original);
    expect(await f.lookup()).toEqual({...f.target,status:"UNKNOWN"});
    expect(f.calls.filter(c=>c.method==="GET"&&c.url.pathname==="/v1/checkout/sessions")).toHaveLength(5);
    expect(f.calls.filter(c=>c.method==="GET"&&c.url.pathname.startsWith("/v1/checkout/sessions/"))).toHaveLength(0);
  });
  it("paginates recent candidates, rejects duplicate or partial linkage, and revalidates retrieved objects",async()=>{
    const f=testFixture(),s=await f.create(),original=f.sessions.get(s.providerSessionId)!;
    for(let i=0;i<51;i++){const id="cs_test_"+randomUUID().replaceAll("-","");f.sessions.set(id,{...original,id,client_reference_id:randomUUID(),metadata:{}});}
    expect(await f.lookup()).toMatchObject({status:"OPEN"});expect(f.calls.some(c=>c.url.searchParams.has("starting_after"))).toBe(true);
    const duplicateId="cs_test_"+randomUUID().replaceAll("-","");f.sessions.set(duplicateId,{...original,id:duplicateId});
    expect(await f.lookup()).toEqual({...f.target,status:"UNKNOWN"});f.sessions.delete(duplicateId);
    f.sessions.set(duplicateId,{...original,id:duplicateId,metadata:{...original.metadata,trace_qms_binding:"a".repeat(64)}});
    expect(await f.lookup()).toEqual({...f.target,status:"UNKNOWN"});f.sessions.delete(duplicateId);
    f.setOverride(url=>url.pathname.endsWith("/"+s.providerSessionId)?Response.json({...original,amount_total:1}):undefined);
    expect(await f.lookup()).toEqual({...f.target,status:"UNKNOWN"});
  });
});
describe("Stripe raw signed webhook adapter",()=>{
  async function ready(){
    const f=testFixture(),session=await f.create(),s=paid(f.sessions.get(session.providerSessionId)!);
    const event=f.event(s),store={recordVerified:vi.fn(async (observation:VerifiedSettlementObservation)=>{expect(observation.provider).toBe("stripe");return "MATCHED_FOR_REVIEW" as const;})};
    const intake=(delivery:ReturnType<typeof f.sign>)=>intakeHostedSandboxWebhook(f.configuration,delivery,{clock:f.clock,adapter:f.adapter.webhook,store});
    return {...f,session,s,deliveryEvent:event,store,intake};
  }
  it("authenticates the exact bytes, signed timestamp and test Checkout binding; emits no provider payload",async()=>{
    const f=await ready(),delivery=f.sign(f.deliveryEvent);
    expect(await f.intake(delivery)).toEqual({kind:"RECORDED",decision:"MATCHED_FOR_REVIEW"});
    const saved=f.store.recordVerified.mock.calls[0][0];
    expect(saved).toMatchObject({provider:"stripe",providerAccountId:f.target.providerAccountId,event:{requestId:f.target.requestId,providerPaymentId:f.session.providerSessionId,providerEventId:f.deliveryEvent.id,status:"SETTLED",amountCents:1200,currency:"USD"}});
    expect(JSON.stringify(saved)).not.toContain("pi_syntheticPayment");
    expect(JSON.stringify(saved)).not.toContain(f.credentials.webhookSecrets[0]);
    expect(f.calls).toHaveLength(2);
  });
  it("fails closed on tampered bytes, stale or future signatures, duplicate timestamp and wrong secret",async()=>{
    const f=await ready(),delivery=f.sign(f.deliveryEvent),stamp=date.getTime()/1000;
    const tampered={...delivery,rawBody:Buffer.concat([delivery.rawBody,Buffer.from(" ")])};
    for(const input of [tampered,f.sign(f.deliveryEvent,stamp-301),f.sign(f.deliveryEvent,stamp+31),f.sign(f.deliveryEvent,stamp,"whsec_wrong_secret_synthetic"),{...delivery,signatureHeaders:{"stripe-signature":delivery.signatureHeaders["stripe-signature"]+",t="+stamp}}]){
      expect(await f.intake(input)).toEqual({kind:"UNAUTHENTICATED"});
    }
    expect(f.store.recordVerified).not.toHaveBeenCalled();
  });
  it.each([{livemode:true},{account:"acct_other"},{context:"acct_other"},{api_version:"2024-01-01"},{type:"charge.refunded"}])("rejects signed but unsupported envelope %j",async patch=>{
    const f=await ready();expect(await f.intake(f.sign({...f.deliveryEvent,...patch}))).toEqual({kind:"INVALID_EVENT"});expect(f.store.recordVerified).not.toHaveBeenCalled();
  });
  it("maps pending, paid and failed checkout evidence, preserves mismatched amount for quarantine",async()=>{
    const f=await ready();
    const events=[
      f.event({...f.s,payment_status:"unpaid",payment_intent:null}),
      f.event({...f.s,amount_total:1199},"checkout.session.async_payment_succeeded"),
      f.event({...f.s,payment_status:"unpaid"},"checkout.session.async_payment_failed"),
      f.event({...f.s,status:"expired",payment_status:"unpaid",payment_intent:null},"checkout.session.expired"),
    ];
    for(const e of events)expect(await f.intake(f.sign(e))).toMatchObject({kind:"RECORDED"});
    expect(f.store.recordVerified.mock.calls.map(([obs])=>obs.event.status)).toEqual(["PENDING","SETTLED","FAILED","FAILED"]);
    expect(f.store.recordVerified.mock.calls[1][0].event.amountCents).toBe(1199);
    expect(await f.intake(f.sign(f.event({...f.s,payment_intent:null})))).toEqual({kind:"INVALID_EVENT"});
  });
  it("supports two configured signing keys and rejects duplicated raw signature headers",async()=>{
    const f=await ready(),next="whsec_"+randomBytes(20).toString("hex"),adapter=createStripeSandboxAdapter(f.configuration,{...f.credentials,webhookSecrets:[next,...f.credentials.webhookSecrets]},{clock:f.clock,fetch:f.fetcher});
    const delivery=f.sign(f.deliveryEvent,date.getTime()/1000,next),signature=delivery.signatureHeaders["stripe-signature"];
    const original=f.sign(f.deliveryEvent).signatureHeaders["stripe-signature"].split(",")[1];
    async function* chunks(){yield delivery.rawBody.subarray(0,20);yield delivery.rawBody.subarray(20);}
    const deps={clock:f.clock,adapter:adapter.webhook,store:f.store,requiredSignatureHeaders:adapter.requiredSignatureHeaders};
    expect(await intakeHostedSandboxWebhookStream(f.configuration,{rawHeaders:[["Stripe-Signature",signature+","+original]],body:chunks()},deps)).toMatchObject({kind:"RECORDED"});
    expect(await intakeHostedSandboxWebhookStream(f.configuration,{rawHeaders:[["Stripe-Signature",signature],["stripe-signature",signature]],body:chunks()},deps)).toEqual({kind:"INVALID_DELIVERY"});
    expect(f.store.recordVerified).toHaveBeenCalledOnce();
  });
});
