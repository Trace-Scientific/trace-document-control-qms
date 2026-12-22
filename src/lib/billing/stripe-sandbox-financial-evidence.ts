import { z } from "zod";
import { isoInstant, paymentAmount, paymentUuid, stripeSandboxSessionId } from "./hosted-payment-connection";

const accountId=z.string().regex(/^acct_[A-Za-z0-9]{1,100}$/);
const piId=z.string().regex(/^pi_[A-Za-z0-9]{1,180}$/);
const chargeId=z.string().regex(/^ch_[A-Za-z0-9]{1,180}$/);
const refundId=z.string().regex(/^re_[A-Za-z0-9]{1,180}$/);
const disputeId=z.string().regex(/^du_[A-Za-z0-9]{1,180}$/);
const cents=z.number().int().min(0).max(2147483647);
const unixSecond=z.number().int().min(1).max(4102444800);
const maxPages=5, pageSize=50, maxObjects=maxPages*pageSize;
export const stripeFinancialTarget=z.object({
  provider:z.literal("stripe"),providerAccountId:accountId,requestId:paymentUuid,providerIdempotencyKey:z.string().regex(/^[0-9a-f]{64}$/),
  providerSessionId:stripeSandboxSessionId,amountCents:paymentAmount,currency:z.literal("USD"),reservedAt:isoInstant,
}).strict();
export type StripeFinancialTarget=z.infer<typeof stripeFinancialTarget>;

const refundStatus=z.enum(["succeeded","pending","requires_action","failed","canceled"]);
const disputeStatus=z.enum(["warning_needs_response","warning_under_review","warning_closed","needs_response","under_review","won","lost"]);
const refundEvidence=z.object({id:refundId,amountCents:paymentAmount,status:refundStatus,created:unixSecond}).strict();
const disputeEvidence=z.object({id:disputeId,amountCents:paymentAmount,status:disputeStatus,created:unixSecond}).strict();
const evidenceSchema=z.object({
  provider:z.literal("stripe"),providerAccountId:accountId,requestId:paymentUuid,providerSessionId:stripeSandboxSessionId,
  paymentIntentId:piId,chargeId,amountCents:paymentAmount,currency:z.literal("USD"),capturedCents:paymentAmount,
  refundedCents:cents,chargeDisputed:z.boolean(),refunds:z.array(refundEvidence).max(maxObjects),disputes:z.array(disputeEvidence).max(maxObjects),
}).strict();
export type StripeFinancialEvidence=z.infer<typeof evidenceSchema>;
export const stripeFinancialHold=z.enum(["NOT_SETTLED","BINDING_MISMATCH","INCOMPLETE","CHANGED","UNAVAILABLE","INVALID","STALE"]);
export type StripeFinancialHold=z.infer<typeof stripeFinancialHold>;
export type StripeFinancialObservation={kind:"OBSERVED";evidence:StripeFinancialEvidence}|{kind:"HELD";reason:StripeFinancialHold};
const observationSchema=z.discriminatedUnion("kind",[
  z.object({kind:z.literal("OBSERVED"),evidence:evidenceSchema}).strict(),
  z.object({kind:z.literal("HELD"),reason:stripeFinancialHold}).strict(),
]);
export interface StripeFinancialEvidenceAdapter {
  observe(target:Readonly<StripeFinancialTarget>):Promise<unknown>;
}

const byId=<T extends {id:string}>(values:readonly T[])=>[...values].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
const sum=(items:readonly {amountCents:number}[])=>items.reduce((total,r)=>total+r.amountCents,0);
function validEvidence(e:StripeFinancialEvidence,target:StripeFinancialTarget) {
  return e.provider===target.provider&&e.providerAccountId===target.providerAccountId&&e.requestId===target.requestId
    &&e.providerSessionId===target.providerSessionId&&e.amountCents===target.amountCents&&e.currency===target.currency
    &&e.capturedCents===e.amountCents&&e.refundedCents<=e.capturedCents
    &&new Set(e.refunds.map(r=>r.id)).size===e.refunds.length&&new Set(e.disputes.map(d=>d.id)).size===e.disputes.length
    &&e.refunds.every(r=>r.amountCents<=e.capturedCents)&&e.disputes.every(d=>d.amountCents<=e.capturedCents)
    &&(!e.chargeDisputed||e.disputes.length>0)
    &&(e.chargeDisputed||!e.disputes.some(d=>d.status==="needs_response"||d.status==="under_review"))
    &&sum(e.refunds.filter(r=>r.status==="succeeded"||r.status==="pending"||r.status==="requires_action"))<=e.capturedCents
    &&sum(e.refunds.filter(r=>r.status==="succeeded"))===e.refundedCents;
}
/** Trust is established by the concrete adapter, not this parser. Recheck the entire
 * normalized binding and sums before durable storage; reject extraneous payload fields. */
