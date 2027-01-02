import { createHash } from "node:crypto";
import { z } from "zod";
import { hostedSandboxConnection, isoInstant, paymentAmount, stripeSandboxCheckoutOrigin } from "./hosted-payment-connection";
import { MAX_SANDBOX_WEBHOOK_BYTES, type HostedSandboxWebhookAdapter } from "./hosted-payment-webhook";
import { collectHostedSandboxWebhookStream, type RawHeaders } from "./hosted-payment-webhook-stream";

const id=(prefix:string)=>z.string().regex(new RegExp("^"+prefix+"[A-Za-z0-9]{1,180}$"));
const accountId=z.string().regex(/^acct_[A-Za-z0-9]{1,100}$/),unixSecond=z.number().int().min(1).max(4102444800),sha=z.string().regex(/^[0-9a-f]{64}$/);
const refundType=z.enum(["refund.created","refund.updated","refund.failed"]);
const disputeType=z.enum(["charge.dispute.created","charge.dispute.updated","charge.dispute.closed","charge.dispute.funds_withdrawn","charge.dispute.funds_reinstated"]);
const refundStatus=z.enum(["succeeded","pending","requires_action","failed","canceled"]);
const disputeStatus=z.enum(["warning_needs_response","warning_under_review","warning_closed","needs_response","under_review","won","lost"]);
const common={eventId:id("evt_"),chargeId:id("ch_"),paymentIntentId:id("pi_"),amountCents:paymentAmount,currency:z.literal("USD"),objectCreated:unixSecond,eventCreated:unixSecond};
export const stripeFinancialEvent=z.discriminatedUnion("kind",[
  z.object({...common,kind:z.literal("REFUND"),eventType:refundType,objectId:id("re_"),status:refundStatus}).strict(),
  z.object({...common,kind:z.literal("DISPUTE"),eventType:disputeType,objectId:id("du_"),status:disputeStatus}).strict(),
]).refine(e=>e.objectCreated<=e.eventCreated+30
  &&(e.eventType!=="refund.failed"||e.status==="failed")
  &&(e.eventType!=="charge.dispute.closed"||["won","lost","warning_closed"].includes(e.status)));
export type StripeFinancialEvent=z.infer<typeof stripeFinancialEvent>;
const deliverySchema=z.object({provider:z.literal("stripe"),providerAccountId:accountId,signedAt:isoInstant,event:stripeFinancialEvent}).strict();
export const verifiedStripeFinancialEvent=deliverySchema.extend({receivedAt:isoInstant,rawBodySha256:sha,eventFingerprint:sha}).strict();
export type VerifiedStripeFinancialEvent=z.infer<typeof verifiedStripeFinancialEvent>;
export function financialEventFingerprint(account:string,e:StripeFinancialEvent){
  return createHash("sha256").update(JSON.stringify(["stripe-financial-webhook-v1",account,e.eventId,e.kind,e.eventType,e.objectId,e.paymentIntentId,e.chargeId,e.amountCents,e.currency,e.status,e.objectCreated,e.eventCreated])).digest("hex");
}
export function stripeFinancialWebhookPolicy(value:unknown){
  const p=hostedSandboxConnection.safeParse(value);
  return p.success&&p.data.provider==="stripe"&&accountId.safeParse(p.data.providerAccountId).success&&p.data.currencies.length===1&&p.data.currencies[0]==="USD"
    &&p.data.checkoutOrigins.length===1&&p.data.checkoutOrigins[0]===stripeSandboxCheckoutOrigin&&p.data.maxWebhookAgeSeconds<=300?p.data:null;
}

