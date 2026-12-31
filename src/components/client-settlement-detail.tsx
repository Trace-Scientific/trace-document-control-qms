"use client";

import { useEffect, useRef, useState } from "react";
import type { ClientSettlementDetail } from "@/lib/billing/client-financial-document";
import { money } from "./client-billing-format";

export type SettlementTarget = Pick<ClientSettlementDetail, "kind" | "id" | "invoiceId" | "invoiceNumber">;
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
    <p><a href={link}>{type} CSV</a> · <a href={link + "&format=print"}>Print</a> · <a href={link + "&format=pdf"}>PDF</a></p>
  </>;
}

export function ClientSettlementDetail({ target, returnLabel, onReturn }: {
  target: SettlementTarget; returnLabel: string; onReturn: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<SettlementView | null>(null);
  const [error, setError] = useState("");
  const { id, kind, invoiceId } = target;
  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/billing/transactions/" + kind + "/" + encodeURIComponent(id), { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw Error(response.status === 404 ? "Transaction not found." :
          response.status === 401 ? "Sign in to view this transaction." :
          response.status === 403 ? "Billing access denied." : "Unable to load the transaction.");
        const body = await response.json() as { data?: SettlementView };
        if (body.data?.id !== id || body.data.kind !== kind || body.data.invoiceId !== invoiceId) throw Error("Transaction not found.");
        if (!controller.signal.aborted) setData(body.data);
      }).catch(problem => { if (!controller.signal.aborted) setError(problem.message); });
    return () => controller.abort();
  }, [id, kind, invoiceId, revision]);
  function reload() {
    setData(null); setError(""); setRevision(value => value + 1); heading.current?.focus();
  }
  return <section aria-labelledby="billing-settlement-heading">
    <h2 id="billing-settlement-heading" ref={heading} tabIndex={-1}>
      {kind === "receipt" ? "Payment receipt" : "Credit memo"} · Invoice {target.invoiceNumber}
    </h2>
    <button type="button" onClick={onReturn}>{returnLabel}</button>
    {error ? <><p role="alert">{error}</p><button type="button" onClick={reload}>Retry transaction</button></>
      : data ? <><button type="button" onClick={reload}>Refresh transaction</button><SettlementReview data={data}/></>
      : <p role="status">Loading transaction…</p>}
  </section>;
}
