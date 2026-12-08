"use client";
import {useEffect,useState} from "react";
type Subscription={planName:string;status:string;startsAt:string;endsAt:string|null;cadence:string|null;currency:string|null;baseAmountCents:number|null;includedFullUsers:number|null;includedLimitedUsers:number|null;storageAllowanceGb:number|null;nextScheduledBillingDate:string|null;renewalDate:string|null;renewalDateSource:string|null;contractedModules:{key:string;name:string}[]};
type SubscriptionView={subscription:Subscription|null;usage:{activeUsers:number;activeSites:number;siteCapacity:number|null};effectiveModules:{key:string;name:string;entitled:boolean}[];availability:string};
type PaymentView={onlinePaymentsAvailable:boolean;autopayAvailable:boolean;autopayEnabled:boolean};
function useBillingData<T>(path:string){
 const [data,setData]=useState<T|null>(null);const [error,setError]=useState("");
 useEffect(()=>{const controller=new AbortController();fetch(path,{cache:"no-store",signal:controller.signal}).then(async r=>{if(!r.ok)throw new Error(r.status===403?"Permission required":r.status===401?"Sign in required":"Information unavailable");return (await r.json()).data as T;}).then(v=>{if(!controller.signal.aborted)setData(v);}).catch(e=>{if(!controller.signal.aborted)setError(e.message);});return()=>controller.abort();},[path]);
 return {data,error};
}
function date(v:string|null){return v?.slice(0,10)??"Not recorded";}
export function ClientSubscriptionPanel(){
 const {data,error}=useBillingData<SubscriptionView>("/api/billing/subscription");
 const s=data?.subscription;
 return <section><h2>Subscription and capacity</h2>{error?<p role="alert">{error}</p>:!data?<p role="status">Loading subscription…</p>:<>
 {s?<><dl><dt>Package</dt><dd>{s.planName}</dd><dt>Status</dt><dd>{s.status}</dd><dt>Billing cadence</dt><dd>{s.cadence??"Not recorded"}</dd><dt>Contract base price</dt><dd>{s.baseAmountCents!==null&&s.currency?new Intl.NumberFormat(undefined,{style:"currency",currency:s.currency}).format(s.baseAmountCents/100):"Not recorded"}</dd><dt>Contract start</dt><dd>{date(s.startsAt)}</dd><dt>Contract end</dt><dd>{date(s.endsAt)}</dd><dt>Next scheduled billing</dt><dd>{date(s.nextScheduledBillingDate)}</dd><dt>Renewal date</dt><dd>{date(s.renewalDate)}{s.renewalDateSource==="CUSTOMER_ACCOUNT"?" (recorded account date)":s.renewalDateSource==="SUCCESSOR_CONTRACT"?" (successor contract)":""}</dd><dt>Included full users</dt><dd>{s.includedFullUsers??"Not recorded"}</dd><dt>Included limited users</dt><dd>{s.includedLimitedUsers??"Not recorded"}</dd><dt>Storage allowance (GB)</dt><dd>{s.storageAllowanceGb??"Not recorded"}</dd></dl><h3>Contracted modules</h3><ul>{s.contractedModules.map(m=><li key={m.key}>{m.name}</li>)}</ul></>:<p>{data.availability==="AMBIGUOUS"?"Contract information requires review.":"No current contract recorded."}</p>}
 <h3>Current usage</h3><dl><dt>Active organization users (not billable seat count)</dt><dd>{data.usage.activeUsers}</dd><dt>Active laboratory sites</dt><dd>{data.usage.activeSites}</dd><dt>Contracted site capacity</dt><dd>{data.usage.siteCapacity??"Not recorded"}</dd>{data.usage.siteCapacity!==null&&<><dt>Remaining site allowance</dt><dd>{Math.max(0,data.usage.siteCapacity-data.usage.activeSites)}</dd><dt>Sites above allowance</dt><dd>{Math.max(0,data.usage.activeSites-data.usage.siteCapacity)}</dd></>}</dl><h3>Effective module access</h3><ul>{data.effectiveModules.map(m=><li key={m.key}>{m.name}: {m.entitled?"Enabled":"Disabled"}</li>)}</ul></>}</section>;
}
export function ClientPaymentPanel(){
 const {data,error}=useBillingData<PaymentView>("/api/billing/payment");
 return <section><h2>Payment settings</h2>{error?<p role="alert">{error}</p>:!data?<p role="status">Loading payment settings…</p>:<dl><dt>Online payments</dt><dd>{data.onlinePaymentsAvailable?"Available":"Not activated"}</dd><dt>Automatic payments</dt><dd>{data.autopayEnabled?"Enabled":data.autopayAvailable?"Not enrolled":"Not activated"}</dd></dl>}</section>;
}
export function ClientStatementPanel(){
 const [start,setStart]=useState("");const [end,setEnd]=useState("");const [page,setPage]=useState(1);
 const valid=Boolean(start&&end&&start<=end&&((Date.parse(end)-Date.parse(start))/86400000)<=365&&end<=new Date().toISOString().slice(0,10));
 const url="/api/billing/download?"+new URLSearchParams({kind:"statement",start,end,page:String(page)}).toString();
 return <section><h2>Account statements</h2><label>Start date <input type="date" value={start} onChange={e=>{setStart(e.target.value);setPage(1);}}/></label><label>End date <input type="date" value={end} onChange={e=>{setEnd(e.target.value);setPage(1);}}/></label><label>Statement page <input type="number" min={1} max={100} value={page} onChange={e=>setPage(Number(e.target.value))}/></label><p>Statements contain up to 100 transactions per page. Select a period of up to 366 days.</p>{valid&&Number.isInteger(page)&&page>=1&&page<=100?<p><a href={url}>Download CSV</a> · <a href={url+"&format=print"}>Printable statement</a> · <a href={url+"&format=pdf"}>Download PDF</a></p>:<p>Select a valid date range and page.</p>}</section>;
}
