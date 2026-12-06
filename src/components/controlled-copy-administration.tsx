"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { loadWorkspaceRecords, submitWorkspaceChange } from "@/lib/workspace-submission";

type CopyRecord = {
  id: string;
  documentVersionId: string;
  copyNumber: number;
  recipientName: string;
  location: string | null;
  purpose: string;
  status: "ISSUED" | "RECALL_REQUESTED" | "RETURNED" | "DESTROYED";
  issuedAt: string;
};

type EffectiveVersion = {
  id: string;
  documentNumber: string;
  title: string;
  revisionLabel: string;
};

const copiesEndpoint = "/api/documents/controlled-copies";
const transitionFeedback = {
  RECALL: { pending: "Requesting recall…", confirmed: "recall requested" },
  RETURN: { pending: "Recording return…", confirmed: "return recorded" },
  DESTROY: { pending: "Recording destruction…", confirmed: "destruction recorded" },
} as const;
type CopyOperation = keyof typeof transitionFeedback;

async function loadEffectiveVersions(signal?: AbortSignal): Promise<EffectiveVersion[]> {
  const response = await fetch("/api/documents?status=EFFECTIVE&limit=100", {
    credentials: "same-origin", cache: "no-store", signal,
  });
  if (!response.ok) throw new Error("Effective revisions unavailable.");
  const body = await response.json();
  if (!Array.isArray(body?.data?.items)) throw new Error("Effective revisions unavailable.");
  return body.data.items;
}

