"use client";

import { VerifiedFinancialDownload } from "./verified-financial-download";
import {useEffect,useRef,useState} from "react";
import type {ContractHistoryTarget} from "./client-contract-history";
import {ClientSubscriptionPanel,ClientPaymentPanel} from "./client-billing-details";
import { BillingDatePreset } from "./billing-date-preset";
import { ClientStatementPanel, type StatementPeriodScope } from "./client-statement-panel";
import type { BillingSettlementTotals, ClientInvoiceHistoryTotals } from "@/lib/billing/client-history";
import { formatReceivablesAmount } from "@/lib/platform/receivables-aging";
import { BillingSettlementTotalsTable } from "./billing-settlement-totals-table";
import { ClientInvoiceDetail } from "./client-invoice-detail";
import { ClientSettlementDetail, type SettlementTarget } from "./client-settlement-detail";
import {BillingSupportProvider} from "./billing-support-composer";
import { ClientBillingRequestsPanel } from "./client-billing-requests";
import { billingHistoryPageCount, date, invoiceStatuses, money, upcomingInvoiceDates } from "./client-billing-format";
import {ClientBillingContacts} from "./client-billing-contacts";
import type { ClientBillingPermission } from "@/lib/billing/client-authorization";
import { clientAgingBuckets, type ClientAgingBucket } from "@/lib/billing/client-aging-buckets";
import {assertBillingHistoryPage,billingHistoryRequestKey,matchingHistoryObservation,verifyBillingHistoryCsv,verifyBillingOverview,type BillingOverview,type HistoryObservation} from "./client-billing-history-observation";
import { downloadCommercialCsvFile } from "@/lib/platform/commercial-csv";

