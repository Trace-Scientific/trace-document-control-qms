"use client";

import { useState } from "react";
import { PlatformSeatAmendments } from "./platform-seat-amendments";

type Capacity = {
  includedFullUsers: number | null;
  effectiveFullUsers: number | null;
  includedSites: number | null;
  includedLimitedUsers: number | null;
  lockVersion: number;
  status: string;
};

export function PlatformCapacityEditor({ subscriptionId, canManage, onSaved }: {
  subscriptionId: string;
  canManage: boolean;
  onSaved: () => Promise<void>;
}) {
  const [data, setData] = useState<Capacity | null>(null);
  const [sites, setSites] = useState("");
  const [limited, setLimited] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const url = "/api/platform/subscriptions/" + encodeURIComponent(subscriptionId) + "/capacity";
  const changed = data !== null && (sites !== (data.includedSites?.toString() ?? "") ||
    limited !== (data.includedLimitedUsers?.toString() ?? ""));
  const dirty = changed || reason !== "";

  function apply(value: Capacity) {
    setData(value);
    setSites(value.includedSites?.toString() ?? "");
    setLimited(value.includedLimitedUsers?.toString() ?? "");
    setReason("");
  }

  async function load() {
    if (busy || (dirty && !window.confirm("Discard unsaved capacity changes?"))) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) throw new Error("Unable to load allowances.");
      apply((await response.json()).data);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to load allowances.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!data || busy || !changed || !reason.trim()) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          includedSites: sites === "" ? null : Number(sites),
          includedLimitedUsers: limited === "" ? null : Number(limited),
          expectedLockVersion: data.lockVersion,
          reason: reason.trim(),
        }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.data) throw new Error(body?.error ?? "Unable to save allowances.");
      apply(body.data);
      setNotice("Capacity allowances saved.");
      try { await onSaved(); } catch { setError("Saved, but the subscription list could not refresh."); }
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to save allowances.");
    } finally {
      setBusy(false);
    }
  }

  const editable = canManage && data !== null && ["PENDING", "ACTIVE"].includes(data.status);
  return <section>
    <h4>Contracted capacity</h4>
    <button type="button" disabled={busy} onClick={() => void load()}>{data ? "Reload allowances" : "View allowances"}</button>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {data && <>
      <p><strong>Full-user allowance</strong> · {data.effectiveFullUsers ?? "Not recorded"}
        {data.effectiveFullUsers !== null && data.includedFullUsers === null && " (plan allowance)"}</p>
      {editable && <p>{data.status === "ACTIVE"
        ? "Use a seat amendment to add full users, or prepare a replacement contract."
        : "Replace the pending subscription to change its full-user allowance."}</p>}
      <form onSubmit={event => { event.preventDefault(); void save(); }}>
        <fieldset disabled={busy || !editable}>
          <legend>Site and limited-user allowances</legend>
          <label>Included sites <input type="number" min="0" max="2147483647" step="1" value={sites} onChange={event => setSites(event.target.value)} /></label>
          <label>Included limited users <input type="number" min="0" max="2147483647" step="1" value={limited} onChange={event => setLimited(event.target.value)} /></label>
          <p>Leave a field blank when its allowance has yet to be recorded.</p>
          {editable && <>
            <label>Reason for change <textarea required maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} /></label>
            <button type="submit" disabled={!changed || !reason.trim()}>Save allowances</button>
            <button type="button" disabled={!dirty} onClick={() => { apply(data); setError(""); setNotice(""); }}>Discard changes</button>
          </>}
        </fieldset>
      </form>
      <PlatformSeatAmendments key={subscriptionId} subscriptionId={subscriptionId} canManage={canManage && data.status === "ACTIVE"} lockVersion={data.lockVersion} />
    </>}
  </section>;
}
