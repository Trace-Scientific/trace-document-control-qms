"use client";

import { VerifiedFinancialDownload } from "./verified-financial-download";

import { useEffect,useRef,useState } from "react";
import type { BillingReconciliation } from "@/lib/billing/client-reconciliation";
import { formatReceivablesAmount } from "@/lib/platform/receivables-aging";
import { billingStatementPageCount,recoverStatementPage } from "./client-billing-format";
import {verifyReconciliationObservation} from "./billing-reconciliation-observation";
import {downloadCommercialCsvFile} from "@/lib/platform/commercial-csv";
import type { StatementPeriodScope } from "./client-statement-panel";

const amount = formatReceivablesAmount;
const exceptionPageSize=100;
const exceptionCount=(data:BillingReconciliation)=>data.currencies.reduce((total,row)=>total+BigInt(row.exceptionCount),0n);
export const recoverReconciliationPage=(data:BillingReconciliation)=>recoverStatementPage(data.page,exceptionCount(data).toString(),exceptionPageSize,data.exceptions.length);
type OpenInvoice = (id: string, number: string, origin: HTMLButtonElement) => void;

export function BillingReconciliationReport({ data, busy, onPage, onOpenInvoice }: {
  data: BillingReconciliation; busy: boolean; onPage: (page: number) => void; onOpenInvoice?: OpenInvoice;
}) {
  const differences = exceptionCount(data);
  const pageCount=billingStatementPageCount(differences.toString(),exceptionPageSize);
  return <>
    <p>Observed <time dateTime={data.observedAt}>{data.observedAt.replace("T", " ").replace(/\.\d{3}Z$/, " UTC")}</time>. Internal commercial ledger comparison only; it does not confirm bank or processor settlement.</p>
    {data.currencies.length === 0 ? <p>No issued or previously issued invoices match this currency.</p> : <>
      <p role="status">{differences === 0n ? "No invoice-level differences detected in the current commercial ledger."
        : `${differences} invoice-level differences require review. Do not treat offsetting differences as reconciled.`}</p>
      <div className="table-wrap"><table>
        <caption>Period balance movements (signed amounts)</caption>
        <thead><tr>{["Currency","Opening","Invoices issued","Voids","Payments","Payment reversals","Credits","Credit reversals","Net change","Closing"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{data.currencies.map(row => <tr key={row.currency}><th scope="row">{row.currency}</th>
          {[row.openingCents,row.issuedCents,row.voidedCents,row.paymentCents,row.paymentReversalCents,row.creditCents,row.creditReversalCents,row.periodChangeCents,row.closingCents].map((value, index) => <td key={index}>{amount(value)}</td>)}</tr>)}</tbody>
      </table></div>
      <div className="table-wrap"><table>
        <caption>Bridge from statement closing to current ledger</caption>
        <thead><tr>{["Currency","Closing","Subsequent activity","All recorded events","Current ledger","Difference","Invoices checked","Invoices with differences","Absolute difference"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{data.currencies.map(row => <tr key={row.currency}><th scope="row">{row.currency}</th>
          {[row.closingCents,row.laterChangeCents,row.eventBalanceCents,row.currentBalanceCents,row.differenceCents].map((value,index) => <td key={index}>{amount(value)}</td>)}
          <td>{row.invoiceCount}</td><td>{row.exceptionCount}</td><td>{amount(row.absoluteDifferenceCents)}</td></tr>)}</tbody>
      </table></div>
      <div className="table-wrap"><table>
        <caption>Recorded activity during the selected period</caption>
        <thead><tr><th scope="col">Currency</th><th scope="col">Period events</th><th scope="col">Recorded after period end</th></tr></thead>
        <tbody>{data.currencies.map(row => <tr key={row.currency}><th scope="row">{row.currency}</th><td>{row.periodEventCount}</td><td>{row.lateRecordedCount}</td></tr>)}</tbody>
      </table></div>
      <p>Historical periods use effective dates and all events currently recorded. A payment entered after period close can affect a regenerated historical statement. Amounts remain separate by currency.</p>
    </>}
    {differences > 0n && <>
      <h4>Invoice differences</h4>
      {data.exceptions.length === 0 ? <p>No discrepancies on this page.</p> : <div className="table-wrap"><table>
        <thead><tr>{["Invoice","Currency","Status","Recorded events","Current ledger","Difference"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{data.exceptions.map(row => <tr key={row.invoiceId}>
          <th scope="row">{onOpenInvoice ? <button type="button" className="billing-inline-action" onClick={event => onOpenInvoice(row.invoiceId,row.invoiceNumber,event.currentTarget)}>{row.invoiceNumber}</button> : <a href={"/api/platform/invoices/"+encodeURIComponent(row.invoiceId)+"/document?format=print"}>{row.invoiceNumber}</a>}</th>
          <td>{row.currency}</td><td>{row.status}</td><td>{amount(row.eventBalanceCents)}</td><td>{amount(row.currentBalanceCents)}</td><td>{amount(row.differenceCents)}</td>
        </tr>)}</tbody>
      </table></div>}
      {(data.page > 1 || data.hasMore) && <nav aria-label="Reconciliation exception pages">
        <button type="button" disabled={busy || data.page === 1} onClick={() => onPage(data.page-1)}>Previous</button>
        <span>Page {data.page} of {pageCount}</span>
        <button type="button" disabled={busy || !data.hasMore || data.page >= 100} onClick={() => onPage(data.page+1)}>Next</button>
      </nav>}
      {data.hasMore && data.page === 100 && <p>Select one currency or contact billing support to narrow the discrepancies.</p>}
    </>}
  </>;
}

export function BillingReconciliationPanel({ period, customerAccountId, onOpenInvoice, revision = "" }: {
  period: StatementPeriodScope; customerAccountId?: string; onOpenInvoice?: OpenInvoice; revision?: string;
}) {
  const endpoint = customerAccountId ? "/api/platform/customers/"+encodeURIComponent(customerAccountId)+"/billing-reconciliation" : "/api/billing/reconciliation";
  const query = new URLSearchParams({ start: period.start, end: period.end, ...(period.currency ? {currency: period.currency} : {}) }).toString();
  return <ReconciliationScope key={endpoint+"?"+query} endpoint={endpoint} query={query} period={period} customerAccountId={customerAccountId} onOpenInvoice={onOpenInvoice} revision={revision}/>;
}

function ReconciliationScope({endpoint,query,period,customerAccountId,onOpenInvoice,revision}:{endpoint:string;query:string;period:StatementPeriodScope;customerAccountId?:string;onOpenInvoice?:OpenInvoice;revision:string}) {
  const [page,setPage] = useState(1), [refresh,setRefresh] = useState(0);
  const [exporting,setExporting]=useState(false),[exportError,setExportError]=useState<{key:string;message:string}|null>(null);
  const exportLock=useRef(false);
  const {start,end,currency}=period;
  const key = endpoint+"?"+query+"&page="+page+"#"+refresh+"#"+revision;
  const [result,setResult] = useState<{key:string;data?:BillingReconciliation;error?:string}>({key:""});
  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint+"?"+query+"&page="+page, {cache:"no-store",signal:controller.signal})
      .then(async response => {
        if (!response.ok) throw new Error(response.status===403?"Billing access denied.":response.status===401?"Sign in to continue.":"Unable to load reconciliation.");
        return verifyReconciliationObservation(await response.json(),{start,end,currency},page,customerAccountId);
      }).then(data => {
        if (controller.signal.aborted) return;
        const recovered=recoverReconciliationPage(data);
        if (recovered!==page) { setPage(recovered); return; }
        setResult({key,data});
      })
      .catch(error => { if (!controller.signal.aborted) setResult({key,error:error.message}); });
    return () => controller.abort();
  }, [endpoint,query,page,key,start,end,currency,customerAccountId]);
  const current = result.key===key ? result : null;
  async function exportReport(){
    if(!current?.data||exportLock.current)return;
    exportLock.current=true;setExporting(true);setExportError(null);
    try{
      const response=await fetch(endpoint+"?"+query+"&format=csv",{cache:"no-store"});
      if(!response.ok)throw Error((await response.json().catch(()=>null))?.error??"Reconciliation export unavailable.");
      if(!response.headers.get("content-type")?.startsWith("text/csv"))throw Error("Reconciliation export unavailable.");
      downloadCommercialCsvFile(`trace-qms-reconciliation-${start}-to-${end}${currency?"-"+currency:""}.csv`,await response.blob());
    }catch(problem){setExportError({key,message:problem instanceof Error?problem.message:"Reconciliation export unavailable."});}
    finally{exportLock.current=false;setExporting(false);}
  }
  return <section aria-label="Commercial ledger reconciliation">
    <h3>Commercial ledger reconciliation</h3>
    <p>{period.start} to {period.end} (UTC) · {period.currency ?? "All currencies"}</p>
    <button type="button" disabled={!current} onClick={()=>setRefresh(n=>n+1)}>Refresh reconciliation</button>
    {current?.data && <p>{customerAccountId?<button type="button" disabled={exporting} onClick={()=>void exportReport()}>{exporting?"Exporting…":"Export reconciliation CSV"}</button>:<VerifiedFinancialDownload href={endpoint+"?"+query+"&format=csv"} label="Export reconciliation CSV" scopeKey={key}/>} · Recalculates all matching currency totals and invoice differences at download time.</p>}
    {exportError?.key===key&&<p role="alert">{exportError.message}</p>}
    {!current ? <p role="status">Loading reconciliation…</p>:current.error?<p role="alert">{current.error}</p>:current.data&&<BillingReconciliationReport data={current.data} busy={false} onPage={setPage} onOpenInvoice={onOpenInvoice}/>}
  </section>;
}
