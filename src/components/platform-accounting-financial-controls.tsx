"use client";

import { useEffect,useState } from "react";
import type { CaseScope } from "@/lib/platform/quickbooks-exception-cases";
import type { AccountingCaseIntent,FinancialControls } from "@/lib/platform/quickbooks-financial-controls";
import { downloadCommercialCsvFile } from "@/lib/platform/commercial-csv";
import { formatReceivablesAmount } from "@/lib/platform/receivables-aging";
const endpoint="/api/platform/accounting/quickbooks/financial-controls";
const label=(v:string)=>v.replaceAll("_"," ").toLowerCase();
const date=(v:Date|string|null)=>v?new Date(v).toLocaleString():"—";
export function AccountingFinancialControls({connectionId,customerAccountId,version,onOpen,onUnassigned,active,caseBlocked}:{connectionId:string;customerAccountId?:string;version:number;active:boolean;caseBlocked:boolean;onUnassigned:()=>void;onOpen:(s:CaseScope,intent?:AccountingCaseIntent)=>void}){
  const [view,setView]=useState("open"),[page,setPage]=useState(1),[refresh,setRefresh]=useState(0),
    [loaded,setLoaded]=useState(""),[report,setReport]=useState<FinancialControls|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const [owner,setOwner]=useState(""),[ownerPage,setOwnerPage]=useState(1);
  const base=new URLSearchParams({connectionId,view,...(owner?{ownerMembershipId:owner}:{}),...(customerAccountId?{customerAccountId}:{})}).toString(),query=base+"&page="+page,key=query+":"+version+":"+refresh,current=key===loaded?report:null;
  useEffect(()=>{
    if(!active)return;const ac=new AbortController();
    void (async()=>{try{
      const res=await fetch(endpoint+"?"+query,{cache:"no-store",signal:ac.signal});const body=await res.json();if(!res.ok)throw new Error(body.error??"Financial controls unavailable");
      if(!ac.signal.aborted){setReport(body.data);setLoaded(key);setError("");}
    }catch(e){if(!ac.signal.aborted){setReport(null);setLoaded(key);setError(e instanceof Error?e.message:"Financial controls unavailable");}}})();
    return()=>ac.abort();
  },[active,query,key]);
  async function exportReport(){setBusy(true);setError("");try{
    const res=await fetch(endpoint+"?"+base+"&format=csv",{cache:"no-store"});
    if(!res.ok)throw new Error((await res.json()).error??"Financial controls export unavailable");
    downloadCommercialCsvFile("trace-qms-accounting-financial-controls.csv",await res.blob());
  }catch(e){setError(e instanceof Error?e.message:"Download unavailable");}finally{setBusy(false);}}
  const visibleOwnerPage=Math.min(ownerPage,Math.max(1,Math.ceil((current?.ownerWorkload.length??0)/25)));
  return <section hidden={!active} aria-label="Assigned accounting cases and financial controls">
    <div className="workspace-disclosure-content">
      <p>One local snapshot for mapped or accounting-referenced invoices. Currency totals use issued invoices only; historical statement flags may repeat across comparisons. Recorded verification can become stale and is not external certification. Correction balances are historical simulations, not posted amounts. Controlled synthetic execution is available only in the detached disposable console; this register cannot execute corrections.</p>
      <button type="button" disabled={busy} onClick={()=>{setPage(1);setOwnerPage(1);setRefresh(n=>n+1);}}>Refresh financial controls</button>
      <button type="button" disabled={busy||!current} onClick={()=>void exportReport()}>Download audited control report</button>
      {error&&<p role="alert">{error}</p>}{loaded!==key&&<p role="status">Loading financial controls…</p>}
      {current&&<>
        <p>Observed {date(current.asOf)}</p>
        <details className="workspace-disclosure"><summary>Financial totals and control evidence</summary><p><strong>{current.summary.issuedInvoices}</strong> issued scoped invoices · <strong>{current.summary.flaggedInvoices}</strong> flagged invoices · {current.summary.localReviewFollowup} local follow-ups</p>
        {current.currency.map(c=><article key={c.currency}><h5>{c.currency} · {c.invoices} issued invoices</h5>
          <p>Issued {formatReceivablesAmount(c.invoiceCents)} · outstanding {formatReceivablesAmount(c.balanceCents)} · flagged outstanding {formatReceivablesAmount(c.flaggedBalanceCents)} ({c.flaggedInvoices} invoices)</p>
          <p>Mapped / local net payments {formatReceivablesAmount(c.mappedPaymentCents)} / {formatReceivablesAmount(c.paymentCents)} · mapped / local net credits {formatReceivablesAmount(c.mappedCreditCents)} / {formatReceivablesAmount(c.creditCents)}</p>
        </article>)}
        <p>{current.summary.statementExceptionObservations} historical statement exception observations · {current.summary.activeCustomerExportExceptions} active customer export exceptions · {current.summary.activeInvoiceExportExceptions} active invoice export exceptions · {current.summary.unassignedExceptionObservations} unassigned observations</p>
        </details>
        <p>{current.summary.openCases} open assigned cases · {current.summary.myOpenCases} assigned to me · {current.summary.overdueCases} overdue · {current.summary.ownerReassignment} need reassignment</p>
        <p>{current.summary.pendingSimulations} simulations awaiting review · {current.summary.pendingRemediations} remediation packets awaiting review · {current.summary.recordedVerifiedRemediations} recorded verified · {current.summary.returnedOrWithdrawnRemediations} returned/withdrawn</p>
        <p>{current.summary.assignedCasesWithSimulations} assigned cases with simulations · {current.summary.recordedAcknowledgedSimulations} recorded acknowledgments · {current.summary.correctionHandoffFollowup} handoff reviews or follow-ups</p>
        <p><strong>{current.summary.escalationCases}</strong> escalations or owner issues · {current.summary.urgentCases} urgent · {current.summary.overdueReviewCases} overdue independent reviews · {current.summary.recoveryCases} recovery follow-ups</p>
        <button type="button" disabled={busy} onClick={onUnassigned}>Exceptions needing assignment ({current.summary.unassignedExceptionObservations})</button>
        <details className="workspace-disclosure">
          <summary>Open case workload by owner</summary>
          <p>Full selected customer or connection scope; counts are cases, not payment amounts. Pending review counts cases with one or more pending reviews. Owners needing reassignment appear first.</p>
          {!current.ownerWorkload.length&&<p>No open assigned cases.</p>}
          {current.ownerWorkload.slice((visibleOwnerPage-1)*25,visibleOwnerPage*25).map(o=><article key={o.ownerIdentityId+":"+o.ownerMembershipId}>
            <p><strong>{o.ownerName}</strong> · membership <code>{o.ownerMembershipId.slice(-8)}</code> · {o.open} open · {o.overdue} overdue · {o.urgent} urgent</p>
            <p>{o.recovery} recovery · {o.pendingReviewCases} cases awaiting review · {o.reassignmentRequired} need reassignment · earliest deadline {date(o.nextDueAt)}</p>
            <button type="button" disabled={busy} onClick={()=>{setOwner(o.ownerMembershipId);setView("open");setPage(1);}}>View owner cases</button>
          </article>)}
          {current.ownerWorkload.length>0&&<><button type="button" disabled={visibleOwnerPage===1||busy} onClick={()=>setOwnerPage(visibleOwnerPage-1)}>Previous owners</button> Page {visibleOwnerPage} of {Math.max(1,Math.ceil(current.ownerWorkload.length/25))} <button type="button" disabled={visibleOwnerPage*25>=current.ownerWorkload.length||busy} onClick={()=>setOwnerPage(visibleOwnerPage+1)}>Next owners</button></>}
        </details>
        {owner&&<p>Case rows filtered to owner membership <code>{owner}</code>. Summary and currency totals still cover the full scope. <button type="button" disabled={busy} onClick={()=>{setOwner("");setPage(1);}}>Clear owner filter</button></p>}
        <button type="button" disabled={busy} onClick={()=>{setView("escalation");setPage(1);}}>Open escalation queue</button>
        <button type="button" disabled={busy} onClick={()=>{setView("recovery");setPage(1);}}>Open recovery queue</button>
        <label>Case register view <select value={view} disabled={busy} onChange={e=>{setView(e.target.value);setPage(1);}}>
          <option value="all">All assigned cases</option><option value="open">Open cases</option><option value="mine">My open cases</option><option value="acknowledged">Acknowledged</option><option value="escalated">High or urgent priority</option><option value="pending">Pending review</option><option value="verified">Recorded verification</option><option value="returned">Returned or withdrawn</option><option value="overdue">Overdue</option><option value="corrections">Cases with correction simulations</option><option value="handoff">Correction handoff follow-up</option><option value="recovery">Correction recovery</option><option value="escalation">Escalation and owner issues</option>
        </select></label>
        {!current.total&&<p>No assigned cases match these filters.</p>}
        <p>{current.total} matching cases</p>
        {current.rows.map(r=><article key={r.eventId}>
          <h5>{r.customerCode} · {r.sourceKind==="STATEMENT_EXCEPTION"?"Statement row "+r.ordinal:r.sourceKind==="INVOICE_EXPORT"?"Invoice export":"Customer export"}</h5>
          <p>{r.ownerName}{!r.ownerEligible?" · owner access inactive":""} · {label(r.priority)} · {label(r.state)}{r.overdue?" · overdue":""} · due {date(r.dueAt)}</p>
          <p>{r.pendingSimulations?"Simulation awaiting review · ":""}{r.remediation?"Remediation "+(r.remediation.decision?label(r.remediation.decision):"awaiting review"):"No remediation packet"}</p>
          {r.latestSimulation&&<div><p>Correction tracking: {label(r.correctionState)} · {label(r.latestSimulation.strategy)} · {r.latestSimulation.decision?label(r.latestSimulation.decision):"review pending"}</p>
            <p>Recorded {date(r.latestSimulation.recordedAt)}{r.latestSimulation.currency&&r.latestSimulation.beforeCents!==null&&r.latestSimulation.afterCents!==null
              ?` · ${r.latestSimulation.currency} ${formatReceivablesAmount(r.latestSimulation.beforeCents)} → ${formatReceivablesAmount(r.latestSimulation.afterCents)} (hypothetical)`:" · no financial projection"}</p></div>}
          {!!r.triage.flags.length&&<div><p>{r.triage.flags.map(label).join(" · ")}</p>{r.triage.recommendation&&<p>{r.triage.recommendation}</p>}</div>}
          <button type="button" disabled={caseBlocked} onClick={()=>onOpen({connectionId,customerAccountId:r.customerAccountId,sourceKind:r.sourceKind,sourceId:r.sourceId,ordinal:r.ordinal},r.triage.intent??undefined)}>
            {r.triage.intent==="REASSIGN"?"Review reassignment":r.triage.intent==="ESCALATE"?"Review escalation":"Open accounting case"}</button>
        </article>)}
        <button type="button" disabled={busy||page===1} onClick={()=>setPage(n=>n-1)}>Previous</button> Page {page} of {Math.max(1,Math.ceil(current.total/50))} <button type="button" disabled={busy||page*50>=current.total} onClick={()=>setPage(n=>n+1)}>Next</button>
      </>}
    </div>
  </section>;
}
