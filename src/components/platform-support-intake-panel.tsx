"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { BillingWorklist, BillingWorklistItem, BillingFollowUpInput, FollowUpHistoryItem } from "@/lib/platform/billing-support-worklist";
import type { BillingTransactionReference } from "@/lib/platform/help-support-request";
import type { HelpSupportBillingCustomer } from "@/lib/platform/help-support-queue";
import styles from "./platform-administration-shell.module.css";

type Intake = {
  id: string; organizationName: string; submittedByName: string; subject: string; description: string;
  category: string; priority: string; status: "OPEN" | "ACKNOWLEDGED" | "CLOSED";
  applicationVersion: string | null; pageContext: string | null; browserFamily: string | null;
  correlationId: string | null; submittedAt: string; acknowledgedAt: string | null; closedAt: string | null;
  assignedToIdentityId: string | null; assigneeName: string | null; assignedAt: string | null;
  assignmentRevision: number;
  responseDueAt: string | null; closureDueAt: string | null;
  responseSlaState: "NONE" | "ON_TRACK" | "OVERDUE" | "MET" | "LATE";
  closureSlaState: "NONE" | "ON_TRACK" | "OVERDUE" | "MET" | "LATE";
  customerResolution: string | null;
  billingInvoiceNumber: string | null;
  billingInvoiceId?: string | null;
  billingTransaction?: BillingTransactionReference | null;
  linkedSupportCaseId: string | null; linkedSupportCaseNumber: string | null;
  ownerEligible?: boolean; canFollowUp?: boolean; followUpSequence?: number; followUpOutcome?: BillingWorklistItem["followUpOutcome"]; nextFollowUpAt?: string | null; followUpDue?: boolean;
};
type Owner = { platformIdentityId: string; displayName: string; billingEligible: boolean };

/** The same authorized support workflow, opened only when an operator needs it. */
export function InvoiceScopedBillingSupport({id,number}:{id:string;number:string}) {
  const [opened,setOpened]=useState(false);
  return <details className="workspace-disclosure" onToggle={event=>{if(event.currentTarget.open)setOpened(true);}}>
    <summary>Linked customer billing requests</summary>
    {opened&&<div className="workspace-disclosure-content"><PlatformSupportIntakePanel canResolveBilling invoiceScope={{id,number}}/></div>}
  </details>;
}

export function billingSupportLastPage(total:number,pageSize:number){return Math.min(9999,Math.max(1,Math.ceil(total/pageSize)));}
export function recoverBillingSupportPage(report:Pick<BillingWorklist,"page"|"pageSize"|"total"|"items">){
  const last=billingSupportLastPage(report.total,report.pageSize);
  return !report.items.length&&report.page>last?last:report.page;
}

