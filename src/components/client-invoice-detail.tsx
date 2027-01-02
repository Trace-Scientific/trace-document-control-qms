"use client";

import { VerifiedFinancialDownload } from "./verified-financial-download";

import { useEffect, useRef, useState } from "react";
import {BillingSupportAction} from "./billing-support-composer";
import { ClientInvoiceActivity } from "./client-invoice-activity";
import { ClientBillingRequestsPanel } from "./client-billing-requests";
import { ContractHistoryRecord,type SerializedClientContract } from "./client-contract-history";
import { ClientContractSchedule } from "./client-contract-schedule";
import { ClientPaymentPanel,ClientSeatAmendmentHistory } from "./client-billing-details";
import type { ClientInvoiceHistoryRow } from "@/lib/billing/client-history";
import { billingInvoiceLink, billingSupportHistoryLink, date, invoicePaymentReference, invoiceStatuses, money } from "./client-billing-format";

type InvoiceDetail = {
  [Key in keyof ClientInvoiceHistoryRow]: ClientInvoiceHistoryRow[Key] extends Date ? string
    : ClientInvoiceHistoryRow[Key] extends Date | null ? string | null
      : ClientInvoiceHistoryRow[Key];
} & {contract:SerializedClientContract|null};

export function InvoiceLinkedContract({contract,currentInvoiceId}:{contract:SerializedClientContract|null;currentInvoiceId?:string}){
  const [scheduleOpened,setScheduleOpened]=useState(false);
  if(!contract)return null;
  const target={id:contract.id,label:contract.planName+" · v"+contract.planVersion+" · starts "+contract.startsAt.slice(0,10)};
  return <section aria-label="Recorded invoice contract">
    <h3>Recorded subscription contract</h3>
    <p>These are the last recorded terms on this invoice’s linked contract, not a reconstruction of the terms at issue.</p>
    <ContractHistoryRecord record={contract}/>
    <details className="workspace-disclosure" onToggle={event=>setScheduleOpened(event.currentTarget.open)}>
      <summary>Review this contract’s billing schedule</summary>
      {scheduleOpened&&<div className="workspace-disclosure-content"><ClientContractSchedule key={contract.id} contract={target} currentInvoiceId={currentInvoiceId}/></div>}
    </details>
    <ClientSeatAmendmentHistory key={"amendments:"+contract.id} contract={target} total={0} pending={0} initiallyExpanded={false}/>
  </section>;
}

