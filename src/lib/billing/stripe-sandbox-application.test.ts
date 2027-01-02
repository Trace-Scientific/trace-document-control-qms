import { randomBytes,randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { beforeEach,expect,it,vi } from "vitest";
import { createStripeSandboxApplication } from "./stripe-sandbox-application";
import { stripeSandboxFixture } from "./testing/stripe-sandbox-provider.fixture";

const {recordCheckout,recordFinancial}=vi.hoisted(()=>({recordCheckout:vi.fn(),recordFinancial:vi.fn()}));
vi.mock("./hosted-payment-postgres-webhook",()=>({createPostgresHostedSandboxWebhookStore:()=>({recordVerified:recordCheckout})}));
vi.mock("./stripe-sandbox-financial-webhook-postgres",()=>({createPostgresStripeFinancialWebhookStore:()=>({recordVerified:recordFinancial})}));
const db={} as PrismaClient;
beforeEach(()=>{vi.resetAllMocks();recordCheckout.mockResolvedValue("MATCHED_FOR_REVIEW");recordFinancial.mockResolvedValue("RECORDED_FOR_REVIEW");});
function fixture(){
  const p=stripeSandboxFixture(),requestId=randomUUID(),sessionId="cs_test_synthetic";
  const session={id:sessionId,object:"checkout.session",livemode:false,mode:"payment",status:"complete",payment_status:"paid",client_reference_id:requestId,
    metadata:{trace_qms_request:requestId,trace_qms_merchant:p.configuration.providerAccountId,trace_qms_binding:"a".repeat(64)},amount_total:1200,amount_subtotal:1200,currency:"usd",
    payment_intent:"pi_synthetic",created:Math.floor(p.clock().getTime()/1000),expires_at:Math.floor(p.clock().getTime()/1000)+1800,url:null,ui_mode:"hosted",
    payment_method_types:["card"],automatic_tax:{enabled:false},total_details:{amount_discount:0,amount_shipping:0,amount_tax:0}} as const;
  const checkout=p.event({...session,payment_method_types:["card"]});
  const financial={...checkout,id:"evt_refund",type:"refund.created",data:{object:{id:"re_synthetic",object:"refund",charge:"ch_synthetic",payment_intent:"pi_synthetic",currency:"usd",amount:200,status:"succeeded",source_transfer_reversal:null,transfer_reversal:null,created:session.created}}};
  const dependencies={clock:p.clock,fetch:p.fetcher,keys:randomBytes(32)};
  const app=createStripeSandboxApplication(db,p.configuration,p.credentials,dependencies);
  function delivery(event:unknown,signature?:string,duplicate=false){
    const signed=p.sign(event),v=signature??signed.signatureHeaders["stripe-signature"];
    const rawHeaders:[string,string][]=[["Stripe-Signature",v]];
    if(duplicate)rawHeaders.push(["stripe-signature",v]);
    return {rawHeaders,body:(async function*(){yield signed.rawBody.subarray(0,9);yield signed.rawBody.subarray(9);})()};
  }
  return {p,app,checkout,financial,delivery,dependencies};
}
it("dispatches authentic events to the appropriate rail without contacting the provider",async()=>{
  const f=fixture();
  expect(await f.app.intake(f.delivery(f.checkout))).toMatchObject({kind:"RECORDED",rail:"CHECKOUT",decision:"MATCHED_FOR_REVIEW"});
  expect(await f.app.intake(f.delivery(f.financial))).toMatchObject({kind:"RECORDED",rail:"FINANCIAL"});
  expect(recordCheckout).toHaveBeenCalledTimes(1);expect(recordFinancial).toHaveBeenCalledTimes(1);
  expect(f.p.calls).toHaveLength(0);
});
it("never falls through signature, duplicate header, storage or interrupted stream failures",async()=>{
  const f=fixture();
  expect(await f.app.intake(f.delivery(f.financial,"t=0,v1="+"a".repeat(64)))).toEqual({kind:"UNAUTHENTICATED"});
  expect(await f.app.intake(f.delivery(f.checkout,undefined,true))).toEqual({kind:"INVALID_DELIVERY"});
  const d=f.delivery(f.checkout);
  expect(await f.app.intake({...d,body:(async function*(){yield new Uint8Array([1]);throw new Error("interrupted");})()})).toEqual({kind:"RETRY_REQUIRED"});
  expect(recordCheckout).not.toHaveBeenCalled();expect(recordFinancial).not.toHaveBeenCalled();
  recordCheckout.mockRejectedValue(new Error("storage unavailable"));
  expect(await f.app.intake(f.delivery(f.checkout))).toEqual({kind:"RETRY_REQUIRED"});
  expect(recordFinancial).not.toHaveBeenCalled();
});
it("requires explicitly injected transport and rejects live configuration and credentials",()=>{
  const f=fixture();
  expect(()=>createStripeSandboxApplication(db,{...f.p.configuration,mode:"LIVE"},f.p.credentials,f.dependencies)).toThrow();
  expect(()=>createStripeSandboxApplication(db,f.p.configuration,{...f.p.credentials,apiKey:"sk_live_"+"a".repeat(40)},f.dependencies)).toThrow();
  expect(()=>createStripeSandboxApplication(db,f.p.configuration,f.p.credentials,{...f.dependencies,fetch:undefined!})).toThrow();
});
