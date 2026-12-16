"use client";
import { useEffect, useState } from "react";
import styles from "./platform-administration-shell.module.css";

const stateLabels = {
  NEEDS_ASSEMBLY: "Needs assembly",
  READY: "Ready to publish",
  CURRENT: "Reviewed revision published",
  ARCHIVED: "Archived",
  NEWER_PUBLISHED: "Newer revision published",
};

type Row = {
  slug: string;
  title: string;
  publicationState: keyof typeof stateLabels;
  publishedRevisionNumber: number | null;
  reviewedRevisionNumber: number | null;
};
type Preview = { slug: string; title: string; summary: string; body: string; changeSummary: string };

export function PlatformReviewedHelpBaselinePanel(){
  const [rows,setRows]=useState<Row[]>([]);
  const [busy,setBusy]=useState<null|"assemble"|"publish">(null);
  const [notice,setNotice]=useState<string|null>(null);
  const [error,setError]=useState<string|null>(null);

  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);

  async function openPreview(slug: string) {
    setError(null);
    setPreviewBusy(true);
    try {
      const query = new URLSearchParams({ slug });
      const response = await fetch("/api/platform/help/reviewed-baseline?" + query, { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Reviewed article preview could not be loaded");
      setPreview(payload.data);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Reviewed article preview could not be loaded");
    } finally {
      setPreviewBusy(false);
    }
  }

  async function load(){
    const r=await fetch("/api/platform/help/reviewed-baseline",{cache:"no-store"});
    const p=await r.json();
    if(!r.ok) throw new Error(p.error||"Reviewed Help baseline could not be loaded");
    setRows(p.data);
  }

  async function act(action:"assemble"|"publish"){
    const label=action==="assemble"?"assembling the reviewed Help baseline":"publishing the reviewed Help baseline";
    const reason=window.prompt(`Reason for ${label}`);
    if(!reason?.trim()) return;
    if(action==="publish"&&!window.confirm("Publish the ready reviewed revisions to authenticated QMS users?")) return;
    setBusy(action);setError(null);setNotice(null);
    try{
      const r=await fetch("/api/platform/help/reviewed-baseline",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action,reason})});
      const p=await r.json().catch(()=>null);
      if(!r.ok) throw new Error(p?.error||"Help baseline action failed");
      setNotice(action==="assemble"?`Reviewed Help baseline assembled. ${p?.data?.articleCount??0} articles checked; ${p?.data?.created??0} created and ${p?.data?.revised??0} revised.`:`Reviewed Help baseline published: ${p?.data?.published??0} articles.`);
      await load();
    }catch(e){setError(e instanceof Error?e.message:"Help baseline action failed");}
    finally{setBusy(null);}
  }

  useEffect(()=>{void Promise.resolve().then(()=>load()).catch(e=>setError(e instanceof Error?e.message:"Reviewed Help baseline could not be loaded"));},[]);
  const needsAssembly = rows.some((row) => row.publicationState === "NEEDS_ASSEMBLY");
  const readyCount = rows.filter((row) => row.publicationState === "READY").length;
  const currentCount = rows.filter((row) => row.publicationState === "CURRENT").length;
  const unchangedCount = rows.filter((row) =>
    row.publicationState === "ARCHIVED" || row.publicationState === "NEWER_PUBLISHED",
  ).length;
  return <article className={styles.card}>
    <h3>Reviewed operational Help baseline</h3>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {rows.length > 0 &&
      <p>{currentCount} reviewed revisions published · {readyCount} ready to publish{unchangedCount > 0 ? ` · ${unchangedCount} archived or newer` : ""}</p>}
    <div className={styles.toolbar}>
      <button type="button" disabled={busy !== null || rows.length === 0 || !needsAssembly} onClick={() => void act("assemble")}>
        {busy === "assemble" ? "Assembling…" : "Assemble reviewed drafts"}
      </button>
      <button type="button" disabled={busy !== null || needsAssembly || readyCount === 0} onClick={() => void act("publish")}>
        {busy === "publish" ? "Publishing…" : `Publish ready revisions${readyCount ? ` (${readyCount})` : ""}`}
      </button>
    </div>
    {rows.length > 0 && <details>
      <summary>Article readiness and previews</summary>
      <ul>
        {rows.map((row) => <li key={row.slug}>
          <p><strong>{row.title}</strong> · {stateLabels[row.publicationState]}</p>
          <p>
            {row.publishedRevisionNumber === null ? "No published revision" : `Published revision ${row.publishedRevisionNumber}`}
            {row.reviewedRevisionNumber !== null && row.reviewedRevisionNumber !== row.publishedRevisionNumber
              ? ` · Reviewed revision ${row.reviewedRevisionNumber}` : ""}
          </p>
          {preview?.slug === row.slug ? <div>
            <p>{preview.summary}</p>
            <p className={styles.reviewedHelpBody}>{preview.body}</p>
            <p>{preview.changeSummary}</p>
            <button type="button" disabled={previewBusy} onClick={() => setPreview(null)}>Close preview</button>
          </div> : <button type="button" disabled={previewBusy} onClick={() => void openPreview(row.slug)}>Preview reviewed text</button>}
        </li>)}
      </ul>
    </details>}
  </article>;
}
