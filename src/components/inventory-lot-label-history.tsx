"use client";

import { useEffect, useState } from "react";
import type { InventoryLabelHistoryPage } from "@/lib/inventory/inventory-label-history";
import { lotStatusLabels } from "@/lib/inventory/lot-register";

export function InventoryLabelPrintLink({ lotId, issueId }: { lotId: string; issueId: string }) {
  return <a href={`/api/inventory/lots/${encodeURIComponent(lotId)}/labels/${encodeURIComponent(issueId)}/print`}
    target="_blank" rel="noopener noreferrer">Open printable label</a>;
}

export function InventoryLotLabelHistory({ lotId }: { lotId: string }) {
  const [cursors, setCursors] = useState<string[]>([]);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ key: string; data: InventoryLabelHistoryPage | null }>();
  const before = cursors.at(-1);
  const search = before ? `?before=${encodeURIComponent(before)}` : "";
  const path = `/api/inventory/lots/${encodeURIComponent(lotId)}/labels${search}`;
  const key = JSON.stringify([path, retry]);
  const current = result?.key === key ? result : undefined;

  useEffect(() => {
    const controller = new AbortController();
    fetch(path, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("Unable to load label history");
      const { data }: { data: InventoryLabelHistoryPage } = await response.json();
      if (!controller.signal.aborted) setResult({ key, data });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ key, data: null });
    });
    return () => controller.abort();
  }, [key, path]);

  const nextCursor = current?.data?.nextCursor;
  return <div className="form-stack">
    {!current && <p role="status">Loading issued labels…</p>}
    {current && !current.data && <>
      <p role="alert">Unable to load label history.</p>
      <div><button type="button" className="secondary-button" onClick={() => setRetry(value => value + 1)}>Retry</button></div>
    </>}
    {current?.data?.entries.length === 0 && <p>No issued labels found.</p>}
    {current?.data && current.data.entries.length > 0 && <div className="table-wrap">
      <table aria-label="Issued labels for this lot">
        <thead><tr><th scope="col">Issued at (UTC)</th><th scope="col">Issued by</th><th scope="col">Barcode</th>
          <th scope="col">Status at issuance</th><th scope="col">Actions</th></tr></thead>
        <tbody>{current.data.entries.map(issue => <tr key={issue.id}>
          <td><time dateTime={issue.issuedAt}>{issue.issuedAt.slice(0, 19).replace("T", " ")}</time></td>
          <td>{issue.issuedBy || "Recorded user"}</td>
          <td style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{issue.barcodeValue}</td>
          <td>{lotStatusLabels[issue.status]}</td>
          <td><InventoryLabelPrintLink lotId={lotId} issueId={issue.id} /></td>
        </tr>)}</tbody>
      </table>
    </div>}
    {(cursors.length > 0 || nextCursor) && <nav className="section-nav" aria-label="Label history pages">
      <button type="button" disabled={cursors.length === 0}
        onClick={() => setCursors(previous => previous.slice(0, -1))}>Newer labels</button>
      <span>Page {cursors.length + 1}</span>
      <button type="button" disabled={!nextCursor}
        onClick={() => { if (nextCursor) setCursors(previous => [...previous, nextCursor]); }}>Older labels</button>
    </nav>}
  </div>;
}
