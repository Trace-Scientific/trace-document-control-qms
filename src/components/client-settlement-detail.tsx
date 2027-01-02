"use client";

import { VerifiedFinancialDownload } from "./verified-financial-download";

import { useEffect, useRef, useState } from "react";
import {BillingSupportAction} from "./billing-support-composer";
import { ClientBillingRequestsPanel } from "./client-billing-requests";
import type { ClientSettlementDetail } from "@/lib/billing/client-financial-document";
import { billingInvoiceLink, billingTransactionLink, money } from "./client-billing-format";

export type SettlementTarget = Pick<ClientSettlementDetail, "kind" | "id"> & Partial<Pick<ClientSettlementDetail, "invoiceId" | "invoiceNumber">>;
export type SettlementOpener = (target: SettlementTarget, trigger: HTMLButtonElement) => void;
export type SettlementView = Omit<ClientSettlementDetail, "transactionAt" | "recordedAt" | "reversedAt"> & {
  transactionAt: string; recordedAt: string; reversedAt: string | null;
};

export function SettlementReview({ data }: { data: SettlementView }) {
  const payment = data.kind === "receipt";
  const type = payment ? "Payment receipt" : "Credit memo";
  const link = "/api/billing/download?" + new URLSearchParams({ kind: data.kind, id: data.id });
  return <>
    <p role="status">{data.reversedAt ? "Reversed" : payment ? "Recorded" : "Applied"} · Current commercial ledger record</p>
    <dl>
      <div><dt>{type} ID</dt><dd>{data.id}</dd></div>
      <div><dt>Invoice</dt><dd>{data.invoiceNumber}</dd></div>
      <div><dt>Original amount</dt><dd>{money(data.amountCents, data.currency)}</dd></div>
      <div><dt>Net applied amount</dt><dd>{money(data.netAmountCents, data.currency)}</dd></div>
      {payment && <div><dt>Method</dt><dd>{data.method ?? "—"}</dd></div>}
      <div><dt>{payment ? "Received" : "Applied"} (UTC)</dt><dd><time dateTime={data.transactionAt}>{data.transactionAt}</time></dd></div>
      <div><dt>Recorded (UTC)</dt><dd><time dateTime={data.recordedAt}>{data.recordedAt}</time></dd></div>
      {data.reversedAt && <div><dt>Reversed (UTC)</dt><dd><time dateTime={data.reversedAt}>{data.reversedAt}</time></dd></div>}
    </dl>
    <p>This record reflects the current invoice ledger, not confirmation of bank or payment-provider settlement.</p>
    <p><VerifiedFinancialDownload href={link} label={type+" CSV"} inline scopeKey={data.recordedAt+":"+data.reversedAt}/> · <a href={link + "&format=print"}>Print</a> · <VerifiedFinancialDownload href={link+"&format=pdf"} label="PDF" inline scopeKey={data.recordedAt+":"+data.reversedAt}/></p>
  </>;
}

export function ClientSettlementDetail({ target, returnLabel, onReturn,showSupportActions=true,showRelatedInvoice=true }: {
  target: SettlementTarget; returnLabel: string; onReturn: () => void; showSupportActions?:boolean; showRelatedInvoice?:boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [requestsOpened,setRequestsOpened]=useState(false);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<SettlementView | null>(null);
  const [error, setError] = useState("");
  const [copyResult, setCopyResult] = useState<"copied" | "manual" | null>(null);
  const manualCopy = useRef<HTMLTextAreaElement>(null);
  const [copiedLink, setCopiedLink] = useState("");
  const { id, kind, invoiceId } = target;
  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => { if (copyResult === "manual") manualCopy.current?.select(); }, [copyResult]);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/billing/transactions/" + kind + "/" + encodeURIComponent(id), { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw Error(response.status === 404 ? "Transaction not found." :
          response.status === 401 ? "Sign in to view this transaction." :
          response.status === 403 ? "Billing access denied." : "Unable to load the transaction.");
        const body = await response.json() as { data?: SettlementView };
        if (body.data?.id !== id || body.data.kind !== kind || (invoiceId && body.data.invoiceId !== invoiceId)) throw Error("Transaction not found.");
        if (!controller.signal.aborted) setData(body.data);
      }).catch(problem => { if (!controller.signal.aborted) setError(problem.message); });
    return () => controller.abort();
  }, [id, kind, invoiceId, revision]);
  function reload() {
    setData(null); setError(""); setCopyResult(null); setRevision(value => value + 1); heading.current?.focus();
  }
  async function copyLink() {
    if (!data) return;
    const url = new URL(billingTransactionLink(data.kind, data.id), window.location.origin).href;
    try { await navigator.clipboard.writeText(url); setCopyResult("copied"); }
    catch { setCopiedLink(url); setCopyResult("manual"); }
  }
  return <section aria-labelledby="billing-settlement-heading">
    <h2 id="billing-settlement-heading" ref={heading} tabIndex={-1}>
      {kind === "receipt" ? "Payment receipt" : "Credit memo"}{data ? ` · Invoice ${data.invoiceNumber}` : target.invoiceNumber ? ` · Invoice ${target.invoiceNumber}` : ""}
    </h2>
    <button type="button" onClick={onReturn}>{returnLabel}</button>
    {error ? <><p role="alert">{error}</p><button type="button" onClick={reload}>Retry transaction</button></>
      : data ? <><button type="button" onClick={reload}>Refresh transaction</button><SettlementReview data={data}/>
        <button type="button" onClick={() => void copyLink()}>Copy transaction link</button>
        {copyResult === "copied" && <p role="status">Transaction link copied. The recipient must have billing access to this account.</p>}
        {copyResult === "manual" && <label>Copy this transaction link<textarea ref={manualCopy} readOnly value={copiedLink}/></label>}
        {showRelatedInvoice&&<p><a href={billingInvoiceLink(data.invoiceId)} target="_blank" rel="noopener">Open related invoice (new tab)</a></p>}
        {showSupportActions&&<><p><BillingSupportAction target={{topic:"invoice-question",invoice:{id:data.invoiceId,number:data.invoiceNumber},transaction:{kind:data.kind,id:data.id}}}>Ask about this transaction</BillingSupportAction></p>
        <details className="workspace-disclosure" open={requestsOpened} onToggle={event=>setRequestsOpened(event.currentTarget.open)}>
          <summary>View my requests for this {kind==="receipt"?"payment receipt":"credit memo"}</summary>
          {requestsOpened&&<div className="workspace-disclosure-content">
            <ClientBillingRequestsPanel key={data.invoiceId+":"+data.kind+":"+data.id} invoiceId={data.invoiceId} transaction={{kind:data.kind,id:data.id}} canReadInvoices showNewRequest={false}/>
          </div>}
        </details></>}</>
      : <p role="status">Loading transaction…</p>}
  </section>;
}
