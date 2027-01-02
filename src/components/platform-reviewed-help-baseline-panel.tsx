"use client";
import { useEffect, useRef, useState } from "react";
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
type Preview = { slug: string; title: string; summary: string; body: string; changeSummary: string; sha256: string };

export function PlatformReviewedHelpBaselinePanel(){
  const [rows,setRows]=useState<Row[]>([]);
  const [sourceDigest,setSourceDigest]=useState<string|null>(null);
  const actionLock=useRef(false);
  const previewLock=useRef(false);
  const [busy,setBusy]=useState<null|"assemble"|"publish">(null);
  const [notice,setNotice]=useState<string|null>(null);
  const [error,setError]=useState<string|null>(null);

  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);

  async function openPreview(slug: string) {
    if (!sourceDigest || previewLock.current || actionLock.current) return;
    previewLock.current=true;
    setError(null);
    setPreview(null);
    setPreviewBusy(true);
    try {
      const query = new URLSearchParams({ slug });
      const response = await fetch("/api/platform/help/reviewed-baseline?" + query, { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Reviewed article preview could not be loaded");
      if (response.headers.get("X-Trace-Documentation-Source") !== sourceDigest || payload.data?.slug !== slug || !/^[a-f0-9]{64}$/.test(payload.data?.sha256)) {
        setSourceDigest(null);
        throw new Error("Candidate source changed. Refresh article readiness before continuing.");
      }
      setPreview(payload.data);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Reviewed article preview could not be loaded");
    } finally {
      previewLock.current=false;
      setPreviewBusy(false);
    }
  }

  async function load(){
    const r=await fetch("/api/platform/help/reviewed-baseline",{cache:"no-store"});
    const p=await r.json();
    if(!r.ok) throw new Error(p.error||"Reviewed Help baseline could not be loaded");
    const digest=r.headers.get("X-Trace-Documentation-Source");
    if (!digest || !/^[a-f0-9]{64}$/.test(digest) || !Array.isArray(p.data)) throw new Error("Candidate source could not be verified");
    setSourceDigest(digest);
    setRows(p.data);
  }

  async function act(action:"assemble"|"publish"){
    if (!sourceDigest || actionLock.current || previewLock.current) return;
    const label=action==="assemble"?"assembling the reviewed Help baseline":"publishing the reviewed Help baseline";
    const reason=window.prompt(`Reason for ${label}`);
    if(!reason?.trim()) return;
    if(action==="publish"&&!window.confirm("Publish the ready reviewed revisions to authenticated QMS users?")) return;
    actionLock.current=true;
    setBusy(action);setError(null);setNotice(null);
    try{
      const r=await fetch("/api/platform/help/reviewed-baseline",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action,reason,expectedSourceDigest:sourceDigest})});
      const p=await r.json().catch(()=>null);
      if(!r.ok) {
        if(r.status===409) {setSourceDigest(null);setPreview(null);}
        throw new Error(p?.error||"Help baseline action failed");
      }
      if(p?.data?.sourceDigest!==sourceDigest) {setSourceDigest(null);setPreview(null);throw new Error("Action source could not be confirmed. Refresh article readiness.");}
      setNotice(action==="assemble"?`Reviewed Help baseline assembled. ${p?.data?.articleCount??0} articles checked; ${p?.data?.created??0} created and ${p?.data?.revised??0} revised.`:`Reviewed Help baseline published: ${p?.data?.published??0} articles.`);
      await load();
    }catch(e){setError(e instanceof Error?e.message:"Help baseline action failed");}
    finally{actionLock.current=false;setBusy(null);}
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
    <p>Candidate source: {sourceDigest ? <code style={{overflowWrap:"anywhere"}}>{sourceDigest}</code> : "Not verified"}. Published revisions are unchanged until explicitly published.</p>
    <div className={styles.toolbar}>
      <button type="button" disabled={busy!==null||previewBusy} onClick={()=>{setSourceDigest(null);setPreview(null);setError(null);void load().catch(e=>setError(e instanceof Error?e.message:"Reviewed Help baseline could not be loaded"));}}>Refresh article readiness</button>
      <button type="button" disabled={busy !== null || previewBusy || !sourceDigest || rows.length === 0 || !needsAssembly} onClick={() => void act("assemble")}>
        {busy === "assemble" ? "Assembling…" : "Assemble reviewed drafts"}
      </button>
      <button type="button" disabled={busy !== null || previewBusy || !sourceDigest || needsAssembly || readyCount === 0} onClick={() => void act("publish")}>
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
            <p>Article SHA-256: <code style={{overflowWrap:"anywhere"}}>{preview.sha256}</code></p>
            <button type="button" disabled={previewBusy} onClick={() => setPreview(null)}>Close preview</button>
          </div> : <button type="button" disabled={previewBusy || busy!==null || !sourceDigest} onClick={() => void openPreview(row.slug)}>Preview reviewed text</button>}
        </li>)}
      </ul>
    </details>}
  </article>;
}
