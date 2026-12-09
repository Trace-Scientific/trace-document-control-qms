"use client";
import {useState} from "react";
type Amendment={id:string;currentAllowance:number;requestedAllowance:number;rateCents:number;revisedRecurringCents:number;currency:string;cadence:string;effectiveAt:string;reason:string;decision:string|null;activatedAt:string|null;cancelledAt:string|null;cancelledByIdentityId:string|null;cancellationReason:string|null};
export function PlatformSeatAmendments({subscriptionId,canManage,lockVersion}:{subscriptionId:string;canManage:boolean;lockVersion:number}){
 const [rows,setRows]=useState<Amendment[]|null>(null),[allowance,setAllowance]=useState(""),[rate,setRate]=useState(""),[effective,setEffective]=useState(""),[reason,setReason]=useState(""),[decisionReason,setDecisionReason]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const url="/api/platform/subscriptions/"+encodeURIComponent(subscriptionId)+"/seat-amendments";
 async function refresh(){const r=await fetch(url,{cache:"no-store"});if(!r.ok)throw new Error("Unable to retrieve amendments.");setRows((await r.json()).data);}
 async function execute(method?: string, body?: object, action?: "activate" | "cancel") {
   if (busy) return;
   setBusy(true);
   setError("");
   setNotice("");
   try {
     if (method) {
       const response = await fetch(action ? `${url}/${action}` : url, {
         method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
       });
       if (!response.ok) {
         const result = await response.json().catch(() => null);
         throw new Error(response.status === 409 && result?.error ? result.error : "Unable to save amendment.");
       }
       if (action === "activate") {
         setNotice("Activation recorded. Refresh subscription capacity to see current terms.");
       } else if (action === "cancel") {
         setNotice("Amendment cancelled.");
       } else if (method === "POST") {
         setNotice("Amendment proposed.");
         setAllowance("");
         setRate("");
         setEffective("");
         setReason("");
       } else {
         setNotice("Decision recorded.");
         setDecisionReason("");
       }
     }
     await refresh();
   } catch (error) {
     setError(error instanceof Error ? error.message : "Amendment request failed.");
   } finally {
     setBusy(false);
   }
 }
 function money(cents:number,currency:string){return new Intl.NumberFormat(undefined,{style:"currency",currency}).format(cents/100);}
 return <section><h4>Additional-user contract amendments</h4><p>Approved amendments require explicit activation to change capacity and recurring charges.</p><button type="button" disabled={busy} onClick={()=>void execute()}>{rows?"Refresh amendments":"View amendments"}</button>{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
 {canManage&&<form onSubmit={e=>{e.preventDefault();void execute("POST",{requestedAllowance:Number(allowance),rateCents:Number(rate),effectiveAt:new Date(effective).toISOString(),expectedLockVersion:lockVersion,reason:reason.trim()});}}><fieldset disabled={busy}><legend>Propose additional capacity</legend><label>New total full-user allowance <input required type="number" min="1" max="2147483647" step="1" value={allowance} onChange={e=>setAllowance(e.target.value)}/></label><label>Agreed rate per additional user per billing period (minor currency units, e.g. USD cents) <input required type="number" min="0" max="2147483647" step="1" value={rate} onChange={e=>setRate(e.target.value)}/></label><label>Effective date and time (local time) <input required type="datetime-local" value={effective} onChange={e=>setEffective(e.target.value)}/></label><label>Reason and agreed terms reference <textarea required maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></label><button type="submit" disabled={!allowance||rate===""||!effective||!reason.trim()}>Create proposal</button></fieldset></form>}
 {rows&&<><h5>Amendment history</h5>{rows.length===0?<p>No amendments recorded.</p>:<>{canManage&&<label>Independent decision reason <textarea maxLength={1000} value={decisionReason} onChange={e=>setDecisionReason(e.target.value)}/></label>}<ul>{rows.map(a=><li key={a.id}><strong>{a.currentAllowance} to {a.requestedAllowance} full users — {a.cancelledAt?"CANCELLED":a.activatedAt?"ACTIVATED":a.decision??"PENDING APPROVAL"}</strong>{a.activatedAt&&<p>Activated: {new Date(a.activatedAt).toLocaleString()}</p>}{a.cancelledAt && <p>Cancelled {new Date(a.cancelledAt).toLocaleString()} by platform identity {a.cancelledByIdentityId}. Reason: {a.cancellationReason}</p>}
 {canManage && a.decision === "APPROVED" && !a.activatedAt && !a.cancelledAt && <>
   <button type="button" disabled={busy || new Date(a.effectiveAt) > new Date()} onClick={() => {
     if (window.confirm("Activate approved capacity and recurring price changes?")) {
       void execute("POST", { amendmentId: a.id }, "activate");
     }
   }}>Activate approved amendment</button>
   <details>
     <summary>Cancel amendment</summary>
     <form onSubmit={event => {
       event.preventDefault();
       const reason = String(new FormData(event.currentTarget).get("cancellationReason") ?? "").trim();
       if (reason && window.confirm("Permanently cancel this approved amendment?")) {
         void execute("POST", { amendmentId: a.id, reason }, "cancel");
       }
     }}>
       <fieldset disabled={busy}>
         <legend>Cancel approved amendment</legend>
         <label>Cancellation reason <textarea name="cancellationReason" required maxLength={1000} /></label>
         <button type="submit">Record cancellation</button>
       </fieldset>
     </form>
   </details>
 </>}
 <p>Rate: {money(a.rateCents,a.currency)} per {a.cadence.toLowerCase()} billing period. Revised recurring amount: {money(a.revisedRecurringCents,a.currency)}. Effective: {new Date(a.effectiveAt).toLocaleString()}.</p><p>{a.reason}</p>{canManage&&!a.decision&&<>{(["APPROVED","REJECTED"] as const).map(decision=><button key={decision} type="button" disabled={busy||!decisionReason.trim()} onClick={()=>{if(window.confirm("Record "+decision.toLowerCase()+" decision? This does not activate the amendment."))void execute("PATCH",{amendmentId:a.id,decision,reason:decisionReason.trim()});}}>{decision==="APPROVED"?"Approve":"Reject"}</button>)}</>}</li>)}</ul></>}</>}
 </section>;
}