// Snapshot events only. Never trust event metadata for tenant or request binding.
export function normalizeStripeFinancialEvent(value:unknown,version:string,signedAt:string):StripeFinancialEvent|null{
  const envelope=z.object({id:id("evt_"),object:z.literal("event"),api_version:z.literal(version),livemode:z.literal(false),account:z.null().optional(),context:z.null().optional(),
    created:unixSecond,type:z.union([refundType,disputeType]),data:z.object({object:z.unknown()})}).safeParse(value);
  if(!envelope.success||!isoInstant.safeParse(signedAt).success||envelope.data.created*1000>Date.parse(signedAt)+30000)return null;
  const e=envelope.data;
  const shared={charge:id("ch_"),payment_intent:id("pi_"),amount:paymentAmount,currency:z.literal("usd"),created:unixSecond};
  const r=refundType.safeParse(e.type);
  const object=r.success?z.object({...shared,id:id("re_"),object:z.literal("refund"),livemode:z.literal(false).optional(),status:refundStatus,
    source_transfer_reversal:z.null(),transfer_reversal:z.null()}).safeParse(e.data.object)
    :z.object({...shared,id:id("du_"),object:z.literal("dispute"),livemode:z.literal(false),status:disputeStatus}).safeParse(e.data.object);
  if(!object.success)return null;
  const o=object.data;
  const result=stripeFinancialEvent.safeParse({kind:r.success?"REFUND":"DISPUTE",eventType:e.type,eventId:e.id,objectId:o.id,chargeId:o.charge,paymentIntentId:o.payment_intent,
    amountCents:o.amount,currency:"USD",status:o.status,objectCreated:o.created,eventCreated:e.created});
  return result.success?result.data:null;
}
export type StripeFinancialEventDecision="RECORDED_FOR_REVIEW"|"DUPLICATE"|"EVENT_CONFLICT";
export interface StripeFinancialWebhookStore {recordVerified(value:VerifiedStripeFinancialEvent):Promise<StripeFinancialEventDecision>}
export type StripeFinancialIntakeResult={kind:"RECORDED";decision:StripeFinancialEventDecision}|{kind:"DISABLED"|"INVALID_DELIVERY"|"UNAUTHENTICATED"|"INVALID_EVENT"|"RETRY_REQUIRED"};
type Dependencies={clock:()=>Date;adapter:HostedSandboxWebhookAdapter;store:StripeFinancialWebhookStore};

/** Detached raw-byte verification and receipt boundary; no endpoint, provider
 * mutation, or implicit request binding. A receipt is never a ledger instruction. */
export async function intakeStripeSandboxFinancialWebhook(configuration:unknown,delivery:{rawBody:Uint8Array;signatureHeaders:Readonly<Record<string,string>>},dependencies:Dependencies):Promise<StripeFinancialIntakeResult>{
  const policy=stripeFinancialWebhookPolicy(configuration);
  if(!policy)return {kind:"DISABLED"};
  const headers=delivery.signatureHeaders;
  if(!(delivery.rawBody instanceof Uint8Array)||delivery.rawBody.byteLength===0||delivery.rawBody.byteLength>MAX_SANDBOX_WEBHOOK_BYTES
    ||!headers||typeof headers!=="object"||Array.isArray(headers))return {kind:"INVALID_DELIVERY"};
  const entries=Object.entries(headers);
  if(entries.length!==1||entries[0][0].toLowerCase()!=="stripe-signature"||typeof entries[0][1]!=="string"||entries[0][1].length<1||entries[0][1].length>4096||/[\x00-\x1f\x7f]/.test(entries[0][1]))return {kind:"INVALID_DELIVERY"};
  const rawBody=Uint8Array.from(delivery.rawBody),rawBodySha256=createHash("sha256").update(rawBody).digest("hex");
  try{
    const now=dependencies.clock().toISOString(),value=await dependencies.adapter.verifyAndNormalize({provider:"stripe",providerAccountId:policy.providerAccountId,rawBody,signatureHeaders:Object.freeze({...headers}),now});
    if(value==null||createHash("sha256").update(rawBody).digest("hex")!==rawBodySha256)return {kind:"UNAUTHENTICATED"};
    const parsed=deliverySchema.safeParse(value);
    if(!parsed.success)return {kind:"INVALID_EVENT"};
    const v=parsed.data,age=Date.parse(now)-Date.parse(v.signedAt);
    if(v.providerAccountId!==policy.providerAccountId||age>policy.maxWebhookAgeSeconds*1000||age< -30000||v.event.eventCreated*1000>Date.parse(v.signedAt)+30000)return {kind:"UNAUTHENTICATED"};
    const result=await dependencies.store.recordVerified({...v,event:Object.freeze(v.event),receivedAt:now,rawBodySha256,eventFingerprint:financialEventFingerprint(v.providerAccountId,v.event)});
    return {kind:"RECORDED",decision:result};
  }catch{return {kind:"RETRY_REQUIRED"};}
}
export async function intakeStripeSandboxFinancialWebhookStream(configuration:unknown,delivery:{rawHeaders:RawHeaders;body:AsyncIterable<Uint8Array>},dependencies:Dependencies):Promise<StripeFinancialIntakeResult>{
  if(!stripeFinancialWebhookPolicy(configuration))return {kind:"DISABLED"};
  const collected=await collectHostedSandboxWebhookStream(delivery,["stripe-signature"]);
  if(collected.kind!=="COLLECTED")return collected;
  return intakeStripeSandboxFinancialWebhook(configuration,collected.delivery,dependencies);
}
