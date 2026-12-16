"use client";

import { type RefObject, useState } from "react";

type HistoryKind = "payment" | "credit";
type HistoryPage<T> = { data: T[]; nextCursor: string | null };

export function useInvoiceLedgerHistory<T>(path: string, invoiceId: string, inFlightRef: RefObject<boolean>) {
  const [page, setPage] = useState<HistoryPage<T> | null>(null);
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function load(term: string, cursor?: string) {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setLoading(true);
    setError("");
    try {
      const query = new URLSearchParams({ invoiceId, search: term, limit: "50" });
      if (cursor) query.set("before", cursor);
      const response = await fetch(path + "?" + query, { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error("History could not be loaded.");
      const next = await response.json() as HistoryPage<T>;
      if (!Array.isArray(next.data)) throw new Error("History could not be loaded.");
      setPage((current) => cursor && current ? { ...next, data: [...current.data, ...next.data] } : next);
      setAppliedSearch(term);
    } catch {
      setError("History could not be loaded. Try again.");
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }

  return {
    rows: page?.data ?? null,
    hasOlder: Boolean(page?.nextCursor),
    loading, error, search, setSearch, appliedSearch,
    reload: () => load(search.trim()),
    loadOlder: () => page?.nextCursor && load(appliedSearch, page.nextCursor),
    reset: () => { setPage(null); setError(""); },
  };
}

export function InvoiceLedgerHistorySearch({ kind, search, onSearch, onSubmit, disabled, loading, error }: {
  kind: HistoryKind;
  search: string;
  onSearch: (search: string) => void;
  onSubmit: () => void;
  disabled: boolean;
  loading: boolean;
  error: string;
}) {
  return <>
    <form onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
      <label>Search {kind} references
        <input type="search" maxLength={200} value={search} onChange={(event) => onSearch(event.target.value)} />
      </label>
      <button type="submit" disabled={disabled}>{loading ? "Loading…" : `Load ${kind} history`}</button>
    </form>
    {error && <p role="alert">{error}</p>}
  </>;
}
