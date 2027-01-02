"use client";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import styles from "./platform-administration-shell.module.css";
import { CONTROLLED_USER_MANUAL, INITIAL_DRAFT_VERSION, MANUAL_DRAFT_VERSION_PATTERN } from "@/lib/platform/controlled-user-manual";

import type { ManualSourceManifest } from "@/lib/platform/manual-source-manifest";

type Manual = { id:string; code:string; name:string; description:string|null; sectionCount:number; releaseCount:number; latestPublishedAt:string|null };
type Release = { id:string;version:string;status:string;lockVersion:number;effectiveAt:string|null;sectionCount:number;publishedAt:string|null };
type Detail = { manual: Manual; sections:Array<{id:string;sectionCode:string;title:string;latestRevisionNumber:number|null;revisionCount:number}>; releases:Release[] };
type Snapshot = { id:string; releaseId:string; originalName:string; mimeType:string; sizeBytes:string; sha256:string; sectionRevisionIds:string[]; reason:string; createdAt:string };

export function PlatformControlledUserManualPanel() {
  const [manuals,setManuals]=useState<Manual[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [candidate, setCandidate] = useState<ManualSourceManifest | null>(null);
  const [candidateError, setCandidateError] = useState<string | null>(null);
  const [candidateRefresh, setCandidateRefresh] = useState(0);
  const assemblyLock = useRef(false);
  const [draftVersion, setDraftVersion] = useState(INITIAL_DRAFT_VERSION);
  const [detail,setDetail]=useState<Detail|null>(null);
  const [snapshots,setSnapshots]=useState<Record<string,Snapshot[]>>({});
  const [error,setError]=useState<string|null>(null);
  const [notice,setNotice]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [snapshotBusy,setSnapshotBusy]=useState<string|null>(null);
  const controlledManual = manuals.find((manual) => manual.code === CONTROLLED_USER_MANUAL.code);
  const canAssemble = loaded && (!controlledManual || detail?.manual.id === controlledManual.id);
  const targetRelease = canAssemble
    ? detail?.releases.find((release) => release.version === draftVersion.trim())
    : undefined;
  const versionFrozen = Boolean(targetRelease && targetRelease.status !== "DRAFT");

  const loadSnapshots = useCallback(async (releaseId: string) => {
    const r=await fetch(`/api/platform/help/manual-releases/${encodeURIComponent(releaseId)}/snapshots`,{cache:"no-store"});
    const p=await r.json();
    if(!r.ok) throw new Error(p.error||"Manual snapshots could not be loaded");
    setSnapshots((current)=>({...current,[releaseId]:p.data as Snapshot[]}));
  }, []);

  const open = useCallback(async (id: string) => {
    const r=await fetch(`/api/platform/help/manuals/${encodeURIComponent(id)}`,{cache:"no-store"});
    const p=await r.json();
    if(!r.ok) throw new Error(p.error||"Manual could not be loaded");
    const next=p.data as Detail;
    setDetail(next);
    await Promise.all(next.releases.map((release)=>loadSnapshots(release.id)));
  }, [loadSnapshots]);

  const load = useCallback(async () => {
    const response = await fetch("/api/platform/help/manuals", { cache: "no-store" });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Manual inventory could not be loaded");
    const inventory = payload.data as Manual[];
    setManuals(inventory);
    setLoaded(true);
    const controlled = inventory.find((manual) => manual.code === CONTROLLED_USER_MANUAL.code);
    if (controlled) await open(controlled.id);
  }, [open]);

  async function generateSnapshot(release:Release) {
    const reason=window.prompt(`Reason for generating the controlled PDF snapshot for v${release.version}`);
    if(!reason?.trim()) return;
    setSnapshotBusy(release.id); setError(null); setNotice(null);
    try {
      const r=await fetch(`/api/platform/help/manual-releases/${encodeURIComponent(release.id)}/snapshots`,{
        method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({reason}),
      });
      const p=await r.json().catch(()=>null) as {data?:Snapshot&{created?:boolean};error?:string}|null;
      if(!r.ok) throw new Error(p?.error||"Manual snapshot could not be generated");
      await loadSnapshots(release.id);
      setNotice(`Controlled PDF snapshot retained for v${release.version} from ${release.status} source state. SHA-256: ${p?.data?.sha256 ?? "recorded"}.`);
    } catch(e){ setError(e instanceof Error?e.message:"Manual snapshot could not be generated"); }
    finally { setSnapshotBusy(null); }
  }

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/platform/help/manuals/assemble-reviewed-draft", { cache: "no-store", signal: controller.signal });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || "Candidate source could not be loaded");
        const data = payload.data as ManualSourceManifest;
        if (data?.sourceState !== "CANDIDATE_ONLY" || data.manualCode !== CONTROLLED_USER_MANUAL.code ||
          !/^[a-f0-9]{64}$/.test(data.sourceDigest) || !Array.isArray(data.sections) ||
          !Array.isArray(data.helpTopics) || data.sections.length !== CONTROLLED_USER_MANUAL.sections.length ||
          data.sections.some((section, index) => section.sectionCode !== CONTROLLED_USER_MANUAL.sections[index][0] ||
            section.title !== CONTROLLED_USER_MANUAL.sections[index][1] || typeof section.body !== "string" ||
            !/^[a-f0-9]{64}$/.test(section.sha256) || !Array.isArray(section.helpTopics))) {
          throw new Error("Candidate source manifest could not be verified");
        }
        if (!controller.signal.aborted) setCandidate(data);
      } catch (problem) {
        if (!controller.signal.aborted) setCandidateError(problem instanceof Error ? problem.message : "Candidate source could not be loaded");
      }
    })();
    return () => controller.abort();
  }, [candidateRefresh]);

  function refreshCandidate() {
    setCandidate(null);
    setCandidateError(null);
    setCandidateRefresh(value => value + 1);
  }

  async function assemble(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canAssemble || versionFrozen || busy || !candidate || assemblyLock.current) return;
    assemblyLock.current = true;
    const form = event.currentTarget;
    const reason = String(new FormData(form).get("reason") ?? "").trim();
    const version = draftVersion.trim();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/platform/help/manuals/assemble-reviewed-draft", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason, version, expectedSourceDigest: candidate.sourceDigest }),
      });
      const payload = await response.json();
      if (!response.ok) {
        if (response.status === 409) refreshCandidate();
        throw new Error(payload.error || "Reviewed draft could not be assembled");
      }
      const draft = payload.data as { version: string; sectionCount: number; changed: boolean; sourceDigest: string };
      if (draft.sourceDigest !== candidate.sourceDigest) throw new Error("Assembly source could not be confirmed. Reload the manual inventory before retrying.");
      form.reset();
      setNotice(draft.changed
        ? `Draft v${draft.version} assembled with ${draft.sectionCount} sections.`
        : `Draft v${draft.version} already contains the reviewed source sections.`);
      await load();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Reviewed draft could not be assembled");
    } finally {
      assemblyLock.current = false;
      setBusy(false);
    }
  }

  async function publish(event: FormEvent<HTMLFormElement>, release: Release) {
    event.preventDefault();
    if (busy || release.status !== "DRAFT") return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const effectiveDate = String(values.get("effectiveDate") ?? "");
    const effectiveAt = effectiveDate ? `${effectiveDate}T00:00:00.000Z` : undefined;
    const reason = String(values.get("reason") ?? "").trim();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/platform/help/manual-releases/${encodeURIComponent(release.id)}/publish`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ effectiveAt, reason, expectedLockVersion: release.lockVersion }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Manual release could not be published");
      form.reset();
      setNotice(`Published v${release.version} with an effective time of ${new Date(payload.data.effectiveAt).toUTCString()}.`);
      await load();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Manual release could not be published");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void Promise.resolve()
      .then(load)
      .catch((error) => setError(error instanceof Error ? error.message : "Manual inventory could not be loaded"));
  }, [load]);

  return <div className={`${styles.grid} ${styles.customerGrid}`}>
    <article className={styles.card}>
      <h3>Controlled user manual</h3>
      <p>The authoritative launch manual is <strong>{CONTROLLED_USER_MANUAL.code}</strong> — {CONTROLLED_USER_MANUAL.name}. Draft section revisions remain separate from published effective releases.</p>
      <p>Expected baseline: {CONTROLLED_USER_MANUAL.sections.length} controlled sections covering user operation, administration, evidence handling, Help, and support boundaries.</p>
      {error ? <p role="alert">{error}</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
      <section aria-label="Candidate documentation source">
        <h4>Candidate source preview</h4>
        <p>Development source only. Previewing or assembling a candidate does not publish a release or Help article.</p>
        <button type="button" disabled={busy || (!candidate && !candidateError)} onClick={refreshCandidate}>Refresh candidate source</button>
        {candidateError ? <p role="alert">{candidateError}</p> : !candidate ? <p role="status">Loading candidate source…</p> : <>
          <p><strong>{candidate.sections.length} manual sections · {candidate.helpTopics.length} Help topics</strong></p>
          <p>Source SHA-256: <code style={{ overflowWrap: "anywhere" }}>{candidate.sourceDigest}</code></p>
          {candidate.sections.map(section => <details key={section.sectionCode}>
            <summary>{section.sectionCode} · {section.title}</summary>
            <p>{section.changeSummary}</p>
            <p style={{whiteSpace:"pre-wrap", overflowWrap:"anywhere"}}>{section.body}</p>
            <p>Related Help: {section.helpTopics.map(topic => topic.title).join("; ") || "None"}</p>
            <p>Section SHA-256: <code style={{ overflowWrap: "anywhere" }}>{section.sha256}</code></p>
          </details>)}
        </>}
      </section>
      {canAssemble ? (
        <form onSubmit={(event) => void assemble(event)}>
          <label>
            Draft version
            <input required value={draftVersion} maxLength={20} pattern={MANUAL_DRAFT_VERSION_PATTERN}
              onChange={(event) => setDraftVersion(event.target.value)} />
          </label>
          {versionFrozen ? <p>This version is published or archived. Enter a new version to assemble a draft.</p> : (
            <>
              <label>Assembly reason<input name="reason" required maxLength={1000} /></label>
              <button type="submit" disabled={busy || !candidate}>{targetRelease ? "Refresh reviewed draft" : "Assemble reviewed draft"}</button>
            </>
          )}
        </form>
      ) : !loaded ? <p role="status">Verifying reviewed draft readiness…</p> : null}
      {manuals.map(m=><button key={m.id} type="button" onClick={()=>void open(m.id).catch(e=>setError(e instanceof Error?e.message:"Manual could not be loaded"))}>{m.code} · {m.name} · {m.sectionCount} sections · {m.releaseCount} releases</button>)}
    </article>
    <article className={styles.card}>
      <h3>Release readiness</h3>
      {!detail ? <p>Select a manual to inspect its controlled composition and release state.</p> : <>
        <p><strong>{detail.manual.code}</strong> · {detail.manual.name}</p>
        <p>Sections: {detail.sections.length} · Releases: {detail.releases.length}</p>
        {detail.releases.map((release)=>{
          const retained=snapshots[release.id]??[];
          return <div key={release.id}>
            <p><strong>v{release.version}</strong> · {release.status} · effective {release.effectiveAt ? new Date(release.effectiveAt).toLocaleString() : "Not scheduled"} · {release.sectionCount} frozen sections</p>
            <button type="button" disabled={snapshotBusy===release.id} onClick={()=>void generateSnapshot(release)}>
              {snapshotBusy===release.id ? "Generating PDF…" : "Generate controlled PDF snapshot"}
            </button>
            {release.status === "DRAFT" && release.sectionCount > 0 ? (
              <details>
                <summary>Publish v{release.version}</summary>
                <form onSubmit={(event) => void publish(event, release)}>
                  {release.effectiveAt
                    ? <p>Effective time {new Date(release.effectiveAt).toUTCString()}</p>
                    : <label>Effective date (00:00 UTC)<input type="date" name="effectiveDate" required /></label>}
                  <label>Publication reason<input name="reason" required maxLength={1000} /></label>
                  <button type="submit" disabled={busy}>Publish release</button>
                </form>
              </details>
            ) : null}
            {retained.length ? <div>
              <p><strong>Retained PDF snapshots:</strong> {retained.length}</p>
              {retained.map((snapshot)=><p key={snapshot.id}>
                <a href={`/api/platform/help/manual-releases/${encodeURIComponent(release.id)}/snapshots/${encodeURIComponent(snapshot.id)}`}>
                  {snapshot.originalName}
                </a>
                {" · "}{new Date(snapshot.createdAt).toLocaleString()} · SHA-256 {snapshot.sha256.slice(0,12)}…
              </p>)}
            </div> : <p>No retained PDF snapshot for this release yet.</p>}
          </div>;
        })}
      </>}
      <p>PDF snapshots preserve the exact release composition and source status at generation time. Generating a snapshot does not publish a manual, schedule an effective date, change tenant RBAC, signatures, approvals, or QMS records.</p>
    </article>
  </div>;
}
