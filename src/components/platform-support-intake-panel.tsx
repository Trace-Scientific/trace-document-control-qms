"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { HelpSupportBillingCustomer } from "@/lib/platform/help-support-queue";
import styles from "./platform-administration-shell.module.css";

type Intake = {
  id: string; organizationName: string; submittedByName: string; subject: string; description: string;
  category: string; priority: string; status: "OPEN" | "ACKNOWLEDGED" | "CLOSED";
  applicationVersion: string | null; pageContext: string | null; browserFamily: string | null;
  correlationId: string | null; submittedAt: string; acknowledgedAt: string | null; closedAt: string | null;
  assignedToIdentityId: string | null; assigneeName: string | null; assignedAt: string | null;
  responseDueAt: string | null; closureDueAt: string | null;
  responseSlaState: "NONE" | "ON_TRACK" | "OVERDUE" | "MET";
  closureSlaState: "NONE" | "ON_TRACK" | "OVERDUE" | "MET";
  customerResolution: string | null;
  billingInvoiceNumber: string | null;
  linkedSupportCaseId: string | null; linkedSupportCaseNumber: string | null;
};
type Owner = { platformIdentityId: string; displayName: string };

export function PlatformSupportIntakePanel({ onOpenBilling, canResolveBilling = false }: {
  canResolveBilling?: boolean;
  onOpenBilling?: (customer: HelpSupportBillingCustomer, requestId: string) => void;
} = {}) {
  const [items, setItems] = useState<Intake[] | null>(null);
  const [owners, setOwners] = useState<Owner[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<"OPEN" | "ACKNOWLEDGED" | "CLOSED" | "ALL">("OPEN");
  const [resolutionNotice, setResolutionNotice] = useState("");
  const [billingOnly, setBillingOnly] = useState(false);
  const visibleItems = billingOnly ? items?.filter(item => item.category === "BILLING") : items;
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [scanBusy, setScanBusy] = useState(false);
  const [openingBilling, setOpeningBilling] = useState<string | null>(null);
  const [billingError, setBillingError] = useState<{ requestId: string; message: string } | null>(null);
  const billingLookup = useRef<AbortController | null>(null);

  useEffect(() => () => billingLookup.current?.abort(), []);

  async function openBilling(item: Intake) {
    if (!onOpenBilling || billingLookup.current) return;
    const controller = new AbortController();
    billingLookup.current = controller;
    setOpeningBilling(item.id);
    setBillingError(null);
    try {
      const params = new URLSearchParams({ view: "billing-customer", id: item.id });
      const response = await fetch("/api/platform/support/intake?" + params, { cache: "no-store", signal: controller.signal });
      const payload = await response.json() as { data?: HelpSupportBillingCustomer; error?: string };
      if (!response.ok || !payload.data) throw new Error(payload.error || "Customer billing could not be opened.");
      if (!controller.signal.aborted) onOpenBilling(payload.data, item.id);
    } catch (problem) {
      if (!controller.signal.aborted) setBillingError({
        requestId: item.id, message: problem instanceof Error ? problem.message : "Customer billing could not be opened.",
      });
    } finally {
      billingLookup.current = null;
      if (!controller.signal.aborted) setOpeningBilling(null);
    }
  }

  const load = useCallback(async (nextStatus: typeof status) => {
    setError(null);
    const suffix = nextStatus === "ALL" ? "" : `?status=${nextStatus}`;
    const response = await fetch(`/api/platform/support/intake${suffix}`, { cache: "no-store" });
    if (!response.ok) throw new Error("Support intake queue could not be loaded.");
    const body = await response.json() as { data: Intake[] };
    setItems(body.data);
  }, []);

  async function loadOwners() {
    const response = await fetch("/api/platform/support/intake?view=owners", { cache: "no-store" });
    if (!response.ok) throw new Error("Support owners could not be loaded.");
    const body = await response.json() as { data: Owner[] };
    setOwners(body.data);
  }

  useEffect(() => {
    void Promise.resolve().then(() => Promise.all([load("OPEN"), loadOwners()])).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Support intake queue could not be loaded."));
  }, [load]);

  async function post(item: Intake, body: Record<string, unknown>) {
    const response = await fetch(`/api/platform/support/intake?id=${encodeURIComponent(item.id)}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    if (!response.ok) { const payload = await response.json().catch(() => null); setError(payload?.error || "Support queue action failed."); return; }
    await load(status);
  }

  async function act(item: Intake, action: "ACKNOWLEDGE" | "CLOSE") {
    const reason = window.prompt(action === "ACKNOWLEDGE" ? "Reason for acknowledgement" : "Reason for closure");
    if (!reason?.trim()) return;
    await post(item, { action, reason });
  }

  async function assign(item: Intake) {
    const defaultOwner = item.assignedToIdentityId ?? owners[0]?.platformIdentityId;
    const ownerId = window.prompt("Platform identity ID to assign", defaultOwner ?? "");
    if (!ownerId?.trim()) return;
    if (!owners.some((owner) => owner.platformIdentityId === ownerId.trim())) { setError("Select an active platform support member."); return; }
    const responseDueAt = window.prompt("Response due time (ISO 8601) — leave blank for no response SLA", item.responseDueAt ?? "");
    if (responseDueAt === null) return;
    const closureDueAt = window.prompt("Closure due time (ISO 8601) — leave blank for no closure SLA", item.closureDueAt ?? "");
    if (closureDueAt === null) return;
    const reason = window.prompt("Reason for assignment / SLA change");
    if (!reason?.trim()) return;
    await post(item, {
      action: "ASSIGN", assignedToIdentityId: ownerId.trim(),
      responseDueAt: responseDueAt.trim() || null, closureDueAt: closureDueAt.trim() || null, reason,
    });
  }

  async function createControlledCase(item: Intake) {
    const reason = window.prompt("Reason controlled tenant support access may be required");
    if (!reason?.trim()) return;
    const response = await fetch(`/api/platform/support/intake?id=${encodeURIComponent(item.id)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "CREATE_SUPPORT_CASE", reason }),
    });
    const payload = await response.json().catch(() => null) as { data?: { supportCaseId?: string; caseNumber?: string }; error?: string } | null;
    if (!response.ok) { setError(payload?.error || "Controlled support case could not be created."); return; }
    setScanNotice(`Controlled support case ${payload?.data?.caseNumber ?? ""} created. Tenant access still requires a separate access request and approval.`);
    await load(status);
  }

  async function scanOverdueSlas() {
    setScanBusy(true); setError(null); setScanNotice(null);
    try {
      const response = await fetch("/api/platform/support/sla-escalations", { method: "POST" });
      const payload = await response.json().catch(() => null) as { data?: { evaluated?: number; notificationsCreated?: number }; error?: string } | null;
      if (!response.ok) throw new Error(payload?.error || "Support SLA escalation scan failed.");
      setScanNotice(`SLA scan complete: ${payload?.data?.evaluated ?? 0} overdue requests evaluated, ${payload?.data?.notificationsCreated ?? 0} new alerts created.`);
      await load(status);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Support SLA escalation scan failed."); }
    finally { setScanBusy(false); }
  }

  function changeStatus(next: typeof status) { setStatus(next); void load(next).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Support intake queue could not be loaded.")); }
  function formatSla(label: string, state: Intake["responseSlaState"], dueAt: string | null) {
    return dueAt ? `${label}: ${state.replace("_", " ").toLowerCase()} · ${new Date(dueAt).toLocaleString()}` : `${label}: not set`;
  }

  return <div>
    <div className={styles.grid}>
      <article className={styles.card}><h3>Customer support intake</h3><p>Review, assign, and track tenant-submitted Help requests without entering the tenant QMS or creating a support session.</p></article>
      <article className={styles.card}><h3>Controlled tenant access</h3><p>If troubleshooting later requires tenant access, use the separate case-bound approval workflow.</p><a className={styles.cardLink} href="/support-access">Open support access</a></article>
    </div>
    <div className={styles.toolbar}>
      <button type="button" disabled={scanBusy} onClick={() => void scanOverdueSlas()}>{scanBusy ? "Scanning…" : "Scan overdue SLAs"}</button>
    </div>
    {resolutionNotice && <div className={styles.notice} role="status">{resolutionNotice}</div>}
    {scanNotice ? <div className={styles.notice} role="status">{scanNotice}</div> : null}
    <div className={styles.toolbar} aria-label="Support intake status filter">
      {(["OPEN","ACKNOWLEDGED","CLOSED","ALL"] as const).map((value) => <button type="button" key={value} onClick={() => changeStatus(value)} disabled={status === value}>{value === "ALL" ? "All" : value.toLowerCase()}</button>)}
      <label><input type="checkbox" checked={billingOnly} onChange={event => setBillingOnly(event.target.checked)} /> Billing requests only</label>
    </div>
    {error ? <div className={styles.error} role="alert">{error}</div> : null}
    {!items ? <div className={styles.notice}>Loading customer support requests…</div> : null}
    {visibleItems?.length === 0 ? <div className={styles.notice}>No support requests match this filter.</div> : null}
    <div className={styles.grid}>
      {visibleItems?.map((item) => <article className={styles.card} key={item.id}>
        <p className={styles.eyebrow}>{item.priority} · {item.category} · {item.status}</p>
        <h3>{item.subject}</h3>
        <p>{item.description}</p>
        <p><strong>Customer:</strong> {item.organizationName}</p>
        {item.billingInvoiceNumber && <p><strong>Invoice:</strong> {item.billingInvoiceNumber}</p>}
        <p><strong>Submitted by:</strong> {item.submittedByName || "Tenant user"}</p>
        <p><strong>Owner:</strong> {item.assigneeName || "Unassigned"}</p>
        <p><strong>Submitted:</strong> {new Date(item.submittedAt).toLocaleString()}</p>
        <p><strong>SLA:</strong> {formatSla("Response", item.responseSlaState, item.responseDueAt)}<br />{formatSla("Closure", item.closureSlaState, item.closureDueAt)}</p>
        <p><strong>Context:</strong> {item.pageContext ?? "Not provided"} · <strong>Browser:</strong> {item.browserFamily ?? "Not provided"}</p>
        <p><strong>App version:</strong> {item.applicationVersion ?? "Not provided"} · <strong>Correlation:</strong> {item.correlationId ?? "Not provided"}</p>
        <p><strong>Controlled support case:</strong> {item.linkedSupportCaseNumber ?? "Not created"}</p>
        {item.customerResolution && <details>
          <summary>Published customer response</summary>
          <p style={{ whiteSpace: "pre-wrap" }}>{item.customerResolution}</p>
        </details>}
        {canResolveBilling && item.category === "BILLING" && item.status !== "CLOSED" &&
          <BillingResolutionForm requestId={item.id} onResolved={message => {
            setItems(current => !current ? null : status === "ALL"
              ? current.map(request => request.id === item.id ? { ...request, status: "CLOSED", customerResolution: message } : request)
              : current.filter(request => request.id !== item.id));
            setResolutionNotice("Customer response published and billing request closed.");
            void load(status).catch(() => setError("The response was published. Refresh the queue to see the updated request."));
          }} />}
        {billingError?.requestId === item.id && <p role="alert">{billingError.message}</p>}
        <div className={styles.toolbar}>
          {onOpenBilling && item.category === "BILLING" &&
            <button type="button" id={`support-billing-${item.id}`} disabled={openingBilling !== null} onClick={() => void openBilling(item)}>
              {openingBilling === item.id ? "Opening…" : item.billingInvoiceNumber ? "Open linked invoice" : "Open customer billing"}
            </button>}
          {item.status !== "CLOSED" ? <button type="button" onClick={() => void assign(item)}>{item.assignedToIdentityId ? "Reassign / SLA" : "Assign / SLA"}</button> : null}
          {item.status !== "CLOSED" && !item.linkedSupportCaseId ? <button type="button" onClick={() => void createControlledCase(item)}>Create controlled support case</button> : null}
          {item.linkedSupportCaseId ? <a className={styles.cardLink} href="/support-access">Open controlled support access</a> : null}
          {item.status === "OPEN" ? <button type="button" onClick={() => void act(item, "ACKNOWLEDGE")}>Acknowledge</button> : null}
          {item.status !== "CLOSED" ? <button type="button" onClick={() => void act(item, "CLOSE")}>{canResolveBilling && item.category === "BILLING" ? "Close without response" : "Close"}</button> : null}
        </div>
      </article>)}
    </div>
  </div>;
}

function BillingResolutionForm({ requestId, onResolved }: { requestId: string; onResolved: (message: string) => void }) {
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [unconfirmed, setUnconfirmed] = useState(false);
  const inFlight = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || !message.trim()) return;
    inFlight.current = true;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/platform/support/intake?id=" + encodeURIComponent(requestId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "RESOLVE_BILLING", message: message.trim() }),
      });
      const payload = await response.json();
      if (response.status >= 400 && response.status < 500 && response.status !== 408) {
        setUnconfirmed(false);
        setError(payload.error || "The customer response could not be published.");
        return;
      }
      if (!response.ok || payload.data?.ok !== true) throw new Error("Publication unconfirmed");
      onResolved(message.trim());
    } catch {
      setUnconfirmed(true);
      setError("Publication could not be confirmed. Retry the same response.");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return <details>
    <summary>Resolve with customer response</summary>
    <form onSubmit={submit}>
      <label>Response visible to the requester
        <textarea required maxLength={1500} rows={4} disabled={saving || unconfirmed} value={message}
          onChange={event => setMessage(event.target.value)} />
      </label>
      <p>Keep internal notes, card details, and bank account information out of the response.</p>
      {error && <p role="alert">{error}</p>}
      <button type="submit" disabled={saving || !message.trim()}>
        {saving ? "Publishing…" : unconfirmed ? "Retry same response" : "Publish response and close"}
      </button>
    </form>
  </details>;
}
