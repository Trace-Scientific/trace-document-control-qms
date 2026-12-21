"use client";

import { useEffect, useRef, useState } from "react";
import type { ClientInvoiceHistoryRow } from "@/lib/billing/client-history";
import { billingSupportLink, date, invoicePaymentReference, invoiceStatuses, money } from "./client-billing-format";

type InvoiceDetail = {
  [Key in keyof ClientInvoiceHistoryRow]: ClientInvoiceHistoryRow[Key] extends Date ? string
    : ClientInvoiceHistoryRow[Key] extends Date | null ? string | null
      : ClientInvoiceHistoryRow[Key];
};

export function ClientInvoiceDetail({ invoiceId, invoiceNumber, returnLabel, onReturn, onViewActivity, showSupportActions = true }: {
  invoiceId: string;
  invoiceNumber: string;
  returnLabel: string;
  onReturn: () => void;
  onViewActivity?: (kind: "PAYMENTS" | "CREDITS") => void;
  showSupportActions?: boolean;
}) {
  const [invoice, setInvoice] = useState<InvoiceDetail | null>(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [copyFeedback, setCopyFeedback] = useState<{ revision: number; state: "copied" | "manual" }>();
  const copyState = copyFeedback?.revision === refresh ? copyFeedback.state : null;
  const manualCopy = useRef<HTMLTextAreaElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    if (copyState === "manual") manualCopy.current?.select();
  }, [copyState]);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/billing/invoices/" + encodeURIComponent(invoiceId), { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (response.status === 404) throw new Error("Invoice not found.");
        if (response.status === 401) throw new Error("Sign in to view this invoice.");
        if (response.status === 403) throw new Error("Billing access denied.");
        if (!response.ok) throw new Error("Unable to load the invoice.");
        const { data } = await response.json();
        if (!controller.signal.aborted) setInvoice(data);
      })
      .catch(cause => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [invoiceId, refresh]);

  function refreshInvoice() {
    setInvoice(null);
    setError("");
    setRefresh(value => value + 1);
    heading.current?.focus();
  }

  async function copyPaymentReference(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopyFeedback({ revision: refresh, state: "copied" });
    } catch {
      setCopyFeedback({ revision: refresh, state: "manual" });
    }
  }

  const payment = invoice ? invoicePaymentReference(invoice) : null;
  const download = "/api/billing/download?" + new URLSearchParams({ kind: "invoice", id: invoiceId });
  const status = invoiceStatuses.find(([key]) => key === invoice?.settlementStatus)?.[1];

  return <section aria-labelledby="billing-invoice-heading">
    <h2 ref={heading} id="billing-invoice-heading" tabIndex={-1}>Invoice {invoiceNumber}</h2>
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
      {onViewActivity && <nav aria-label="Invoice activity">
        <button type="button" onClick={() => onViewActivity("PAYMENTS")}>View payments</button>
        <button type="button" onClick={() => onViewActivity("CREDITS")}>View credits</button>
      </nav>}
      {payment && <div>
        {showSupportActions && <a href={billingSupportLink("payment-instructions", invoice.id)}>Ask for payment instructions</a>}
        <button type="button" onClick={() => {
          if (copyState === "manual") manualCopy.current?.select();
          else void copyPaymentReference(payment.text);
        }}>Copy payment details</button>
        {copyState === "copied" && <p role="status">Payment details copied.</p>}
        {copyState === "manual" && <label>Copy these payment details
          <textarea ref={manualCopy} rows={3} readOnly value={payment.text} />
        </label>}
      </div>}
      {showSupportActions && <p><a href={billingSupportLink("invoice-question", invoice.id)}>Ask about this invoice</a></p>}
      <p><a href={download}>Invoice CSV</a> · <a href={download + "&format=print"}>Print invoice</a> · <a href={download + "&format=pdf"}>Invoice PDF</a></p>
    </> : <p role="status">Loading invoice…</p>}
  </section>;
}
