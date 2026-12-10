"use client";
import {useEffect,useRef,useState} from "react";
import {ClientSubscriptionPanel,ClientPaymentPanel} from "./client-billing-details";
import { ClientStatementPanel } from "./client-statement-panel";
import {ClientBillingContacts} from "./client-billing-contacts";
import type { ClientBillingPermission } from "@/lib/billing/client-authorization";

const sections = [
  ["overview", "Overview"], ["history", "Financial history"], ["statements", "Statements"],
  ["subscription", "Subscription"], ["settings", "Settings"],
] as const;
type BillingSection = typeof sections[number][0];
type Balance={currency:string;outstandingCents:string;overdueCents:string;netPaidCents:string;currentCents:string;days1to30Cents:string;days31to60Cents:string;days61to90Cents:string;days91to120Cents:string;over120Cents:string};
type Entry={id:string;invoiceNumber:string;currency:string;baseAmountCents?:number;amountCents?:number;remainingCents?:string;settlementStatus?:string;overdue?:boolean;issuedAt?:string;dueAt?:string;transactionAt?:string;reversedAt?:string|null};
type History={rows:Entry[];hasMore:boolean};
type Kind="INVOICES"|"PAYMENTS"|"CREDITS";
const invoiceStatuses = [
  ["OPEN", "Open"], ["PARTIAL", "Partially settled"], ["PAID", "Paid"], ["OVERDUE", "Overdue"],
  ["CREDITED", "Credited"], ["SETTLED", "Settled"], ["NO_BALANCE", "No balance"], ["VOIDED", "Voided"],
] as const;
function money(cents:string|number|undefined,currency:string){if(cents===undefined)return "—";try{return new Intl.NumberFormat(undefined,{style:"currency",currency}).format(Number(cents)/100);}catch{return currency+" "+cents+" cents";}}
function date(value?:string|null){return value?value.slice(0,10):"—";}
async function read<T>(url:string,signal:AbortSignal):Promise<T>{const response=await fetch(url,{cache:"no-store",signal});if(!response.ok)throw new Error(response.status===403?"Billing access denied":response.status===401?"Sign in to view billing":"Unable to load billing information");return (await response.json()).data as T;}
export function ClientBillingCenter({ permissions }: { permissions: readonly ClientBillingPermission[] }) {
 const canRead = permissions.includes("billing.read");
 const canEditContacts = permissions.includes("billing.contacts.manage");
 const canManagePayment = permissions.includes("billing.payment.manage");
 const canOpenSettings = canEditContacts || canManagePayment;
 const initialSection = canRead ? "overview" : "settings";
 const [section, setSection] = useState<BillingSection>(initialSection);
 const [opened, setOpened] = useState<BillingSection[]>([initialSection]);
 const historyOpened = canRead && opened.includes("history");

 function showSection(next: BillingSection) {
   setSection(next);
   setOpened(current => current.includes(next) ? current : [...current, next]);
 }
 const [balances,setBalances]=useState<Balance[]|null>(null);
 const [overviewError,setOverviewError]=useState("");
 const [kind,setKind]=useState<Kind>("INVOICES");
 const [page,setPage]=useState(1);
 const [numberDraft,setNumberDraft]=useState("");
 const [number,setNumber]=useState("");
 const [status,setStatus]=useState("");
 const [history,setHistory]=useState<History|null>(null);
 const [historyError,setHistoryError]=useState("");
 const [statementOrigin, setStatementOrigin] = useState<HTMLButtonElement | null>(null);
 const historyHeading = useRef<HTMLHeadingElement>(null);
 const focusHistory = useRef(false);
 const returnFocus = useRef<HTMLButtonElement | null>(null);
 useEffect(()=>{if(!canRead)return;const c=new AbortController();read<{balances:Balance[]}>("/api/billing/overview",c.signal).then(v=>{if(!c.signal.aborted)setBalances(v.balances);}).catch(e=>{if(!c.signal.aborted)setOverviewError(e.message);});return()=>c.abort();},[canRead]);
 useEffect(()=>{if(!historyOpened)return;const c=new AbortController();read<History>("/api/billing/history?"+new URLSearchParams({kind,page:String(page),...(number?{number}:{}),...(kind==="INVOICES"&&status?{status}:{})}).toString(),c.signal).then(v=>{if(!c.signal.aborted)setHistory(v);}).catch(e=>{if(!c.signal.aborted)setHistoryError(e.message);});return()=>c.abort();},[historyOpened,kind,page,number,status]);
 useEffect(() => {
   if (section === "history" && focusHistory.current) {
     focusHistory.current = false;
     historyHeading.current?.focus();
   }
   if (section === "statements" && returnFocus.current) {
     returnFocus.current.focus();
     returnFocus.current = null;
   }
 }, [section]);
 function navigate(nextKind:Kind,nextPage:number){if(nextKind===kind&&nextPage===page)return;setHistory(null);setHistoryError("");if(nextKind!==kind)setStatus("");setKind(nextKind);setPage(nextPage);}
 function openInvoiceHistory(nextNumber: string, nextStatus: string) {
   if (kind !== "INVOICES" || status !== nextStatus || page !== 1 || number !== nextNumber) {
     setHistory(null);
     setHistoryError("");
   }
   setKind("INVOICES");
   setStatus(nextStatus);
   setPage(1);
   setNumber(nextNumber);
   setNumberDraft(nextNumber);
   focusHistory.current = true;
   showSection("history");
 }
 const isInvoiceHistory = kind === "INVOICES";
 const hasDocuments = kind !== "CREDITS";
 const availableSections = sections.filter(([value]) => value === "settings" ? canOpenSettings : canRead);
 return <section className="client-billing-center">
   <h1>Billing &amp; subscription</h1>
   {availableSections.length === 0 && <p role="alert">Billing access denied.</p>}
   {availableSections.length > 1 && <nav className="client-billing-sections" aria-label="Billing sections">
     {availableSections.map(([value, label]) => <button key={value} type="button"
       aria-current={section === value ? "page" : undefined} aria-controls={`billing-panel-${value}`}
       onClick={() => {
         if (value !== "history") setStatementOrigin(null);
         showSection(value);
       }}>{label}</button>)}
   </nav>}
   {canRead && <>
     <div id="billing-panel-overview" hidden={section !== "overview"}>
      <h2>Account overview</h2>{overviewError?<p role="alert">{overviewError}</p>:balances===null?<p role="status">Loading balances…</p>:balances.length===0?<p>No issued invoices.</p>:balances.map(b=><section key={b.currency}><h3>{b.currency}</h3><dl><dt>Outstanding balance</dt><dd>{money(b.outstandingCents,b.currency)}</dd><dt>Past due</dt><dd>{money(b.overdueCents,b.currency)}</dd><dt>Payments received (net)</dt><dd>{money(b.netPaidCents,b.currency)}</dd></dl><details className="workspace-disclosure"><summary>Balance by age</summary><div className="workspace-disclosure-content"><table><thead><tr><th>Age</th><th>Balance</th></tr></thead><tbody>{([["Current",b.currentCents],["1–30 days",b.days1to30Cents],["31–60 days",b.days31to60Cents],["61–90 days",b.days61to90Cents],["91–120 days",b.days91to120Cents],["Over 120 days",b.over120Cents]]).map(([label,value])=><tr key={label}><th scope="row">{label}</th><td>{money(value,b.currency)}</td></tr>)}</tbody></table></div></details></section>)}
      {balances?.some(balance => Number(balance.overdueCents) > 0) &&
        <button type="button" onClick={() => {
          setStatementOrigin(null);
          openInvoiceHistory("", "OVERDUE");
        }}>View overdue invoices</button>}
      {balances!==null&&<details className="workspace-disclosure">
        <summary>Download an aging report</summary>
        <div className="workspace-disclosure-content"><a href="/api/billing/download?kind=aging">CSV</a> · <a href="/api/billing/download?kind=aging&format=print">Printable report</a> · <a href="/api/billing/download?kind=aging&format=pdf">PDF</a></div>
      </details>}
     </div>
     <div id="billing-panel-history" hidden={section !== "history"}>
       {historyOpened && <>
        <h2 ref={historyHeading} tabIndex={-1}>Financial history</h2>
        {statementOrigin && <button type="button" onClick={() => {
          returnFocus.current = statementOrigin;
          setStatementOrigin(null);
          showSection("statements");
        }}>Back to statement</button>}
        <nav aria-label="Transaction types">{(["INVOICES","PAYMENTS","CREDITS"] as const).map(k=><button type="button" key={k} aria-pressed={kind===k} onClick={()=>navigate(k,1)}>{k==="INVOICES"?"Invoices":k==="PAYMENTS"?"Payments":"Credits"}</button>)}</nav>
        <form onSubmit={e=>{e.preventDefault();const next=numberDraft.trim();if(next===number&&page===1)return;setHistory(null);setHistoryError("");setNumber(next);setPage(1);}}><label>Invoice number <input value={numberDraft} onChange={e=>setNumberDraft(e.target.value)} pattern="[0-9]{1,19}" maxLength={19} inputMode="numeric" placeholder="Exact invoice number"/></label><button type="submit">Search</button><button type="button" onClick={()=>{setNumberDraft("");if(number||status||page!==1){setHistory(null);setHistoryError("");setNumber("");setStatus("");setPage(1);}}}>Clear filters</button>{kind==="INVOICES"&&<label>Invoice status <select value={status} onChange={e=>{setHistory(null);setHistoryError("");setStatus(e.target.value);setPage(1);}}><option value="">All statuses</option>{invoiceStatuses.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>}</form>
        {historyError ? <p role="alert">{historyError}</p> : history === null ? <p role="status">Loading history…</p> :
          history.rows.length === 0 ? <p>{isInvoiceHistory && status === "OVERDUE" ? "No overdue invoices match." : "No records on this page."}</p> :
          <div className="table-wrap">
            <table>
              <thead><tr>
                <th scope="col">Invoice</th>
                <th scope="col">{isInvoiceHistory ? "Issued (UTC)" : "Date (UTC)"}</th>
                {isInvoiceHistory && <th scope="col">Due (UTC)</th>}
                <th scope="col">Amount</th>
                <th scope="col">Status</th>
                {isInvoiceHistory && <th scope="col">Balance due</th>}
                {hasDocuments && <th scope="col">Document</th>}
              </tr></thead>
              <tbody>{history.rows.map(row => {
                const download = "/api/billing/download?" + new URLSearchParams({
                  kind: isInvoiceHistory ? "invoice" : "receipt", id: row.id,
                });
                const invoiceStatus = invoiceStatuses.find(([value]) => value === row.settlementStatus)?.[1] ?? "—";
                return <tr key={row.id}>
                  <th scope="row">{row.invoiceNumber}</th>
                  <td>{date(row.issuedAt ?? row.transactionAt)}</td>
                  {isInvoiceHistory && <td>{date(row.dueAt)}</td>}
                  <td>{money(row.baseAmountCents ?? row.amountCents, row.currency)}</td>
                  <td>{isInvoiceHistory ? invoiceStatus + (row.overdue ? " · Overdue" : "") : row.reversedAt ? "Reversed" : "Recorded"}</td>
                  {isInvoiceHistory && <td>{money(row.remainingCents, row.currency)}</td>}
                  {hasDocuments && <td>
                    <details>
                      <summary aria-label={`Downloads for invoice ${row.invoiceNumber}`}>Downloads</summary>
                      <p><a href={download}>CSV</a> · <a href={download + "&format=print"}>Print</a> ·
                        {" "}<a href={download + "&format=pdf"}>PDF</a></p>
                    </details>
                  </td>}
                </tr>;
              })}</tbody>
            </table>
          </div>}
        <p><button type="button" disabled={page===1} onClick={()=>navigate(kind,page-1)}>Previous</button> Page {page} <button type="button" disabled={!history?.hasMore||page>=10000} onClick={()=>navigate(kind,page+1)}>Next</button></p>
       </>}
     </div>
     <div id="billing-panel-statements" hidden={section !== "statements"}>
       {opened.includes("statements") && <ClientStatementPanel onOpenInvoice={(invoiceNumber, origin) => {
         setStatementOrigin(origin);
         openInvoiceHistory(invoiceNumber, "");
       }} />}
     </div>
     <div id="billing-panel-subscription" hidden={section !== "subscription"}>
       {opened.includes("subscription") && <ClientSubscriptionPanel />}
     </div>
   </>}
   {canOpenSettings && <div id="billing-panel-settings" hidden={section !== "settings"}>
     {opened.includes("settings") && <>
       {canEditContacts && <ClientBillingContacts />}
       {canManagePayment && <ClientPaymentPanel />}
     </>}
   </div>}
 </section>;
}
