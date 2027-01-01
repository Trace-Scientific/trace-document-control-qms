"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import type { getClientPaymentAvailability } from "@/lib/billing/client-payment";
import { formatReceivablesAmount } from "@/lib/platform/receivables-aging";
import { ClientContractSchedule } from "./client-contract-schedule";
import { downloadCommercialCsvFile } from "@/lib/platform/commercial-csv";
import { ClientContractHistory,type ContractHistoryTarget } from "./client-contract-history";
import {BillingSupportAction} from "./billing-support-composer";
import type { EffectiveCustomerModule } from "@/lib/platform/customer-module-entitlements";
import { verifyAmendmentObservation } from "./billing-observations";
import {capacityWarning,renewalWarning} from "@/lib/billing/capacity-warning";
type ContractTerms={planName:string;status:string;startsAt:string;endsAt:string|null;cadence:string|null;currency:string|null;baseAmountCents:number|null;includedFullUsers:number|null;includedLimitedUsers:number|null;storageAllowanceGb:number|null;includedSites:number|null;contractedModules:{key:string;name:string}[]};
type Subscription=ContractTerms & {id:string;nextScheduledBillingDate:string|null;renewalDate:string|null;renewalDateSource:string|null;renewalContract:ContractTerms|null;renewalContractAmbiguous:boolean};
type Amendment={id:string;currentAllowance:number;requestedAllowance:number;currentRecurringCents:number;revisedRecurringCents:number;currency:string;cadence:string;effectiveAt:string;activatedAt:string|null;cancelledAt:string|null};
type SubscriptionView={canManageOrganization:boolean;amendments:Amendment[];amendmentSummary:{total:number;pending:number;activated:number;cancelled:number};subscription:Subscription|null;usage:{recordedStorageBytes:string;activeUsers:number;occupiedFullUsers:number;occupiedLimitedUsers:number;fullUsers:number;limitedUsers:number;nonBillableUsers:number;unclassifiedUsers:number;activeSites:number;activeDepartments:number;siteCapacity:number|null};effectiveModules:Pick<EffectiveCustomerModule,"key"|"name"|"entitled"|"source">[];availability:string;observedAt:string};
type PaymentSnapshot = Awaited<ReturnType<typeof getClientPaymentAvailability>>;
type PaymentView = Omit<PaymentSnapshot, "invoice"> & {
  invoice: (Omit<NonNullable<PaymentSnapshot["invoice"]>, "dueAt"> & { dueAt: string }) | null;
};
function useBillingData<T>(path:string,verify?:(value:unknown)=>void){
 const [result,setResult]=useState<{key:string;data:T}|null>(null);
 const [failure,setFailure]=useState<{key:string;error:string}|null>(null);
 const [revision,setRevision]=useState(0),key=path+":"+revision;
 function refresh(){setRevision(value=>value+1);}
 useEffect(()=>{const controller=new AbortController();fetch(path,{cache:"no-store",signal:controller.signal}).then(async r=>{if(!r.ok)throw new Error(r.status===403?"Permission required":r.status===401?"Sign in required":"Information unavailable");return (await r.json()).data as T;}).then(v=>{if(controller.signal.aborted)return;verify?.(v);setResult({key,data:v});setFailure(null);}).catch(e=>{if(!controller.signal.aborted)setFailure({key,error:e instanceof Error?e.message:"Information unavailable"});});return()=>controller.abort();},[path,key,verify]);
 return {data:result?.key===key?result.data:null,error:failure?.key===key?failure.error:"",refresh};
}
function date(v:string|null){return v?.slice(0,10)??"Not recorded";}
const capacityLabels = {
  UNKNOWN: "Allowance unavailable", WITHIN: "Within allowance", NEAR: "Approaching allowance",
  AT_LIMIT: "At allowance", OVER: "Above allowance",
};

const moduleAccessLabels = {
  PLAN: "Enabled by plan",
  OVERRIDE_ENABLE: "Enabled for this account",
  OVERRIDE_DISABLE: "Disabled for this account",
};

