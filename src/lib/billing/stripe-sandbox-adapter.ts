import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { hostedSandboxConnection, isoInstant, paymentUuid, paymentAmount, stripeSandboxCheckoutOrigin, stripeSandboxSessionId, stripeSandboxCheckoutAddressAllowed, type HostedSandboxConnection } from "./hosted-payment-connection";
import type { HostedSandboxCheckoutAdapter, HostedSandboxSession } from "./hosted-payment-checkout";
import type { HostedSandboxLookupTarget, HostedSandboxRecoveryAdapter } from "./hosted-payment-recovery";
import { normalizeStripeFinancialEvent } from "./stripe-sandbox-financial-webhook";
import { collectStripeFinancialEvidence, stripeFinancialTarget, type StripeFinancialEvidenceAdapter } from "./stripe-sandbox-financial-evidence";
import { MAX_SANDBOX_WEBHOOK_BYTES, type HostedSandboxWebhookAdapter } from "./hosted-payment-webhook";

/** Detached implementation of Stripe Checkout's documented v1 API. No runtime
 * registration, environment reads, automatic retries, cancel/refund/charge methods. */
export const stripeSandboxApiVersion = "2025-06-30.basil";
export const stripeSandboxSignatureHeaders = Object.freeze(["stripe-signature"] as const);
const apiOrigin = "https://api.stripe.com";
const maxResponseBytes = 2 * 1024 * 1024;
const maxLookupPages = 5;
const lookupPageSize = 50;
const maxCreateAgeSeconds = 90;
const accountId = z.string().regex(/^acct_[A-Za-z0-9]{1,100}$/);
const digestId = z.string().regex(/^[0-9a-f]{64}$/);
const eventId = z.string().regex(/^evt_[A-Za-z0-9]{1,180}$/);
const paymentIntentId = z.string().regex(/^pi_[A-Za-z0-9]{1,180}$/);
const unixSecond = z.number().int().min(1).max(4102444800);
const targetSchema = z.object({provider:z.literal("stripe"),providerAccountId:accountId,requestId:paymentUuid,providerIdempotencyKey:digestId,amountCents:paymentAmount,currency:z.literal("USD")}).strict();
const createSchema = targetSchema.extend({reservedAt:isoInstant}).strict();
type StripeTarget = z.infer<typeof targetSchema>;

const testKey = z.string().regex(/^(?:sk|rk)_test_[A-Za-z0-9_]{16,256}$/);
const signingSecret = z.string().regex(/^whsec_[A-Za-z0-9_]{16,256}$/);
const returnUrl = z.string().max(2048).refine(s=>{
  try {
    const url=new URL(s);
    return s===url.href && url.protocol==="https:" && !url.username && !url.password && !url.search && !url.hash
      && url.hostname!=="checkout.stripe.com" && url.hostname!=="api.stripe.com" && !/[\x00-\x20\x7f\\]/.test(s);
  } catch { return false; }
});
const secretSchema = z.object({apiKey:testKey,webhookSecrets:z.array(signingSecret).min(1).max(2),returnUrl}).strict().refine(s=>new Set(s.webhookSecrets).size===s.webhookSecrets.length);
type StripeSandboxSecrets = z.infer<typeof secretSchema>;
type Fetcher = (url: string, init: RequestInit)=>Promise<Response>;

function policyForStripe(value:unknown):HostedSandboxConnection {
  const policy=hostedSandboxConnection.safeParse(value);
  // USD-only, direct-account, card-only and enough time for Stripe's 30-minute
  // minimum expiry plus ownership verification and bounded network latency.
  if (!policy.success||policy.data.provider!=="stripe"||!accountId.safeParse(policy.data.providerAccountId).success
    ||policy.data.checkoutOrigins.length!==1||policy.data.checkoutOrigins[0]!==stripeSandboxCheckoutOrigin
    ||policy.data.currencies.length!==1||policy.data.currencies[0]!=="USD"||policy.data.maxAmountCents<50||policy.data.maxAmountCents>99999999
    ||policy.data.maxSessionSeconds<2100||policy.data.maxWebhookAgeSeconds>300) throw new Error("Invalid explicit Stripe sandbox policy");
  return policy.data;
}

