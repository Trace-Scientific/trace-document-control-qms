"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  requirementSourceLabels, requirementSourceUrl, type RequirementSourceKind,
  type RequirementSource, type RequirementSourceLink,
} from "@/lib/audits/requirement-source-types";

type SourceWorklist = { links: RequirementSourceLink[]; truncated: boolean; allowedKinds: RequirementSourceKind[] };

async function loadSourceData<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...options, cache: "no-store" });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error ?? "Unable to load accreditation source records.");
  return payload.data;
}

export function RequirementSourceRecords({ requirementId, locked }: { requirementId: string; locked: boolean }) {
  const endpoint = "/api/audits/requirement-evidence/source-records/" + encodeURIComponent(requirementId);
  const [data, setData] = useState<SourceWorklist | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    loadSourceData<SourceWorklist>(endpoint, { signal: controller.signal })
      .then(payload => {
        if (!controller.signal.aborted) { setData(payload); setError(""); }
      })
      .catch(problem => { if (!controller.signal.aborted) setError(problem.message); });
    return () => controller.abort();
  }, [endpoint, refresh]);

  return <div>
    <h6>Linked source records</h6>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {!data && !error && <p role="status">Loading source records…</p>}
    {data && <>
      {data.allowedKinds.length > 0 && <SourcePicker endpoint={endpoint} kinds={data.allowedKinds} locked={locked}
        onLinked={created => {
          setRefresh(value => value + 1);
          setMessage(created ? "Source record linked." : "This source record is already linked.");
        }} />}
      {data.links.length === 0 ? <p>No source records are available for this requirement.</p> :
        <ul>{data.links.map(link => <li key={link.id}>
          <Link prefetch={false} href={requirementSourceUrl(link.sourceKind, link.sourceId)}>
            {requirementSourceLabels[link.sourceKind]} · {link.number} · {link.title}
          </Link>
          <p>{link.note}</p>
        </li>)}</ul>}
      {data.truncated && <p>Showing 100 recent source links. Additional links are included in the inspection packet.</p>}
    </>}
  </div>;
}

function SourcePicker({ endpoint, kinds, locked, onLinked }: {
  endpoint: string; kinds: RequirementSourceKind[]; locked: boolean; onLinked: (created: boolean) => void;
}) {
  const [kind, setKind] = useState<RequirementSourceKind | "">("");
  const [query, setQuery] = useState("");
  const [searchRevision, setSearchRevision] = useState(0);
  const [records, setRecords] = useState<RequirementSource[] | null>(null);
  const [sourceId, setSourceId] = useState("");
  const [error, setError] = useState("");
  const [searchError, setSearchError] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const searchRequest = useRef<AbortController | null>(null);
  const selected = records?.find(record => record.id === sourceId);

  useEffect(() => {
    if (!kind) return;
    const controller = new AbortController();
    searchRequest.current = controller;
    const timeout = setTimeout(() => {
      const params = new URLSearchParams({ kind, q: query.trim() });
      loadSourceData<RequirementSource[]>(endpoint + "?" + params, { signal: controller.signal })
        .then(payload => { if (!controller.signal.aborted) setRecords(payload); })
        .catch(problem => { if (!controller.signal.aborted) setSearchError(problem.message); });
    }, 250);
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [kind, query, endpoint, searchRevision]);

  function clearSearchResults() {
    searchRequest.current?.abort();
    setRecords(null);
    setSourceId("");
    setSearchError("");
    setError("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!kind || !selected || saving.current || locked) return;
    const form = event.currentTarget;
    const note = new FormData(form).get("note");
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await loadSourceData<{ created: boolean }>(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, sourceId, note }),
      });
      form.reset();
      clearSearchResults();
      setSearchRevision(value => value + 1);
      onLinked(result.created);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Unable to link the source record.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return <details className="workspace-disclosure">
    <summary>Link a source record</summary>
    <div className="workspace-disclosure-content">
      <label>Record type<select value={kind} disabled={busy || locked} onChange={event => {
        setKind(event.target.value as RequirementSourceKind | "");
        setQuery("");
        clearSearchResults();
      }}>
        <option value="">Select a record type</option>
        {kinds.map(value => <option key={value} value={value}>{requirementSourceLabels[value]}</option>)}
      </select></label>
      {kind && <>
        <label>Find a record
          <input type="search" value={query} maxLength={240} placeholder="Record number or title" disabled={busy || locked}
            onChange={event => {
              setQuery(event.target.value);
              clearSearchResults();
            }} />
        </label>
        {searchError && <>
          <p role="alert">{searchError}</p>
          <button type="button" disabled={busy || locked} onClick={() => {
            clearSearchResults();
            setSearchRevision(value => value + 1);
          }}>Retry search</button>
        </>}
        {!records && !searchError && <p role="status">Finding eligible records…</p>}
        {records?.length === 0 && <p>No eligible records match this search.</p>}
        {!!records?.length && <form onSubmit={save}>
          <fieldset disabled={busy || locked}><legend>Requirement link</legend>
            <label>Source record<select value={sourceId} required onChange={event => {
              setSourceId(event.target.value);
              setError("");
            }}>
              <option value="">Select a record</option>
              {records.map(record => <option key={record.id} value={record.id}>{record.number} · {record.title}</option>)}
            </select></label>
            {selected && <>
              <label key={selected.id}>Relevance to this requirement<textarea name="note" required maxLength={4000} rows={3} /></label>
              <button>Link record</button>
            </>}
          </fieldset>
        </form>}
        {error && <p role="alert">{error}</p>}
      </>}
    </div>
  </details>;
}