export function validateStripeFinancialObservation(value:unknown,target:StripeFinancialTarget):StripeFinancialObservation {
  const parsed=observationSchema.safeParse(value);
  if(!parsed.success)return {kind:"HELD",reason:"INVALID"};
  if(parsed.data.kind==="HELD")return parsed.data;
  const e=parsed.data.evidence;
  if(!validEvidence(e,target))return {kind:"HELD",reason:"BINDING_MISMATCH"};
  return {kind:"OBSERVED",evidence:{...e,refunds:byId(e.refunds),disputes:byId(e.disputes)}};
}

/** Distinct dimensions, never a net ledger adjustment. Even won/closed disputes and
 * failed refunds remain review evidence; none authorize posting or release. */
export function summarizeStripeFinancialEvidence(e:StripeFinancialEvidence) {
  return {
    payment:"CAPTURED_FOR_REVIEW" as const,
    refund:e.refundedCents===e.capturedCents?"FULL":e.refundedCents>0?"PARTIAL":"NONE_SUCCEEDED",
    refundActivity:e.refunds.some(r=>r.status==="pending"||r.status==="requires_action")?"PENDING":e.refunds.length?"HISTORY":"NONE_OBSERVED",
    dispute:e.disputes.some(d=>["needs_response","under_review","warning_needs_response","warning_under_review"].includes(d.status))?"OPEN":e.disputes.length?"HISTORY":"NONE_OBSERVED",
  };
}

const intent=z.object({id:piId,object:z.literal("payment_intent"),livemode:z.literal(false),status:z.literal("succeeded"),
  created:unixSecond,currency:z.literal("usd"),amount:paymentAmount,amount_received:paymentAmount,latest_charge:chargeId,
  application:z.null(),application_fee_amount:z.null(),on_behalf_of:z.null(),transfer_data:z.null(),
});
const charge=z.object({id:chargeId,object:z.literal("charge"),livemode:z.literal(false),status:z.literal("succeeded"),paid:z.literal(true),captured:z.literal(true),
  created:unixSecond,currency:z.literal("usd"),amount:paymentAmount,amount_captured:paymentAmount,amount_refunded:cents,refunded:z.boolean(),disputed:z.boolean(),
  payment_intent:piId,payment_method_details:z.object({type:z.literal("card")}),
  application:z.null(),application_fee:z.null(),application_fee_amount:z.null(),on_behalf_of:z.null(),source_transfer:z.null(),transfer:z.null().optional(),transfer_data:z.null(),
});
const refund=z.object({id:refundId,object:z.literal("refund"),livemode:z.literal(false).optional(),charge:chargeId,payment_intent:piId,currency:z.literal("usd"),
  amount:paymentAmount,status:refundStatus,created:unixSecond,source_transfer_reversal:z.null(),transfer_reversal:z.null()});
const dispute=z.object({id:disputeId,object:z.literal("dispute"),livemode:z.literal(false),charge:chargeId,payment_intent:piId,currency:z.literal("usd"),
  amount:paymentAmount,status:disputeStatus,created:unixSecond});
type Get=(path:string,params?:URLSearchParams)=>Promise<unknown>;
type BoundSession={id:string;created:number;status:string;payment_status:string;payment_intent:string|null};
class EvidenceHold extends Error {constructor(readonly reason:StripeFinancialHold){super(reason);}}
function hold(reason:StripeFinancialHold):never {throw new EvidenceHold(reason);}
async function list<T extends {id:string;charge:string;payment_intent:string;amount:number;created:number}>(get:Get,path:string,schema:z.ZodType<T>,chargeId:string,intentId:string,earliestCreated:number,latestCreated:number):Promise<T[]> {
  const response=z.object({object:z.literal("list"),url:z.literal(path),has_more:z.boolean(),data:z.array(schema).max(pageSize)});
  const seen=new Set<string>(),items:T[]=[];
  let cursor:string|undefined;
  for(let i=0;i<maxPages;i++){
    const params=new URLSearchParams({charge:chargeId,limit:String(pageSize)});
    if(cursor)params.set("starting_after",cursor);
    const parsed=response.safeParse(await get(path,params));
    if(!parsed.success)hold("INCOMPLETE");
    for(const entry of parsed.data.data){
      if(seen.has(entry.id)||entry.charge!==chargeId||entry.payment_intent!==intentId||entry.created<earliestCreated||entry.created>latestCreated)hold("BINDING_MISMATCH");
      seen.add(entry.id);items.push(entry);
    }
    if(!parsed.data.has_more)return byId(items);
    cursor=parsed.data.data.at(-1)?.id;
    if(!cursor)hold("INCOMPLETE");
  }
  return hold("INCOMPLETE");
}