export function ControlledCopyAdministration() {
  const [copies, setCopies] = useState<CopyRecord[]>([]);
  const [versions, setVersions] = useState<EffectiveVersion[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [refreshRequired, setRefreshRequired] = useState(false);
  const operationInProgress = useRef(false);
  const reasonDraft = useRef<{ copyId: string; operation: CopyOperation; reason: string } | null>(null);
  const actionsDisabled = Boolean(pending) || loading || loadError || refreshRequired;

  const load = useCallback((signal?: AbortSignal) => Promise.allSettled([
    loadWorkspaceRecords<CopyRecord>(copiesEndpoint, signal),
    loadEffectiveVersions(signal),
  ]).then(([copyList, versionList]) => {
    if (signal?.aborted) return false;
    if (copyList.status === "fulfilled") setCopies(copyList.value);
    if (versionList.status === "fulfilled") setVersions(versionList.value);
    const loaded = copyList.status === "fulfilled" && versionList.status === "fulfilled";
    setLoadError(!loaded);
    setLoading(false);
    return loaded;
  }), []);

  useEffect(() => {
    const request = new AbortController();
    void load(request.signal);
    return () => request.abort();
  }, [load]);

  function retryLoad() {
    setLoading(true);
    setLoadError(false);
    void load();
  }

  async function save(
    input: object,
    saving: string,
    failure: string,
    confirmation: (data: Record<string, unknown>) => string,
    form?: HTMLFormElement,
  ) {
    if (actionsDisabled || operationInProgress.current) return false;
    operationInProgress.current = true;
    setPending(saving);
    setNotice("");
    setError("");
    try {
      const result = await submitWorkspaceChange(copiesEndpoint, input, failure);
      if (result.status === "rejected") {
        setError(result.message);
        return false;
      }
      if (result.status === "unconfirmed") {
        setRefreshRequired(true);
        setError("The change could not be confirmed. Reload the page and check the controlled copy register before retrying.");
        return false;
      }

      form?.reset();
      const receipt = confirmation(result.data);
      setPending("Refreshing the controlled copy register…");
      if (await load()) {
        setNotice(receipt);
      } else {
        setRefreshRequired(true);
        setNotice(`${receipt} The register could not be refreshed. Reload the page to see the saved change.`);
      }
      return true;
    } finally {
      operationInProgress.current = false;
      setPending("");
    }
  }

  async function issue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (actionsDisabled || operationInProgress.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    await save({
      operation: "ISSUE",
      documentVersionId: String(data.get("documentVersionId")),
      recipientName: String(data.get("recipientName")),
      location: String(data.get("location")) || null,
      purpose: String(data.get("purpose")),
    }, "Issuing controlled copy…", "Controlled copy could not be issued.", (receipt) => {
      const number = typeof receipt.copyNumber === "number" ? ` #${receipt.copyNumber}` : "";
      return `Controlled copy${number} issued with audit evidence.`;
    }, form);
  }

  async function transition(copy: CopyRecord, operation: CopyOperation) {
    if (actionsDisabled || operationInProgress.current) return;
    const draft = reasonDraft.current;
    const previousReason = draft?.copyId === copy.id && draft.operation === operation ? draft.reason : "";
    const reason = window.prompt(`Reason for ${operation.toLowerCase()} action on copy #${copy.copyNumber}`, previousReason);
    if (!reason?.trim()) return;
    reasonDraft.current = { copyId: copy.id, operation, reason };
    const feedback = transitionFeedback[operation];
    if (await save(
      { operation, copyId: copy.id, reason },
      feedback.pending,
      "Controlled copy action failed.",
      () => `Controlled copy #${copy.copyNumber} ${feedback.confirmed} with audit evidence.`,
    )) reasonDraft.current = null;
  }

  return (
    <section className="workspace-section" aria-labelledby="controlled-copy-heading">
      <div className="section-heading">
        <div>
          <p className="eyebrow">Controlled distribution</p>
          <h2 id="controlled-copy-heading">Controlled copies</h2>
          <p>Issue and reconcile numbered physical or external copies against one exact effective revision.</p>
        </div>
      </div>

      <div role="status">{pending || (loading ? "Loading controlled copies…" : notice)}</div>
      {error && <p role="alert">{error}</p>}
      {loadError && !refreshRequired && (
        <div><p role="alert">The controlled copy register or effective revisions could not be loaded.</p><button type="button" onClick={retryLoad}>Retry loading</button></div>
      )}
      {!loading && !loadError && !versions.length && <p>Make a document revision effective before issuing a controlled copy.</p>}

      <form onSubmit={issue} className="admin-form">
        <label>
          Effective document version
          <select name="documentVersionId" disabled={actionsDisabled} required defaultValue="">
            <option value="" disabled>Select an effective revision</option>
            {versions.map((version) => (
              <option key={version.id} value={version.id}>{version.documentNumber} · {version.title} · {version.revisionLabel}</option>
            ))}
          </select>
        </label>
        <label>Recipient / holder<input name="recipientName" disabled={actionsDisabled} maxLength={200} required /></label>
        <label>Location<input name="location" disabled={actionsDisabled} maxLength={300} /></label>
        <label>Purpose<textarea name="purpose" disabled={actionsDisabled} maxLength={500} required /></label>
        <button type="submit" disabled={actionsDisabled || !versions.length}>Issue numbered controlled copy</button>
      </form>

      <div className="table-wrap">
        <table>
          <thead><tr><th>Copy</th><th>Recipient</th><th>Location</th><th>Status</th><th>Issued</th><th>Actions</th></tr></thead>
          <tbody>
            {copies.map((copy) => (
              <tr key={copy.id}>
                <td>#{copy.copyNumber}</td>
                <td>{copy.recipientName}</td>
                <td>{copy.location || "—"}</td>
                <td>{copy.status.replaceAll("_", " ")}</td>
                <td>{new Date(copy.issuedAt).toLocaleString()}</td>
                <td>
                  {copy.status === "ISSUED" && <button type="button" disabled={actionsDisabled} onClick={() => void transition(copy, "RECALL")}>Recall</button>}
                  {(copy.status === "ISSUED" || copy.status === "RECALL_REQUESTED") && <button type="button" disabled={actionsDisabled} onClick={() => void transition(copy, "RETURN")}>Return</button>}
                  {(copy.status === "ISSUED" || copy.status === "RECALL_REQUESTED") && <button type="button" disabled={actionsDisabled} onClick={() => void transition(copy, "DESTROY")}>Destroy</button>}
                </td>
              </tr>
            ))}
            {!loading && !loadError && !copies.length && <tr><td colSpan={6}>No controlled copies have been issued.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
