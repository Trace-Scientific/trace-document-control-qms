"use client";

import { useEffect, useRef, useState } from "react";
import type { CapaWorkItem } from "@/lib/quality/capa";
import { filterCapaWorklist, isCapaOverdue, defaultCapaWorklistFilters, type CapaWorklistFilters } from "@/lib/quality/capa-worklist";
export { defaultCapaWorklistFilters };

const stages = {
  OPEN: "Action open",
  NEEDS_CHECK: "Awaiting effectiveness check",
  FAILED_CHECK: "Failed effectiveness check",
};

export function QualityCapaWorklist({ userId, today, filters, onFiltersChange, onOpen }: {
  userId: string;
  today: string;
  filters: CapaWorklistFilters;
  onFiltersChange: (filters: CapaWorklistFilters) => void;
  onOpen: (item: CapaWorkItem) => void;
}) {
  const [items, setItems] = useState<CapaWorkItem[] | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const searchInput = useRef<HTMLInputElement>(null);
  const { owner, stage, query } = filters;

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/quality/events/capa-worklist", { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error("Unable to load the CAPA worklist");
        const body: { data: CapaWorkItem[] } = await response.json();
        if (!Array.isArray(body.data)) throw new Error("Unable to load the CAPA worklist");
        if (!controller.signal.aborted) setItems(body.data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Unable to load the CAPA worklist.");
      });
    return () => controller.abort();
  }, [revision]);

  const visibleItems = items && filterCapaWorklist(items, filters, userId, today);

  function refresh() {
    setItems(null);
    setError("");
    setRevision(current => current + 1);
  }

  return <section className="module-section-stack" aria-labelledby="capa-worklist-heading">
    <div className="section-heading"><div>
      <h3 id="capa-worklist-heading">CAPA worklist</h3>
      <p>Find open actions and completed actions that still need a passing effectiveness check.</p>
    </div></div>
    <div className="admin-form">
      <label>Find a CAPA action
        <input ref={searchInput} type="search" placeholder="Event number, description, or owner" value={query}
          onChange={event => onFiltersChange({ ...filters, query: event.target.value })} />
      </label>
      <label>Action owner<select value={owner} onChange={event => {
        onFiltersChange({ ...filters, owner: event.target.value === "mine" ? "mine" : "all" });
      }}>
        <option value="all">All action owners</option>
        <option value="mine">My assigned actions</option>
      </select></label>
      <label>Work status<select value={stage}
        onChange={event => onFiltersChange({ ...filters, stage: event.target.value as CapaWorklistFilters["stage"] })}>
        <option value="">All pending work</option>
        <option value="OVERDUE">Overdue open actions</option>
        <option value="DUE_TODAY">Open actions due today</option>
        {Object.entries(stages).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <button type="button" className="secondary-button" onClick={refresh} disabled={!items && !error}>Refresh worklist</button>
      {(query || stage) && <button type="button" className="secondary-button" onClick={() => {
        onFiltersChange({ ...defaultCapaWorklistFilters, owner });
        searchInput.current?.focus();
      }}>Clear search and status</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {!items && !error && <p role="status">Loading CAPA worklist…</p>}
    {items && visibleItems && <>
      <p role="status">Showing {visibleItems.length} of {items.length} pending CAPA actions · {visibleItems.filter(item=>isCapaOverdue(item,today)).length} overdue · {visibleItems.filter(item=>item.stage==="FAILED_CHECK").length} failed checks</p>
      {visibleItems.length > 0 && <button type="button" className="primary-button" onClick={() => onOpen(visibleItems[0])}>Open next pending CAPA</button>}
      <div className="table-wrap"><table>
        <thead><tr><th>Quality event</th><th>CAPA action</th><th>Action owner</th><th>Work status</th><th>Action due</th><th>Completed</th><th>Open</th></tr></thead>
        <tbody>
          {visibleItems.map(item => <tr key={item.id}>
            <td><strong>{item.eventNumber}</strong><br />{item.eventSummary}</td>
            <td>{item.description}</td>
            <td>{item.ownerName || "Assigned user"}</td>
            <td>{stages[item.stage]}{isCapaOverdue(item, today) ? " · Overdue" : ""}</td>
            <td>{item.dueAt}</td>
            <td>{item.completedAt ?? "—"}</td>
            <td><button type="button" className="secondary-button" onClick={() => onOpen(item)}
              aria-label={`Open CAPA for ${item.eventNumber}: ${item.description}`}>{item.stage === "OPEN" ? "Open action" : "Open check"}</button></td>
          </tr>)}
          {!visibleItems.length && <tr><td colSpan={7}>{items.length
            ? "No pending CAPA actions match these filters."
            : "No pending CAPA actions across active quality events."}</td></tr>}
        </tbody>
      </table></div>
    </>}
  </section>;
}