function isoSecond(timestamp:number) { return new Date(timestamp*1000).toISOString(); }
function seconds(iso:string) { return Math.floor(Date.parse(iso)/1000); }
function bindingDigest(target:StripeTarget) {
  return createHash("sha256").update(JSON.stringify(["trace-qms-stripe-checkout-v1",target.providerAccountId,target.requestId,target.providerIdempotencyKey])).digest("hex");
}
const metadataSchema=z.object({trace_qms_request:paymentUuid,trace_qms_merchant:accountId,trace_qms_binding:digestId}).passthrough();
const sessionCore=z.object({
  id:stripeSandboxSessionId,object:z.literal("checkout.session"),livemode:z.literal(false),mode:z.literal("payment"),
  status:z.enum(["open","complete","expired"]),payment_status:z.enum(["paid","unpaid","no_payment_required"]),
  client_reference_id:paymentUuid,metadata:metadataSchema,amount_total:paymentAmount,currency:z.string().regex(/^[a-z]{3}$/),
  payment_intent:paymentIntentId.nullable(),created:unixSecond,expires_at:unixSecond,
}).passthrough();
const readSessionSchema=sessionCore.extend({
  amount_subtotal:paymentAmount,url:z.string().max(4096).nullable(),
  ui_mode:z.enum(["hosted","hosted_page"]), payment_method_types:z.tuple([z.literal("card")]),
  automatic_tax:z.object({enabled:z.literal(false)}).passthrough(),
  total_details:z.object({amount_discount:z.literal(0),amount_shipping:z.literal(0),amount_tax:z.literal(0)}).passthrough(),
}).passthrough();
type StripeSession=z.infer<typeof readSessionSchema>;

function boundSession(value:unknown,target:StripeTarget,reservedAt:string,expectedExpiry:number):StripeSession|null {
  const parsed=readSessionSchema.safeParse(value);
  if (!parsed.success) return null;
  const s=parsed.data, start=seconds(reservedAt);
  if(s.client_reference_id!==target.requestId||s.metadata.trace_qms_request!==target.requestId||s.metadata.trace_qms_merchant!==target.providerAccountId
    ||s.metadata.trace_qms_binding!==bindingDigest(target)||s.amount_total!==target.amountCents||s.amount_subtotal!==target.amountCents||s.currency!=="usd"
    ||s.created<start-5||s.created>start+maxCreateAgeSeconds+30||s.expires_at!==expectedExpiry
    ||s.payment_status==="no_payment_required"||(s.payment_status==="paid"&&(!s.payment_intent||s.status!=="complete"))) return null;
  return s;
}
function openSession(s:StripeSession,target:StripeTarget,now:string,policy:HostedSandboxConnection):HostedSandboxSession|null {
  // Checkout's PaymentIntent can be null until payment confirmation. The independently
  // returned test Checkout Session ID is the correlation ID for all Checkout events.
  const remaining=s.expires_at*1000-Date.parse(now);
  if(s.status!=="open"||s.payment_status!=="unpaid"||!s.url||!stripeSandboxCheckoutAddressAllowed(s.url,s.id)||remaining<=0||remaining>policy.maxSessionSeconds*1000)return null;
  return {requestId:target.requestId,provider:target.provider,providerAccountId:target.providerAccountId,providerSessionId:s.id,providerPaymentId:s.id,
    amountCents:target.amountCents,currency:target.currency,checkoutUrl:s.url,expiresAt:isoSecond(s.expires_at)};
}

