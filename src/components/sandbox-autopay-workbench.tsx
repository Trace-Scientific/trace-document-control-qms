"use client";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import type {SandboxAutopayFailureHistory,SandboxAutopayPage} from "@/lib/billing/stripe-sandbox-autopay-postgres";
import type {AutopayCommand,AutopayQueueFilter} from "@/lib/billing/stripe-sandbox-autopay-input";

const endpoint="/api/billing/sandbox-autopay";
const attestation="SYNTHETIC_AUTOPAY_ONLY_NO_CHARGE" as const;
const labels:Record<string,string>={AVAILABLE:"Available for rehearsal",SCHEDULED:"Scheduled — not due",DUE:"Due for independent rehearsal",CONSENT_OR_MANDATE_HELD:"Consent or mandate required",INVOICE_OR_CHECKOUT_HELD:"Invoice changed, ineligible or checkout exists",SIMULATED_SUCCESS:"Simulated success — no payment",FAILED_MANUAL_FALLBACK:"Simulated failure — manual fallback",CANCELLED:"Cancelled"};
const utc=(s:string|null)=>s?s.replace("T"," ").replace(/\.\d{3}Z$/," UTC"):"—";
const money=(cents:number|null)=>cents===null?"—":new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(cents/100);

function FollowupHistory({scheduleId,revision,initial,busy}:{scheduleId:string;revision:string;initial:SandboxAutopayFailureHistory;busy:boolean}){
  const [trail,setTrail]=useState<string[]>([]);
  const before=trail.at(-1);
  const [loaded,setLoaded]=useState<{before:string;data?:SandboxAutopayFailureHistory;error?:string}|null>(null);
  useEffect(()=>{
    if(!before)return;
    const controller=new AbortController();
    fetch(endpoint+"?"+new URLSearchParams({view:"failureHistory",scheduleId,before}),{cache:"no-store",signal:controller.signal})
      .then(async response=>{
        if(!response.ok)throw Error("Follow-up history unavailable. Refresh the rehearsal queue.");
        return (await response.json()).data as SandboxAutopayFailureHistory;
      }).then(data=>{if(!controller.signal.aborted)setLoaded({before,data});})
      .catch(()=>{if(!controller.signal.aborted)setLoaded({before,error:"Follow-up history unavailable. Refresh the rehearsal queue."});});
    return ()=>controller.abort();
  },[scheduleId,before]);
  const page=before?(loaded?.before===before?loaded.data:null):initial;
  return <details><summary>Prior follow-up records</summary>
    {!page&&(loaded?.before===before&&loaded?.error?<p role="alert">{loaded.error}</p>:<p role="status">Loading follow-up history…</p>)}
    {page&&<ul>{page.history.map(h=><li key={h.version+":"+h.revisionSha256}>{h.version==="v2"&&h.revisionSha256===revision?"Current at queue observation":"Historical"}{h.version==="v1"?" (legacy)":""} — {h.invoiceState==="UNCHANGED_BALANCE"?"Unchanged balance":"Invoice changed or held"}, {utc(h.createdAt)} by {h.actorUserId}</li>)}</ul>}
    <nav aria-label="Failed-rehearsal follow-up pages" className="sandbox-workbench-pager">
      <button type="button" disabled={busy||!before} onClick={()=>{setLoaded(null);setTrail(t=>t.slice(0,-1));}}>Newer reviews</button>
      <span>Page {trail.length+1}</span>
      <button type="button" disabled={busy||!page?.nextBefore} onClick={()=>{const cursor=page?.nextBefore;if(cursor){setLoaded(null);setTrail(t=>[...t,cursor]);}}}>Older reviews</button>
    </nav>
  </details>;
}

