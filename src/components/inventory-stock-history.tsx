"use client";

import { useEffect, useRef, useState } from "react";
import type { StockHistoryPage, StockLocation } from "@/lib/inventory/stock-history";
import { stockHistoryFiltersSchema, stockTransactionLabels, type StockHistoryFilters } from "@/lib/inventory/stock-history-filters";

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
  const [result, setResult] = useState<{ key: string; data: StockHistoryPage | null }>();
  const [pagination, setPagination] = useState<{ revision: number; cursors: string[] }>();
  const [filters, setFilters] = useState<StockHistoryFilters>({});
  const [filterError, setFilterError] = useState<string>();
  const cursors = pagination?.revision === revision ? pagination.cursors : [];
  const before = cursors.at(-1);
  const params = new URLSearchParams();
  if (balance.siteId) params.set("siteId", balance.siteId);
  if (balance.departmentId) params.set("departmentId", balance.departmentId);
  if (filters.type) params.set("type", filters.type);
  if (filters.from) params.set("from", filters.from);
  if (filters.through) params.set("through", filters.through);
  if (before) params.set("before", before);
  const path = `/api/inventory/lots/${encodeURIComponent(balance.materialLotId)}/transactions?${params}`;
  const key = JSON.stringify([path, revision, retry]);
  const current = result?.key === key ? result : undefined;

  useEffect(() => {
    heading.current?.focus();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch(path, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("Unable to load stock history");
      const { data }: { data: StockHistoryPage } = await response.json();
      if (!controller.signal.aborted) setResult({ key, data });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ key, data: null });
    });
    return () => controller.abort();
  }, [key, path]);

  return <section className="card form-stack" aria-labelledby="inventory-stock-history-heading">
    <h3 id="inventory-stock-history-heading" ref={heading} tabIndex={-1}>Stock transaction history</h3>
    <p>Lot {lotNumber} · {location}</p>
    <div><button type="button" className="secondary-button" onClick={onClose}>Close history</button></div>
    <form className="form-stack" aria-label="Filter stock transactions" onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      const parsed = stockHistoryFiltersSchema.safeParse({
        type: fields.get("type") || undefined,
        from: fields.get("from") || undefined,
        through: fields.get("through") || undefined,
      });
      if (!parsed.success) {
        setFilterError(parsed.error.issues[0].message);
        return;
      }
      setFilterError(undefined);
      setPagination(undefined);
      setFilters(parsed.data);
    }} onReset={() => {
      setFilterError(undefined);
      setPagination(undefined);
      setFilters({});
    }}>
      <div className="admin-form">
        <label>Transaction type
          <select name="type" defaultValue="">
            <option value="">All transactions</option>
            {Object.entries(stockTransactionLabels).map(([type, label]) =>
              <option key={type} value={type}>{label}</option>)}
          </select>
        </label>
        <label>From date (UTC)<input name="from" type="date" /></label>
        <label>Through date (UTC)<input name="through" type="date" /></label>
      </div>
      {filterError && <p role="alert">{filterError}</p>}
      <div className="section-nav">
        <button type="submit" className="secondary-button">Apply filters</button>
        <button type="reset" className="secondary-button">Clear filters</button>
      </div>
    </form>
    {!current && <p role="status">Loading stock history…</p>}
    {current && !current.data && <>
      <p role="alert">Unable to load stock history.</p>
      <div><button type="button" className="secondary-button" onClick={() => setRetry(value => value + 1)}>Retry</button></div>
    </>}
    {current?.data?.entries.length === 0 && <p role="status">{filters.type || filters.from || filters.through
      ? "No stock transactions match these filters."
      : "No stock transactions recorded at this location."}</p>}
    {current?.data && current.data.entries.length > 0 && <>
      <div className="table-wrap"><table aria-label="Stock transaction history">
        <thead><tr><th scope="col">Occurred (UTC)</th><th scope="col">Transaction</th>
          <th scope="col">Quantity</th><th scope="col">Recorded by</th><th scope="col">Reason</th></tr></thead>
        <tbody>{current.data.entries.map(entry => {
          const pairedLocation = entry.transferLocation;
          const pairedName = pairedLocation ? locationName(pairedLocation) : "";
          return <tr key={entry.id}>
            <td><time dateTime={entry.occurredAt}>{entry.occurredAt.slice(0, 19).replace("T", " ")}</time></td>
            <td>
              {stockTransactionLabels[entry.transactionType] ?? entry.transactionType}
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
    {(cursors.length > 0 || current?.data?.nextCursor) && <nav className="section-nav" aria-label="Stock history pages">
      <button type="button" disabled={cursors.length === 0}
        onClick={() => setPagination({ revision, cursors: cursors.slice(0, -1) })}>Newer transactions</button>
      <span>Page {cursors.length + 1}</span>
      <button type="button" disabled={!current?.data?.nextCursor} onClick={() => {
        const nextCursor = current?.data?.nextCursor;
        if (nextCursor) setPagination({ revision, cursors: [...cursors, nextCursor] });
      }}>Older transactions</button>
    </nav>}
  </section>;
}
