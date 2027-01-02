"use client";
import { useEffect, useRef, useState, type FormEvent, type Ref } from "react";
import {DraftAttachmentPicker} from "./draft-attachment-picker";

type Row = {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: string;
  sha256: string;
  status: string;
  createdAt: string;
};
type DraftRow = {
  id: string;
  documentNumber: string;
  title: string;
  revisionLabel: string;
  status: string;
};

type TargetDraft = Pick<DraftRow, "id" | "documentNumber" | "title" | "revisionLabel">;

export function ControlledFiles({ canCreate, hidden, uploadInputRef, draftRevision, targetDraft, onReturnToDraft,onAttachmentChanged }: {
  canCreate: boolean; hidden: boolean; uploadInputRef: Ref<HTMLInputElement>; draftRevision: number;
  targetDraft: TargetDraft | null; onReturnToDraft: (versionId: string) => void;onAttachmentChanged:()=>void;
}) {
  const [rows, setRows] = useState<Row[]>([]),
    [filesLoaded, setFilesLoaded] = useState(false),
    [selectedFileId,setSelectedFileId]=useState<string|null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [uploading, setUploading] = useState(false),
    [attachingFileId, setAttachingFileId] = useState<string | null>(null);
  const [refreshingFiles, setRefreshingFiles] = useState(false);
  const [attachedDraftId, setAttachedDraftId] = useState<string | null>(null);
  const attachmentInFlight = useRef(false);
  const fileOrigin=useRef<HTMLButtonElement|null>(null);
  const uploadInFlight = useRef(false);
  const targetAlreadyAttached = Boolean(targetDraft && attachedDraftId === targetDraft.id);

  async function loadFiles() {
    const response = await fetch("/api/files",{cache:"no-store",credentials:"same-origin"});
    const body = await response.json().catch(() => null);
    if (response.ok&&Array.isArray(body?.data)) {
      setRows(body.data);
      setFilesLoaded(true);
    } else setError(body?.error ?? "Files could not be loaded.");
  }

  useEffect(() => {
    if(hidden)return;
    const controller = new AbortController();
    fetch("/api/files", { signal: controller.signal,cache:"no-store" })
      .then(async response => {
        const body = await response.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (!response.ok || !Array.isArray(body?.data)) {
          setError(body?.error ?? "Files could not be loaded.");
          return;
        }
        setRows(body.data);
        setFilesLoaded(true);
      }).catch(() => {
        if (!controller.signal.aborted) setError("Files could not be loaded.");
      });
    return () => controller.abort();
  }, [hidden]);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCreate || uploadInFlight.current) return;
    const form = event.currentTarget;
    uploadInFlight.current = true;
    setUploading(true);
    setError("");
    setNotice("");
    if(!targetDraft)setAttachedDraftId(null);
    try {
      const response = await fetch("/api/files", { method: "POST", body: new FormData(form) });
      const body = await response.json().catch(() => null);
      if (response.status >= 400 && response.status < 500 && response.status !== 408) {
        setError(body?.error ?? "Upload failed.");
        return;
      }
      if (!response.ok || !body?.data) throw new Error("Upload not confirmed");
      form.reset();
      setNotice("File uploaded. Check its scan status before attaching it.");
      await loadFiles().catch(() => setError("The file was uploaded, but its status could not be refreshed."));
    } catch {
      setError("The upload could not be confirmed. Check the file list before retrying.");
    } finally {
      uploadInFlight.current = false;
      setUploading(false);
    }
  }

  async function refreshFileStatuses() {
    setRefreshingFiles(true);
    setError("");
    try {
      await loadFiles();
    } catch {
      setError("File statuses could not be refreshed.");
    } finally {
      setRefreshingFiles(false);
    }
  }

  async function attach(file:Row,versionId:string,expectedLockVersion?:number):Promise<boolean>{
    if (!canCreate || hidden || file.status !== "AVAILABLE" || attachmentInFlight.current || targetAlreadyAttached || !versionId) return false;
    attachmentInFlight.current = true;
    setAttachingFileId(file.id);
    setError("");
    setNotice("");
    let submitted = false;
    try {
      const detailResponse = await fetch(`/api/documents/${encodeURIComponent(versionId)}`, { cache: "no-store" });
      const detailBody = await detailResponse.json().catch(() => null);
      const draft = detailBody?.data?.selected;
      if (!detailResponse.ok || !draft || draft.id !== versionId || draft.status !== "DRAFT" ||
        draft.file || !Number.isInteger(draft.lockVersion)) {
        setError(detailBody?.error ?? "Open the draft to check its current status and attachment.");
        return false;
      }

      if(expectedLockVersion!==undefined&&draft.lockVersion!==expectedLockVersion){
        setError("This draft changed after selection. Review the refreshed draft before attaching the file.");
        return false;
      }
      submitted = true;
      const response = await fetch(`/api/documents/${encodeURIComponent(versionId)}/file`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fileId: file.id, expectedLockVersion: draft.lockVersion }),
      });
      const body = await response.json().catch(() => null);
      if (response.status >= 400 && response.status < 500 && response.status !== 408) {
        setError(body?.error ?? "The controlled file could not be attached.");
        return false;
      }
      if (!response.ok || !body?.data) throw new Error("Attachment not confirmed");

      setAttachedDraftId(versionId);
      setNotice(`${file.originalName} was attached to ${draft.documentNumber} v${draft.revisionLabel}.`);
      setSelectedFileId(null);fileOrigin.current?.focus();onAttachmentChanged();
      await loadFiles().catch(() => setError("The attachment was saved, but the file list could not be refreshed."));
      return true;
    } catch {
      setError(submitted
        ? "The attachment could not be confirmed. Open the draft to check its attachment before retrying."
        : "The draft document could not be loaded.");
      return false;
    } finally {
      attachmentInFlight.current = false;
      setAttachingFileId(null);
    }
  }

  return (
    <section className="panel documents-panel" hidden={hidden}>
      <div className="panel-header">
        <div>
          <h2>Private controlled files</h2>
          <p>Uploads remain unavailable until an external malware scanner reports clean</p>
        </div>
        <span className="count-pill">{rows.length}</span>
      </div>
      {targetDraft && <div className="workspace-disclosure-content">
        <p><strong>Attach to {targetDraft.documentNumber} v{targetDraft.revisionLabel}</strong> · {targetDraft.title}</p>
        <button className="secondary-button" type="button" disabled={Boolean(attachingFileId)}
          onClick={() => onReturnToDraft(targetDraft.id)}>Return to draft</button>
      </div>}
      {canCreate && (
        <form className="controlled-file-upload" onSubmit={upload}>
          <input
            ref={uploadInputRef}
            name="file"
            type="file"
            aria-label="Choose a controlled file"
            accept=".pdf,.docx,.xlsx,.txt"
            required
          />
          <button className="primary-button" disabled={uploading}>
            {uploading ? "Uploading…" : "Upload file"}
          </button>
        </form>
      )}
      {(targetDraft || rows.some(row => row.status === "PENDING_SCAN")) && <button type="button" className="secondary-button"
        disabled={refreshingFiles || uploading || Boolean(attachingFileId)} onClick={() => void refreshFileStatuses()}>
        {refreshingFiles ? "Refreshing file status…" : "Refresh file status"}
      </button>}
      {notice && <div className="notice" role="status">{notice}
        {!targetDraft&&attachedDraftId&&<button type="button" disabled={Boolean(attachingFileId)} onClick={()=>onReturnToDraft(attachedDraftId)}>Open attached draft</button>}
      </div>}
      {error && <div className="detail-error" role="alert">{error}</div>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>File</th>
              <th>Status</th>
              <th>Size</th>
              <th>Integrity</th>
              {canCreate && <th>Controlled binding</th>}
            </tr>
          </thead>
          <tbody>
            {filesLoaded && rows.length === 0 && (
              <tr>
                <td colSpan={canCreate ? 5 : 4}>
                  <div className="empty-state"><strong>No files uploaded</strong></div>
                </td>
              </tr>
            )}
            {rows.map((row) => (
              <tr key={row.id}>
                <td>
                  {row.status === "AVAILABLE" ? (
                    <a href={`/api/files/${row.id}`}>{row.originalName}</a>
                  ) : (
                    row.originalName
                  )}
                  <span>{row.mimeType}</span>
                </td>
                <td>{row.status.replaceAll("_", " ")}</td>
                <td>{Math.ceil(Number(row.sizeBytes) / 1024)} KB</td>
                <td><code>{row.sha256.slice(0, 12)}…</code></td>
                {canCreate && (
                  <td>
                    {row.status === "AVAILABLE" ? (
                      targetDraft?<button type="button" disabled={Boolean(attachingFileId)||targetAlreadyAttached}
                        onClick={()=>void attach(row,targetDraft.id)}>
                        {attachingFileId===row.id?"Attaching…":targetAlreadyAttached?"Draft has an attachment":"Attach to draft"}
                      </button>:<button type="button" disabled={Boolean(attachingFileId)} aria-pressed={selectedFileId===row.id}
                        onClick={event=>{fileOrigin.current=event.currentTarget;setSelectedFileId(row.id);setNotice("");setError("");}}>
                        {selectedFileId===row.id?"Selected file":"Choose draft"}
                      </button>
                    ) : (
                      <span>Unavailable for binding</span>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!hidden&&canCreate&&!targetDraft&&rows.filter(row=>row.id===selectedFileId&&row.status==="AVAILABLE").map(row=>
        <DraftAttachmentPicker key={row.id+":"+draftRevision} fileName={row.originalName} busy={Boolean(attachingFileId)}
          onAttach={(id,lockVersion)=>attach(row,id,lockVersion)} onCancel={()=>{setSelectedFileId(null);fileOrigin.current?.focus();}}/>)}
    </section>
  );
}