export function SandboxAutopayPanel({data,busy,onAction,onConsent,onPage,onHistory}:{data:SandboxAutopayPage;busy:boolean;onAction:(command:AutopayCommand)=>void;onConsent:(decision:"ACCEPTED"|"REVOKED",prior:string|null)=>void;onPage:(offset:number)=>void;onHistory:(offset:number)=>void}){
  const [attested,setAttested]=useState(false);
  const c=data.consent;
  return <>
    <section>
      <h2>Autopay rehearsal</h2>
      <p>Development simulation only. No bank or card details are stored, no actual payment mandate is created, and no scheduled charge is sent to Stripe.</p>
      <dl className="sandbox-workbench-metrics">
        <div><dt>Synthetic consent</dt><dd>{c?.action==="ACCEPTED"?"Accepted":c?.action==="REVOKED"?"Revoked":"Not recorded"}</dd></div>
        <div><dt>Independent mandate</dt><dd>{data.mandateActive?"Rehearsal approved":"Not active"}</dd></div>
      </dl>
      <fieldset disabled={busy}>
        <label><input type="checkbox" checked={attested} onChange={e=>setAttested(e.target.checked)}/> I attest that all actions on this screen are synthetic only and authorize no actual charge.</label>
        {data.permissions.consent&&<button type="button" disabled={!attested} onClick={()=>onConsent(c?.action==="ACCEPTED"?"REVOKED":"ACCEPTED",c?.id??null)}>{c?.action==="ACCEPTED"?"Revoke synthetic consent":"Record synthetic consent"}</button>}
        {data.canApproveMandate&&c&&<button type="button" disabled={!attested} onClick={()=>onAction({action:"mandate",consentId:c.id,attestation})}>Independently approve synthetic mandate</button>}
      </fieldset>
    </section>
    <section>
      <h3>Invoice rehearsal queue</h3>
      <dl className="sandbox-workbench-metrics" aria-label="Current page counts">
        <div><dt>Due rehearsals</dt><dd>{data.rows.filter(r=>r.status==="DUE").length}</dd></div>
        <div><dt>Failed follow-ups awaiting review</dt><dd>{data.rows.filter(r=>r.failure&&!r.failure.prior).length}</dd></div>
        <div><dt>Unrecorded notice previews</dt><dd>{data.rows.filter(r=>r.notice?.kind&&!r.notice.recorded).length}</dd></div>
      </dl>
      <p>One rehearsal per invoice. The date and amount are derived from the current invoice; a recorded success never changes the commercial balance. A failed rehearsal offers manual payment instructions only.</p>
      {data.rows.length===0?<p>No issued invoices on this page.</p>:<div className="sandbox-workbench-table"><table>
        <thead><tr><th scope="col">Invoice</th><th scope="col">Amount</th><th scope="col">Due (UTC)</th><th scope="col">Rehearsal</th><th scope="col">Action</th></tr></thead>
        <tbody>{data.rows.map(r=><tr key={r.invoiceId}>
          <td><Link href={"/billing?invoice="+r.invoiceId}>{r.invoiceNumber}</Link></td><td>{money(r.amountCents)}</td><td>{utc(r.dueAt)}</td>
          <td>{labels[r.status]??r.status}{r.schedule?.outcomeAt&&<small>Recorded {utc(r.schedule.outcomeAt)} by {r.schedule.outcomeActorId}</small>}</td>
          <td>
            {r.canSchedule&&c&&r.revision&&<button type="button" disabled={busy||!attested} onClick={()=>onAction({action:"schedule",invoiceId:r.invoiceId,consentId:c.id,revision:r.revision!,attestation})}>Schedule rehearsal</button>}
            {r.canRehearse&&r.schedule&&<><button type="button" disabled={busy||!attested} onClick={()=>onAction({action:"outcome",scheduleId:r.schedule!.id,outcome:"SIMULATED_SUCCESS",attestation})}>Record simulated success</button><button type="button" disabled={busy||!attested} onClick={()=>onAction({action:"outcome",scheduleId:r.schedule!.id,outcome:"FAILED_MANUAL_FALLBACK",attestation})}>Record simulated failure</button></>}
            {r.canCancel&&r.schedule&&<button type="button" disabled={busy||!attested} onClick={()=>onAction({action:"outcome",scheduleId:r.schedule!.id,outcome:"CANCELLED",attestation})}>Cancel rehearsal</button>}
            {r.status==="FAILED_MANUAL_FALLBACK"&&<Link href={"/billing?invoice="+r.invoiceId}>Review invoice and manual payment instructions</Link>}
          </td>
        </tr>)}</tbody>
      </table></div>}
      <nav aria-label="Invoice rehearsal pages" className="sandbox-workbench-pager"><button type="button" disabled={busy||!data.offset} onClick={()=>onPage(Math.max(0,data.offset-10))}>Previous</button><span>Page {Math.floor(data.offset/10)+1}</span><button type="button" disabled={busy||!data.hasMore||data.offset>=10000} onClick={()=>onPage(data.offset+10)}>Next</button></nav>
    </section>
    <section>
      <h3>Payment notification previews and failed-rehearsal follow-up</h3>
      <p>All previews are internal and unsent. No customer contact address, actual payment receipt, mail delivery or automatic retry is generated.</p>
      {data.rows.filter(r=>r.schedule).length===0?<p>No scheduled rehearsals on this page.</p>:data.rows.filter(r=>r.schedule).map(r=><div key={r.invoiceId} className="sandbox-workbench-table">
        <h4>Invoice {r.invoiceNumber}</h4>
        {r.notice?.text?<><p style={{whiteSpace:"pre-wrap"}}>{r.notice.text}</p>
          {r.notice.recorded?<p>Current preview recorded — not sent.</p>:r.notice.canRecord&&r.notice.kind&&r.notice.revision?<button type="button" disabled={busy||!attested} onClick={()=>onAction({action:"notice",scheduleId:r.schedule!.id,kind:r.notice!.kind!,revision:r.notice!.revision!,attestation})}>Record unsent preview</button>:null}</>:<p>No current eligible notice.</p>}
        {r.notice?.history.length?<ul>{r.notice.history.map(n=><li key={n.kind}>{n.kind} preview recorded {utc(n.createdAt)} by {n.actorUserId} — not sent.</li>)}</ul>:null}
        {r.failure&&<div>
          <p>Failed rehearsal: {r.failure.invoiceState==="UNCHANGED_BALANCE"?"original invoice balance remains unchanged.":"invoice changed or checkout is held; review current financial history."}</p>
          {r.failure.prior?<p>Manual review acknowledged {utc(r.failure.prior.createdAt)} by {r.failure.prior.actorUserId}. Acknowledgement of the current revision only — not proof of payment.</p>:r.failure.canReview?<button type="button" disabled={busy||!attested} onClick={()=>onAction({action:"reviewFailure",scheduleId:r.schedule!.id,revision:r.failure!.revision,attestation})}>Acknowledge manual follow-up review</button>:<p>Independent authorized reviewer required.</p>}
          {!r.failure.prior&&r.failure.history.length>0&&<p role="status">Earlier reviews do not acknowledge the current evidence revision. A new independent acknowledgement is required.</p>}
          {r.failure.history.length>0&&r.schedule&&<FollowupHistory scheduleId={r.schedule.id} revision={r.failure.revision} initial={{history:r.failure.history,nextBefore:r.failure.nextBefore}} busy={busy}/>}
        </div>}
      </div>)}
    </section>
    <section>
      <h3>Consent and mandate history</h3>
      {data.consentHistory.length===0?<p>No recorded synthetic consent.</p>:<div className="sandbox-workbench-table"><table>
        <thead><tr><th scope="col">Consent</th><th scope="col">Recorded (UTC)</th><th scope="col">Actor</th><th scope="col">Independent mandate</th></tr></thead>
        <tbody>{data.consentHistory.map(row=><tr key={row.id}><td>{row.action==="ACCEPTED"?"Accepted":"Revoked"}</td><td>{utc(row.createdAt)}</td><td>{row.actorUserId}</td><td>{row.mandateActorId?utc(row.mandateAt)+" by "+row.mandateActorId:"—"}</td></tr>)}</tbody>
      </table></div>}
      <nav aria-label="Consent history pages" className="sandbox-workbench-pager"><button type="button" disabled={busy||!data.historyOffset} onClick={()=>onHistory(Math.max(0,data.historyOffset-10))}>Previous</button><span>Page {Math.floor(data.historyOffset/10)+1}</span><button type="button" disabled={busy||!data.historyHasMore||data.historyOffset>=10000} onClick={()=>onHistory(data.historyOffset+10)}>Next</button></nav>
    </section>
  </>;
}
export function SandboxAutopayWorkbench({invoiceId,onBusyChange}:{invoiceId?:string;onBusyChange?:(busy:boolean)=>void}={}){
  const [offset,setOffset]=useState(0),[historyOffset,setHistoryOffset]=useState(0),[refresh,setRefresh]=useState(0),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState("");
  const [result,setResult]=useState<{key:string;data?:SandboxAutopayPage;error?:string}>({key:""});
  const inFlight=useRef(false),consentRetry=useRef<{fingerprint:string;id:string}|null>(null);
  const [filter,setFilter]=useState<AutopayQueueFilter>("all");
  const key=offset+":"+historyOffset+":"+refresh+":"+filter+":"+(invoiceId??"");
  useEffect(()=>{
    const controller=new AbortController();
    fetch(endpoint+"?"+new URLSearchParams({offset:String(offset),historyOffset:String(historyOffset),filter,...(invoiceId?{invoiceId}:{})}),{cache:"no-store",signal:controller.signal})
      .then(async res=>{if(!res.ok)throw new Error(res.status===403?"Sandbox autopay access denied":"Unable to load autopay rehearsal");return (await res.json()).data as SandboxAutopayPage})
      .then(data=>{if(!controller.signal.aborted)setResult({key,data})})
      .catch(e=>{if(!controller.signal.aborted)setResult({key,error:e.message})});
    return ()=>controller.abort();
  },[key,offset,historyOffset,filter,invoiceId]);
  async function action(command:AutopayCommand){
    if(inFlight.current)return;
    inFlight.current=true;setBusy(true);onBusyChange?.(true);setNotice("");setError("");
    try{
      const res=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(command),cache:"no-store"});
      if(!res.ok)setError(res.status===409?"Rehearsal state changed or conflicts; review refreshed records.":res.status===403?"Sandbox autopay access denied.":"Action could not be confirmed.");
      else{if(command.action==="consent")consentRetry.current=null;setNotice("Synthetic rehearsal action recorded. No actual payment was made.");}
    }catch{setError("Action could not be confirmed. Refresh history before retrying.");}
    finally{inFlight.current=false;setBusy(false);onBusyChange?.(false);setRefresh(n=>n+1);}
  }
  function consent(decision:"ACCEPTED"|"REVOKED",previousId:string|null){
    const fingerprint=JSON.stringify([decision,previousId]);
    if(consentRetry.current?.fingerprint!==fingerprint)consentRetry.current={fingerprint,id:crypto.randomUUID()};
    void action({action:"consent",id:consentRetry.current.id,previousId,decision,attestation});
  }
  return <div>
    <div className="sandbox-workbench-heading"><label>Invoice queue <select disabled={busy} value={filter} onChange={e=>{setFilter(e.target.value as AutopayQueueFilter);setOffset(0);}}><option value="all">All eligible and historical invoices</option><option value="scheduled">Unresolved scheduled rehearsals</option><option value="failed">Failed rehearsals</option></select></label><button type="button" disabled={busy} onClick={()=>setRefresh(n=>n+1)}>Refresh autopay rehearsal</button></div>
    {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
    {result.key!==key?<p role="status">Loading autopay rehearsal…</p>:result.error?<p role="alert">{result.error}</p>:result.data?<>{!busy&&<p><a href={endpoint+"?"+new URLSearchParams({offset:String(offset),filter,format:"csv",...(invoiceId?{invoiceId}:{})})}>Export current sandbox autopay page CSV</a> (synthetic, recalculated at download)</p>}<SandboxAutopayPanel key={key} data={result.data} busy={busy} onAction={action} onConsent={consent} onPage={setOffset} onHistory={setHistoryOffset}/></>:null}
  </div>;
}
