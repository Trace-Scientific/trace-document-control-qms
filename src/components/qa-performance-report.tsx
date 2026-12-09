"use client";

import { useEffect, useState, type FormEvent } from "react";

async function saveDownload(response: Response, filename: string) {
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function QaPerformanceReport({ plan }: { plan: { id: string; periodStart: string; periodEnd: string; status: string } }) {
  const [canExport, setCanExport] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/qa/capabilities", { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) return;
        const body = await response.json();
        if (!controller.signal.aborted) setCanExport(body.data.canExport === true);
      }).catch(() => {});
    return () => controller.abort();
  }, []);

  async function download(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const start = String(data.get("start"));
    const end = String(data.get("end"));
    if (start > end) {
      setMessage("End date must be on or after the start date.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/qa/plans/${plan.id}/performance-report`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ start, end }),
      });
      if (!response.ok) {
        const body = await response.json();
        setMessage(body.error ?? "Unable to download QA performance.");
        return;
      }
      await saveDownload(response, `qa-performance-${start}-${end}.csv`);
      setMessage("QA performance report generated.");
    } catch {
      setMessage("Unable to download QA performance.");
    } finally {
      setBusy(false);
    }
  }

  async function downloadEvidence() {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/qa/plans/${plan.id}/inspection-evidence`, { method: "POST" });
      if (!response.ok) {
        const body = await response.json();
        setMessage(body.error ?? "Unable to download inspection evidence.");
        return;
      }
      await saveDownload(response, `qa-inspection-${plan.id}.html`);
      setMessage("QA inspection evidence generated.");
    } catch {
      setMessage("Unable to download inspection evidence.");
    } finally {
      setBusy(false);
    }
  }

  if (!canExport) return null;
  return <details>
    <summary>Export QA reports</summary>
    <form className="admin-form" onSubmit={event => void download(event)}>
      <fieldset disabled={busy}>
        <legend>Reporting period within this program</legend>
        <label>Start date<input type="date" name="start" required min={plan.periodStart} max={plan.periodEnd} defaultValue={plan.periodStart}/></label>
        <label>End date<input type="date" name="end" required min={plan.periodStart} max={plan.periodEnd} defaultValue={plan.periodEnd}/></label>
        <button type="submit">{busy ? "Generating…" : "Download CSV"}</button>
      </fieldset>
    </form>
    {["APPROVED", "CLOSED"].includes(plan.status) && <button type="button" className="secondary-button" disabled={busy}
      onClick={() => void downloadEvidence()}>Download inspection evidence</button>}
    {message && <p role="status">{message}</p>}
  </details>;
}