const sections = [
  ["overview", "Overview"], ["history", "Financial history"], ["statements", "Statements"],
  ["subscription", "Subscription"], ["requests", "Billing requests"], ["settings", "Settings"],
] as const;
type BillingSection = typeof sections[number][0];
const collectionShortcuts = [
 ["outstandingCents", "Outstanding invoices across all currencies", "OUTSTANDING"],
 ["overdueCents", "Past-due invoices across all currencies", "OVERDUE"],
 ["dueSoonCents", "Invoices due in the next 30 days", "UPCOMING"],
] as const;
type CollectionShortcut = typeof collectionShortcuts[number][2];
const billingHelp: Record<BillingSection, string> = {
 overview: "Select an outstanding balance, past-due amount, or aging range to see the matching invoices.",
 history: "Select an invoice number to see its balance and documents. The CSV includes every row matching the applied filters.",
 statements: "Choose a period to see opening, closing, and running balances. Review commercial ledger reconciliation for signed movements and invoice-level differences. Reversals appear as separate transactions.",
 subscription: "Review your plan, licensed modules, account capacity, and renewal information.",
 requests: "Track billing questions and published responses without leaving the Billing Center.",
 settings: "The settings shown here depend on your billing permissions and account configuration.",
};
type Entry={id:string;invoiceId?:string;invoiceNumber:string;currency:string;baseAmountCents?:number;amountCents?:number;netAmountCents?:number;method?:string|null;remainingCents?:string;settlementStatus?:string;overdue?:boolean;issuedAt?:string;dueAt?:string;transactionAt?:string;reversedAt?:string|null};
type History={kind:Kind;rows:Entry[];hasMore:boolean;page:number;pageSize:number;matchingRows:string;observedAt:string;totals?:BillingSettlementTotals[];invoiceTotals?:ClientInvoiceHistoryTotals[]};
const transactionTypes = [
  ["INVOICES", "Invoices"], ["PAYMENTS", "Payments"], ["CREDITS", "Credits"],
] as const;
type Kind = typeof transactionTypes[number][0];
const activityStatuses = [["RECORDED", "Recorded"], ["REVERSED", "Reversed"]] as const;
type HistoryScope = { currency?: string; agingBucket?: ClientAgingBucket; contract?: ContractHistoryTarget };
type HistoryDates = { basis: "transaction" | "due"; start: string; end: string };
const emptyDates: HistoryDates = { basis: "transaction", start: "", end: "" };
type InvoiceSort = "" | "DUE_ASC";
type HistoryInvoice = { id: string; number: string };
type HistoryOptions = {
 status?: string;
 scope?: HistoryScope | null;
 dates?: HistoryDates;
 sort?: InvoiceSort;
 invoice?: HistoryInvoice | null;
 sourceTrigger?: HTMLButtonElement;
};
type ActivityOrigin = {
 kind: Kind; page: number; number: string; numberDraft: string; status: string;
 dates: HistoryDates; draftDates: HistoryDates; dateError: string; sort: InvoiceSort;
 scope: HistoryScope | null; invoice: HistoryInvoice | null;
} & ({ section: "statements" | "requests" | "subscription"; trigger: HTMLButtonElement } | { section: "history" });
async function read<T>(url:string,signal:AbortSignal):Promise<T>{const response=await fetch(url,{cache:"no-store",signal});if(!response.ok)throw new Error(response.status===403?"Billing access denied":response.status===401?"Sign in to view billing":"Unable to load billing information");return (await response.json()).data as T;}
export function ClientBillingCenter({ permissions, linkedInvoiceId, linkedTransaction }: {
 permissions: readonly ClientBillingPermission[];
 linkedInvoiceId?: string;
 linkedTransaction?: SettlementTarget;
}) {
 const canRead = permissions.includes("billing.read");
 const canEditContacts = permissions.includes("billing.contacts.manage");
 const canManagePayment = permissions.includes("billing.payment.manage");
 const canOpenSettings = canEditContacts || canManagePayment;
 const initialInvoice = canRead ? linkedInvoiceId : undefined;
 const initialTransaction = canRead ? linkedTransaction : undefined;
 const initialRecord = initialInvoice || initialTransaction;
 const initialSection = canRead ? initialRecord ? "history" : "overview" : "settings";
 const [section, setSection] = useState<BillingSection>(initialSection);
 const [opened, setOpened] = useState<BillingSection[]>(initialRecord ? [] : [initialSection]);
 const [paymentSettingsOpened, setPaymentSettingsOpened] = useState(false);
 const historyOpened = canRead && opened.includes("history");
 const loadOverview = canRead && (!initialRecord || historyOpened || opened.includes("overview") || opened.includes("statements"));

 function showSection(next: BillingSection) {
   setSection(next);
   setOpened(current => current.includes(next) ? current : [...current, next]);
 }
 const [overviewResult,setOverviewResult]=useState<{revision:number;data:BillingOverview}|null>(null);
 const [agingReportCurrency, setAgingReportCurrency] = useState("");
 const [overviewAgingBucket, setOverviewAgingBucket] = useState<ClientAgingBucket | "">("");
 const [overviewFailure,setOverviewFailure]=useState<{revision:number;error:string}|null>(null);
 const [overviewRefresh,setOverviewRefresh]=useState(0);
 const overview=canRead&&overviewResult?.revision===overviewRefresh?overviewResult.data:null;
 const balances=overview?.balances??null,balancesObservedAt=overview?.observedAt??"",historyCurrencies=overview?.historyCurrencies??[];
 const overviewError=overviewFailure?.revision===overviewRefresh?overviewFailure.error:"";
 const [historyRefresh,setHistoryRefresh]=useState(0);
 const [kind,setKind]=useState<Kind>(initialTransaction?.kind === "receipt" ? "PAYMENTS" : initialTransaction?.kind === "credit" ? "CREDITS" : "INVOICES");
 const [page,setPage]=useState(1);
 const [numberDraft,setNumberDraft]=useState("");
 const [number,setNumber]=useState("");
 const [status,setStatus]=useState("");
 const [invoiceSort, setInvoiceSort] = useState<InvoiceSort>("");
 const [dates, setDates] = useState(emptyDates);
 const [draftDates, setDraftDates] = useState(emptyDates);
 const [dateError, setDateError] = useState("");
 const [historyScope, setHistoryScope] = useState<HistoryScope | null>(null);
 const [historyInvoice, setHistoryInvoice] = useState<HistoryInvoice | null>(null);
 const [historyResult,setHistoryResult]=useState<HistoryObservation<History>|null>(null);
 const exportInProgress=useRef<AbortController|null>(null);
 const [exportingHistory, setExportingHistory] = useState<"details" | "totals" | null>(null);
 const [historyExportNotice,setHistoryExportNotice]=useState<{query:string;message:string}|null>(null);
 const [historyExportError, setHistoryExportError] = useState<{ query: string; message: string } | null>(null);
 const [historyFailure,setHistoryFailure]=useState<HistoryObservation<string>|null>(null);
 const [selectedInvoice, setSelectedInvoice] = useState<{ id: string; number?: string; contract?:ContractHistoryTarget } | null>(
   initialInvoice ? { id: initialInvoice } : null,
 );
 const [selectedSettlement, setSelectedSettlement] = useState<SettlementTarget | null>(initialTransaction ?? null);
 const settlementOrigin = useRef<HTMLButtonElement | null>(null);
 const settlementReturnFocus = useRef<HTMLButtonElement | null>(null);
 const invoiceOrigin = useRef<HTMLButtonElement | null>(null);
 const invoiceReturnFocus = useRef<HTMLButtonElement | null>(null);
 const [activityOrigin, setActivityOrigin] = useState<ActivityOrigin | null>(null);
 const [collectionOrigin, setCollectionOrigin] = useState<{
   section: "overview" | "settings"; trigger: HTMLButtonElement;
 } | null>(null);
 const overviewHeading = useRef<HTMLHeadingElement>(null);
 const historyHeading = useRef<HTMLHeadingElement>(null);
 const numberInput = useRef<HTMLInputElement>(null);
 const focusHistory = useRef(false);
 const returnFocus = useRef<HTMLButtonElement | null>(null);
 useEffect(() => {
   if (!loadOverview) return;
   const controller = new AbortController();
   read<unknown>("/api/billing/overview", controller.signal)
     .then(result => {
       if (controller.signal.aborted) return;
       const verified=verifyBillingOverview(result);
       setOverviewResult({revision:overviewRefresh,data:verified});
       setAgingReportCurrency(previous => verified.balances.some(balance => balance.currency === previous) ? previous : "");
     }).catch(error => {
       if (!controller.signal.aborted) setOverviewFailure({revision:overviewRefresh,error:error instanceof Error?error.message:"Unable to verify billing overview"});
     });
   return () => controller.abort();
 }, [loadOverview, overviewRefresh]);
 const params = new URLSearchParams({ kind });
 if (historyInvoice) params.set("invoiceId", historyInvoice.id);
 else if (number) params.set("number", number);
 if (dates.start) params.set(dates.basis === "due" ? "dueStart" : "start", dates.start);
 if (dates.end) params.set(dates.basis === "due" ? "dueEnd" : "end", dates.end);
 if (historyScope?.contract) params.set("subscriptionId",historyScope.contract.id);
 if (historyScope?.currency) params.set("currency", historyScope.currency);
 if (status) params.set("status", status);
 if (kind === "INVOICES") {
   if (invoiceSort) params.set("sort", invoiceSort);
   if (historyScope?.agingBucket) params.set("agingBucket", historyScope.agingBucket);
 }
 const historyFilterQuery = params.toString();
 const historyRequestKey=billingHistoryRequestKey(historyFilterQuery,page,historyRefresh);
 // Never render previous rows, totals, downloads or errors for a different applied request.
 const history=matchingHistoryObservation(historyResult,historyRequestKey);
 const historyError=matchingHistoryObservation(historyFailure,historyRequestKey)??"";
 useEffect(()=>{
   if(!historyOpened)return;
   const c=new AbortController();
   const params = new URLSearchParams(historyFilterQuery);
   params.set("page", String(page));
   read<History>("/api/billing/history?" + params,c.signal)
     .then(v=>{
       if(c.signal.aborted)return;
       assertBillingHistoryPage(v,historyFilterQuery,page);
       const lastPage=billingHistoryPageCount(v.matchingRows,v.pageSize);
       if(v.page>lastPage){setPage(lastPage);return;}
       setHistoryResult({key:historyRequestKey,data:v});
     }).catch(e=>{if(!c.signal.aborted)setHistoryFailure({key:historyRequestKey,data:e instanceof Error?e.message:"Unable to load billing history"});});
   return()=>c.abort();
 },[historyOpened,historyFilterQuery,page,historyRequestKey]);
 useEffect(()=>()=>exportInProgress.current?.abort(),[historyRequestKey,section,canRead]);
 useEffect(() => {
   if (section === "history" && !selectedInvoice && !selectedSettlement && focusHistory.current) {
     focusHistory.current = false;
     historyHeading.current?.focus();
   }
   if (section !== "history" && returnFocus.current) {
     const trigger = returnFocus.current;
     returnFocus.current = null;
     if (trigger.isConnected) trigger.focus();
     else if (section === "overview") overviewHeading.current?.focus();
   }
 }, [section, selectedInvoice, selectedSettlement]);
 useEffect(() => {
   if (!selectedInvoice && invoiceReturnFocus.current) {
     const trigger=invoiceReturnFocus.current;
     invoiceReturnFocus.current = null;
     if(trigger.isConnected)trigger.focus();
     else if(section==="history")historyHeading.current?.focus();
   }
 }, [selectedInvoice,section]);
 useEffect(() => {
   if (!selectedSettlement && settlementReturnFocus.current) {
     const trigger = settlementReturnFocus.current;
     settlementReturnFocus.current = null;
     if (trigger.isConnected) trigger.focus();
     else if (section === "history") historyHeading.current?.focus();
   }
 }, [selectedSettlement, section]);
 function openSettlement(target: SettlementTarget, source: HTMLButtonElement) {
   settlementOrigin.current = source;
   setSelectedSettlement(target);
 }
 function closeSettlement() {
   if (selectedSettlement && !settlementOrigin.current) { focusHistory.current = true; showSection("history"); }
   settlementReturnFocus.current = settlementOrigin.current;
   settlementOrigin.current = null;
   setSelectedSettlement(null);
 }
 async function exportHistory(scope: "details" | "totals") {
   if (exportInProgress.current||!history||historyError||!canRead) return;
   const controller=new AbortController();
   exportInProgress.current=controller;
   setExportingHistory(scope);
   setHistoryExportError(null);setHistoryExportNotice(null);
   try {
     const query = new URLSearchParams(historyFilterQuery);
     if (scope === "totals") query.set("format", "totals-csv");
     const response = await fetch("/api/billing/history/export?" + query, { cache: "no-store",credentials:"same-origin",signal:controller.signal });
     if (!response.ok) {
       const body = await response.json();
       throw new Error(typeof body.error === "string" ? body.error : "Unable to export billing history.");
     }
     const receipt=await verifyBillingHistoryCsv(response,historyFilterQuery,scope);
     if(controller.signal.aborted)return;
     downloadCommercialCsvFile(receipt.fileName,receipt.blob);
     setHistoryExportNotice({query:historyRequestKey,message:`Verified CSV downloaded · ${receipt.rowCount.toLocaleString()} rows · generated ${new Date(receipt.observedAt).toLocaleString(undefined,{timeZone:"UTC"})} UTC.`});
   } catch (error) {
     if(!controller.signal.aborted)setHistoryExportError({ query: historyRequestKey, message: error instanceof Error ? error.message : "Unable to export billing history." });
   } finally {
     if(exportInProgress.current===controller){exportInProgress.current=null;setExportingHistory(null);}
   }
 }
 function openInvoice(id: string, invoiceNumber: string, origin: HTMLButtonElement) {
   invoiceOrigin.current = origin;
   setSelectedInvoice({ id, number: invoiceNumber });
 }
 function openSubscriptionInvoice(id:string,invoiceNumber:string,origin:HTMLButtonElement,contract:ContractHistoryTarget){
   invoiceOrigin.current=origin;setSelectedInvoice({id,number:invoiceNumber,contract});
 }
 function closeInvoice() {
   if (selectedInvoice && !invoiceOrigin.current) {
     focusHistory.current = true;
     showSection("history");
   }
   invoiceReturnFocus.current = invoiceOrigin.current;
   invoiceOrigin.current = null;
   setSelectedInvoice(null);
 }
 function returnFromActivity() {
   if (!activityOrigin) return;
   setActivityOrigin(null);
   setKind(activityOrigin.kind);
   setPage(activityOrigin.page);
   setNumber(activityOrigin.number);
   setNumberDraft(activityOrigin.numberDraft);
   setStatus(activityOrigin.status);
   setInvoiceSort(activityOrigin.sort);
   setDates(activityOrigin.dates);
   setDraftDates(activityOrigin.draftDates);
   setDateError(activityOrigin.dateError);
   setHistoryScope(activityOrigin.scope);
   setHistoryInvoice(activityOrigin.invoice);
   setHistoryResult(null);
   setHistoryFailure(null);
   setHistoryRefresh(value => value + 1);
   if (activityOrigin.section === "statements" || activityOrigin.section === "requests" || activityOrigin.section === "subscription") {
     returnFocus.current = activityOrigin.trigger;
     showSection(activityOrigin.section);
   } else {
     historyHeading.current?.focus();
   }
 }
 function navigate(nextKind: Kind, nextPage: number) {
   if (nextKind === kind && nextPage === page) return;
   setHistoryResult(null);
   setHistoryFailure(null);
   if (nextKind !== kind) {
     if (kind === "INVOICES" || nextKind === "INVOICES") setStatus("");
     if (historyScope?.agingBucket) setHistoryScope(historyScope.currency||historyScope.contract ? { currency: historyScope.currency,contract:historyScope.contract } : null);
     if (nextKind !== "INVOICES") {
       setInvoiceSort("");
       if (dates.basis === "due") {
         setDates(emptyDates);
         setDraftDates(emptyDates);
       } else if (draftDates.basis === "due") setDraftDates(dates);
       setDateError("");
     }
   }
   setKind(nextKind);
   setPage(nextPage);
 }
 function showInvoiceActivity(nextKind: Kind, {
   status: nextStatus = "", scope: nextScope = null, dates: nextDates = emptyDates,
   sort: nextSort = "", invoice: nextInvoice = null, sourceTrigger,
 }: HistoryOptions = {}) {
   const scopeChanged = nextScope?.currency !== historyScope?.currency || nextScope?.agingBucket !== historyScope?.agingBucket || nextScope?.contract?.id!==historyScope?.contract?.id;
   const historyChanged = kind !== nextKind || status !== nextStatus || page !== 1
     || Boolean(number) || historyInvoice?.id !== nextInvoice?.id || scopeChanged || invoiceSort !== nextSort
     || dates.basis !== nextDates.basis || dates.start !== nextDates.start || dates.end !== nextDates.end;
   if (!activityOrigin && (sourceTrigger || (nextInvoice && historyChanged))) {
     const previous = {
       kind, page, number, numberDraft, status, dates, draftDates, dateError,
       sort: invoiceSort, scope: historyScope, invoice: historyInvoice,
     };
     const trigger = sourceTrigger ?? invoiceOrigin.current;
     if ((section === "statements" || section === "requests" || section === "subscription") && trigger) {
       setActivityOrigin({ ...previous, section, trigger });
     } else {
       setActivityOrigin({ ...previous, section: "history" });
     }
   }
   if (historyChanged) {
     setHistoryResult(null);
     setHistoryFailure(null);
   }
   setDates(nextDates);
   setDraftDates(nextDates);
   setDateError("");
   setKind(nextKind);
   setStatus(nextStatus);
   setInvoiceSort(nextSort);
   if (scopeChanged) setHistoryScope(nextScope);
   setPage(1);
   setNumber("");
   setNumberDraft("");
   setHistoryInvoice(nextInvoice);
   if (section === "history" && !selectedInvoice) {
     historyHeading.current?.focus();
   } else {
     focusHistory.current = true;
     showSection("history");
   }
 }
 function openStatementPeriodInvoices(scope: StatementPeriodScope, sourceTrigger: HTMLButtonElement) {
   showInvoiceActivity("INVOICES", {
     scope: scope.currency ? { currency: scope.currency } : null,
     dates: { basis: "transaction", start: scope.start, end: scope.end },
     sourceTrigger,
   });
 }
 function openContractInvoices(contract:ContractHistoryTarget,sourceTrigger:HTMLButtonElement) {
   showInvoiceActivity("INVOICES",{scope:{contract},sourceTrigger});
 }
 function applyHistoryDates(next: HistoryDates) {
   if (next.start && next.end && next.start > next.end) {
     setDateError("Enter an end date on or after the start date.");
     return;
   }
   const applied = next.start || next.end ? next : emptyDates;
   setDateError("");
   if (applied.basis === dates.basis && applied.start === dates.start && applied.end === dates.end && page === 1) return;
   setHistoryResult(null);
   setHistoryFailure(null);
   setDates(applied);
   setPage(1);
 }
 function openOverviewInvoices(trigger: HTMLButtonElement, options: HistoryOptions) {
   setCollectionOrigin({ section: "overview", trigger });
   setActivityOrigin(null);
   showInvoiceActivity("INVOICES", options);
 }
 function showCollections(trigger: HTMLButtonElement, shortcut: CollectionShortcut, currency?: string) {
   const options: HistoryOptions = {
     status: shortcut === "OVERDUE" ? "OVERDUE" : "OUTSTANDING",
     scope: currency ? { currency } : null,
     sort: "DUE_ASC",
   };
   if (shortcut === "UPCOMING") {
     if(!balancesObservedAt)return;
     const now = new Date(balancesObservedAt);
     options.dates = { basis: "due", ...upcomingInvoiceDates(now) };
   }
   openOverviewInvoices(trigger, options);
 }
 function updateHistoryScope(currency: string, agingBucket?: ClientAgingBucket) {
   if (currency === (historyScope?.currency ?? "") && agingBucket === historyScope?.agingBucket) return;
   setHistoryScope(currency || agingBucket || historyScope?.contract ? { currency: currency || undefined, agingBucket, contract:historyScope?.contract } : null);
   setHistoryResult(null);
   setHistoryFailure(null);
   setPage(1);
 }
 function openPaymentSettingsInvoices(trigger: HTMLButtonElement) {
   setCollectionOrigin({ section: "settings", trigger });
   setActivityOrigin(null);
   showInvoiceActivity("INVOICES", { status: "OUTSTANDING", sort: "DUE_ASC" });
 }
 function backToCollectionSource() {
   if (!collectionOrigin) return;
   returnFocus.current = collectionOrigin.trigger;
   setCollectionOrigin(null);
   setActivityOrigin(null);
   showSection(collectionOrigin.section);
 }
 const isInvoiceHistory = kind === "INVOICES";
 const isPaymentHistory = kind === "PAYMENTS";
 const transactionDateLabel = isInvoiceHistory ? "Issued (UTC)" : isPaymentHistory ? "Received (UTC)" : "Applied (UTC)";
 const statusOptions = isInvoiceHistory ? invoiceStatuses : activityStatuses;
 const activeStatus = status === "OUTSTANDING" ? "Outstanding" : statusOptions.find(([value]) => value === status)?.[1];
 const transactionLabel = transactionTypes.find(([value]) => value === kind)![1].toLowerCase();
 const invoiceTotals = history?.invoiceTotals ?? [];
 const filteredInvoiceNumber = historyInvoice?.number ?? number;
 const emptyHistory = filteredInvoiceNumber ? `No ${transactionLabel} found for invoice ${filteredInvoiceNumber}.`
   : historyScope?.agingBucket ? "No outstanding invoices match this aging range."
     : status === "OUTSTANDING" ? "No outstanding invoices match."
       : status === "OVERDUE" ? "No overdue invoices match."
         : activeStatus && !isInvoiceHistory ? `No ${activeStatus.toLowerCase()} ${transactionLabel} match.`
           : `No ${transactionLabel} on this page.`;
 const agingLabel = clientAgingBuckets.find(bucket => bucket.key === historyScope?.agingBucket)?.label;
 const crossCurrencyAges = balances ? clientAgingBuckets.filter(({ amount }) =>
   balances.filter(balance => Number(balance[amount]) > 0).length > 1) : [];
 const selectedOverviewAge = crossCurrencyAges.find(bucket => bucket.key === overviewAgingBucket) ?? crossCurrencyAges[0];
 const dueDatesApplied = dates.basis === "due";
 const dateLabel = dates.start && dates.end ? `${dueDatesApplied ? "Due " : ""}${dates.start} to ${dates.end} (UTC)`
   : dates.start ? `${dueDatesApplied ? "Due from" : "From"} ${dates.start} (UTC)`
     : dates.end ? `${dueDatesApplied ? "Due through" : "Through"} ${dates.end} (UTC)` : "";
 const hasFilters = Boolean(number || historyInvoice || status || historyScope || dateLabel || invoiceSort);
 const documentKind = isInvoiceHistory ? "invoice" : kind === "PAYMENTS" ? "receipt" : "credit";
 const documentLabel = isInvoiceHistory ? "Invoice file" : kind === "PAYMENTS" ? "Receipt" : "Credit memo";
 const availableSections = sections.filter(([value]) => value === "settings" ? canOpenSettings : value === "requests" ? canRead || canOpenSettings : canRead);
 const agingDownload = "/api/billing/download?" + new URLSearchParams({
   kind: "aging", ...(agingReportCurrency ? { currency: agingReportCurrency } : {}),
 });
 const settingsLabel = canEditContacts && canManagePayment ? "Settings"
   : canEditContacts ? "Billing contacts" : "Payment settings";
 return <BillingSupportProvider><section className="client-billing-center">
   <h1 id="billing-center-heading" tabIndex={-1}>Billing &amp; subscription</h1>
   {availableSections.length === 0 && <p role="alert">Billing access denied.</p>}
   {availableSections.length > 1 && <nav className="client-billing-sections" aria-label="Billing sections">
     {availableSections.map(([value, label]) => <button key={value} type="button"
       aria-current={section === value ? "page" : undefined} aria-controls={`billing-panel-${value}`}
       onClick={() => {
         setSelectedInvoice(null);
         setSelectedSettlement(null);
         settlementOrigin.current = null;
         invoiceOrigin.current = null;
         if (value !== "history") {
           setActivityOrigin(null);
           setCollectionOrigin(null);
         }
         showSection(value);
       }}>{value === "settings" ? settingsLabel : label}</button>)}
   </nav>}
   {availableSections.length > 0 && <details className="workspace-disclosure">
     <summary>Billing help</summary>
     <div className="workspace-disclosure-content">
       <p>{selectedInvoice ? "Use the invoice balance to reconcile the net payments and credits. Open the activity lists for the individual entries." : billingHelp[section]}</p>
       <a href={section === "settings" ? "/help?context=billing&article=billing-contacts-and-access" : "/help?context=billing"}>
         Open billing Help Center
       </a>
     </div>
   </details>}
   {canRead && selectedSettlement && <ClientSettlementDetail key={selectedSettlement.kind + ":" + selectedSettlement.id}
     target={selectedSettlement} returnLabel={section === "statements" ? "Back to statement" : section==="requests"?"Back to billing requests":historyOpened ? "Back to financial history" : "View financial history"}
     onReturn={closeSettlement} />}
   {canRead && selectedInvoice && <ClientInvoiceDetail key={selectedInvoice.id}
     invoiceId={selectedInvoice.id} invoiceNumber={selectedInvoice.number} canReviewPayments={canManagePayment}
     returnLabel={section === "statements" ? "Back to statement" : section === "requests" ? "Back to billing requests" : section==="subscription"?"Back to subscription schedule":"Back to financial history"}
     onReturn={closeInvoice}
     onViewActivity={(nextKind, verifiedInvoiceNumber) => {
       showInvoiceActivity(nextKind, { invoice: { id: selectedInvoice.id, number: verifiedInvoiceNumber },
         scope:selectedInvoice.contract?{contract:selectedInvoice.contract}:section==="history"&&historyScope?.contract?{contract:historyScope.contract}:null });
       setSelectedInvoice(null);
       invoiceOrigin.current = null;
     }} />}
   {canRead && <>
     <div id="billing-panel-overview" hidden={section !== "overview"}>
      <h2 ref={overviewHeading} tabIndex={-1}>Account overview</h2>
      <button type="button" disabled={balances===null&&!overviewError} onClick={()=>{setOverviewRefresh(value=>value+1);}}>Refresh balances</button>
      {balances && collectionShortcuts.filter(([amount]) => balances.filter(balance => Number(balance[amount]) > 0).length > 1)
        .map(([, label, shortcut]) => <button type="button" key={shortcut}
          onClick={event => showCollections(event.currentTarget, shortcut)}>{label}</button>)}
      {selectedOverviewAge && <details className="workspace-disclosure">
        <summary>Balance by age across currencies</summary>
        <div className="workspace-disclosure-content">
          <label>Age range <select value={selectedOverviewAge.key} onChange={event => {
            const bucket = crossCurrencyAges.find(item => item.key === event.target.value);
            setOverviewAgingBucket(bucket?.key ?? "");
          }}>
            {crossCurrencyAges.map(bucket => <option key={bucket.key} value={bucket.key}>{bucket.label}</option>)}
          </select></label>
          <button type="button" onClick={event => openOverviewInvoices(event.currentTarget, {
            scope: { agingBucket: selectedOverviewAge.key }, sort: "DUE_ASC",
          })}>View invoices across currencies</button>
        </div>
      </details>}
      {balances && balancesObservedAt && <p>Balances retrieved <time dateTime={balancesObservedAt}>
        {new Date(balancesObservedAt).toLocaleString(undefined, { timeZone: "UTC" })} UTC
      </time>.</p>}
      {overviewError ? <p role="alert">{overviewError}</p> : balances === null ? <p role="status">Loading balances…</p> :
        balances.length === 0 ? <p>No issued invoices.</p> : balances.map(balance => <section key={balance.currency}>
          <h3>{balance.currency}</h3>
          <dl>
            <div><dt>Outstanding balance</dt><dd>{Number(balance.outstandingCents) > 0
              ? <button type="button" className="billing-inline-action"
                aria-label={`View outstanding ${balance.currency} invoices`}
                onClick={event => showCollections(event.currentTarget, "OUTSTANDING", balance.currency)}>{money(balance.outstandingCents, balance.currency)}</button>
              : money(balance.outstandingCents, balance.currency)}</dd></div>
            <div><dt>Past due</dt><dd>{Number(balance.overdueCents) > 0
              ? <button type="button" className="billing-inline-action"
                aria-label={`View overdue ${balance.currency} invoices`}
                onClick={event => showCollections(event.currentTarget, "OVERDUE", balance.currency)}>{money(balance.overdueCents, balance.currency)}</button>
              : money(balance.overdueCents, balance.currency)}</dd></div>
            <div><dt>Current balance</dt><dd>{money(balance.currentCents, balance.currency)}</dd></div>
            <div><dt>Due in the next 30 days (UTC)</dt><dd>{Number(balance.dueSoonCents) > 0
              ? <button type="button" className="billing-inline-action"
                aria-label={`View ${balance.currency} invoices due in the next 30 days`}
                onClick={event => showCollections(event.currentTarget, "UPCOMING", balance.currency)}>{money(balance.dueSoonCents, balance.currency)}</button>
              : money(balance.dueSoonCents, balance.currency)}</dd></div>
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
                    onClick={event => openOverviewInvoices(event.currentTarget, {
                      scope: { currency: balance.currency, agingBucket: bucket.key },
                    })}>{money(balance[bucket.amount], balance.currency)}</button>
                  : money(balance[bucket.amount], balance.currency)}</td>
              </tr>)}</tbody>
            </table></div>
          </details>
        </section>)}
      {balances!==null&&<details className="workspace-disclosure">
        <summary>Download an aging report</summary>
        <div className="workspace-disclosure-content">
          {balances.length > 0 && <label>Aging report currency <select value={agingReportCurrency}
            onChange={event => setAgingReportCurrency(event.target.value)}>
            <option value="">All currencies</option>
            {balances.map(balance => <option key={balance.currency} value={balance.currency}>{balance.currency}</option>)}
          </select></label>}
          <p>Downloads use current balances at the time of export.</p>
          <p><VerifiedFinancialDownload href={agingDownload} label="CSV" inline scopeKey={balancesObservedAt}/> · <a href={agingDownload + "&format=print"}>Printable report</a> · <VerifiedFinancialDownload href={agingDownload+"&format=pdf"} label="PDF" inline scopeKey={balancesObservedAt}/></p>
        </div>
      </details>}
     </div>
     <div id="billing-panel-history" hidden={section !== "history" || selectedInvoice !== null || selectedSettlement !== null}>
       {historyOpened && <>
        <h2 ref={historyHeading} tabIndex={-1}>Financial history</h2>
        {collectionOrigin && <button type="button" onClick={backToCollectionSource}>
          {collectionOrigin.section === "overview" ? "Back to account overview" : "Back to payment settings"}
        </button>}
        <button type="button" disabled={history===null&&!historyError} onClick={()=>{setHistoryResult(null);setHistoryFailure(null);setHistoryRefresh(value=>value+1);}}>Refresh history</button>
        <button type="button" disabled={!history || Boolean(exportingHistory)} onClick={() => void exportHistory("details")}>
          {exportingHistory === "details" ? "Exporting…" : `Export ${transactionLabel} CSV`}
        </button>
        {!historyError && (history?.invoiceTotals?.length || history?.totals?.length) ? (
          <button type="button" disabled={Boolean(exportingHistory)} onClick={() => void exportHistory("totals")}>
            {exportingHistory === "totals" ? "Exporting totals…" : `Export ${transactionLabel} totals CSV`}
          </button>
        ) : null}
        {historyExportError?.query === historyRequestKey && <p role="alert">{historyExportError.message}</p>}
        {historyExportNotice?.query===historyRequestKey&&<p role="status">{historyExportNotice.message}</p>}
        {history&&<p>History observed <time dateTime={history.observedAt}>{new Date(history.observedAt).toLocaleString(undefined,{timeZone:"UTC"})} UTC</time>. Downloads recalculate the applied scope at download time.</p>}
        {activityOrigin && <button type="button" onClick={returnFromActivity}>
          {activityOrigin.section === "statements" ? "Back to statement" : activityOrigin.section === "requests" ? "Back to billing requests" : activityOrigin.section === "subscription" ? "Back to subscription" : "Back to previous results"}
        </button>}
        <nav aria-label="Transaction types">{transactionTypes.map(([value, label]) =>
          <button type="button" key={value} aria-pressed={kind === value} onClick={() => navigate(value, 1)}>{label}</button>
        )}</nav>
        {historyScope?.contract&&<div><p role="status">Filtered to contract {historyScope.contract.label}</p>
          <button type="button" onClick={()=>{
            setHistoryScope(historyScope.currency||historyScope.agingBucket?{currency:historyScope.currency,agingBucket:historyScope.agingBucket}:null);
            setHistoryResult(null);setHistoryFailure(null);setPage(1);
          }}>Clear contract filter</button></div>}
        {agingLabel && <p role="status">Invoice aging · {agingLabel}</p>}
        {historyInvoice && <div>
          <p role="status">Filtered to invoice {historyInvoice.number}</p>
          <button type="button" onClick={() => {
            setHistoryInvoice(null);
            setHistoryResult(null);
            setHistoryFailure(null);
            setPage(1);
            numberInput.current?.focus();
          }}>Clear invoice filter</button>
        </div>}
        <form onSubmit={event => {
          event.preventDefault();
          const next = numberDraft.trim();
          if ((historyInvoice && !next) || (next === number && page === 1 && !historyInvoice)) return;
          setHistoryResult(null);
          setHistoryFailure(null);
          setNumber(next);
          setHistoryInvoice(null);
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
              setHistoryResult(null);
              setHistoryFailure(null);
              setNumber("");
              setHistoryInvoice(null);
              setStatus("");
              setInvoiceSort("");
              setHistoryScope(null);
              setDates(emptyDates);
              setPage(1);
            }
            numberInput.current?.focus();
          }}>Clear filters</button>}
        </form>
        <details className="workspace-disclosure">
          <summary>Filters{historyScope?.currency ? ` · ${historyScope.currency}` : (collectionOrigin || agingLabel) && " · All currencies"}{agingLabel && ` · ${agingLabel}`}{activeStatus && ` · ${activeStatus}`}{dateLabel && ` · ${dateLabel}`}{invoiceSort && " · Soonest due"}</summary>
          <div className="workspace-disclosure-content">
            {(historyCurrencies.length > 0 || historyScope?.currency) && <label>Currency <select value={historyScope?.currency ?? ""}
              onChange={event => updateHistoryScope(event.target.value, historyScope?.agingBucket)}>
              <option value="">All currencies</option>
              {historyScope?.currency && !historyCurrencies.includes(historyScope.currency) &&
                <option value={historyScope.currency}>{historyScope.currency}</option>}
              {historyCurrencies.map(currency => <option value={currency} key={currency}>{currency}</option>)}
            </select></label>}
            {isInvoiceHistory && <label>Outstanding invoice age <select value={historyScope?.agingBucket ?? ""} onChange={event => {
              const bucket = clientAgingBuckets.find(item => item.key === event.target.value);
              updateHistoryScope(historyScope?.currency ?? "", bucket?.key);
            }}>
              <option value="">All ages</option>
              {clientAgingBuckets.map(bucket => <option key={bucket.key} value={bucket.key}>{bucket.label}</option>)}
            </select></label>}
            <label>{isInvoiceHistory ? "Invoice status" : "Transaction status"} <select value={status} onChange={event => {
              setHistoryResult(null);
              setHistoryFailure(null);
              setStatus(event.target.value);
              setPage(1);
            }}>
              <option value="">All statuses</option>
              {isInvoiceHistory && <option value="OUTSTANDING">Outstanding</option>}
              {statusOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
            {isInvoiceHistory && <label>Sort invoices <select value={invoiceSort} onChange={event => {
              setHistoryResult(null);
              setHistoryFailure(null);
              setInvoiceSort(event.target.value === "DUE_ASC" ? "DUE_ASC" : "");
              setPage(1);
            }}>
              <option value="">Newest issued</option>
              <option value="DUE_ASC">Soonest due</option>
            </select></label>}
            <form onSubmit={event => {
              event.preventDefault();
              applyHistoryDates(draftDates);
            }}>
              {isInvoiceHistory && <label>Filter dates by <select value={draftDates.basis} onChange={event => {
                setDraftDates({ ...draftDates, basis: event.target.value === "due" ? "due" : "transaction" });
                setDateError("");
              }}>
                <option value="transaction">Issue date</option>
                <option value="due">Payment due date</option>
              </select></label>}
              <BillingDatePreset onSelect={range => {
                const next = { ...draftDates, ...range };
                setDraftDates(next);
                applyHistoryDates(next);
              }} />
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
        {isInvoiceHistory && !historyError && invoiceTotals.length > 0 && <div className="table-wrap">
          <table>
            <caption>Totals for all matching invoices</caption>
            <thead><tr><th scope="col">Currency</th><th scope="col">Issued</th><th scope="col">Voided</th>
              <th scope="col">Issued amount</th><th scope="col">Net payments</th><th scope="col">Net credits</th>
              <th scope="col">Outstanding</th><th scope="col">Past due</th></tr></thead>
            <tbody>{invoiceTotals.map(total => <tr key={total.currency}>
              <th scope="row">{total.currency}</th>
              <td>{BigInt(total.issuedCount).toLocaleString()}</td>
              <td>{BigInt(total.voidedCount).toLocaleString()}</td>
              <td>{formatReceivablesAmount(total.issuedCents)}</td>
              <td>{formatReceivablesAmount(total.paidCents)}</td>
              <td>{formatReceivablesAmount(total.creditCents)}</td>
              <td>{formatReceivablesAmount(total.outstandingCents)}</td>
              <td>{formatReceivablesAmount(total.overdueCents)}</td>
            </tr>)}</tbody>
          </table>
        </div>}
        {!isInvoiceHistory && !historyError && history?.totals && <BillingSettlementTotalsTable totals={history.totals} />}
        {historyError ? <p role="alert">{historyError}</p> : history === null ? <p role="status">Loading history…</p> :
          history.rows.length === 0 ? <p>{emptyHistory}</p> :
          <div className="table-wrap">
            <table>
              <thead><tr>
                <th scope="col">Invoice</th>
                <th scope="col">{transactionDateLabel}</th>
                {isInvoiceHistory && <th scope="col">Due (UTC)</th>}
                <th scope="col">{isInvoiceHistory ? "Amount" : "Original amount"}</th>
                {!isInvoiceHistory && <th scope="col">Net amount</th>}
                {isPaymentHistory && <th scope="col">Method</th>}
                <th scope="col">Status</th>
                {isInvoiceHistory && <th scope="col">Balance due</th>}
                <th scope="col">{documentLabel}</th>
              </tr></thead>
              <tbody>{history.rows.map(row => {
                const download = "/api/billing/download?" + new URLSearchParams({
                  kind: documentKind, id: row.id,
                });
                const invoiceStatus = invoiceStatuses.find(([value]) => value === row.settlementStatus)?.[1] ?? "—";
                const detailId = isInvoiceHistory ? row.id : row.invoiceId;
                return <tr key={row.id}>
                  <th scope="row">{detailId ?
                    <button type="button" className="billing-inline-action" aria-label={`Open invoice ${row.invoiceNumber}`}
                      onClick={event => openInvoice(detailId, row.invoiceNumber, event.currentTarget)}>
                      {row.invoiceNumber}
                    </button> : row.invoiceNumber}
                  </th>
                  <td>{date(row.issuedAt ?? row.transactionAt)}</td>
                  {isInvoiceHistory && <td>{date(row.dueAt)}</td>}
                  <td>{money(row.baseAmountCents ?? row.amountCents, row.currency)}</td>
                  {!isInvoiceHistory && <td>{money(row.netAmountCents, row.currency)}</td>}
                  {isPaymentHistory && <td>{row.method ?? "—"}</td>}
                  <td>{isInvoiceHistory ? invoiceStatus + (row.overdue ? " · Overdue" : "")
                    : row.reversedAt ? <>Reversed <time dateTime={row.reversedAt}>{date(row.reversedAt)} (UTC)</time></>
                      : "Recorded"}</td>
                  {isInvoiceHistory && <td>{money(row.remainingCents, row.currency)}</td>}
                  <td>
                    {!isInvoiceHistory && row.invoiceId && <button type="button" className="billing-inline-action"
                      aria-label={`Open ${documentLabel.toLowerCase()} ${row.id} for invoice ${row.invoiceNumber}`}
                      onClick={event => openSettlement({ kind: isPaymentHistory ? "receipt" : "credit",
                        id: row.id, invoiceId: row.invoiceId ?? "", invoiceNumber: row.invoiceNumber }, event.currentTarget)}>
                      View {isPaymentHistory ? "receipt" : "credit memo"}</button>}
                    <details>
                      <summary aria-label={`${documentLabel} downloads for invoice ${row.invoiceNumber}`}>
                        Downloads
                      </summary>
                      <p><VerifiedFinancialDownload href={download} label="CSV" inline scopeKey={historyRequestKey}/> · <a href={download + "&format=print"}>Print</a> ·
                        {" "}<VerifiedFinancialDownload href={download+"&format=pdf"} label="PDF" inline scopeKey={historyRequestKey}/></p>
                    </details>
                  </td>
                </tr>;
              })}</tbody>
            </table>
          </div>}
        {(page > 1 || history?.hasMore) && <nav aria-label="Financial history pages">
          <button type="button" disabled={page === 1} onClick={() => navigate(kind, page - 1)}>Previous</button>
          <p>Page {page}{history? ` of ${billingHistoryPageCount(history.matchingRows,history.pageSize)}`:""}</p>
          <button type="button" disabled={!history?.hasMore || page >= 10000} onClick={() => navigate(kind, page + 1)}>Next</button>
        </nav>}
       </>}
     </div>
     <div id="billing-panel-statements" hidden={section !== "statements" || selectedInvoice !== null || selectedSettlement !== null}>
       {opened.includes("statements") && <ClientStatementPanel currencies={historyCurrencies} onOpenInvoice={openInvoice}
         onOpenPeriodInvoices={openStatementPeriodInvoices} onOpenSettlement={openSettlement} />}
     </div>
     <div id="billing-panel-subscription" hidden={section !== "subscription" || selectedInvoice!==null}>
       {opened.includes("subscription") && <ClientSubscriptionPanel onOpenContractInvoices={openContractInvoices} onOpenInvoice={openSubscriptionInvoice}/>}
     </div>
   </>}
   {(canRead||canOpenSettings)&&<div id="billing-panel-requests" hidden={section!=="requests"||selectedInvoice!==null||selectedSettlement!==null}>
     {opened.includes("requests")&&<ClientBillingRequestsPanel canReadInvoices={canRead} visible={section==="requests"&&!selectedInvoice&&!selectedSettlement}
       onOpenInvoice={canRead?openInvoice:undefined} onOpenSettlement={canRead?openSettlement:undefined}/>}
   </div>}
   {canOpenSettings && <div id="billing-panel-settings" hidden={section !== "settings"}>
     {opened.includes("settings") && <>
       {canEditContacts && <ClientBillingContacts />}
       {canManagePayment && (canEditContacts ? <details className="workspace-disclosure" onToggle={event => {
         if (event.currentTarget.open) setPaymentSettingsOpened(true);
       }}>
         <summary>Payment settings</summary>
         {paymentSettingsOpened && <div className="workspace-disclosure-content"><ClientPaymentPanel embedded onViewOutstanding={canRead ? openPaymentSettingsInvoices : undefined} /></div>}
       </details> : <ClientPaymentPanel onViewOutstanding={canRead ? openPaymentSettingsInvoices : undefined} />)}
     </>}
   </div>}
 </section></BillingSupportProvider>;
}
