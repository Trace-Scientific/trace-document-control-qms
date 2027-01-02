import { randomUUID } from "node:crypto";
import type { stripeSandboxFixture } from "./stripe-sandbox-provider.fixture";

function id(prefix:string){return prefix+randomUUID().replaceAll("-","");}
/** Synthetic, in-process provider records only. Never an external refund or dispute. */
export function stripeFinancialFixture(provider:ReturnType<typeof stripeSandboxFixture>,sessionId:string){
  const session=provider.sessions.get(sessionId);
  if(!session)throw new Error("Missing fixture session");
  const pi=id("pi_"),ch=id("ch_"),created=Math.floor(provider.clock().getTime()/1000);
  provider.sessions.set(sessionId,{...session,status:"complete",payment_status:"paid",payment_intent:pi,url:null});
  const intent={id:pi,object:"payment_intent",livemode:false,status:"succeeded",created,currency:"usd",amount:session.amount_total,
    amount_received:session.amount_total,latest_charge:ch,application:null,application_fee_amount:null,on_behalf_of:null,transfer_data:null,
    client_secret:"synthetic-private-intent-secret"};
  const charge={id:ch,object:"charge",livemode:false,status:"succeeded",paid:true,captured:true,created,currency:"usd",
    amount:session.amount_total,amount_captured:session.amount_total,amount_refunded:0,refunded:false,disputed:false,payment_intent:pi,
    application:null,application_fee:null,application_fee_amount:null,on_behalf_of:null,source_transfer:null,transfer_data:null,
    payment_method_details:{type:"card",card:{last4:"1234"}},billing_details:{email:"private@example.invalid"}};
  const refund=(amount:number,status="succeeded")=>({id:id("re_"),object:"refund",charge:ch,payment_intent:pi,currency:"usd",amount,status,created,
    source_transfer_reversal:null,transfer_reversal:null,destination_details:{private:"synthetic"}});
  const dispute=(amount:number,status="needs_response")=>({id:id("du_"),object:"dispute",livemode:false,charge:ch,payment_intent:pi,currency:"usd",amount,status,created,
    evidence:{customer_email_address:"private@example.invalid"}});
  const refunds:ReturnType<typeof refund>[]=[],disputes:ReturnType<typeof dispute>[]=[];
  let replace:((url:URL)=>Response|undefined)|undefined;
  provider.setOverride((url,init)=>{
    const replacement=replace?.(url);if(replacement)return replacement;
    if(init.method!=="GET")return undefined;
    if(url.pathname==="/v1/payment_intents/"+pi)return Response.json(intent);
    if(url.pathname==="/v1/charges/"+ch)return Response.json(charge);
    if(url.pathname==="/v1/refunds"||url.pathname==="/v1/disputes"){
      if(url.searchParams.get("charge")!==ch)throw new Error("Unexpected unbound listing");
      const list=url.pathname.endsWith("refunds")?refunds:disputes,limit=Number(url.searchParams.get("limit"));
      const cursor=url.searchParams.get("starting_after"),start=cursor?list.findIndex(r=>r.id===cursor)+1:0;
      return Response.json({object:"list",url:url.pathname,data:list.slice(start,start+limit),has_more:start+limit<list.length});
    }
    return undefined;
  });
  return {intent,charge,refunds,disputes,refund,dispute,replace(fn:typeof replace){replace=fn;}};
}
