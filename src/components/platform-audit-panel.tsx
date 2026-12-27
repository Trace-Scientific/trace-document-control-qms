"use client";

import { useCallback, useEffect, useState } from "react";
import styles from "./platform-administration-shell.module.css";

type AuditRecord = {
  id: string; actorIdentityId: string | null; actorMembershipId: string | null; actorEmail: string | null;
  occurredAt: string; action: string; entityType: string; entityId: string | null; entityVersion: string | null;
  correlationId: string | null; requestId: string | null; reason: string | null; metadata: unknown;
};
type Facet = { value: string; count: number };
type Payload = {
  data: AuditRecord[];
  facets: { actions: Facet[]; entityTypes: Facet[] };
  nextCursor: { occurredAt: string; id: string } | null;
};
type Filters = { action: string; entityType: string; entityId: string; actorIdentityId: string; from: string; to: string };
const emptyFilters: Filters = { action: "", entityType: "", entityId: "", actorIdentityId: "", from: "", to: "" };

const billingAuditViews = {
  statements: { title: "Statement downloads", action: "billing.statement.exported" },
  reconciliation: { title: "Reconciliation downloads", action: "billing.reconciliation.exported" },
  lifecycle: { title: "Commercial lifecycle downloads", action: "billing.lifecycle.exported" },
  activity: { title: "Payment and credit exports", action: "billing.activity.exported" },
} as const;

export type BillingAuditKind = keyof typeof billingAuditViews;
export type BillingAuditFocus = { id: string; displayName: string; kind: BillingAuditKind };

function auditEventTitle(item: AuditRecord, kind?: BillingAuditKind) {
  if (kind !== "activity" || !item.metadata || typeof item.metadata !== "object") return item.action;
  const metadata = item.metadata as { filters?: { kind?: unknown }; rowCount?: unknown; format?: unknown };
  const type = metadata.filters?.kind;
  if (type !== "PAYMENTS" && type !== "CREDITS") return "Payment or credit CSV export";
  const title = `${type === "PAYMENTS" ? "Payments" : "Credits"}${metadata.format === "totals-csv" ? " totals" : ""} CSV`;
  return typeof metadata.rowCount === "number" ? `${title} · ${metadata.rowCount.toLocaleString()} rows` : title;
}

export function PlatformAuditPanel({ billingAudit }: { billingAudit?: BillingAuditFocus } = {}) {
  const customerId = billingAudit?.id;
  const view = billingAudit && billingAuditViews[billingAudit.kind];
  const [result, setResult] = useState<Payload | null>(null);
  const [filters, setFilters] = useState(emptyFilters);
  const [applied, setApplied] = useState(emptyFilters);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);

  const load = useCallback(async (next: Filters, cursor?: NonNullable<Payload["nextCursor"]>, signal?: AbortSignal) => {
    setBusy(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: "100" });
      if (customerId && view) {
        params.set("exactAction", view.action);
        params.set("entityType", "CustomerAccount");
        params.set("entityId", customerId);
      } else {
        for (const key of ["action", "entityType", "entityId"] as const) {
          if (next[key].trim()) params.set(key, next[key].trim());
        }
      }
      if (next.actorIdentityId.trim()) params.set("actorIdentityId", next.actorIdentityId.trim());
      if (next.from) params.set("from", new Date(next.from).toISOString());
      if (next.to) params.set("to", new Date(next.to).toISOString());
      if (cursor) {
        params.set("cursorOccurredAt", cursor.occurredAt);
        params.set("cursorId", cursor.id);
      }
      const response = await fetch("/api/platform/audit?" + params, { cache: "no-store", signal });
      const payload = await response.json() as Payload & { error?: string };
      if (!response.ok) throw new Error(payload.error || "Platform audit could not be loaded.");
      if (signal?.aborted) return;
      setResult(current => cursor && current ? { ...payload, data: [...current.data, ...payload.data] } : payload);
      setApplied(next);
    } catch (problem) {
      if (!signal?.aborted) setError(problem instanceof Error ? problem.message : "Platform audit could not be loaded.");
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }, [customerId, view]);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) return load(emptyFilters, undefined, controller.signal);
    });
    return () => controller.abort();
  }, [load]);

  function change(key: keyof Filters, value: string) {
    setFilters(current => ({ ...current, [key]: value }));
  }

  return <div className={styles.grid}>
    <article className={styles.card}>
      <h3 id={billingAudit ? "billing-export-audit-heading" : undefined} tabIndex={billingAudit ? -1 : undefined}>
        {view && billingAudit ? view.title + " for " + billingAudit.displayName : "Immutable platform audit"}
      </h3>
      {!billingAudit && <p>Read-only Trace control-plane history. This browser does not join tenant document, training, quality, laboratory, or other regulated QMS record tables.</p>}
      <form onSubmit={event => { event.preventDefault(); if (!busy) void load(filters); }}>
        {!billingAudit && <>
          <label>Action contains
            <input value={filters.action} onChange={event => change("action", event.target.value)} placeholder="customer_account, subscription, support..." />
          </label>
          <label>Entity type
            <input list="platform-audit-entity-types" value={filters.entityType} onChange={event => change("entityType", event.target.value)} placeholder="CustomerAccount" />
            <datalist id="platform-audit-entity-types">{result?.facets.entityTypes.map(facet => <option key={facet.value} value={facet.value}>{facet.count}</option>)}</datalist>
          </label>
          <label>Entity UUID
            <input value={filters.entityId} onChange={event => change("entityId", event.target.value)} />
          </label>
        </>}
        <label>Actor platform identity UUID
          <input value={filters.actorIdentityId} onChange={event => change("actorIdentityId", event.target.value)} />
        </label>
        <label>From
          <input type="datetime-local" value={filters.from} onChange={event => change("from", event.target.value)} />
        </label>
        <label>To
          <input type="datetime-local" value={filters.to} onChange={event => change("to", event.target.value)} />
        </label>
        <button type="submit" disabled={busy}>{busy ? "Loading…" : "Apply filters"}</button>
        <button type="button" disabled={busy} onClick={() => {
          setFilters(emptyFilters);
          void load(emptyFilters);
        }}>Clear filters</button>
      </form>
      {!billingAudit && result && <p>{result.facets.actions.length} action types · {result.facets.entityTypes.length} entity types represented in audit facets</p>}
    </article>

    <article className={styles.card}>
      <h3>Audit events</h3>
      {result?.data.length === 0 && <p>No platform audit events match the current filters.</p>}
      {result?.data.map(item => <details key={item.id}>
        <summary><strong>{auditEventTitle(item, billingAudit?.kind)}</strong> · {item.entityType} · {new Date(item.occurredAt).toLocaleString()}</summary>
        <p>Actor: {item.actorEmail || item.actorIdentityId || "System / unattributed"}</p>
        <p>Entity: {item.entityId || "None"}{item.entityVersion ? " · version " + item.entityVersion : ""}</p>
        <p>Reason: {item.reason || "No reason recorded"}</p>
        <p>Correlation: {item.correlationId || "None"} · Request: {item.requestId || "None"}</p>
        <pre>{JSON.stringify(item.metadata ?? {}, null, 2)}</pre>
      </details>)}
      {result?.nextCursor ? <button type="button" disabled={busy} onClick={() => {
        if (result.nextCursor) void load(applied, result.nextCursor);
      }}>Load older events</button> : result && <p>End of current audit result set.</p>}
    </article>

    {error && <div className={styles.error} role="alert">{error}</div>}
  </div>;
}