async function readBoundedJson(response:Response) {
  if (!response.ok||response.redirected||!response.body||!/^application\/json\b/i.test(response.headers.get("content-type")??"")) {
    await response.body?.cancel().catch(()=>undefined);
    throw new Error("Stripe sandbox request unsuccessful");
  }
  const length=response.headers.get("content-length");
  if(length!==null && (!/^\d+$/.test(length)||Number(length)>maxResponseBytes)) {
    await response.body.cancel().catch(()=>undefined);
    throw new Error("Stripe sandbox response exceeded limit");
  }
  const reader=response.body.getReader(), chunks:Uint8Array[]=[];
  let size=0;
  try {
    while(true) {
      const {value,done}=await reader.read();
      if(done)break;
      if(!(value instanceof Uint8Array)||size+value.byteLength>maxResponseBytes)throw new Error("Stripe sandbox response exceeded limit");
      size+=value.byteLength;chunks.push(Uint8Array.from(value));
    }
    return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks,size))) as unknown;
  } catch {
    await reader.cancel().catch(()=>undefined);
    throw new Error("Stripe sandbox response unavailable");
  } finally {reader.releaseLock();}
}

function stripeApi(secrets:StripeSandboxSecrets,fetcher:Fetcher) {
  return async (path:string,params?:URLSearchParams,key?:string):Promise<unknown>=>{
    // The only caller paths are fixed documented endpoints or validated test session IDs.
    // A key is accepted only for the single POST create operation.
    if (!/^\/v1\/(?:account|checkout\/sessions(?:\/cs_test_[A-Za-z0-9]{1,180})?|payment_intents\/pi_[A-Za-z0-9]{1,180}|charges\/ch_[A-Za-z0-9]{1,180}|refunds|disputes)$/.test(path)||(key!==undefined&&(path!=="/v1/checkout/sessions"||!digestId.safeParse(key).success||!params)))throw new Error("Invalid sandbox API operation");
    // Construct from the fixed origin, never resolve untrusted paths as URLs.
    // Keep query parameters separate from the path and verify the final origin
    // before attaching the test credential (defense in depth for new callers).
    const url=new URL(apiOrigin);
    url.pathname=path;
    if(key===undefined&&params)url.search=params.toString();
    if(url.origin!==apiOrigin||url.pathname!==path||url.username||url.password||url.hash)throw new Error("Invalid sandbox API destination");
    const headers:Record<string,string>={Authorization:"Bearer "+secrets.apiKey,"Stripe-Version":stripeSandboxApiVersion,Accept:"application/json"};
    if(key!==undefined){headers["Idempotency-Key"]=key;headers["Content-Type"]="application/x-www-form-urlencoded";}
    try {
      const result=await fetcher(url.href,{method:key===undefined?"GET":"POST",headers,body:key!==undefined?params!.toString():undefined,
        redirect:"error",cache:"no-store",credentials:"omit",signal:AbortSignal.timeout(10000)});
      return await readBoundedJson(result);
    } catch {
      // Provider errors, raw payloads, endpoint secrets and checkout URLs cannot reach logs.
      throw new Error("Stripe sandbox request or response unavailable");
    }
  };
}

const listSchema=z.object({object:z.literal("list"),url:z.literal("/v1/checkout/sessions"),has_more:z.boolean(),data:z.array(z.object({
  id:stripeSandboxSessionId,object:z.literal("checkout.session"),livemode:z.literal(false),created:unixSecond,client_reference_id:z.string().nullable(),metadata:z.record(z.string(),z.string()),
}).passthrough()).max(lookupPageSize)}).passthrough();

