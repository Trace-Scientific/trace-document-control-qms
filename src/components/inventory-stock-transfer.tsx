"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { availableReceiptDepartments, type ReceiptLocations } from "@/lib/inventory/receipt-locations";
import type { InventoryBalanceRecord } from "@/lib/inventory/inventory";

export type StockTransferDestination = { siteId: string | null; departmentId: string | null };

export function InventoryStockTransfer({
  source, lotNumber, sourceLocation, locations, available, disabled, saving, onTransfer, onCancel,
}: {
  source: InventoryBalanceRecord;
  lotNumber: string;
  sourceLocation: string;
  locations: ReceiptLocations;
  available: boolean;
  disabled: boolean;
  saving: boolean;
  onTransfer: (destination: StockTransferDestination, quantity: number, reason: string) => Promise<void>;
  onCancel: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [destinationSite, setDestinationSite] = useState("");
  const [destinationDepartment, setDestinationDepartment] = useState("");
  const siteId = destinationSite === "unassigned" ? null : destinationSite;
  const departmentId = destinationDepartment || null;
  const sites = locations.sites.filter(site => site.active);
  const departments = destinationSite ? availableReceiptDepartments(locations, siteId) : [];
  const sameLocation = Boolean(destinationSite) && siteId === source.siteId && departmentId === source.departmentId;
  const validSite = destinationSite === "unassigned" || sites.some(site => site.id === siteId);
  const validDepartment = !departmentId || departments.some(department => department.id === departmentId);
  const ready = available && !disabled && validSite && validDepartment && !sameLocation;

  useEffect(() => {
    heading.current?.focus();
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready) return;
    const data = new FormData(event.currentTarget);
    const quantity = Number(data.get("quantity"));
    const reason = String(data.get("reason") ?? "").trim();
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > Number(source.quantityOnHand) || !reason) return;
    void onTransfer({ siteId, departmentId }, quantity, reason);
  }

  return <form className="card form-stack" onSubmit={submit}>
    <h3 ref={heading} tabIndex={-1}>Transfer stock</h3>
    <p>Lot {lotNumber} · From {sourceLocation} · {String(source.quantityOnHand)} {source.unitOfMeasure} on hand</p>
    {!available && <p role="status">This source balance is no longer available for a transfer.</p>}
    <fieldset className="admin-form" disabled={disabled || !available}>
      <label>Destination site
        <select required value={destinationSite} onChange={event => {
          setDestinationSite(event.target.value);
          setDestinationDepartment("");
        }}>
          <option value="">Select a destination site</option>
          <option value="unassigned">No site assigned</option>
          {destinationSite && !validSite && <option value={destinationSite} disabled>Selected site is unavailable</option>}
          {sites.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}
        </select>
      </label>
      <label>Destination department
        <select disabled={!destinationSite} value={destinationDepartment} onChange={event => setDestinationDepartment(event.target.value)}>
          <option value="">No department assigned</option>
          {!validDepartment && <option value={destinationDepartment} disabled>Selected department is unavailable</option>}
          {departments.map(department => <option key={department.id} value={department.id}>{department.name}</option>)}
        </select>
      </label>
      <label>Quantity ({source.unitOfMeasure})
        <input name="quantity" type="number" min="0.0001" max={String(source.quantityOnHand)} step="0.0001" required />
      </label>
      <label>Reason<textarea name="reason" required maxLength={2000} /></label>
      {sameLocation && <p role="status">Choose a destination different from the source.</p>}
      <button type="submit" disabled={!ready}>Record transfer</button>
    </fieldset>
    <div><button type="button" className="secondary-button" disabled={saving} onClick={onCancel}>Cancel</button></div>
  </form>;
}
