import { describe,expect,it } from "vitest";
import { randomUUID } from "node:crypto";
import { hostedSandboxDigest } from "./hosted-payment-postgres-checkout";
import { assessCheckoutProof,planSettlementRehearsal,type CheckoutProofRow } from "./stripe-sandbox-settlement-rehearsal";
import type { StripeFinancialEvidence,StripeFinancialTarget } from "./stripe-sandbox-financial-evidence";

const requestId=randomUUID(),start=new Date("2026-12-22T12:00:00Z");
const e:StripeFinancialEvidence={provider:"stripe",providerAccountId:"acct_synthetic",requestId,providerSessionId:"cs_test_synthetic",paymentIntentId:"pi_synthetic",chargeId:"ch_synthetic",currency:"USD",amountCents:1200,capturedCents:1200,refundedCents:0,chargeDisputed:false,refunds:[],disputes:[]};
const refund=(id:string,amountCents:number,status:StripeFinancialEvidence["refunds"][number]["status"]="succeeded")=>({id,amountCents,status,created:1760000000});
const dispute=(status:StripeFinancialEvidence["disputes"][number]["status"])=>({id:"du_synthetic",amountCents:500,status,created:1760000000});
const target:StripeFinancialTarget={provider:"stripe",providerAccountId:e.providerAccountId,requestId,providerSessionId:e.providerSessionId,providerIdempotencyKey:"a".repeat(64),amountCents:1200,currency:"USD",reservedAt:"2026-12-22T11:00:00.000Z"};
function proof(patch:Partial<CheckoutProofRow>={}):CheckoutProofRow{
  const r={id:1n,providerEventId:"evt_synthetic",requestId,boundRequestId:requestId,providerPaymentId:e.providerSessionId,amountCents:1200,currency:"USD",status:"SETTLED",decision:"MATCHED_FOR_REVIEW",eventFingerprint:"",rawBodySha256:"a".repeat(64),signedAt:new Date("2026-12-22T11:59:00Z"),createdAt:new Date("2026-12-22T11:59:01Z"),conflict:false,...patch};
  return {...r,eventFingerprint:patch.eventFingerprint??hostedSandboxDigest(JSON.stringify(["settlement-observation-v1","stripe",target.providerAccountId,r.providerPaymentId,r.providerEventId,r.requestId,r.amountCents,r.currency,r.status]))};
}
describe("synthetic settlement planning",()=>{
  it("records each capture and refund once and computes only incremental effects",()=>{
    const first=planSettlementRehearsal(e);
    expect(first).toMatchObject({kind:"READY",totals:{capturedCents:1200,netCents:1200}});
    if(first.kind==="HELD")throw new Error("Expected plan");
    const next=planSettlementRehearsal({...e,refundedCents:200,refunds:[refund("re_1",200)]},first.effects);
    expect(next).toMatchObject({kind:"READY",totals:{capturedCents:1200,refundedCents:200,netCents:1000},delta:{capturedCents:0,refundedCents:200,netCents:-200}});
    if(next.kind==="HELD")throw new Error("Expected plan");
    expect(planSettlementRehearsal({...e,refundedCents:200,refunds:[refund("re_1",200)]},next.effects)).toMatchObject({kind:"NO_CHANGE",delta:{netCents:0}});
    expect(planSettlementRehearsal(e,next.effects)).toEqual({kind:"HELD",reason:"PRIOR_EVIDENCE_CHANGED"});
    expect(planSettlementRehearsal({...e,refundedCents:201,refunds:[refund("re_1",201)]},next.effects)).toEqual({kind:"HELD",reason:"PRIOR_EVIDENCE_CHANGED"});
  });
  it("treats terminal losses separately and conservatively holds overlapping reductions",()=>{
    expect(planSettlementRehearsal({...e,disputes:[dispute("lost")]})).toMatchObject({kind:"READY",totals:{disputedLossCents:500,netCents:700}});
    expect(planSettlementRehearsal({...e,refundedCents:200,refunds:[refund("re_1",200)],disputes:[dispute("lost")]})).toEqual({kind:"HELD",reason:"OVERLAPPING_LOSS"});
    expect(planSettlementRehearsal({...e,disputes:[dispute("won")],refunds:[refund("re_1",200,"failed")]})).toMatchObject({kind:"READY",totals:{netCents:1200}});
    expect(planSettlementRehearsal({...e,refunds:[refund("re_1",1200)],refundedCents:1200})).toMatchObject({kind:"READY",totals:{netCents:0}});
  });
  it("holds pending, malformed, duplicate and excessive effects",()=>{
    expect(planSettlementRehearsal({...e,refunds:[refund("re_1",200,"pending")]})).toEqual({kind:"HELD",reason:"UNRESOLVED_ACTIVITY"});
    expect(planSettlementRehearsal({...e,disputes:[dispute("under_review")]})).toEqual({kind:"HELD",reason:"UNRESOLVED_ACTIVITY"});
    expect(planSettlementRehearsal({...e,refunds:[refund("re_1",750),refund("re_2",750)],refundedCents:1500})).toEqual({kind:"HELD",reason:"UNSAFE_TOTAL"});
    expect(planSettlementRehearsal({...e,refunds:[refund("re_1",200),refund("re_1",200)],refundedCents:400})).toEqual({kind:"HELD",reason:"UNSAFE_TOTAL"});
    expect(planSettlementRehearsal(e,[{}])).toEqual({kind:"HELD",reason:"PRIOR_EVIDENCE_CHANGED"});
  });
  it("requires exact signed settled checkout proof; late, contradictory, or reused data holds",()=>{
    expect(assessCheckoutProof(target,[proof()],start,false)).toEqual([]);
    expect(assessCheckoutProof(target,[],start,false)).toEqual(["CHECKOUT_PROOF_MISSING"]);
    expect(assessCheckoutProof(target,[proof({status:"PENDING",decision:"WAIT"})],start,false)).toEqual(["CHECKOUT_PROOF_MISSING"]);
    expect(assessCheckoutProof(target,[proof({createdAt:start})],start,false)).toContain("CHECKOUT_NEW_EVENT");
    expect(assessCheckoutProof(target,[proof({eventFingerprint:"b".repeat(64)})],start,false)).toContain("CHECKOUT_INTEGRITY");
    expect(assessCheckoutProof(target,[proof({providerPaymentId:"cs_test_other"})],start,false)).toContain("CHECKOUT_CONFLICT");
    expect(assessCheckoutProof(target,[proof({conflict:true})],start,false)).toContain("CHECKOUT_CONFLICT");
    expect(assessCheckoutProof(target,[proof()],start,true)).toContain("CHECKOUT_CONFLICT");
    expect(assessCheckoutProof(target,[proof(),proof({id:2n,status:"FAILED",decision:"STATE_CONFLICT"})],start,false)).toContain("CHECKOUT_CONFLICT");
  });
});