function authenticateStripeSignature(raw:Uint8Array,header:string,secrets:readonly string[],now:string,maxAgeSeconds:number):string|null {
  if(!isoInstant.safeParse(now).success||header.length>4096||raw.byteLength===0||raw.byteLength>MAX_SANDBOX_WEBHOOK_BYTES||/[\x00-\x1f\x7f]/.test(header))return null;
  const tokens=header.split(",");
  if(tokens.length>32)return null;
  let timestamp:string|undefined;
  const signatures:Buffer[]=[];
  for(const part of tokens){
    const token=part.trim();
    const i=token.indexOf("=");
    if(i<=0)return null;
    const name=token.slice(0,i),value=token.slice(i+1);
    if(name==="t"){
      if(timestamp!==undefined||!/^\d{1,10}$/.test(value)||String(Number(value))!==value||!unixSecond.safeParse(Number(value)).success)return null;
      timestamp=value;
    }else if(name==="v1"){
      if(!/^[0-9a-f]{64}$/i.test(value))return null;
      signatures.push(Buffer.from(value,"hex"));
    }
    // Ignore non-v1 signature versions, not timestamps or malformed v1 signatures.
  }
  if(timestamp===undefined||signatures.length===0||signatures.length>8)return null;
  const age=Date.parse(now)-Number(timestamp)*1000;
  if(age>maxAgeSeconds*1000||age< -30000)return null;
  let matched=false;
  for(const secret of secrets){
    const expected=createHmac("sha256",secret).update(timestamp+".","utf8").update(raw).digest();
    for(const signature of signatures)matched=timingSafeEqual(expected,signature)||matched;
  }
  return matched?isoSecond(Number(timestamp)):null;
}

const eventSchema=z.object({id:eventId,object:z.literal("event"),livemode:z.literal(false),api_version:z.literal(stripeSandboxApiVersion),
  // Single direct-account endpoint only. Connected-account and organization deliveries
  // are explicitly unsupported, even with an otherwise valid signature.
  account:z.null().optional(),context:z.null().optional(),created:unixSecond,type:z.enum(["checkout.session.completed","checkout.session.async_payment_succeeded","checkout.session.async_payment_failed","checkout.session.expired"]),
  data:z.object({object:sessionCore}).passthrough(),
}).passthrough();

