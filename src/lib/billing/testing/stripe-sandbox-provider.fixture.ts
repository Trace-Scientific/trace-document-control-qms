import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { createStripeSandboxAdapter, stripeSandboxApiVersion } from "../stripe-sandbox-adapter";

// In-process REST contract fixture; no provider network, real credentials or card data.
const id=(prefix:string)=>prefix+randomUUID().replaceAll("-","");
export type StripeFixtureSession={
  id:string;object:"checkout.session";livemode:boolean;mode:string;status:"open"|"complete"|"expired";
  payment_status:"paid"|"unpaid"|"no_payment_required";client_reference_id:string;metadata:Record<string,string>;
  amount_total:number;amount_subtotal:number;currency:string;payment_intent:string|null;created:number;expires_at:number;url:string|null;
  ui_mode:string;payment_method_types:string[];automatic_tax:{enabled:boolean};total_details:{amount_discount:number;amount_shipping:number;amount_tax:number};
};
export function stripeSandboxFixture(clock=()=>new Date(), merchant=id("acct_")){
  const configuration={mode:"SANDBOX" as const,provider:"stripe",providerAccountId:merchant,checkoutOrigins:["https://checkout.stripe.com"],currencies:["USD"],maxAmountCents:50000,maxSessionSeconds:2100,maxWebhookAgeSeconds:300};
  const credentials={apiKey:"sk_test_"+randomBytes(20).toString("hex"),webhookSecrets:["whsec_"+randomBytes(20).toString("hex")],returnUrl:"https://qms.example.invalid/billing"};
  const sessions=new Map<string,StripeFixtureSession>(),keys=new Map<string,{form:string;sessionId:string}>();
  const calls:{url:URL;method:string;headers:Headers;form:URLSearchParams;redirect:RequestRedirect|undefined}[]=[];
  let loseNext=false,account=merchant;
  let override:((url:URL,init:RequestInit)=>Response|undefined)|undefined;
  const fetcher=async (value:string,init:RequestInit):Promise<Response>=>{
    const url=new URL(value),headers=new Headers(init.headers),form=new URLSearchParams(typeof init.body==="string"?init.body:"");
    calls.push({url,method:init.method??"GET",headers,form,redirect:init.redirect});
    if(url.origin!=="https://api.stripe.com")throw new Error("Unexpected test host");
    const replaced=override?.(url,init);if(replaced)return replaced;
    if(url.pathname==="/v1/account"&&init.method==="GET")return Response.json({id:account,object:"account"});
    if(url.pathname==="/v1/checkout/sessions"&&init.method==="POST"){
      const key=headers.get("idempotency-key")??"";
      if(keys.has(key)){
        const prior=keys.get(key)!;
        return prior.form===form.toString()?Response.json(sessions.get(prior.sessionId)):Response.json({error:{message:"different parameters"}},{status:400});
      }
      const sessionId=id("cs_test_"),amount=Number(form.get("line_items[0][price_data][unit_amount]"));
      const session:StripeFixtureSession={id:sessionId,object:"checkout.session",livemode:false,mode:"payment",status:"open",payment_status:"unpaid",
        client_reference_id:form.get("client_reference_id")!,metadata:{trace_qms_request:form.get("metadata[trace_qms_request]")!,trace_qms_merchant:form.get("metadata[trace_qms_merchant]")!,trace_qms_binding:form.get("metadata[trace_qms_binding]")!},
        amount_total:amount,amount_subtotal:amount,currency:"usd",payment_intent:null,created:Math.floor(clock().getTime()/1000),expires_at:Number(form.get("expires_at")),
        url:`https://checkout.stripe.com/c/pay/${sessionId}#fidSynthetic%2Ftoken`,ui_mode:"hosted",payment_method_types:["card"],automatic_tax:{enabled:false},total_details:{amount_discount:0,amount_shipping:0,amount_tax:0}};
      sessions.set(sessionId,session);keys.set(key,{form:form.toString(),sessionId});
      if(loseNext){loseNext=false;throw new Error("Synthetic lost HTTP response");}
      return Response.json(session);
    }
    if(url.pathname==="/v1/checkout/sessions"&&init.method==="GET"){
      const start=Number(url.searchParams.get("created[gte]")),end=Number(url.searchParams.get("created[lte]")),limit=Number(url.searchParams.get("limit"));
      const all=[...sessions.values()].reverse().filter(s=>s.created>=start&&s.created<=end);
      const index=url.searchParams.has("starting_after")?all.findIndex(s=>s.id===url.searchParams.get("starting_after"))+1:0;
      return Response.json({object:"list",url:"/v1/checkout/sessions",has_more:index+limit<all.length,data:all.slice(index,index+limit)});
    }
    if(url.pathname.startsWith("/v1/checkout/sessions/")&&init.method==="GET"){
      const row=sessions.get(url.pathname.split("/").at(-1)!);
      return row?Response.json(row):Response.json({error:{message:"missing"}},{status:404});
    }
    throw new Error("Unexpected synthetic Stripe API call");
  };
  const adapter=()=>createStripeSandboxAdapter(configuration,credentials,{clock,fetch:fetcher});
  function event(session:StripeFixtureSession,type="checkout.session.completed",patch:Record<string,unknown>={}){
    return {id:id("evt_"),object:"event",livemode:false,api_version:stripeSandboxApiVersion,created:Math.floor(clock().getTime()/1000),type,data:{object:session},...patch};
  }
  function sign(event:unknown, timestamp=Math.floor(clock().getTime()/1000),secret=credentials.webhookSecrets[0]){
    const rawBody=Buffer.from(JSON.stringify(event)),signature=createHmac("sha256",secret).update(String(timestamp)+".").update(rawBody).digest("hex");
    return {rawBody,signatureHeaders:{"stripe-signature":`t=${timestamp},v1=${signature}`}};
  }
  return {configuration,credentials,adapter,fetcher,clock,sessions,keys,calls,sign,event,loseNextCreate(){loseNext=true;},wrongAccount(){account=id("acct_");},setOverride(fn:typeof override){override=fn;}};
}