export function ClientInvoiceDetail({ invoiceId, invoiceNumber, returnLabel, onReturn, onViewActivity, showSupportActions = true, canReviewPayments = false }: {
  invoiceId: string;
  invoiceNumber?: string;
  returnLabel: string;
  onReturn: () => void;
  onViewActivity?: (kind: "PAYMENTS" | "CREDITS", invoiceNumber: string) => void;
  showSupportActions?: boolean;
  canReviewPayments?: boolean;
}) {
  const [invoice, setInvoice] = useState<InvoiceDetail | null>(null);
  const [paymentOptionsOpened, setPaymentOptionsOpened] = useState(false);
  const [requestsOpened,setRequestsOpened]=useState(false);
  const [activityOpened,setActivityOpened]=useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [copyFeedback, setCopyFeedback] = useState<{
    revision: number;
    kind: "payment" | "link";
    text?: string;
  }>();
  const copyResult = copyFeedback?.revision === refresh ? copyFeedback : undefined;
  const copyLabel = copyResult?.kind === "link" ? "Invoice link" : "Payment details";
  const manualCopy = useRef<HTMLTextAreaElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    if (copyResult?.text) manualCopy.current?.select();
  }, [copyResult]);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/billing/invoices/" + encodeURIComponent(invoiceId), { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (response.status === 404) throw new Error("Invoice not found.");
        if (response.status === 401) throw new Error("Sign in to view this invoice.");
        if (response.status === 403) throw new Error("Billing access denied.");
        if (!response.ok) throw new Error("Unable to load the invoice.");
        const { data } = await response.json() as { data?: InvoiceDetail };
        if (data?.id !== invoiceId || !data.invoiceNumber) throw new Error("Invoice not found.");
        if (!controller.signal.aborted) setInvoice(data);
      })
      .catch(cause => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [invoiceId, refresh]);

  function refreshInvoice() {
    setInvoice(null);
    setActivityOpened(false);
    setError("");
    setRefresh(value => value + 1);
    heading.current?.focus();
  }

  async function copyInvoiceInformation(kind: "payment" | "link", text: string) {
    if (copyResult?.kind === kind && copyResult.text) {
      manualCopy.current?.select();
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopyFeedback({ revision: refresh, kind });
    } catch {
      setCopyFeedback({ revision: refresh, kind, text });
    }
  }

  const payment = invoice ? invoicePaymentReference(invoice) : null;
  const download = "/api/billing/download?" + new URLSearchParams({ kind: "invoice", id: invoiceId });
  const status = invoiceStatuses.find(([key]) => key === invoice?.settlementStatus)?.[1];

  return <section aria-labelledby="billing-invoice-heading">
    <h2 ref={heading} id="billing-invoice-heading" tabIndex={-1}>
      {invoice?.invoiceNumber || invoiceNumber ? `Invoice ${invoice?.invoiceNumber ?? invoiceNumber}` : "Invoice details"}
    </h2>
    <button type="button" onClick={onReturn}>{returnLabel}</button>
    {error ? <>
      <p role="alert">{error}</p>
      <button type="button" onClick={refreshInvoice}>Retry invoice</button>
    </> : invoice ? <>
      <p>{status}{invoice.overdue ? " · Overdue" : ""} · {invoice.currency}</p>
      <dl>
        <div><dt>Invoice amount</dt><dd>{money(invoice.baseAmountCents, invoice.currency)}</dd></div>
        <div><dt>Payments applied (net)</dt><dd>{money(invoice.paidCents, invoice.currency)}</dd></div>
        <div><dt>Credits applied (net)</dt><dd>{money(invoice.creditCents, invoice.currency)}</dd></div>
        <div><dt>Balance due</dt><dd>{money(invoice.remainingCents, invoice.currency)}</dd></div>
        <div><dt>Issued (UTC)</dt><dd>{date(invoice.issuedAt)}</dd></div>
        <div><dt>Due (UTC)</dt><dd>{date(invoice.dueAt)}</dd></div>
        <div><dt>Billing period (UTC)</dt><dd>{date(invoice.periodStartsAt)} to {date(invoice.periodEndsAt)}</dd></div>
        {invoice.voidedAt && <div><dt>Voided (UTC)</dt><dd>{date(invoice.voidedAt)}</dd></div>}
      </dl>
      <button type="button" onClick={refreshInvoice}>Refresh invoice</button>
      <button type="button" onClick={() =>
        void copyInvoiceInformation("link", new URL(billingInvoiceLink(invoice.id), window.location.origin).href)
      }>Copy invoice link</button>
      <details className="workspace-disclosure" onToggle={event=>setActivityOpened(event.currentTarget.open)}>
        <summary>Review invoice activity</summary>
        {activityOpened&&<div className="workspace-disclosure-content">
          <ClientInvoiceActivity key={invoice.id+":"+refresh} target={{id:invoice.id,invoiceNumber:invoice.invoiceNumber,currency:invoice.currency}} showSupportActions={showSupportActions}/>
          {onViewActivity&&<nav aria-label="Detailed financial history filters">
            <button type="button" onClick={()=>onViewActivity("PAYMENTS",invoice.invoiceNumber)}>Filter payment history</button>
            <button type="button" onClick={()=>onViewActivity("CREDITS",invoice.invoiceNumber)}>Filter credit history</button>
          </nav>}
        </div>}
      </details>
      {invoice.contract&&<InvoiceLinkedContract key={invoice.contract.id} contract={invoice.contract} currentInvoiceId={invoice.id}/>}
      {payment && canReviewPayments && <details className="workspace-disclosure" onToggle={event => {
        if (event.currentTarget.open) setPaymentOptionsOpened(true);
      }}>
        <summary>Review payment options</summary>
        {paymentOptionsOpened && <div className="workspace-disclosure-content"><ClientPaymentPanel embedded invoiceId={invoice.id} showPaymentInstructions={false} showSupportActions={showSupportActions} /></div>}
      </details>}
      {payment && <div>
        {showSupportActions && <BillingSupportAction target={{topic:"payment-instructions",invoice:{id:invoice.id,number:invoice.invoiceNumber}}}>Ask for payment instructions</BillingSupportAction>}
        <button type="button" onClick={() => void copyInvoiceInformation("payment", payment.text)}>Copy payment details</button>
      </div>}
      {copyResult && (copyResult.text ? <label>{copyResult.kind === "link" ? "Copy this invoice link" : "Copy these payment details"}
        <textarea ref={manualCopy} rows={copyResult.kind === "link" ? 2 : 3} readOnly value={copyResult.text} />
      </label> : <p role="status">{copyLabel} copied.</p>)}
      {showSupportActions && <>
        <p><BillingSupportAction target={{topic:"invoice-question",invoice:{id:invoice.id,number:invoice.invoiceNumber}}}>Ask about this invoice</BillingSupportAction></p>
        <details className="workspace-disclosure" onToggle={event=>setRequestsOpened(event.currentTarget.open)}>
          <summary>View my requests for this invoice</summary>
          {requestsOpened&&<div className="workspace-disclosure-content">
            <ClientBillingRequestsPanel invoiceId={invoice.id} canReadInvoices/>
            <p><a href={billingSupportHistoryLink(invoice.id)}>Open full support history</a></p>
          </div>}
        </details>
      </>}
      <p><VerifiedFinancialDownload href={download} label="Invoice CSV" inline scopeKey={String(refresh)}/> · <a href={download + "&format=print"}>Print invoice</a> · <VerifiedFinancialDownload href={download + "&format=pdf"} label="Invoice PDF" inline scopeKey={String(refresh)}/></p>
    </> : <p role="status">Loading invoice…</p>}
  </section>;
}
