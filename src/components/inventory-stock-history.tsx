"use client";

import { useEffect, useRef, useState } from "react";
import type { StockHistoryEntry, StockLocation } from "@/lib/inventory/stock-history";

const transactionLabels: Readonly<Record<string, string>> = {
  RECEIPT: "Receipt",
  CONSUMPTION: "Consumption",
  ADJUSTMENT_IN: "Stock increase",
  ADJUSTMENT_OUT: "Stock decrease",
  TRANSFER_IN: "Transfer in",
  TRANSFER_OUT: "Transfer out",
};

type History = { entries: StockHistoryEntry[]; hasMore: boolean };

export function InventoryStockHistory({ balance, lotNumber, location, revision, locationName, onOpenLocation, onClose }: {
  balance: StockLocation;
  lotNumber: string;
  location: string;
  revision: number;
  locationName: (location: StockLocation) => string;
  onOpenLocation: (location: StockLocation) => void;
  onClose: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ key: string; data: History | null }>();
  const params = new URLSearchParams();
  if (balance.siteId) params.set("siteId", balance.siteId);
  if (balance.departmentId) params.set("departmentId", balance.departmentId);
  const path = `/api/inventory/lots/${encodeURIComponent(balance.materialLotId)}/transactions?${params}`;
  const key = JSON.stringify([path, revision, retry]);
  const current = result?.key === key ? result : undefined;

  useEffect(() => {
    heading.current?.focus();
  }, [path]);

  useEffect(() => {
    const controller = new AbortController();
    fetch(path, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("Unable to load stock history");
      const { data }: { data: History } = await response.json();
      if (!controller.signal.aborted) setResult({ key, data });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ key, data: null });
    });
    return () => controller.abort();
  }, [key, path]);

  return <section className="card form-stack" aria-labelledby="inventory-stock-history-heading">
    <h3 id="inventory-stock-history-heading" ref={heading} tabIndex={-1}>Recent stock transactions</h3>
    <p>Lot {lotNumber} · {location}</p>
    <div><button type="button" className="secondary-button" onClick={onClose}>Close history</button></div>
    {!current && <p role="status">Loading stock history…</p>}
    {current && !current.data && <>
      <p role="alert">Unable to load stock history.</p>
      <div><button type="button" className="secondary-button" onClick={() => setRetry(value => value + 1)}>Retry</button></div>
    </>}
    {current?.data?.entries.length === 0 && <p>No stock transactions recorded at this location.</p>}
    {current?.data && current.data.entries.length > 0 && <>
      {current.data.hasMore && <p>Showing the latest 50 transactions.</p>}
      <div className="table-wrap"><table aria-label="Stock transaction history">
        <thead><tr><th scope="col">Occurred (UTC)</th><th scope="col">Transaction</th>
          <th scope="col">Quantity</th><th scope="col">Recorded by</th><th scope="col">Reason</th></tr></thead>
        <tbody>{current.data.entries.map(entry => {
          const pairedLocation = entry.transferLocation;
          const pairedName = pairedLocation ? locationName(pairedLocation) : "";
          return <tr key={entry.id}>
            <td><time dateTime={entry.occurredAt}>{entry.occurredAt.slice(0, 19).replace("T", " ")}</time></td>
            <td>
              {transactionLabels[entry.transactionType] ?? entry.transactionType}
              {pairedLocation && <div>
                {entry.transactionType === "TRANSFER_OUT" ? "To" : "From"}{" "}
                <button type="button" className="link-button" aria-label={`View stock history at ${pairedName}`}
                  onClick={() => onOpenLocation(pairedLocation)}>{pairedName}</button>
              </div>}
            </td>
            <td>{entry.quantity} {entry.unitOfMeasure}</td><td>{entry.actorName}</td><td>{entry.reason}</td>
          </tr>;
        })}</tbody>
      </table></div>
    </>}
  </section>;
}
