"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import type { IssuedInventoryLabel } from "@/lib/inventory/inventory-workspace";
import { lotStatusLabels } from "@/lib/inventory/lot-register";
import { InventoryLabelPrintLink, InventoryLotLabelHistory } from "./inventory-lot-label-history";

export function InventoryLotLabel({ lotId, lotNumber, material, barcode, disabled, onBarcodeAssigned, close }: {
  lotId: string;
  lotNumber: string;
  material?: string;
  barcode?: string | null;
  disabled: boolean;
  onBarcodeAssigned: (barcode: string) => void;
  close: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [issued, setIssued] = useState<IssuedInventoryLabel>();
  const [saving, setSaving] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [error, setError] = useState("");
  const [showHistory, setShowHistory] = useState(false);

  useEffect(() => { heading.current?.focus(); }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || saving || unconfirmed || issued) return;
    const barcodeValue = String(new FormData(event.currentTarget).get("barcode") ?? "").trim();
    if (!barcode && !barcodeValue) return;

    setSaving(true);
    setError("");
    try {
      const response = await fetch(barcode ? "/api/inventory/workspace" : "/api/inventory/controls", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(barcode
          ? { action: "issue_label", lotId, expectedBarcode: barcode }
          : { action: "assign_barcode", lotId, barcodeValue, onlyIfUnassigned: true }),
      });
      const body = await response.json();
      if (response.status >= 500) throw new Error("The operation could not be confirmed");
      if (!response.ok) {
        setError(body.error ?? "The operation could not be completed.");
        return;
      }
      if (barcode && body.data?.id && body.data.labelPayload?.barcodeValue === barcode) {
        setIssued(body.data);
      } else if (!barcode && body.data?.lotId === lotId && body.data.barcodeValue === barcodeValue) {
        onBarcodeAssigned(barcodeValue);
      } else {
        throw new Error("Unexpected response");
      }
    } catch {
      setUnconfirmed(true);
      if (barcode) setShowHistory(true);
      setError(barcode
        ? "Label issuance could not be confirmed. Check label history before issuing again."
        : "Barcode assignment could not be confirmed. Refresh inventory before assigning again.");
    } finally {
      setSaving(false);
    }
  }

  return <section className="card form-stack" aria-labelledby="lot-label-heading">
    <h3 id="lot-label-heading" ref={heading} tabIndex={-1}>Label for lot {lotNumber}</h3>
    {material && <p>{material}</p>}
    {error && <p role="alert">{error}</p>}
    {issued ? <>
      <p role="status">Label issued.</p>
      <dl className="quality-record-details">
        <dt>Barcode</dt><dd>{issued.labelPayload.barcodeValue}</dd>
        <dt>Material</dt><dd>{issued.labelPayload.materialNumber} · {issued.labelPayload.materialName}</dd>
        <dt>Lot number</dt><dd>{issued.labelPayload.lotNumber}</dd>
        <dt>Status at issuance</dt><dd>{lotStatusLabels[issued.labelPayload.status]}</dd>
        <dt>Expiration date</dt><dd>{issued.labelPayload.expirationDate ?? "None recorded"}</dd>
        <dt>Issued at (UTC)</dt><dd><time dateTime={issued.issuedAt}>{issued.issuedAt.slice(0, 19).replace("T", " ")}</time></dd>
        <dt>Issuance ID</dt><dd>{issued.id}</dd>
      </dl>
      <p><InventoryLabelPrintLink lotId={lotId} issueId={issued.id} /></p>
    </> : <form onSubmit={event => void submit(event)}>
      <fieldset disabled={disabled || saving || unconfirmed} className="admin-form" aria-label="Lot label">
        {barcode ? <p>Assigned barcode <strong>{barcode}</strong></p>
          : <label>Barcode<input name="barcode" required maxLength={240} autoComplete="off" /></label>}
        <button type="submit">{barcode ? "Issue label" : "Assign barcode"}</button>
      </fieldset>
    </form>}
    <div><button type="button" className="secondary-button" aria-expanded={showHistory} aria-controls="lot-label-history"
      onClick={() => setShowHistory(current => !current)}>Label history</button></div>
    <div id="lot-label-history" hidden={!showHistory}>
      {showHistory && <InventoryLotLabelHistory key={issued?.id ?? String(unconfirmed)} lotId={lotId} />}
    </div>
    <div><button type="button" className="secondary-button" disabled={saving} onClick={close}>Close label</button></div>
  </section>;
}
