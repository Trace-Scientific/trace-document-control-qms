"use client";
import {useEffect,useRef,useState} from "react";
import {ClientSubscriptionPanel,ClientPaymentPanel} from "./client-billing-details";
import { ClientStatementPanel } from "./client-statement-panel";
import {ClientBillingContacts} from "./client-billing-contacts";
import type { ClientBillingPermission } from "@/lib/billing/client-authorization";
import { clientAgingBuckets, type ClientAgingBucket } from "@/lib/billing/client-aging-buckets";

const sections = [
  ["overview", "Overview"], ["history", "Financial history"], ["statements", "Statements"],
  ["subscription", "Subscription"], ["settings", "Settings"],
] as const;
type BillingSection = typeof sections[number][0];
type Balance={currency:string;outstandingCents:string;overdueCents:string;netPaidCents:string;ytdNetPaidCents:string;netCreditCents:string;currentCents:string;days1to30Cents:string;days31to60Cents:string;days61to90Cents:string;days91to120Cents:string;over120Cents:string};
type Entry={id:string;invoiceNumber:string;currency:string;baseAmountCents?:number;amountCents?:number;remainingCents?:string;settlementStatus?:string;overdue?:boolean;issuedAt?:string;dueAt?:string;transactionAt?:string;reversedAt?:string|null};
type History={rows:Entry[];hasMore:boolean};
const transactionTypes = [
  ["INVOICES", "Invoices"], ["PAYMENTS", "Payments"], ["CREDITS", "Credits"],
] as const;
type Kind = typeof transactionTypes[number][0];
type InvoiceScope = { currency: string; agingBucket?: ClientAgingBucket };
const emptyDates = { start: "", end: "" };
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
 const [paymentSettingsOpened, setPaymentSettingsOpened] = useState(false);
 const historyOpened = canRead && opened.includes("history");

 function showSection(next: BillingSection) {
   setSection(next);
   setOpened(current => current.includes(next) ? current : [...current, next]);
 }
 const [balances,setBalances]=useState<Balance[]|null>(null);
 const [overviewError,setOverviewError]=useState("");
 const [overviewRefresh,setOverviewRefresh]=useState(0);
 const [historyRefresh,setHistoryRefresh]=useState(0);
 const [kind,setKind]=useState<Kind>("INVOICES");
 const [page,setPage]=useState(1);
 const [numberDraft,setNumberDraft]=useState("");
 const [number,setNumber]=useState("");
 const [status,setStatus]=useState("");
 const [dates, setDates] = useState(emptyDates);
 const [draftDates, setDraftDates] = useState(emptyDates);
 const [dateError, setDateError] = useState("");
 const [invoiceScope, setInvoiceScope] = useState<InvoiceScope | null>(null);
 const [history,setHistory]=useState<History|null>(null);
 const [historyError,setHistoryError]=useState("");
 const [statementOrigin, setStatementOrigin] = useState<HTMLButtonElement | null>(null);
 const historyHeading = useRef<HTMLHeadingElement>(null);
 const numberInput = useRef<HTMLInputElement>(null);
 const focusHistory = useRef(false);
 const returnFocus = useRef<HTMLButtonElement | null>(null);
 useEffect(()=>{if(!canRead)return;const c=new AbortController();read<{balances:Balance[]}>("/api/billing/overview",c.signal).then(v=>{if(!c.signal.aborted)setBalances(v.balances);}).catch(e=>{if(!c.signal.aborted)setOverviewError(e.message);});return()=>c.abort();},[canRead,overviewRefresh]);
 useEffect(()=>{
   if(!historyOpened)return;
   const c=new AbortController();
   const params = new URLSearchParams({ kind, page: String(page), ...(number ? { number } : {}) });
   if (dates.start) params.set("start", dates.start);
   if (dates.end) params.set("end", dates.end);
   if (kind === "INVOICES") {
     if (status) params.set("status", status);
     if (invoiceScope) {
       params.set("currency", invoiceScope.currency);
       if (invoiceScope.agingBucket) params.set("agingBucket", invoiceScope.agingBucket);
     }
   }
   read<History>("/api/billing/history?" + params,c.signal)
     .then(v=>{if(!c.signal.aborted)setHistory(v);}).catch(e=>{if(!c.signal.aborted)setHistoryError(e.message);});
   return()=>c.abort();
 },[historyOpened,kind,page,number,status,invoiceScope,dates,historyRefresh]);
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
 function navigate(nextKind:Kind,nextPage:number){if(nextKind===kind&&nextPage===page)return;setHistory(null);setHistoryError("");if(nextKind!==kind){setStatus("");setInvoiceScope(null);}setKind(nextKind);setPage(nextPage);}
 function showInvoiceActivity(nextKind: Kind, nextNumber: string, nextStatus = "", nextScope: InvoiceScope | null = null) {
   const scopeChanged = nextScope?.currency !== invoiceScope?.currency || nextScope?.agingBucket !== invoiceScope?.agingBucket;
   if (kind !== nextKind || status !== nextStatus || page !== 1 || number !== nextNumber || scopeChanged || dates.start || dates.end) {
     setHistory(null);
     setHistoryError("");
   }
   if (dates.start || dates.end) setDates(emptyDates);
   setDraftDates(emptyDates);
   setDateError("");
   setKind(nextKind);
   setStatus(nextStatus);
   if (scopeChanged) setInvoiceScope(nextScope);
   setPage(1);
   setNumber(nextNumber);
   setNumberDraft(nextNumber);
   if (section === "history") {
     historyHeading.current?.focus();
   } else {
     focusHistory.current = true;
     showSection("history");
   }
 }
 const isInvoiceHistory = kind === "INVOICES";
 const activeStatus = invoiceStatuses.find(([value]) => value === status)?.[1];
 const transactionLabel = transactionTypes.find(([value]) => value === kind)![1].toLowerCase();
 const emptyHistory = number ? `No ${transactionLabel} found for invoice ${number}.`
   : invoiceScope?.agingBucket ? "No outstanding invoices match this aging range."
     : status === "OVERDUE" ? "No overdue invoices match."
       : `No ${transactionLabel} on this page.`;
 const agingLabel = clientAgingBuckets.find(bucket => bucket.key === invoiceScope?.agingBucket)?.label;
 const dateLabel = dates.start && dates.end ? `${dates.start} to ${dates.end} (UTC)`
   : dates.start ? `From ${dates.start} (UTC)` : dates.end ? `Through ${dates.end} (UTC)` : "";
 const hasFilters = Boolean(number || status || invoiceScope || dateLabel);
 const hasDocuments = kind !== "CREDITS";
 const availableSections = sections.filter(([value]) => value === "settings" ? canOpenSettings : canRead);
 const settingsLabel = canEditContacts && canManagePayment ? "Settings"
   : canEditContacts ? "Billing contacts" : "Payment settings";
 return <section className="client-billing-center">
   <h1>Billing &amp; subscription</h1>
   {availableSections.length === 0 && <p role="alert">Billing access denied.</p>}
   {availableSections.length > 1 && <nav className="client-billing-sections" aria-label="Billing sections">
     {availableSections.map(([value, label]) => <button key={value} type="button"
       aria-current={section === value ? "page" : undefined} aria-controls={`billing-panel-${value}`}
       onClick={() => {
         if (value !== "history") setStatementOrigin(null);
         showSection(value);
       }}>{value === "settings" ? settingsLabel : label}</button>)}
   </nav>}
   {canRead && <>
     <div id="billing-panel-overview" hidden={section !== "overview"}>
      <h2>Account overview</h2>
      <button type="button" disabled={balances===null&&!overviewError} onClick={()=>{setBalances(null);setOverviewError("");setOverviewRefresh(value=>value+1);}}>Refresh balances</button>
      {overviewError ? <p role="alert">{overviewError}</p> : balances === null ? <p role="status">Loading balances…</p> :
        balances.length === 0 ? <p>No issued invoices.</p> : balances.map(balance => <section key={balance.currency}>
          <h3>{balance.currency}</h3>
          <dl>
            <div><dt>Outstanding balance</dt><dd>{money(balance.outstandingCents, balance.currency)}</dd></div>
            <div><dt>Past due</dt><dd>{Number(balance.overdueCents) > 0
              ? <button type="button" className="billing-inline-action"
                aria-label={`View overdue ${balance.currency} invoices`}
                onClick={() => {
                  setStatementOrigin(null);
                  showInvoiceActivity("INVOICES", "", "OVERDUE", { currency: balance.currency });
                }}>{money(balance.overdueCents, balance.currency)}</button>
              : money(balance.overdueCents, balance.currency)}</dd></div>
            <div><dt>Current balance</dt><dd>{money(balance.currentCents, balance.currency)}</dd></div>
            <div><dt>Payments received (net)</dt><dd>{money(balance.netPaidCents, balance.currency)}</dd></div>
            <div><dt>Year-to-date payments (net, UTC)</dt><dd>{money(balance.ytdNetPaidCents, balance.currency)}</dd></div>
            <div><dt>Credits applied (net)</dt><dd>{money(balance.netCreditCents, balance.currency)}</dd></div>
          </dl>
          <details className="workspace-disclosure">
            <summary>Balance by age</summary>
            <div className="workspace-disclosure-content"><table>
              <thead><tr><th scope="col">Age</th><th scope="col">Balance</th></tr></thead>
              <tbody>{clientAgingBuckets.map(bucket => <tr key={bucket.key}>
                <th scope="row">{bucket.label}</th>
                <td>{Number(balance[bucket.amount]) > 0
                  ? <button type="button" className="billing-inline-action"
                    aria-label={`View ${balance.currency} invoices, ${bucket.label}`}
                    onClick={() => {
                      setStatementOrigin(null);
                      showInvoiceActivity("INVOICES", "", "", { currency: balance.currency, agingBucket: bucket.key });
                    }}>{money(balance[bucket.amount], balance.currency)}</button>
                  : money(balance[bucket.amount], balance.currency)}</td>
              </tr>)}</tbody>
            </table></div>
          </details>
        </section>)}
      {balances!==null&&<details className="workspace-disclosure">
        <summary>Download an aging report</summary>
        <div className="workspace-disclosure-content"><a href="/api/billing/download?kind=aging">CSV</a> · <a href="/api/billing/download?kind=aging&format=print">Printable report</a> · <a href="/api/billing/download?kind=aging&format=pdf">PDF</a></div>
      </details>}
     </div>
     <div id="billing-panel-history" hidden={section !== "history"}>
       {historyOpened && <>
        <h2 ref={historyHeading} tabIndex={-1}>Financial history</h2>
        <button type="button" disabled={history===null&&!historyError} onClick={()=>{setHistory(null);setHistoryError("");setHistoryRefresh(value=>value+1);}}>Refresh history</button>
        {statementOrigin && <button type="button" onClick={() => {
          returnFocus.current = statementOrigin;
          setStatementOrigin(null);
          showSection("statements");
        }}>Back to statement</button>}
        <nav aria-label="Transaction types">{transactionTypes.map(([value, label]) =>
          <button type="button" key={value} aria-pressed={kind === value} onClick={() => navigate(value, 1)}>{label}</button>
        )}</nav>
        {invoiceScope && <p role="status">Invoice balances · {invoiceScope.currency}{agingLabel && ` · ${agingLabel}`}</p>}
        <form onSubmit={event => {
          event.preventDefault();
          const next = numberDraft.trim();
          if (next === number && page === 1) return;
          setHistory(null);
          setHistoryError("");
          setNumber(next);
          setPage(1);
        }}>
          <label>Invoice number <input ref={numberInput} value={numberDraft} onChange={event => setNumberDraft(event.target.value)}
            pattern="[0-9]{1,19}" maxLength={19} inputMode="numeric" /></label>
          <button type="submit">Search</button>
          {(numberDraft || hasFilters || draftDates.start || draftDates.end || dateError) && <button type="button" onClick={() => {
            setNumberDraft("");
            setDraftDates(emptyDates);
            setDateError("");
            if (hasFilters) {
              setHistory(null);
              setHistoryError("");
              setNumber("");
              setStatus("");
              setInvoiceScope(null);
              setDates(emptyDates);
              setPage(1);
            }
            numberInput.current?.focus();
          }}>Clear filters</button>}
        </form>
        <details className="workspace-disclosure">
          <summary>Filters{activeStatus && ` · ${activeStatus}`}{dateLabel && ` · ${dateLabel}`}</summary>
          <div className="workspace-disclosure-content">
            {isInvoiceHistory && <label>Invoice status <select value={status} onChange={event => {
              setHistory(null);
              setHistoryError("");
              setStatus(event.target.value);
              setPage(1);
            }}>
              <option value="">All statuses</option>
              {invoiceStatuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>}
            <form onSubmit={event => {
              event.preventDefault();
              if (draftDates.start && draftDates.end && draftDates.start > draftDates.end) {
                setDateError("Enter an end date on or after the start date.");
                return;
              }
              if (draftDates.start === dates.start && draftDates.end === dates.end) return;
              setHistory(null);
              setHistoryError("");
              setDates(draftDates);
              setPage(1);
            }}>
              <label>From date (UTC) <input type="date" max="9999-12-31" value={draftDates.start} onChange={event => {
                setDraftDates({ ...draftDates, start: event.target.value });
                setDateError("");
              }} /></label>
              <label>Through date (UTC) <input type="date" max="9999-12-31" value={draftDates.end} onChange={event => {
                setDraftDates({ ...draftDates, end: event.target.value });
                setDateError("");
              }} /></label>
              <button type="submit">Apply dates</button>
            </form>
            {dateError && <p role="alert">{dateError}</p>}
          </div>
        </details>
        {historyError ? <p role="alert">{historyError}</p> : history === null ? <p role="status">Loading history…</p> :
          history.rows.length === 0 ? <p>{emptyHistory}</p> :
          <div className="table-wrap">
            <table>
              <thead><tr>
                <th scope="col">Invoice</th>
                <th scope="col">{isInvoiceHistory ? "Issued (UTC)" : "Date (UTC)"}</th>
                {isInvoiceHistory && <th scope="col">Due (UTC)</th>}
                <th scope="col">Amount</th>
                <th scope="col">Status</th>
                {isInvoiceHistory && <th scope="col">Balance due</th>}
                {hasDocuments && <th scope="col">{isInvoiceHistory ? "Actions" : "Receipt"}</th>}
              </tr></thead>
              <tbody>{history.rows.map(row => {
                const download = "/api/billing/download?" + new URLSearchParams({
                  kind: isInvoiceHistory ? "invoice" : "receipt", id: row.id,
                });
                const invoiceStatus = invoiceStatuses.find(([value]) => value === row.settlementStatus)?.[1] ?? "—";
                return <tr key={row.id}>
                  <th scope="row">{isInvoiceHistory ? row.invoiceNumber :
                    <button type="button" className="billing-inline-action" aria-label={`Open invoice ${row.invoiceNumber}`}
                      onClick={() => showInvoiceActivity("INVOICES", row.invoiceNumber)}>{row.invoiceNumber}</button>}
                  </th>
                  <td>{date(row.issuedAt ?? row.transactionAt)}</td>
                  {isInvoiceHistory && <td>{date(row.dueAt)}</td>}
                  <td>{money(row.baseAmountCents ?? row.amountCents, row.currency)}</td>
                  <td>{isInvoiceHistory ? invoiceStatus + (row.overdue ? " · Overdue" : "") : row.reversedAt ? "Reversed" : "Recorded"}</td>
                  {isInvoiceHistory && <td>{money(row.remainingCents, row.currency)}</td>}
                  {hasDocuments && <td>
                    <details>
                      <summary aria-label={`${isInvoiceHistory ? "Actions" : "Receipt downloads"} for invoice ${row.invoiceNumber}`}>
                        {isInvoiceHistory ? "Actions" : "Downloads"}
                      </summary>
                      {isInvoiceHistory && <ul>
                        <li><button type="button" className="billing-inline-action"
                          onClick={() => showInvoiceActivity("PAYMENTS", row.invoiceNumber)}>View payments</button></li>
                        <li><button type="button" className="billing-inline-action"
                          onClick={() => showInvoiceActivity("CREDITS", row.invoiceNumber)}>View credits</button></li>
                      </ul>}
                      <p><a href={download}>CSV</a> · <a href={download + "&format=print"}>Print</a> ·
                        {" "}<a href={download + "&format=pdf"}>PDF</a></p>
                    </details>
                  </td>}
                </tr>;
              })}</tbody>
            </table>
          </div>}
        {(page > 1 || history?.hasMore) && <nav aria-label="Financial history pages">
          <button type="button" disabled={page === 1} onClick={() => navigate(kind, page - 1)}>Previous</button>
          <p>Page {page}</p>
          <button type="button" disabled={!history?.hasMore || page >= 10000} onClick={() => navigate(kind, page + 1)}>Next</button>
        </nav>}
       </>}
     </div>
     <div id="billing-panel-statements" hidden={section !== "statements"}>
       {opened.includes("statements") && <ClientStatementPanel onOpenInvoice={(invoiceNumber, origin) => {
         setStatementOrigin(origin);
         showInvoiceActivity("INVOICES", invoiceNumber);
       }} />}
     </div>
     <div id="billing-panel-subscription" hidden={section !== "subscription"}>
       {opened.includes("subscription") && <ClientSubscriptionPanel />}
     </div>
   </>}
   {canOpenSettings && <div id="billing-panel-settings" hidden={section !== "settings"}>
     {opened.includes("settings") && <>
       {canEditContacts && <ClientBillingContacts />}
       {canManagePayment && (canEditContacts ? <details className="workspace-disclosure" onToggle={event => {
         if (event.currentTarget.open) setPaymentSettingsOpened(true);
       }}>
         <summary>Payment settings</summary>
         {paymentSettingsOpened && <div className="workspace-disclosure-content"><ClientPaymentPanel embedded /></div>}
       </details> : <ClientPaymentPanel />)}
     </>}
   </div>}
 </section>;
}