/** Explicit reference implementation. Creating the adapter itself performs no network request. */
export function createStripeSandboxAdapter(configuration:unknown,credentials:unknown,dependencies:{clock:()=>Date;fetch?:Fetcher}):{
  checkout:HostedSandboxCheckoutAdapter;recovery:HostedSandboxRecoveryAdapter;webhook:HostedSandboxWebhookAdapter;financialWebhook:HostedSandboxWebhookAdapter;financialEvidence:StripeFinancialEvidenceAdapter;requiredSignatureHeaders:readonly string[];
} {
  const policy=policyForStripe(configuration),parsed=secretSchema.safeParse(credentials);
  if(!parsed.success)throw new Error("Explicit Stripe test credentials and dedicated signing secret required");
  const secrets=parsed.data,api=stripeApi(secrets,dependencies.fetch??fetch),clock=()=>dependencies.clock().toISOString();
  const checkedTarget=(value:unknown)=>{
    const t=targetSchema.safeParse(value);
    if(!t.success||t.data.providerAccountId!==policy.providerAccountId||t.data.amountCents<50||t.data.amountCents>policy.maxAmountCents)throw new Error("Invalid Stripe sandbox checkout binding");
    return t.data;
  };
  const verifyAccount=async()=>{
    const response=z.object({id:accountId,object:z.literal("account")}).passthrough().safeParse(await api("/v1/account"));
    if(!response.success||response.data.id!==policy.providerAccountId)throw new Error("Stripe sandbox account does not match configuration");
  };
  const expiryAt=(reservedAt:string)=>seconds(reservedAt)+policy.maxSessionSeconds-5;
  return {
    requiredSignatureHeaders:stripeSandboxSignatureHeaders,
    checkout:{
      async createHostedCheckout(value){
        const input=createSchema.safeParse(value);
        if(!input.success)throw new Error("Stripe sandbox checkout requires durable reservation timestamp");
        const {reservedAt,...targetValue}=input.data,target=checkedTarget(targetValue);
        const assertFresh=()=>{
          const age=Date.parse(clock())-Date.parse(reservedAt);
          if(age< -5000||age>maxCreateAgeSeconds*1000)throw new Error("Stale Stripe sandbox reservation");
        };
        assertFresh();await verifyAccount();assertFresh();
        const expectedExpiry=expiryAt(reservedAt);
        // Identical immutable inputs produce identical form data and the original key.
        // No customer details, tax collection, saved methods, subscriptions or autopay.
        const params=new URLSearchParams({
          mode:"payment",ui_mode:"hosted","payment_method_types[0]":"card","line_items[0][price_data][currency]":"usd",
          "line_items[0][price_data][unit_amount]":String(target.amountCents),"line_items[0][price_data][product_data][name]":"Trace Scientific sandbox invoice payment",
          "line_items[0][quantity]":"1",client_reference_id:target.requestId,
          "metadata[trace_qms_request]":target.requestId,"metadata[trace_qms_merchant]":target.providerAccountId,"metadata[trace_qms_binding]":bindingDigest(target),
          "adaptive_pricing[enabled]":"false","automatic_tax[enabled]":"false",allow_promotion_codes:"false",
          expires_at:String(expectedExpiry),success_url:secrets.returnUrl,cancel_url:secrets.returnUrl,
        });
        const s=boundSession(await api("/v1/checkout/sessions",params,target.providerIdempotencyKey),target,reservedAt,expectedExpiry);
        const session=s&&openSession(s,target,clock(),policy);
        if(!session)throw new Error("Stripe sandbox returned an unusable or mismatched checkout");
        return session;
      },
    },
    recovery:{
      async lookupExisting(value:HostedSandboxLookupTarget,reservedAt?:string){
        const target=checkedTarget(value);
        const unknown=()=>({...target,status:"UNKNOWN"});
        if(!reservedAt||!isoInstant.safeParse(reservedAt).success)return unknown();
        const start=seconds(reservedAt),last=seconds(clock());
        if(last<start-5)return unknown();
        await verifyAccount();
        const desired=bindingDigest(target),seen=new Set<string>();
        let found:string|undefined,cursor:string|undefined,complete=false;
        // Bounded, read-only listing over the reservation's possible creation window.
        // An incomplete scan or absence is UNKNOWN, never terminal non-payment proof.
        for(let page=0;page<maxLookupPages;page++){
          const params=new URLSearchParams({limit:String(lookupPageSize),"created[gte]":String(start-5),"created[lte]":String(Math.min(last+5,start+maxCreateAgeSeconds+30))});
          if(cursor)params.set("starting_after",cursor);
          const list=listSchema.safeParse(await api("/v1/checkout/sessions",params));
          if(!list.success)return unknown();
          for(const candidate of list.data.data){
            if(seen.has(candidate.id)||candidate.created<start-5||candidate.created>Math.min(last+5,start+maxCreateAgeSeconds+30))return unknown();
            seen.add(candidate.id);
            const linked=candidate.client_reference_id===target.requestId||candidate.metadata.trace_qms_request===target.requestId||candidate.metadata.trace_qms_binding===desired;
            if(!linked)continue;
            if(found||candidate.client_reference_id!==target.requestId||candidate.metadata.trace_qms_request!==target.requestId
              ||candidate.metadata.trace_qms_merchant!==target.providerAccountId||candidate.metadata.trace_qms_binding!==desired)return unknown();
            found=candidate.id;
          }
          if(!list.data.has_more){complete=true;break;}
          cursor=list.data.data.at(-1)?.id;
          if(!cursor)return unknown();
        }
        if(!complete||!found)return unknown();
        // Do not authorize from stale list contents. Retrieve the exact candidate again.
        const s=boundSession(await api("/v1/checkout/sessions/"+found),target,reservedAt,expiryAt(reservedAt));
        if(!s||s.id!==found)return unknown();
        const session=openSession(s,target,clock(),policy);
        if(session)return {...target,status:"OPEN",session};
        if(s.status==="complete"&&s.payment_status==="paid")return {...target,status:"SETTLED",providerPaymentId:s.id};
        if(s.status==="complete"&&s.payment_status==="unpaid")return {...target,status:"PENDING",providerPaymentId:s.id};
        if(s.status==="expired"&&s.payment_status==="unpaid")return {...target,status:"EXPIRED",providerPaymentId:s.id,...(s.payment_intent===null&&s.expires_at<=seconds(clock())?{terminalUnpaid:true}:{})};
        return unknown();
      },
    },
    financialEvidence:{
      async observe(value){
        const parsedTarget=stripeFinancialTarget.safeParse(value);
        if(!parsedTarget.success)return {kind:"HELD",reason:"INVALID"};
        const target=parsedTarget.data,{providerSessionId,reservedAt,...binding}=target;
        try{checkedTarget(binding);}catch{return {kind:"HELD",reason:"BINDING_MISMATCH"};}
        return collectStripeFinancialEvidence(target,{
          get:(path,params)=>api(path,params),verifyAccount,clock:dependencies.clock,
          readBoundSession:async()=>boundSession(await api("/v1/checkout/sessions/"+providerSessionId),binding,reservedAt,expiryAt(reservedAt)),
        });
      },
    },
    financialWebhook:{
      async verifyAndNormalize(input){
        if(input.provider!=="stripe"||input.providerAccountId!==policy.providerAccountId||!(input.rawBody instanceof Uint8Array))return null;
        const entries=Object.entries(input.signatureHeaders).filter(([k])=>k.toLowerCase()==="stripe-signature");
        if(entries.length!==1||typeof entries[0][1]!=="string")return null;
        const signedAt=authenticateStripeSignature(input.rawBody,entries[0][1],secrets.webhookSecrets,input.now,policy.maxWebhookAgeSeconds);
        if(!signedAt)return null;
        let value:unknown;
        try{value=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(input.rawBody));}catch{return {};}
        const event=normalizeStripeFinancialEvent(value,stripeSandboxApiVersion,signedAt);
        return event?{provider:"stripe",providerAccountId:policy.providerAccountId,signedAt,event}:{};
      },
    },
    webhook:{
      async verifyAndNormalize(input){
        if(input.provider!==policy.provider||input.providerAccountId!==policy.providerAccountId||!(input.rawBody instanceof Uint8Array))return null;
        const entries=Object.entries(input.signatureHeaders).filter(([k])=>k.toLowerCase()==="stripe-signature");
        if(entries.length!==1||typeof entries[0][1]!=="string")return null;
        const signedAt=authenticateStripeSignature(input.rawBody,entries[0][1],secrets.webhookSecrets,input.now,policy.maxWebhookAgeSeconds);
        if(!signedAt)return null;
        let value:unknown;
        try{value=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(input.rawBody));}catch{return {};}
        const parsedEvent=eventSchema.safeParse(value);
        if(!parsedEvent.success)return {};
        const e=parsedEvent.data,s=e.data.object;
        if(s.metadata.trace_qms_merchant!==policy.providerAccountId||s.metadata.trace_qms_request!==s.client_reference_id
          ||e.created*1000>Date.parse(signedAt)+30000||s.created>e.created+30||s.payment_status==="no_payment_required")return {};
        let status:"PENDING"|"SETTLED"|"FAILED";
        if(e.type==="checkout.session.completed"&&s.status==="complete"){
          if(s.payment_status==="paid"&&!s.payment_intent)return {};
          status=s.payment_status==="paid"?"SETTLED":"PENDING";
        }else if(e.type==="checkout.session.async_payment_succeeded"&&s.status==="complete"&&s.payment_status==="paid"&&s.payment_intent)status="SETTLED";
        else if(e.type==="checkout.session.async_payment_failed"&&s.status==="complete"&&s.payment_status==="unpaid")status="FAILED";
        else if(e.type==="checkout.session.expired"&&s.status==="expired"&&s.payment_status==="unpaid")status="FAILED";
        else return {};
        return {provider:policy.provider,providerAccountId:policy.providerAccountId,signedAt,event:{
          providerAccountId:policy.providerAccountId,providerPaymentId:s.id,providerEventId:e.id,requestId:s.client_reference_id,
          amountCents:s.amount_total,currency:s.currency.toUpperCase(),status,
        }};
      },
    },
  };
}