function price(cents: number, currency: string) {
  return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(cents / 100);
}

export function ClientSubscriptionPanel({onOpenContractInvoices,onOpenInvoice}:{onOpenContractInvoices?:(contract:ContractHistoryTarget,trigger:HTMLButtonElement)=>void;
  onOpenInvoice?:(id:string,number:string,trigger:HTMLButtonElement,contract:ContractHistoryTarget)=>void}={}) {
  const { data, error, refresh } = useBillingData<SubscriptionView>("/api/billing/subscription");
  const [focusedContract,setFocusedContract]=useState<ContractHistoryTarget|null>(null);
  const activityHeading=useRef<HTMLHeadingElement>(null),sourceTrigger=useRef<HTMLButtonElement|null>(null);
  useEffect(()=>{if(focusedContract)activityHeading.current?.focus();},[focusedContract]);
  function openContractActivity(contract:ContractHistoryTarget,trigger:HTMLButtonElement){sourceTrigger.current=trigger;setFocusedContract(contract);}
  function clearContractActivity(){setFocusedContract(null);if(sourceTrigger.current?.isConnected)sourceTrigger.current.focus();sourceTrigger.current=null;}

  if (!data) return <section>
    <h2>Subscription and capacity</h2>
    {error ? <><p role="alert">{error}</p><button type="button" onClick={refresh}>Retry subscription</button></> : <p role="status">Loading subscription…</p>}
  </section>;

  const { subscription, usage, amendments, effectiveModules } = data;
  const contractedByKey = new Map(subscription?.contractedModules.map(module => [module.key, module]));
  const effectiveByKey = new Map(effectiveModules.map(module => [module.key, module]));
  const modulesByKey = new Map([...contractedByKey, ...effectiveByKey]);
  const modules = [...modulesByKey.values()].sort((first, second) => first.name.localeCompare(second.name));
  const snapshotDownload = "/api/billing/download?kind=subscription";
  const amendmentSummary = data.amendmentSummary ?? {total:amendments.length,pending:amendments.filter(amendment=>!amendment.activatedAt&&!amendment.cancelledAt).length};
  const renewal = renewalWarning(subscription?.renewalDate ?? null, data.observedAt);
  const upcoming = subscription?.renewalContract;
  const capacity = [
    { label: "Full-user seats", used: usage.occupiedFullUsers, allowance: subscription?.includedFullUsers ?? null },
    { label: "Limited-user seats", used: usage.occupiedLimitedUsers, allowance: subscription?.includedLimitedUsers ?? null },
    { label: "Laboratory sites", used: usage.activeSites, allowance: usage.siteCapacity },
  ];

  return <section>
    <h2>Subscription and capacity</h2>
    <button type="button" onClick={refresh}>Refresh subscription</button>
    <p>Observed <time dateTime={data.observedAt}>{new Date(data.observedAt).toLocaleString(undefined, { timeZone: "UTC" })} UTC</time>.</p>
    {subscription ? <>
      <h3>{subscription.planName}</h3>
      {subscription.id&&<button type="button" onClick={event=>openContractActivity({id:subscription.id,label:subscription.planName+" · starts "+date(subscription.startsAt)},event.currentTarget)}>Review current contract billing schedule and approved amendments</button>}
      <dl>
        <div><dt>Status</dt><dd>{subscription.status === "ACTIVE" ? "Active" : subscription.status === "SUSPENDED" ? "Suspended" : subscription.status}</dd></div>
        <div><dt>Next scheduled billing (UTC)</dt><dd>{date(subscription.nextScheduledBillingDate)}</dd></div>
        <div><dt>Renewal date (UTC)</dt><dd>{date(subscription.renewalDate)}
          {subscription.renewalDateSource === "CUSTOMER_ACCOUNT" && " (account date)"}
          {subscription.renewalDateSource === "SUCCESSOR_CONTRACT" && " (successor contract)"}
        </dd></div>
      </dl>
      {renewal === "DUE_SOON" && <p role="status">Recorded renewal date is within 30 days.</p>}
      {renewal === "PAST" && <p role="status">Recorded renewal date has passed. Review contract status.</p>}
      {subscription.renewalContractAmbiguous && <p role="status">Multiple successor contracts require review. Future terms are unavailable.</p>}
      {upcoming && <details className="workspace-disclosure" open>
        <summary>Recorded renewal terms · {date(upcoming.startsAt)}</summary>
        <div className="workspace-disclosure-content">
          <p>{upcoming.status === "PENDING" ? "Pending activation" : "Recorded future contract"} · Ends {date(upcoming.endsAt)} (UTC). These terms do not change current billing or access.</p>
          <div className="table-wrap"><table>
            <caption>Current and upcoming contract terms</caption>
            <thead><tr><th scope="col">Term</th><th scope="col">Current</th><th scope="col">Upcoming</th></tr></thead>
            <tbody>
              <tr><th scope="row">Plan</th><td>{subscription.planName}</td><td>{upcoming.planName}</td></tr>
              <tr><th scope="row">Contract base price</th><td>{subscription.baseAmountCents !== null && subscription.currency ? price(subscription.baseAmountCents, subscription.currency) : "Not recorded"} ({subscription.cadence ?? "cadence unavailable"})</td>
                <td>{upcoming.baseAmountCents !== null && upcoming.currency ? price(upcoming.baseAmountCents, upcoming.currency) : "Not recorded"} ({upcoming.cadence ?? "cadence unavailable"})</td></tr>
              {[
                {label:"Full-user seats", current:subscription.includedFullUsers, next:upcoming.includedFullUsers, used:usage.occupiedFullUsers},
                {label:"Limited-user seats", current:subscription.includedLimitedUsers, next:upcoming.includedLimitedUsers, used:usage.occupiedLimitedUsers},
                {label:"Laboratory sites", current:subscription.includedSites, next:upcoming.includedSites, used:usage.activeSites},
                {label:"Storage allowance (GB)", current:subscription.storageAllowanceGb, next:upcoming.storageAllowanceGb, used:Number(usage.recordedStorageBytes)/1e9},
              ].map(row => <tr key={row.label}><th scope="row">{row.label}</th><td>{row.current ?? "Not recorded"}</td><td>{row.next ?? "Not recorded"}
                {capacityWarning(row.used, row.next) === "OVER" && <strong> · Current usage exceeds upcoming allowance</strong>}</td></tr>)}
            </tbody>
          </table></div>
          <h4>Upcoming plan modules</h4>
          {upcoming.contractedModules.length ? <ul>{upcoming.contractedModules.map(module => <li key={module.key}>{module.name}{!contractedByKey.has(module.key) && " · Newly included"}</li>)}</ul> : <p>No included modules recorded.</p>}
          {subscription.contractedModules.some(module => !upcoming.contractedModules.some(next => next.key === module.key)) && <p>Not included in the upcoming plan: {subscription.contractedModules.filter(module => !upcoming.contractedModules.some(next => next.key === module.key)).map(module => module.name).join(", ")}.</p>}
          <p>Capacity comparisons use current recorded usage. Actual future access depends on activation, applicable overrides and laboratory roles.</p>
        </div>
      </details>}
      <p><BillingSupportAction target={{topic:"subscription-renewal"}}>Ask about renewal</BillingSupportAction></p>
    </> : <p>{data.availability === "AMBIGUOUS" ? "Contract information requires review." : "No current contract recorded."}</p>}
    <div className="table-wrap">
      <table>
        <caption>Seat and site capacity</caption>
        <thead><tr><th scope="col">Capacity</th><th scope="col">In use</th><th scope="col">Allowance</th>
          <th scope="col">Remaining</th><th scope="col">Status</th></tr></thead>
        <tbody>{capacity.map(({ label, used, allowance }) => {
          const state = capacityWarning(used, allowance);
          return <tr key={label}>
            <th scope="row">{label}</th><td>{used}</td>
            <td>{allowance ?? "—"}</td><td>{allowance === null ? "—" : Math.max(0, allowance - used)}</td>
            <td>{state === "OVER" && allowance !== null ? `${used - allowance} above allowance` : capacityLabels[state]}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    {usage.unclassifiedUsers > 0 && <p role="status">Unclassified users count toward full-user capacity until classified.</p>}
    <p><BillingSupportAction target={{topic:"subscription-capacity"}}>Ask about capacity</BillingSupportAction>
      {data.canManageOrganization&&<> · <a href="/?administration=access" target="_blank" rel="noopener noreferrer">Manage users and access (new tab)</a></>}
    </p>
    <section aria-label="Laboratory setup">
      <h3>Laboratory setup</h3>
      <p>{usage.activeSites} active {usage.activeSites===1?"site":"sites"} · {usage.activeDepartments} active {usage.activeDepartments===1?"department":"departments"}</p>
      {(usage.activeSites===0||usage.activeDepartments===0)&&<p role="status">Site or department setup is still outstanding. {data.canManageOrganization?"Review the laboratory structure before assigning scoped access.":"Contact your laboratory administrator to review setup."}</p>}
      {data.canManageOrganization&&<p><a href="/?administration=organization" target="_blank" rel="noopener noreferrer">Manage sites and departments (new tab)</a></p>}
    </section>
    <details className="workspace-disclosure">
      <summary>Download subscription and capacity snapshot</summary>
      <div className="workspace-disclosure-content">
        <p>Downloads use the contract and usage recorded at download time.</p>
        <p><a href={snapshotDownload}>CSV</a> · <a href={snapshotDownload + "&format=print"}>Print</a> ·
          {" "}<a href={snapshotDownload + "&format=pdf"}>PDF</a></p>
      </div>
    </details>

    {subscription && <details className="workspace-disclosure">
      <summary>Contract terms</summary>
      <div className="workspace-disclosure-content"><dl>
        <div><dt>Billing cadence</dt><dd>{subscription.cadence === "MONTHLY" ? "Monthly" :
          subscription.cadence === "ANNUAL" ? "Annual" : subscription.cadence ?? "Not recorded"}</dd></div>
        <div><dt>Contract base price</dt><dd>{subscription.baseAmountCents !== null && subscription.currency
          ? price(subscription.baseAmountCents, subscription.currency) : "Not recorded"}</dd></div>
        <div><dt>Contract start</dt><dd>{date(subscription.startsAt)}</dd></div>
        <div><dt>Contract end</dt><dd>{date(subscription.endsAt)}</dd></div>
        <div><dt>Storage allowance (GB)</dt><dd>{subscription.storageAllowanceGb ?? "Not recorded"}</dd></div>
      </dl></div>
    </details>}
    <details className="workspace-disclosure">
      <summary>Usage details</summary>
      <div className="workspace-disclosure-content">
        <dl>
          <div><dt>Active organization users</dt><dd>{usage.activeUsers}</dd></div>
          <div><dt>Classified full users</dt><dd>{usage.fullUsers}</dd></div>
          <div><dt>Classified limited users</dt><dd>{usage.limitedUsers}</dd></div>
          <div><dt>Classified non-billable users</dt><dd>{usage.nonBillableUsers}</dd></div>
          <div><dt>Unclassified users</dt><dd>{usage.unclassifiedUsers}</dd></div>
          <div><dt>Recorded file storage (GB)</dt><dd>{(Number(usage.recordedStorageBytes) / 1e9)
            .toLocaleString(undefined, { maximumFractionDigits: 3 })}</dd></div>
        </dl>
        <p>Seat usage includes active, pending, and locked users. Recorded storage includes archived and quarantined files.</p>
      </div>
    </details>
    <details className="workspace-disclosure">
      <summary>Module access</summary>
      <div className="workspace-disclosure-content">
        {modules.length === 0 ? <p>No modules recorded.</p> : <div className="table-wrap">
          <table aria-label="Module access">
            <thead><tr>
              <th scope="col">Module</th>
              {subscription && <th scope="col">Plan inclusion</th>}
              <th scope="col">Current access</th>
            </tr></thead>
            <tbody>{modules.map(module => {
              const access = effectiveByKey.get(module.key);
              return <tr key={module.key}>
                <th scope="row">{module.name}</th>
                {subscription && <td>{contractedByKey.has(module.key) ? "Included" : "Outside plan"}</td>}
                <td>{access ? moduleAccessLabels[access.source] : "Unavailable"}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>}
      </div>
    </details>
    <ClientContractHistory onOpenInvoices={onOpenContractInvoices} onOpenActivity={openContractActivity}/>
    {focusedContract?<section className="module-section-stack" aria-labelledby="focused-contract-activity">
      <h3 id="focused-contract-activity" tabIndex={-1} ref={activityHeading}>Contract activity: {focusedContract.label}</h3>
      <button type="button" onClick={clearContractActivity}>Return to account-wide amendments and contracts</button>
      <ClientContractSchedule key={"schedule:"+focusedContract.id} contract={focusedContract} onOpenInvoice={onOpenInvoice}/>
      <ClientSeatAmendmentHistory key={"amendments:"+focusedContract.id} contract={focusedContract} total={amendmentSummary.total} pending={amendmentSummary.pending}/>
    </section>:<ClientSeatAmendmentHistory key="account" total={amendmentSummary.total} pending={amendmentSummary.pending}/>}

  </section>;
}

export function ClientSeatAmendmentHistory({total,pending,contract,initiallyExpanded=Boolean(contract)}:{total:number;pending:number;contract?:ContractHistoryTarget;initiallyExpanded?:boolean}) {
  const initialStatus=contract?"ALL":pending>0?"PENDING":"ALL";
  const [opened,setOpened] = useState(initiallyExpanded);
  const [status,setStatus] = useState(initialStatus);
  const [start,setStart] = useState("");
  const [end,setEnd] = useState("");
  const [applied,setApplied] = useState({status:initialStatus,start:"",end:""});
  const [page,setPage] = useState(1);
  const [filterRevision,setFilterRevision]=useState(0);
  const [dateError,setDateError]=useState("");
  const params = new URLSearchParams({status:applied.status});
  if(contract)params.set("subscriptionId",contract.id);
  if(applied.start)params.set("start",applied.start);
  if(applied.end)params.set("end",applied.end);
  const scope=params.toString();
  return <details className="workspace-disclosure" open={opened} onToggle={event=>setOpened(event.currentTarget.open)}>
    <summary>{contract?"Approved amendments for this contract":`Approved amendments (${total})${pending>0?` · ${pending} awaiting activation`:""}`}</summary>
    {opened&&<div className="workspace-disclosure-content">
      <p>Capacity and recurring charges change on activation. {contract?"Only approved amendments attached to this exact contract are shown.":"Review approved amendments across the account, including cancelled and earlier contracts."}</p>
      <form className="admin-form" onSubmit={event=>{event.preventDefault();if(start&&end&&start>end){setDateError("Enter a through date on or after the from date.");return;}setDateError("");setApplied({status,start,end});setPage(1);setFilterRevision(value=>value+1);}}>
        <label>Status<select value={status} onChange={event=>setStatus(event.target.value)}><option value="ALL">All approved</option><option value="PENDING">Awaiting activation</option><option value="ACTIVATED">Activated</option><option value="CANCELLED">Cancelled</option></select></label>
        <label>Effective from (UTC)<input type="date" value={start} max={end||"9999-12-31"} onChange={event=>setStart(event.target.value)}/></label>
        <label>Effective through (UTC)<input type="date" value={end} min={start||"0001-01-01"} max="9999-12-31" onChange={event=>setEnd(event.target.value)}/></label>
        <button type="submit">Apply filters</button>
        <button type="button" onClick={()=>{setStatus("ALL");setStart("");setEnd("");setApplied({status:"ALL",start:"",end:""});setPage(1);setDateError("");setFilterRevision(value=>value+1);}}>Clear filters</button>
      </form>
      {dateError&&<p role="alert">{dateError}</p>}
      <ClientSeatAmendmentPage key={scope+":"+page+":"+filterRevision} scope={scope} page={page} onPage={setPage}/>
    </div>}
  </details>;
}

function ClientSeatAmendmentPage({scope,page,onPage}:{scope:string;page:number;onPage:(page:number)=>void}) {
  const endpoint="/api/billing/subscription/amendments?"+scope;
  const verify=useCallback((value:unknown)=>{
    const applied=new URLSearchParams(scope);
    verifyAmendmentObservation(value,{status:applied.get("status")??"ALL",subscriptionId:applied.get("subscriptionId"),start:applied.get("start")??"",end:applied.get("end")??""},page);
  },[scope,page]);
  const {data,error,refresh}=useBillingData<{rows:Amendment[];total:number;summary:{total:number;pending:number;activated:number;cancelled:number};pageSize:number;hasMore:boolean;observedAt:string}>(endpoint+"&page="+page,verify);
  const [exporting,setExporting]=useState(false),[exportError,setExportError]=useState("");
  const exportLock=useRef(false);
  const last=data?Math.min(1000000,Math.max(1,Math.ceil(data.total/data.pageSize))):page;
  useEffect(()=>{if(page>last)onPage(last);},[page,last,onPage]);
  async function exportCsv(){
    if(exportLock.current||!data)return;exportLock.current=true;setExporting(true);setExportError("");
    try{
      const response=await fetch(endpoint+"&format=csv",{cache:"no-store"});
      if(!response.ok){const body=await response.json().catch(()=>null);throw Error(body?.error??"Unable to export approved amendments.");}
      if(!response.headers.get("content-type")?.startsWith("text/csv"))throw Error("Amendment CSV unavailable.");
      downloadCommercialCsvFile("trace-qms-approved-seat-amendments.csv",await response.blob());
    }catch(problem){setExportError(problem instanceof Error?problem.message:"Unable to export approved amendments.");}
    finally{exportLock.current=false;setExporting(false);}
  }
  if(!data||page>last)return error?<p role="alert">{error} <button type="button" onClick={refresh}>Retry</button></p>:<p role="status">Loading approved amendments…</p>;
  return <>
    <p aria-label="Approved amendment counts">Within selected contract/date scope: {data.summary.total} approved · {data.summary.pending} pending · {data.summary.activated} activated · {data.summary.cancelled} cancelled</p>
    <p>Observed <time dateTime={data.observedAt}>{new Date(data.observedAt).toLocaleString(undefined,{timeZone:"UTC"})} UTC</time>.</p>
    <p role="status">{data.total} matching approved amendments · Page {page} of {last}</p>
    <button type="button" disabled={exporting} onClick={()=>void exportCsv()}>{exporting?"Exporting…":"Export all matching amendments CSV"}</button>
    {exportError&&<p role="alert">{exportError}</p>}
    <div className="table-wrap"><table>
      <thead><tr><th scope="col">Effective date (UTC)</th><th scope="col">Full-user allowance</th><th scope="col">Previous recurring amount</th><th scope="col">Revised recurring amount</th><th scope="col">Status</th></tr></thead>
      <tbody>{data.rows.map(amendment=><tr key={amendment.id}>
        <td>{date(amendment.effectiveAt)}</td><td>{amendment.currentAllowance} → {amendment.requestedAllowance}</td>
        <td>{price(amendment.currentRecurringCents,amendment.currency)}</td>
        <td>{price(amendment.revisedRecurringCents,amendment.currency)} / {amendment.cadence==="ANNUAL"?"year":"month"}</td>
        <td>{amendment.cancelledAt?"Cancelled "+date(amendment.cancelledAt):amendment.activatedAt?"Activated "+date(amendment.activatedAt):"Approved · awaiting activation"}</td>
      </tr>)}{!data.rows.length&&<tr><td colSpan={5}>No amendments match the selected filters.</td></tr>}</tbody>
    </table></div>
    <div className="module-action-row">
      <button type="button" disabled={page<=1} onClick={()=>onPage(page-1)}>Previous page</button>
      <button type="button" disabled={!data.hasMore||page>=1000000} onClick={()=>onPage(page+1)}>Next page</button>
      <button type="button" onClick={refresh}>Refresh amendments</button>
    </div>
  </>;
}

export function ClientPaymentPanel({ embedded = false, invoiceId, onViewOutstanding,showPaymentInstructions=true,showSupportActions=true }: {
  embedded?: boolean;
  invoiceId?: string;
  onViewOutstanding?: (origin: HTMLButtonElement) => void;
  showPaymentInstructions?:boolean;showSupportActions?:boolean;
}) {
  const endpoint = "/api/billing/payment" + (invoiceId ? "?" + new URLSearchParams({ invoiceId }) : "");
  const { data, error, refresh } = useBillingData<PaymentView>(endpoint);
  const invoice = data?.invoice;
  const validReference=invoiceId?invoice?.id===invoiceId&&Boolean(invoice.invoiceNumber):!invoice;
  const content = error ? <p role="alert">{error}</p> : !data ? <p role="status">Loading payment settings…</p> : !validReference ? <p role="alert">Payment settings do not match the selected scope. Refresh before continuing.</p> : <>
    {invoice && <dl>
      <div><dt>Invoice</dt><dd>{invoice.invoiceNumber}</dd></div>
      <div><dt>Current balance due</dt><dd>{invoice.currency} {formatReceivablesAmount(invoice.remainingCents)}</dd></div>
      <div><dt>Due date (UTC)</dt><dd>{date(invoice.dueAt)}</dd></div>
    </dl>}
    {invoice?.state === "VOIDED" && <p role="status">This invoice was voided.</p>}
    {invoice?.state === "NO_BALANCE" && <p role="status">This invoice has no balance due.</p>}
    <dl>
      <div><dt>Online payments</dt><dd>{data.onlinePaymentsAvailable ? "Available" : "Unavailable"}</dd></div>
      <div><dt>Automatic payments</dt><dd>{data.autopayEnabled ? "Enabled" :
        data.autopayAvailable ? "Not enrolled" : "Unavailable"}</dd></div>
      <div><dt>Saved payment methods</dt><dd>{data.paymentMethods.length || "None"}</dd></div>
    </dl>
    {data.reason === "PAYMENT_PROVIDER_NOT_ACTIVATED" && <p>Online checkout and automatic payment enrollment are unavailable until a payment provider is activated.</p>}
    {showSupportActions && showPaymentInstructions && validReference && !data.onlinePaymentsAvailable && (!invoiceId || invoice?.state === "BALANCE_DUE") &&
      <p><BillingSupportAction target={{topic:"payment-instructions",...(invoice?{invoice:{id:invoice.id,number:invoice.invoiceNumber}}:{})}}>Ask for payment instructions</BillingSupportAction></p>}
    {showSupportActions&&validReference&&<p><BillingSupportAction target={{topic:"automatic-payments"}}>Ask about automatic payments</BillingSupportAction></p>}
  </>;
  const settings = <>
    {content}
    {onViewOutstanding && <button type="button" onClick={event => onViewOutstanding(event.currentTarget)}>View outstanding invoices</button>}
    <button type="button" disabled={!data && !error} onClick={refresh}>{error || (data && !validReference) ? "Retry payment settings" : "Refresh payment settings"}</button>
  </>;
  return embedded ? settings : <section><h2>Payment settings</h2>{settings}</section>;
}
