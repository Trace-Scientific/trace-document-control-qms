"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { selectAcknowledgments } from "@/lib/acknowledgments/worklist";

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

export function MyAcknowledgments({ organizationId, targetAssignmentId, buttonLabel="My acknowledgments", onClosed }: {
  organizationId: string; targetAssignmentId?: string; buttonLabel?: string; onClosed?: () => void;
}) {
  const dialogTitle = useId();
  const [history, setHistory] = useState<Completion[]>([]);
  const [historyError, setHistoryError] = useState("");
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [tab, setTab] = useState<"outstanding" | "completed">("outstanding");
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [open]);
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

  async function loadHistoryPage(cursor?: string) {
    setHistoryError("");
    const params = new URLSearchParams({ organizationId });
    if (cursor) params.set("cursor", cursor);
    const response = await fetch(`/api/documents/acknowledgments/history?${params}`, {
      credentials: "same-origin", cache: "no-store",
    }).catch(() => null);
    const body = await response?.json().catch(() => null);
    if (!response?.ok || !Array.isArray(body?.data)) {
      setHistoryError(cursor
        ? "Unable to load older acknowledgments. Try again."
        : "Unable to load completed acknowledgments.");
      return;
    }
    const page = body.data as Completion[];
    setHistory(previous => cursor ? [...previous, ...page] : page);
    setHistoryLoaded(true);
    setHistoryCursor(typeof body.nextCursor === "string" ? body.nextCursor : null);
  }

  async function loadOlderHistory() {
    if (!organizationId || !historyCursor || busy) return;
    setBusy(true);
    try {
      await loadHistoryPage(historyCursor);
    } finally {
      setBusy(false);
    }
  }

  async function loadQueue() {
    setBusy(true);
    setError("");
    setItems([]);
    const params = new URLSearchParams({ organizationId, scope: "mine" });
    const response = await fetch(`/api/documents/acknowledgments?${params}`, {
      credentials: "same-origin", cache: "no-store",
    }).catch(() => null);
    const body = await response?.json().catch(() => null);
    setBusy(false);
    if (!response?.ok || !Array.isArray(body?.data)) {
      setItems([]);
      setError(response?.status === 403 ? "Your account does not have acknowledgment access." : body?.error || "Unable to load acknowledgments.");
      return null;
    }
    const assignments=body.data as Assignment[];
    setItems(assignments);
    return assignments;
  }

  async function openPanel() {
    setOpen(true);
    setTab("outstanding");
    setNotice("");
    setSelected(null);
    setHistoryLoaded(false);
    setHistory([]);
    setHistoryCursor(null);
    setHistoryError("");
    setQuery("");
    setFilter("ALL");
    const assignments=await loadQueue();
    if (targetAssignmentId && assignments) {
      const target=assignments.find(item=>item.assignmentId===targetAssignmentId);
      if(target) await selectAssignment(target);
      else setError("This acknowledgment is no longer assigned or available. Review the current queue.");
    }
  }

  async function openCompleted() {
    setTab("completed");
    if (historyLoaded || busy) return;
    setBusy(true);
    try {
      await loadHistoryPage();
    } finally {
      setBusy(false);
    }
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
    if (!selected || busy || !canAcknowledge) return;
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
    if (!response || response.status >= 500 || response.status === 408 || (response.ok && typeof body?.data?.completionId !== "string")) {
      setSelected(null);
      await loadQueue();
      setHistoryLoaded(false); setHistory([]); setHistoryCursor(null);
      setError("Acknowledgment outcome could not be confirmed. Check the refreshed queue and completed history before retrying.");
      return;
    }
    if (!response.ok) {
      setError(body?.error || "Acknowledgment could not be completed.");
      return;
    }
    setNotice(`Acknowledgment recorded for ${selected.documentNumber} v${selected.revisionLabel}.`);
    setSelected(null);
    setItems(previous => previous.filter(item => item.assignmentId !== selected.assignmentId));
    setHistoryLoaded(false);
    setHistory([]);
    setHistoryCursor(null);
    setHistoryError("");
  }

  const visible = selectAcknowledgments(items, query, filter);
  return (
    <>
      <button ref={launcher} type="button" className="secondary-button" onClick={openPanel}>
        {buttonLabel}
      </button>
      {open && (
        <dialog ref={dialog} className="modal detail-modal acknowledgment-dialog" aria-labelledby={dialogTitle}
          onCancel={event => { if (busy) event.preventDefault(); }} onClose={() => {
            setOpen(false);
            launcher.current?.focus();
            onClosed?.();
          }}>
        <div className="modal-head">
          <div>
            <h2 id={dialogTitle}>My acknowledgments</h2>
            <p>Read and acknowledge the exact effective controlled-document version assigned to you.</p>
          </div>
          <button aria-label="Close acknowledgments" disabled={busy} onClick={() => dialog.current?.close()}>×</button>
        </div>
        <div className="detail-body">
          {notice && <div className="notice" role="status"><span>{notice}</span></div>}
          {error && <div className="detail-error" role="alert">{error}</div>}
          {!selected && <div role="group" aria-label="Acknowledgment views">
            <button type="button" disabled={busy} aria-pressed={tab === "outstanding"} onClick={() => setTab("outstanding")}>Outstanding</button>
            <button type="button" disabled={busy} aria-pressed={tab === "completed"} onClick={() => void openCompleted()}>Completed</button>
          </div>}
          {!selected && tab === "completed" && <section className="review-list">
            <h3>Completed acknowledgments</h3>
            {busy && !historyLoaded && <p role="status">Loading completed acknowledgments…</p>}
            {historyError && <p role="alert">{historyError}</p>}
            {historyError && !historyLoaded && <button type="button" disabled={busy} onClick={() => void openCompleted()}>Retry</button>}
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
          {tab === "outstanding" && busy && items.length === 0 && <p role="status">Loading acknowledgments…</p>}
          {tab === "outstanding" && !selected && !busy && error && <button type="button" onClick={() => void loadQueue()}>Refresh assignments</button>}
          {tab === "outstanding" && !busy && !error && items.length === 0 && (
            <div className="permission-state">
              <strong>No outstanding acknowledgments</strong>
              <span>You have no active read-and-understand assignments.</span>
            </div>
          )}
          {tab === "outstanding" && items.length > 0 && !selected && (
            <div className="review-list">
              <p>{items.length} outstanding · {items.filter(item => item.dueState === "OVERDUE").length} overdue</p>
              {(items.length > 1 || query || filter !== "ALL") && <>
              <label>Search assignments<input value={query} onChange={event => setQuery(event.target.value)} placeholder="Document number, title or revision" /></label>
              <label>Due status<select value={filter} onChange={event => setFilter(event.target.value as typeof filter)}><option value="ALL">All outstanding</option><option value="OVERDUE">Overdue</option><option value="DUE">Due within 24 hours</option><option value="UPCOMING">Upcoming</option></select></label>
              </>}
              {!visible.length && <div><p>No assignments match your search or filter.</p><button type="button" className="secondary-button" disabled={busy} onClick={() => { setQuery(""); setFilter("ALL"); }}>Show all outstanding</button></div>}
              {visible.length > 0 && <button type="button" className="secondary-button" disabled={busy} onClick={() => void selectAssignment(visible[0])}>Open next acknowledgment</button>}
              {visible.map((item) => (
                <button key={item.assignmentId} type="button" className="review-row" disabled={busy} onClick={() => void selectAssignment(item)}>
                  <span>
                    <strong>{item.documentNumber} · v{item.revisionLabel}</strong>
                    <small>{item.title}</small>
                  </span>
                  <span>
                    <strong>{item.dueState === "DUE" ? "Due within 24 hours" : item.dueState}</strong>
                    <small>{item.dueAt ? new Date(item.dueAt).toLocaleDateString() : "No due date"}</small>
                  </span>
                </button>
              ))}
            </div>
          )}
          {selected && (
            <form method="post" className="approval-box" onSubmit={complete}>
              <button type="button" disabled={busy} onClick={() => { setSelected(null); setContent(null); setError(""); }}>← Back to queue</button>
              <div>
                <strong>{selected.documentNumber} · v{selected.revisionLabel}</strong>
                <p>{selected.title}</p>
              </div>
              <dl>
                <dt>Status</dt><dd>{selected.dueState === "DUE" ? "Due within 24 hours" : selected.dueState}</dd>
                <dt>Assigned</dt><dd>{new Date(selected.assignedAt).toLocaleString()}</dd>
                <dt>Due</dt><dd>{selected.dueAt ? new Date(selected.dueAt).toLocaleString() : "No due date"}</dd>
              </dl>
              <details>
                <summary>Revision verification details</summary>
                <dl>
                  <dt>Version ID</dt><dd><code>{selected.documentVersionId}</code></dd>
                  <dt>Content SHA-256</dt><dd><code>{selected.contentHash}</code></dd>
                </dl>
              </details>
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
        </dialog>
      )}
    </>
  );
}