export function PlatformSupportIntakePanel({ onOpenBilling, canResolveBilling = false, invoiceScope }: {
  canResolveBilling?: boolean;
  invoiceScope?: { id: string; number: string };
  onOpenBilling?: (customer: HelpSupportBillingCustomer, requestId: string) => void;
} = {}) {
  const [items, setItems] = useState<Intake[] | null>(null);
  const [owners, setOwners] = useState<Owner[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<"ACTIVE" | "OPEN" | "ACKNOWLEDGED" | "CLOSED" | "ALL">(invoiceScope ? "ACTIVE" : "OPEN");
  const [resolutionNotice, setResolutionNotice] = useState("");
  const [billingOnly, setBillingOnly] = useState(Boolean(invoiceScope));
  const billingWorklist = billingOnly && canResolveBilling;
  const [focus,setFocus]=useState("ALL");
  const [page,setPage]=useState(1);
  const [report,setReport]=useState<BillingWorklist|null>(null);
  const [refresh,setRefresh]=useState(0);
  const [loadedKey,setLoadedKey]=useState("");
  const [exporting,setExporting]=useState(false);
  const restricted=Boolean(invoiceScope&&!canResolveBilling);
  const query=restricted ? "" : billingWorklist
    ? "/api/platform/support/billing-worklist?"+new URLSearchParams({status,focus,page:String(page),...(invoiceScope?{invoiceId:invoiceScope.id}:{})})
    : "/api/platform/support/intake"+(status==="ALL"||status==="ACTIVE"?"":"?status="+status);
  const key=query+":"+refresh;
  const visibleItems = loadedKey!==key?null:billingOnly?items?.filter(item=>item.category==="BILLING"):items;
  const currentReport=loadedKey===key&&billingWorklist?report:null;
  const reload=()=>setRefresh(n=>n+1);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [scanBusy, setScanBusy] = useState(false);
  const [openingBilling, setOpeningBilling] = useState<string | null>(null);
  const [billingError, setBillingError] = useState<{ requestId: string; message: string } | null>(null);
  const billingLookup = useRef<AbortController | null>(null);

  useEffect(() => () => billingLookup.current?.abort(), []);

  async function openBilling(item: Intake) {
    if (!onOpenBilling || billingLookup.current) return;
    const controller = new AbortController();
    billingLookup.current = controller;
    setOpeningBilling(item.id);
    setBillingError(null);
    try {
      const params = new URLSearchParams({ view: "billing-customer", id: item.id });
      const response = await fetch("/api/platform/support/intake?" + params, { cache: "no-store", signal: controller.signal });
      const payload = await response.json() as { data?: HelpSupportBillingCustomer; error?: string };
      if (!response.ok || !payload.data) throw new Error(payload.error || "Customer billing could not be opened.");
      if (!controller.signal.aborted) onOpenBilling(payload.data, item.id);
    } catch (problem) {
      if (!controller.signal.aborted) setBillingError({
        requestId: item.id, message: problem instanceof Error ? problem.message : "Customer billing could not be opened.",
      });
    } finally {
      billingLookup.current = null;
      if (!controller.signal.aborted) setOpeningBilling(null);
    }
  }

  useEffect(()=>{
    if(!query)return;
    const controller=new AbortController();
    void (async()=>{
      try {
        const response=await fetch(query,{cache:"no-store",signal:controller.signal});
        const body=await response.json();
        if(!response.ok)throw new Error(body.error??"Support intake queue could not be loaded.");
        if(!controller.signal.aborted){
          setError(null);
          if(billingWorklist){
            const next=body.data as BillingWorklist,recovered=recoverBillingSupportPage(next);
            if(recovered!==next.page){setPage(recovered);return;}
            setReport(next);setItems(next.items);
          }
          else {setReport(null);setItems(body.data);}
          setLoadedKey(key);
        }
      }catch(problem){
        if(!controller.signal.aborted){setError(problem instanceof Error?problem.message:"Support intake queue could not be loaded.");setItems(null);setReport(null);setLoadedKey(key);}
      }
    })();
    return ()=>controller.abort();
  },[query,key,billingWorklist]);

  useEffect(()=>{
    if(restricted)return;
    const controller=new AbortController();
    void fetch("/api/platform/support/intake?view="+(billingWorklist?"billing-owners":"owners"),{cache:"no-store",signal:controller.signal})
      .then(async response=>{if(!response.ok)throw new Error("Support owners could not be loaded.");const body=await response.json();if(!controller.signal.aborted)setOwners(body.data);})
      .catch(problem=>{if(!controller.signal.aborted)setError(problem instanceof Error?problem.message:"Support owners could not be loaded.");});
    return ()=>controller.abort();
  },[billingWorklist,restricted]);

  async function exportWorklist(){
    setExporting(true);setError(null);
    try{
      const response=await fetch("/api/platform/support/billing-worklist?"+new URLSearchParams({status,focus,format:"csv",...(invoiceScope?{invoiceId:invoiceScope.id}:{})}),{cache:"no-store"});
      if(!response.ok)throw new Error((await response.json()).error??"Export failed.");
      const url=URL.createObjectURL(await response.blob());
      const a=document.createElement("a");a.href=url;a.download="trace-qms-billing-support-worklist.csv";
      document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch(problem){setError(problem instanceof Error?problem.message:"Export failed.");}
    finally{setExporting(false);}
  }

  async function post(item: Intake, body: Record<string, unknown>) {
    try{
      const response = await fetch(`/api/platform/support/intake?id=${encodeURIComponent(item.id)}`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      });
      if(!response.ok){const payload=await response.json().catch(()=>null);throw new Error(payload?.error||"Support queue action failed.");}
      reload();return true;
    }catch(problem){setError(problem instanceof Error?problem.message:"Support queue action could not be confirmed.");return false;}
  }
  async function act(item: Intake, action: "ACKNOWLEDGE" | "CLOSE") {
    const reason = window.prompt(action === "ACKNOWLEDGE" ? "Reason for acknowledgement" : "Reason for closure");
    if (!reason?.trim()) return;
    await post(item, { action, reason });
  }

  async function createControlledCase(item: Intake) {
    const reason = window.prompt("Reason controlled tenant support access may be required");
    if (!reason?.trim()) return;
    const response = await fetch(`/api/platform/support/intake?id=${encodeURIComponent(item.id)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "CREATE_SUPPORT_CASE", reason }),
    });
    const payload = await response.json().catch(() => null) as { data?: { supportCaseId?: string; caseNumber?: string }; error?: string } | null;
    if (!response.ok) { setError(payload?.error || "Controlled support case could not be created."); return; }
    setScanNotice(`Controlled support case ${payload?.data?.caseNumber ?? ""} created. Tenant access still requires a separate access request and approval.`);
    reload();
  }

  async function scanOverdueSlas() {
    setScanBusy(true); setError(null); setScanNotice(null);
    try {
      const response = await fetch("/api/platform/support/sla-escalations", { method: "POST" });
      const payload = await response.json().catch(() => null) as { data?: { evaluated?: number; notificationsCreated?: number }; error?: string } | null;
      if (!response.ok) throw new Error(payload?.error || "Support SLA escalation scan failed.");
      setScanNotice(`SLA scan complete: ${payload?.data?.evaluated ?? 0} overdue requests evaluated, ${payload?.data?.notificationsCreated ?? 0} new alerts created.`);
      reload();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Support SLA escalation scan failed."); }
    finally { setScanBusy(false); }
  }

  function changeStatus(next: typeof status) { setStatus(next);setPage(1); }
  function formatSla(label: string, state: Intake["responseSlaState"], dueAt: string | null) {
    return dueAt ? `${label}: ${state.replace("_", " ").toLowerCase()} · ${new Date(dueAt).toLocaleString()}` : `${label}: not set`;
  }

  if(restricted)return <p>Billing support access denied.</p>;
  return <div>
    {invoiceScope ? <h3>Billing requests for invoice #{invoiceScope.number}</h3> : <>
    <div className={styles.grid}>
      <article className={styles.card}><h3>Customer support intake</h3><p>Review, assign, and track tenant-submitted Help requests without entering the tenant QMS or creating a support session.</p></article>
      <article className={styles.card}><h3>Controlled tenant access</h3><p>If troubleshooting later requires tenant access, use the separate case-bound approval workflow.</p><a className={styles.cardLink} href="/support-access">Open support access</a></article>
    </div>
    <div className={styles.toolbar}>
      <button type="button" disabled={scanBusy} onClick={() => void scanOverdueSlas()}>{scanBusy ? "Scanning…" : "Scan overdue SLAs"}</button>
    </div>
    </>}
    {resolutionNotice && <div className={styles.notice} role="status">{resolutionNotice}</div>}
    {scanNotice ? <div className={styles.notice} role="status">{scanNotice}</div> : null}
    <div className={styles.toolbar} aria-label="Support intake status filter">
      {(billingWorklist?["ACTIVE","OPEN","ACKNOWLEDGED","CLOSED","ALL"] as const:["OPEN","ACKNOWLEDGED","CLOSED","ALL"] as const).map((value) => <button type="button" key={value} onClick={() => changeStatus(value)} disabled={status === value}>{value === "ALL" ? "All" : value.toLowerCase()}</button>)}
      {!invoiceScope&&canResolveBilling&&<label><input type="checkbox" checked={billingOnly} onChange={event => {setBillingOnly(event.target.checked);setStatus(event.target.checked&&canResolveBilling?"ACTIVE":"OPEN");setPage(1);setFocus("ALL");}} /> Billing requests only</label>}
    </div>
    {billingWorklist&&<div className={styles.toolbar}>
      <label>Follow-up filter <select value={focus} onChange={event=>{setFocus(event.target.value);setPage(1);}}>
        <option value="ALL">All matching requests</option><option value="MINE">Assigned to me</option>
        <option value="UNASSIGNED">Needs eligible billing owner</option><option value="OVERDUE">Overdue response or closure</option>
        <option value="FOLLOW_UP_DUE">Internal follow-up due</option>
      </select></label>
      <button type="button" onClick={reload}>Refresh worklist</button>
      <button type="button" disabled={exporting||!currentReport} onClick={()=>void exportWorklist()}>{exporting?"Downloading…":"Download audited billing worklist CSV"}</button>
      {currentReport&&<p>{currentReport.total} matching requests · Snapshot {new Date(currentReport.asOf).toLocaleString()}</p>}
    </div>}
    {error ? <div className={styles.error} role="alert">{error}</div> : null}
    {loadedKey!==key ? <div className={styles.notice}>Loading customer support requests…</div> : null}
    {visibleItems?.length === 0 ? <div className={styles.notice}>No support requests match this filter.</div> : null}
    <div className={styles.grid}>
      {visibleItems?.map((item) => <article className={styles.card} key={item.id}>
        <p className={styles.eyebrow}>{item.priority} · {item.category} · {item.status}</p>
        <h3>{item.subject}</h3>
        <p>{item.description}</p>
        <p><strong>Customer:</strong> {item.organizationName}</p>
        {item.billingInvoiceNumber && <p><strong>Invoice:</strong> {item.billingInvoiceNumber}</p>}
        {item.billingInvoiceId && item.billingTransaction && <p><strong>{item.billingTransaction.kind === "receipt" ? "Payment receipt" : "Credit memo"}:</strong> {item.billingTransaction.id} · <a
          href={"/api/platform/invoices/" + encodeURIComponent(item.billingInvoiceId) + "/document?" + new URLSearchParams({
            kind:item.billingTransaction.kind,documentId:item.billingTransaction.id,format:"print"})}
          target="_blank" rel="noopener">Open current transaction document (new tab)</a></p>}
        <p><strong>Submitted by:</strong> {item.submittedByName || "Tenant user"}</p>
        <p><strong>Owner:</strong> {item.assigneeName || "Unassigned"}</p>
        <p><strong>Submitted:</strong> {new Date(item.submittedAt).toLocaleString()}</p>
        <p><strong>SLA:</strong> {formatSla("Response", item.responseSlaState, item.responseDueAt)}<br />{formatSla("Closure", item.closureSlaState, item.closureDueAt)}</p>
        <p><strong>Context:</strong> {item.pageContext ?? "Not provided"} · <strong>Browser:</strong> {item.browserFamily ?? "Not provided"}</p>
        <p><strong>App version:</strong> {item.applicationVersion ?? "Not provided"} · <strong>Correlation:</strong> {item.correlationId ?? "Not provided"}</p>
        <p><strong>Controlled support case:</strong> {item.linkedSupportCaseNumber ?? "Not created"}</p>
        {billingWorklist&&<>
          <p><strong>Billing follow-up:</strong> {item.followUpOutcome?followUpLabels[item.followUpOutcome]:"Not recorded for current assignment"}
            {item.nextFollowUpAt&&" · Next "+new Date(item.nextFollowUpAt).toLocaleString()}{item.followUpDue&&" · Due"}</p>
          {item.status!=="CLOSED"&&!item.ownerEligible&&<p role="status">Assign an eligible billing support owner to record internal follow-up.</p>}
          <BillingFollowUpHistory key={item.id+":"+item.assignmentRevision+":"+item.followUpSequence+":"+refresh} requestId={item.id}/>
          {item.canFollowUp&&<BillingFollowUpForm key={item.id+":"+item.assignmentRevision+":"+item.followUpSequence} item={item} onSaved={reload}/>}
        </>}
        {item.customerResolution && <details>
          <summary>Published customer response</summary>
          <p style={{ whiteSpace: "pre-wrap" }}>{item.customerResolution}</p>
        </details>}
        {canResolveBilling && item.category === "BILLING" && item.status !== "CLOSED" &&
          <BillingResolutionForm requestId={item.id} onResolved={message => {
            setItems(current => !current ? null : status === "ALL"
              ? current.map(request => request.id === item.id ? { ...request, status: "CLOSED", customerResolution: message } : request)
              : current.filter(request => request.id !== item.id));
            setResolutionNotice("Customer response published and billing request closed.");
            reload();
          }} />}
        {billingError?.requestId === item.id && <p role="alert">{billingError.message}</p>}
        <div className={styles.toolbar}>
          {onOpenBilling && item.category === "BILLING" &&
            <button type="button" id={`support-billing-${item.id}`} disabled={openingBilling !== null} onClick={() => void openBilling(item)}>
              {openingBilling === item.id ? "Opening…" : item.billingInvoiceNumber ? "Open linked invoice" : "Open customer billing"}
            </button>}
          {item.status !== "CLOSED" && <AssignmentForm key={item.id+":"+item.assignmentRevision} item={item} owners={item.category==="BILLING"?owners.filter(owner=>owner.billingEligible):owners} onSave={body=>post(item,body)}/>}
          {item.status !== "CLOSED" && !item.linkedSupportCaseId ? <button type="button" onClick={() => void createControlledCase(item)}>Create controlled support case</button> : null}
          {item.linkedSupportCaseId ? <a className={styles.cardLink} href="/support-access">Open controlled support access</a> : null}
          {item.status === "OPEN" ? <button type="button" onClick={() => void act(item, "ACKNOWLEDGE")}>Acknowledge</button> : null}
          {item.status !== "CLOSED" ? <button type="button" onClick={() => void act(item, "CLOSE")}>{canResolveBilling && item.category === "BILLING" ? "Close without response" : "Close"}</button> : null}
        </div>
      </article>)}
    </div>
    {currentReport&&(currentReport.total>currentReport.pageSize||page>1)&&<div className={styles.toolbar}>
      <button type="button" disabled={page===1} onClick={()=>setPage(n=>n-1)}>Previous</button>
      <span>Page {page} of {billingSupportLastPage(currentReport.total,currentReport.pageSize)}</span>
      <button type="button" disabled={page*currentReport.pageSize>=currentReport.total||page>=9999} onClick={()=>setPage(n=>n+1)}>Next</button>
    </div>}
    {currentReport&&page>=9999&&page*currentReport.pageSize<currentReport.total&&<p>Narrow the billing request filters to view additional records.</p>}
  </div>;
}

const followUpLabels:Record<BillingFollowUpInput["outcome"],string>={
  WAITING_CUSTOMER:"Waiting for customer",WAITING_INTERNAL:"Waiting for internal review",READY_TO_RESOLVE:"Ready to resolve",
};
function localInput(iso:string|null|undefined){
  if(!iso)return "";
  const date=new Date(iso);
  return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,19);
}
function AssignmentForm({item,owners,onSave}:{item:Intake;owners:Owner[];onSave:(body:Record<string,unknown>)=>Promise<boolean>}){
  const [owner,setOwner]=useState(item.assignedToIdentityId??"");
  const [responseDue,setResponseDue]=useState(localInput(item.responseDueAt));
  const [closureDue,setClosureDue]=useState(localInput(item.closureDueAt));
  const [reason,setReason]=useState("");
  const [busy,setBusy]=useState(false);
  const pending=useRef(false);
  const toIso=(value:string,previous:string|null)=>value===localInput(previous)?previous?new Date(previous).toISOString():null:value?new Date(value).toISOString():null;
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(pending.current||!owners.some(o=>o.platformIdentityId===owner)||!reason.trim())return;
    pending.current=true;setBusy(true);
    try{
      if(await onSave({action:"ASSIGN",assignedToIdentityId:owner,expectedAssignmentRevision:item.assignmentRevision,
        responseDueAt:toIso(responseDue,item.responseDueAt),closureDueAt:toIso(closureDue,item.closureDueAt),reason:reason.trim()}))setReason("");
    }finally{pending.current=false;setBusy(false);}
  }
  return <details><summary>{item.assignedToIdentityId?"Reassign / SLA":"Assign / SLA"}</summary>
    <form onSubmit={submit}>
      <label>Owner <select value={owner} required disabled={busy} onChange={e=>setOwner(e.target.value)}>
        <option value="">Select active support owner</option>
        {owners.map(o=><option key={o.platformIdentityId} value={o.platformIdentityId}>{o.displayName}</option>)}
      </select></label>
      <label>Response due (local time) <input type="datetime-local" step={1} value={responseDue} disabled={busy||(item.category==="BILLING"&&!!item.acknowledgedAt)} onChange={e=>setResponseDue(e.target.value)}/></label>
      <label>Closure due (local time) <input type="datetime-local" step={1} value={closureDue} disabled={busy} onChange={e=>setClosureDue(e.target.value)}/></label>
      <label>Reason <textarea required maxLength={1000} value={reason} disabled={busy} onChange={e=>setReason(e.target.value)}/></label>
      <p>Leave a deadline unchanged to preserve it. Assignment changes start a new internal follow-up revision.</p>
      <button type="submit" disabled={busy||!owners.some(o=>o.platformIdentityId===owner)||!reason.trim()}>{busy?"Saving…":"Save assignment"}</button>
    </form>
  </details>;
}
function BillingFollowUpHistory({requestId}:{requestId:string}){
  const [history,setHistory]=useState<FollowUpHistoryItem[]|null>(null);
  const [starts,setStarts]=useState<(string|null)[]>([null]);
  const [nextBefore,setNextBefore]=useState<string|null>(null);
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(false);
  const pending=useRef(false);
  async function load(nextStarts:(string|null)[]){
    if(pending.current)return;
    pending.current=true;setLoading(true);setError("");
    try{
      const before=nextStarts.at(-1);
      const response=await fetch("/api/platform/support/billing-worklist?"+new URLSearchParams({requestId,...(before?{before}:{})}),{cache:"no-store"});
      const body=await response.json();if(!response.ok)throw new Error(body.error??"History unavailable");
      if(!Array.isArray(body.data)||!(body.nextBefore===null||typeof body.nextBefore==="string"))throw new Error("History unavailable");
      setHistory(body.data);setStarts(nextStarts);setNextBefore(body.nextBefore);
    }catch(problem){setError(problem instanceof Error?problem.message:"History unavailable");}
    finally{pending.current=false;setLoading(false);}
  }
  return <details><summary>Internal follow-up history</summary>
    <button type="button" disabled={loading} onClick={()=>void load([null])}>{loading?"Loading…":history?"Refresh latest follow-ups":"Load follow-up history"}</button>
    {error&&<p role="alert">{error}</p>}
    {history?.length===0&&<p>No follow-up recorded.</p>}
    {history?.map(h=><div key={h.id}>
      <strong>{followUpLabels[h.outcome]} · Assignment revision {h.assignmentRevision}, follow-up {h.sequence}</strong>
      <p>{h.actorName} · {new Date(h.recordedAt).toLocaleString()} · Next {new Date(h.nextFollowUpAt).toLocaleString()}</p>
      <p>{h.reason}</p>
    </div>)}
    {history&&(starts.length>1||nextBefore)&&<nav aria-label="Billing follow-up history pages">
      <button type="button" disabled={loading||starts.length===1} onClick={()=>void load(starts.slice(0,-1))}>Newer follow-ups</button>
      <span>Page {starts.length}</span>
      <button type="button" disabled={loading||!nextBefore} onClick={()=>{if(nextBefore)void load([...starts,nextBefore]);}}>Older follow-ups</button>
    </nav>}
  </details>;
}
function BillingFollowUpForm({item,onSaved}:{item:Intake;onSaved:()=>void}){
  const [outcome,setOutcome]=useState<BillingFollowUpInput["outcome"]>("WAITING_INTERNAL");
  const [due,setDue]=useState("");
  const [reason,setReason]=useState("");
  const [savedDraft,setSavedDraft]=useState<BillingFollowUpInput|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const pending=useRef(false);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(pending.current||(!savedDraft&&(!due||!reason.trim())))return;
    const parsed=new Date(due);
    if(!savedDraft&&!Number.isFinite(parsed.getTime())){setError("Enter a valid next follow-up date.");return;}
    const input=savedDraft??{requestId:item.id,assignmentRevision:item.assignmentRevision,expectedSequence:item.followUpSequence??0,
      submissionKey:crypto.randomUUID(),outcome,nextFollowUpAt:parsed.toISOString(),reason:reason.trim()};
    pending.current=true;setBusy(true);setError("");
    try{
      const response=await fetch("/api/platform/support/billing-worklist",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)});
      const body=await response.json();
      if(response.status>=400&&response.status<500&&response.status!==408){
        setSavedDraft(null);setError(body.error??"Follow-up rejected. Refresh before retrying.");return;
      }
      if(!response.ok||!body.data?.id)throw new Error("Unconfirmed");
      setSavedDraft(null);setReason("");setDue("");onSaved();
    }catch{setSavedDraft(input);setError("Follow-up could not be confirmed. Retry the exact submission.");}
    finally{pending.current=false;setBusy(false);}
  }
  return <details><summary>Record internal follow-up</summary>
    <form onSubmit={submit}>
      <label>Outcome <select value={outcome} disabled={busy||!!savedDraft} onChange={e=>setOutcome(e.target.value as BillingFollowUpInput["outcome"])}>
        {Object.entries(followUpLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>Next follow-up (local time) <input type="datetime-local" required value={due} disabled={busy||!!savedDraft} onChange={e=>setDue(e.target.value)}/></label>
      <label>Internal reason <textarea maxLength={1000} required value={reason} disabled={busy||!!savedDraft} onChange={e=>setReason(e.target.value)}/></label>
      <p>Internal tracking only. No message, payment, or customer response is sent. Do not enter financial credentials or patient information.</p>
      {error&&<p role="alert">{error}</p>}
      <button type="submit" disabled={busy||(!savedDraft&&(!due||!reason.trim()))}>{busy?"Saving…":savedDraft?"Retry same follow-up":"Record follow-up"}</button>
    </form>
  </details>;
}

function BillingResolutionForm({ requestId, onResolved }: { requestId: string; onResolved: (message: string) => void }) {
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [unconfirmed, setUnconfirmed] = useState(false);
  const inFlight = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || !message.trim()) return;
    inFlight.current = true;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/platform/support/intake?id=" + encodeURIComponent(requestId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "RESOLVE_BILLING", message: message.trim() }),
      });
      const payload = await response.json();
      if (response.status >= 400 && response.status < 500 && response.status !== 408) {
        setUnconfirmed(false);
        setError(payload.error || "The customer response could not be published.");
        return;
      }
      if (!response.ok || payload.data?.ok !== true) throw new Error("Publication unconfirmed");
      onResolved(message.trim());
    } catch {
      setUnconfirmed(true);
      setError("Publication could not be confirmed. Retry the same response.");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return <details>
    <summary>Resolve with customer response</summary>
    <form onSubmit={submit}>
      <label>Response visible to the requester
        <textarea required maxLength={1500} rows={4} disabled={saving || unconfirmed} value={message}
          onChange={event => setMessage(event.target.value)} />
      </label>
      <p>Keep internal notes, card details, and bank account information out of the response.</p>
      {error && <p role="alert">{error}</p>}
      <button type="submit" disabled={saving || !message.trim()}>
        {saving ? "Publishing…" : unconfirmed ? "Retry same response" : "Publish response and close"}
      </button>
    </form>
  </details>;
}