/** Internal read-only collector. The caller must first authenticate the test merchant,
 * and readBoundSession must validate the independently persisted reservation binding.
 * Every path is additionally allowlisted by the concrete Stripe transport. */
export async function collectStripeFinancialEvidence(target:StripeFinancialTarget,dependencies:{
  get:Get;readBoundSession:()=>Promise<BoundSession|null>;verifyAccount:()=>Promise<void>;clock:()=>Date;
}):Promise<StripeFinancialObservation>{
  const started=dependencies.clock().getTime();
  const checkTime=()=>{
    const elapsed=dependencies.clock().getTime()-started;
    if(!Number.isFinite(elapsed)||elapsed<0||elapsed>120000)hold("STALE");
  };
  const get:Get=async(path,params)=>{checkTime();const value=await dependencies.get(path,params);checkTime();return value;};
  async function capture():Promise<StripeFinancialEvidence>{
    checkTime();const s=await dependencies.readBoundSession();checkTime();
    if(!s||s.id!==target.providerSessionId)hold("BINDING_MISMATCH");
    if(s.status!=="complete"||s.payment_status!=="paid"||!s.payment_intent)hold("NOT_SETTLED");
    const latestCreated=Math.floor(dependencies.clock().getTime()/1000)+30;
    const i=intent.safeParse(await get("/v1/payment_intents/"+s.payment_intent));
    if(!i.success||i.data.id!==s.payment_intent||i.data.amount!==target.amountCents||i.data.amount_received!==target.amountCents||i.data.created<s.created-5||i.data.created>latestCreated)hold("BINDING_MISMATCH");
    const c=charge.safeParse(await get("/v1/charges/"+i.data.latest_charge));
    if(!c.success||c.data.id!==i.data.latest_charge||c.data.payment_intent!==i.data.id||c.data.amount!==target.amountCents
      ||c.data.created<i.data.created-5||c.data.created>latestCreated||c.data.amount_captured!==target.amountCents||c.data.amount_refunded>c.data.amount_captured||c.data.refunded!==(c.data.amount_refunded===c.data.amount_captured))hold("BINDING_MISMATCH");
    const refunds=await list(get,"/v1/refunds",refund,c.data.id,i.data.id,c.data.created,latestCreated);
    const disputes=await list(get,"/v1/disputes",dispute,c.data.id,i.data.id,c.data.created,latestCreated);
    // A current disputed flag without matching dispute history is incomplete; a
    // closed/won dispute can remain in history even if the flag has cleared.
    if(c.data.disputed&&disputes.length===0)hold("INCOMPLETE");
    const e:StripeFinancialEvidence={
      provider:target.provider,providerAccountId:target.providerAccountId,requestId:target.requestId,providerSessionId:target.providerSessionId,
      paymentIntentId:i.data.id,chargeId:c.data.id,amountCents:target.amountCents,currency:target.currency,capturedCents:c.data.amount_captured,
      refundedCents:c.data.amount_refunded,chargeDisputed:c.data.disputed,
      refunds:refunds.map(r=>({id:r.id,amountCents:r.amount,status:r.status,created:r.created})),
      disputes:disputes.map(d=>({id:d.id,amountCents:d.amount,status:d.status,created:d.created})),
    };
    if(!validEvidence(e,target))hold("BINDING_MISMATCH");
    return e;
  }
  try{
    checkTime();await dependencies.verifyAccount();checkTime();
    const first=await capture(),second=await capture();
    checkTime();await dependencies.verifyAccount();checkTime();
    // Two matching full observations reduce moving-page races. This is not an
    // atomic provider snapshot, proof of no future reversals, or balance settlement.
    if(JSON.stringify(first)!==JSON.stringify(second))return {kind:"HELD",reason:"CHANGED"};
    return {kind:"OBSERVED",evidence:second};
  }catch(error){return {kind:"HELD",reason:error instanceof EvidenceHold?error.reason:"UNAVAILABLE"};}
}
