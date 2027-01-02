"use client";

import { useEffect, useRef, useState } from "react";
import { lotStatusLabels } from "@/lib/inventory/lot-register";
import { QualitySourceFollowUpControl } from "./quality-source-follow-up";
import type { LotDispositionPage } from "@/lib/inventory/lot-disposition-history";

export function InventoryLotDispositionHistory({ lotId, lotNumber, material, close, onQualityChanged }: {
  lotId: string;
  lotNumber: string;
  material?: string;
  close: () => void;
  onQualityChanged?: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [cursors, setCursors] = useState<string[]>([]);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ key: string; data: LotDispositionPage | null }>();
  const before = cursors.at(-1);
  const search = before ? `?before=${encodeURIComponent(before)}` : "";
  const path = `/api/inventory/lots/${encodeURIComponent(lotId)}/status${search}`;
  const key = JSON.stringify([path, retry]);
  const current = result?.key === key ? result : undefined;

  useEffect(() => { heading.current?.focus(); }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch(path, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("Unable to load lot disposition history");
      const { data }: { data: LotDispositionPage } = await response.json();
      if (!controller.signal.aborted) setResult({ key, data });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ key, data: null });
    });
    return () => controller.abort();
  }, [key, path]);

  const nextCursor = current?.data?.nextCursor;
  return <section className="card form-stack" aria-labelledby="lot-disposition-history">
    <h3 id="lot-disposition-history" ref={heading} tabIndex={-1}>Disposition history for lot {lotNumber}</h3>
    {material && <p>{material}</p>}
    <div><button type="button" className="secondary-button" onClick={close}>Close history</button></div>
    {!current && <p role="status">Loading disposition history…</p>}
    {current && !current.data && <>
      <p role="alert">Unable to load lot disposition history.</p>
      <div><button type="button" className="secondary-button" onClick={() => setRetry(value => value + 1)}>Retry</button></div>
    </>}
    {current?.data?.entries.length === 0 && <p>No disposition changes recorded.</p>}
    {current?.data && current.data.entries.length > 0 && <div className="table-wrap">
      <table aria-label="Lot disposition history">
        <thead><tr><th scope="col">Recorded at (UTC)</th><th scope="col">From</th><th scope="col">To</th>
          <th scope="col">Recorded by</th><th scope="col">Reason</th></tr></thead>
        <tbody>{current.data.entries.map(change => <tr key={change.id}>
          <td><time dateTime={change.recordedAt}>{change.recordedAt.slice(0, 19).replace("T", " ")}</time></td>
          <td>{lotStatusLabels[change.fromStatus]}</td>
          <td>{lotStatusLabels[change.toStatus]}</td>
          <td>{change.sourceSystem === "inventory-automation" ? "Inventory automation" : change.actorName || change.sourceSystem || "Recorded user"}</td>
          <td style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{change.reason}
            {(change.qualityFollowUp||change.canLinkQualityFollowUp)&&<QualitySourceFollowUpControl source="MATERIAL_LOT_DISPOSITION" sourceId={change.id}
              followUp={change.qualityFollowUp??null} canLink={!!change.canLinkQualityFollowUp} locked={false} onChanged={()=>{setRetry(value=>value+1);onQualityChanged?.();}}/>}
          </td>
        </tr>)}</tbody>
      </table>
    </div>}
    {(cursors.length > 0 || nextCursor) && <nav className="section-nav" aria-label="Disposition history pages">
      <button type="button" disabled={cursors.length === 0}
        onClick={() => setCursors(previous => previous.slice(0, -1))}>Newer changes</button>
      <span>Page {cursors.length + 1}</span>
      <button type="button" disabled={!nextCursor}
        onClick={() => { if (nextCursor) setCursors(previous => [...previous, nextCursor]); }}>Older changes</button>
    </nav>}
  </section>;
}
