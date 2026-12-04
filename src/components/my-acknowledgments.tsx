"use client";

import { useState, type FormEvent } from "react";

type Assignment = {
  assignmentId: string;
  documentId: string;
  documentVersionId: string;
  documentNumber: string;
  title: string;
  revisionLabel: string;
  contentHash: string;
  dueAt: string | null;
  assignedAt: string;
  dueState: "UPCOMING" | "DUE" | "OVERDUE";
  daysUntilDue: number | null;
};

type Completion = { completionId: string; completedAt: string; documentNumber: string; title: string; revisionLabel: string };

const meaning = "I acknowledge that I have read and understand this controlled document.";

export function MyAcknowledgments() {
  const [history, setHistory] = useState<Completion[]>([]);
  const [historyError, setHistoryError] = useState("");
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [tab, setTab] = useState<"outstanding" | "completed">("outstanding");
  const [open, setOpen] = useState(false);
  const [organizationId, setOrganizationId] = useState("");
  const [items, setItems] = useState<Assignment[]>([]);
  const [selected, setSelected] = useState<Assignment | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"ALL" | Assignment["dueState"]>("ALL");
  const [attachment, setAttachment] = useState<{ originalName: string; status: string } | null>(null);
  const [downloaded, setDownloaded] = useState(false);
  const [content, setContent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function loadHistoryPage(orgId: string, cursor?: string) {
    setHistoryError("");
    const params = new URLSearchParams({ organizationId: orgId });
    if (cursor) params.set("cursor", cursor);
    const response = await fetch(`/api/documents/acknowledgments/history?${params}`, {
      credentials: "same-origin",
    }).catch(() => null);
    const body = await response?.json().catch(() => null);
    if (!response?.ok || !Array.isArray(body?.data)) {
      setHistoryError(cursor
        ? "Unable to load older acknowledgments. Try again."
        : "Unable to load completed acknowledgments. Reopen the panel to retry.");
      return;
    }
    const page = body.data as Completion[];
    setHistory(previous => cursor ? [...previous, ...page] : page);
    setHistoryCursor(typeof body.nextCursor === "string" ? body.nextCursor : null);
  }

  async function loadOlderHistory() {
    if (!organizationId || !historyCursor || busy) return;
    setBusy(true);
    try {
      await loadHistoryPage(organizationId, historyCursor);
    } finally {
      setBusy(false);
    }
  }

  async function loadQueue() {
    setBusy(true);
    setError("");
    setItems([]);
    setHistory([]);
    setHistoryCursor(null);
    setHistoryError("");
    const workspace = await fetch("/api/workspace/dashboard", { credentials: "same-origin" }).catch(() => null);
    const workspaceBody = await workspace?.json().catch(() => null);
    if (!workspace?.ok || !workspaceBody?.data?.organizationId) {
      setBusy(false);
      setError(workspaceBody?.error || "Unable to load acknowledgment workspace.");
      return;
    }
    const orgId = String(workspaceBody.data.organizationId);
    setOrganizationId(orgId);
    const [response] = await Promise.all([
      fetch(`/api/documents/acknowledgments?organizationId=${encodeURIComponent(orgId)}&scope=mine`, {
        credentials: "same-origin",
      }).catch(() => null),
      loadHistoryPage(orgId),
    ]);
    const body = await response?.json().catch(() => null);
    setBusy(false);
    if (!response?.ok || !Array.isArray(body?.data)) {
      setItems([]);
      setError(response?.status === 403 ? "Your account does not have acknowledgment access." : body?.error || "Unable to load acknowledgments.");
      return;
    }
    setItems(body.data as Assignment[]);
  }

  async function openPanel() {
    setOpen(true);
    setTab("outstanding");
    setNotice("");
    setSelected(null);
    await loadQueue();
  }

  async function selectAssignment(item: Assignment) {
    setSelected(item);
    setAttachment(null);
    setDownloaded(false);
    setContent(null);
    setError("");
    setBusy(true);
    const response = await fetch(`/api/documents/acknowledgments/${encodeURIComponent(item.assignmentId)}`, { credentials: "same-origin" }).catch(() => null);
    const body = await response?.json().catch(() => null);
    const revision = body?.data;
    if (response?.ok && revision?.id === item.documentVersionId && revision.contentHash === item.contentHash && ((typeof revision.contentText === "string" && revision.contentText.trim()) || revision.file)) {
      setContent(typeof revision.contentText === "string" ? revision.contentText : "");
      setAttachment(revision.file ?? null);
    } else {
      setError("The exact assigned document content could not be loaded. Return to the queue and try again, or contact your document coordinator.");
    }
    setBusy(false);
  }

  async function downloadAttachment() {
    if (!selected || !attachment || busy) return;
    setBusy(true);
    setError("");
    setDownloaded(false);
    try {
      const response = await fetch(`/api/documents/acknowledgments/${encodeURIComponent(selected.assignmentId)}?download=1`, { credentials: "same-origin" });
      if (!response.ok) throw new Error("Download failed");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = attachment.originalName;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      setDownloaded(true);
    } catch {
      setError("The assigned attachment could not be downloaded. Retry or contact your document coordinator.");
    } finally {
      setBusy(false);
    }
  }

  const canAcknowledge = content !== null && (!attachment || downloaded);

  async function complete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !organizationId || busy || !canAcknowledge) return;
    const formElement = event.currentTarget;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    setNotice("");
    const response = await fetch("/api/documents/acknowledgments", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        operation: "COMPLETE",
        organizationId,
        assignmentId: selected.assignmentId,
        password: String(form.get("password")),
        confirmed: form.get("confirmed") === "on",
      }),
    }).catch(() => null);
    const body = await response?.json().catch(() => null);
    setBusy(false);
    formElement.reset();
    if (!response || response.status >= 500 || (response.ok && !body?.data)) {
      setSelected(null);
      await loadQueue();
      setError("Acknowledgment outcome could not be confirmed. Check the refreshed queue before retrying.");
      return;
    }
    if (!response.ok) {
      setError(body?.error || "Acknowledgment could not be completed.");
      return;
    }
    setNotice(`Acknowledgment recorded for ${selected.documentNumber} v${selected.revisionLabel}.`);
    setSelected(null);
    await loadQueue();
  }

  const visible = items.filter(item => (filter === "ALL" || item.dueState === filter) && `${item.documentNumber} ${item.title} v${item.revisionLabel}`.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      <button type="button" style={{ position: "fixed", right: 24, bottom: 80, zIndex: 80 }} onClick={openPanel}>
        My acknowledgments
      </button>
      {open && (
        <div className="modal-backdrop" role="presentation">
          <div className="modal detail-modal" role="dialog" aria-modal="true" aria-labelledby="my-acknowledgments-title">
            <div className="modal-head">
              <div>
                <h2 id="my-acknowledgments-title">My acknowledgments</h2>
                <p>Read and acknowledge the exact effective controlled-document version assigned to you.</p>
              </div>
              <button aria-label="Close acknowledgments" disabled={busy} onClick={() => setOpen(false)}>×</button>
            </div>
            <div className="detail-body">
              {notice && <div className="notice" role="status"><span>{notice}</span></div>}
              {error && <div className="detail-error" role="alert">{error}</div>}
              {!selected && <div role="group" aria-label="Acknowledgment views">
                <button type="button" disabled={busy} aria-pressed={tab === "outstanding"} onClick={() => setTab("outstanding")}>Outstanding</button>
                <button type="button" disabled={busy} aria-pressed={tab === "completed"} onClick={() => setTab("completed")}>Completed</button>
              </div>}
              {!selected && tab === "completed" && <section className="review-list">
                <h3>Completed acknowledgments</h3>
                {historyError && <p role="alert">{historyError}</p>}
                {!busy && !historyError && !history.length && <p>No completed acknowledgments.</p>}
                {history.map(item => <div className="content-card" key={item.completionId}>
                  <strong>{item.documentNumber} · v{item.revisionLabel}</strong>
                  <p>{item.title}</p>
                  <p>Completed {new Date(item.completedAt).toLocaleString()}</p>
                </div>)}
                {historyCursor && <button type="button" className="secondary-button" disabled={busy}
                  onClick={() => void loadOlderHistory()}>
                  {busy ? "Loading older acknowledgments…" : "Load older acknowledgments"}
                </button>}
              </section>}
              {tab === "outstanding" && busy && items.length === 0 && <p>Loading acknowledgments…</p>}
              {tab === "outstanding" && !busy && !error && items.length === 0 && (
                <div className="permission-state">
                  <strong>No outstanding acknowledgments</strong>
                  <span>You have no active read-and-understand assignments.</span>
                </div>
              )}
              {tab === "outstanding" && items.length > 0 && !selected && (
                <div className="review-list">
                  <p>{items.length} outstanding · {items.filter(item => item.dueState === "OVERDUE").length} overdue</p>
                  <label>Search assignments<input value={query} onChange={event => setQuery(event.target.value)} placeholder="Document number, title or revision" /></label>
                  <label>Due status<select value={filter} onChange={event => setFilter(event.target.value as typeof filter)}><option value="ALL">All outstanding</option><option value="OVERDUE">Overdue</option><option value="DUE">Due</option><option value="UPCOMING">Upcoming</option></select></label>
                  {!visible.length && <p>No assignments match your search or filter.</p>}
                  {visible.map((item) => (
                    <button key={item.assignmentId} type="button" className="review-row" disabled={busy} onClick={() => void selectAssignment(item)}>
                      <span>
                        <strong>{item.documentNumber} · v{item.revisionLabel}</strong>
                        <small>{item.title}</small>
                      </span>
                      <span>
                        <strong>{item.dueState}</strong>
                        <small>{item.dueAt ? new Date(item.dueAt).toLocaleDateString() : "No due date"}</small>
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {selected && (
                <form className="approval-box" onSubmit={complete}>
                  <button type="button" disabled={busy} onClick={() => { setSelected(null); setContent(null); setError(""); }}>← Back to queue</button>
                  <div>
                    <strong>{selected.documentNumber} · v{selected.revisionLabel}</strong>
                    <p>{selected.title}</p>
                  </div>
                  <dl>
                    <dt>Status</dt><dd>{selected.dueState}</dd>
                    <dt>Assigned</dt><dd>{new Date(selected.assignedAt).toLocaleString()}</dd>
                    <dt>Due</dt><dd>{selected.dueAt ? new Date(selected.dueAt).toLocaleString() : "No due date"}</dd>
                    <dt>Version ID</dt><dd><code>{selected.documentVersionId}</code></dd>
                    <dt>Content SHA-256</dt><dd><code>{selected.contentHash}</code></dd>
                  </dl>
                  {busy && content === null && <p role="status">Loading assigned revision…</p>}
                  {content !== null && content.trim() && <section className="content-card"><h3>Assigned controlled content</h3><div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{content}</div></section>}
                  {attachment && <section className="content-card">
                    <h3>Assigned controlled attachment</h3>
                    <p>{attachment.originalName}</p>
                    <button type="button" disabled={busy || attachment.status !== "AVAILABLE"} onClick={() => void downloadAttachment()}>Download assigned attachment</button>
                    {attachment.status !== "AVAILABLE" && <p role="alert">Attachment unavailable. Contact your document coordinator.</p>}
                    {downloaded && <p role="status">Attachment retrieved. Open and read the downloaded file before acknowledging.</p>}
                  </section>}
                  <p><strong>Electronic acknowledgment meaning</strong><br />{meaning}</p>
                  <label>
                    <input name="confirmed" type="checkbox" disabled={busy || !canAcknowledge} required /> I confirm the acknowledgment meaning above.
                  </label>
                  <label>
                    Re-enter your password
                    <input name="password" disabled={busy || !canAcknowledge} type="password" autoComplete="current-password" required maxLength={1024} />
                  </label>
                  <button className="primary-button" type="submit" disabled={busy || !canAcknowledge}>Record acknowledgment</button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
