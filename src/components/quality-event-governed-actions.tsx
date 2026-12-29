"use client";

import type { RootCauseMethod } from "@/lib/quality/investigations";
import { canCreateCapaInStatus } from "@/lib/quality/capa";
import Link from "next/link";
import { qualitySourceOriginUrl } from "@/lib/quality/source-origins";
import { nextQualityStep, type QualityEventWorkspaceData, type QualityEventStep, type QualityNextStep } from "@/lib/quality/event-workspace";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GovernedEvidenceFilePicker } from "./governed-evidence-file-picker";
import { QualityEvidenceDownload } from "./quality-evidence-download";
import { QualityClosureEvidence } from "./quality-closure-evidence";
import { QualityClosureReadiness } from "./quality-closure-readiness";
import { QualityInvestigationHistory, rootCauseMethodLabels } from "./quality-investigation-history";
import { QualityEventLifecyclePanel } from "./quality-event-lifecycle-panel";

type Capa = QualityEventWorkspaceData["actions"][number];
type EffectivenessCheck = QualityEventWorkspaceData["effectivenessChecks"][number];
type Section = QualityEventStep;
type Attachment = { fileId: string; pending: boolean };
const emptyAttachment: Attachment = { fileId: "", pending: false };

function updateAttachment(
  attachments: Record<string, Attachment>, actionId: string, update: Partial<Attachment>,
) {
  const current = attachments[actionId] ?? emptyAttachment;
  const next = { ...current, ...update };
  return next.fileId === current.fileId && next.pending === current.pending
    ? attachments : { ...attachments, [actionId]: next };
}

async function json(response:Response){return response.json().catch(()=>null);}

async function readWorkspace(eventId: string, signal?: AbortSignal): Promise<QualityEventWorkspaceData> {
  const response = await fetch(`/api/quality/events/${eventId}/workspace`, { credentials:"same-origin", cache:"no-store", signal });
  const body = await json(response);
  const data = body?.data as QualityEventWorkspaceData | undefined;
  if (!response.ok || !data || data.event?.id !== eventId.toLowerCase() || !data.intake || !data.readiness ||
      !Array.isArray(data.actions) || !Array.isArray(data.investigations) || !Array.isArray(data.lifecycle) ||
      !Array.isArray(data.effectivenessChecks) || !Array.isArray(data.assignmentChanges) || !Array.isArray(data.owners) ||
      data.lifecycleRevision !== data.lifecycle.length || data.event.status !== data.readiness.status) {
    throw new Error(response.status === 404 ? "Quality event unavailable." : "Unable to load a complete quality event workspace.");
  }
  return data;
}

export function QualityEventGovernedActions({eventId,canManage,onChanged,onBusyChange,initialActionId}: {
  eventId:string;canManage:boolean;onChanged:(event:QualityEventWorkspaceData["event"])=>void;onBusyChange:(busy:boolean)=>void;initialActionId?:string;
}) {
  const [snapshot, setSnapshot] = useState<QualityEventWorkspaceData|null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(async () => {
    const data = await readWorkspace(eventId);
    setSnapshot(data);
    return data;
  }, [eventId]);
  useEffect(() => {
    const controller = new AbortController();
    void readWorkspace(eventId, controller.signal).then(data => {
      if (!controller.signal.aborted) setSnapshot(data);
    }).catch(error => {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Unable to load quality event workspace.");
    });
    return () => controller.abort();
  }, [eventId, revision]);
  if (!snapshot) return <div aria-live="polite">
    {error ? <><p role="alert">{error}</p><button type="button" className="secondary-button" onClick={() => {setError("");setRevision(r=>r+1);}}>Retry loading event</button></> : <p role="status">Loading quality event and CAPA evidence…</p>}
  </div>;
  return <QualityEventDetail snapshot={snapshot} canManage={canManage && snapshot.canManage} initialActionId={initialActionId}
    refresh={refresh} onChanged={onChanged} onBusyChange={onBusyChange}/>;
}

function QualityEventDetail({snapshot,canManage,initialActionId,refresh,onChanged,onBusyChange}: {
  snapshot:QualityEventWorkspaceData;canManage:boolean;initialActionId?:string;refresh:()=>Promise<QualityEventWorkspaceData>;
  onChanged:(event:QualityEventWorkspaceData["event"])=>void;onBusyChange:(busy:boolean)=>void;
}) {
  const {event, investigations, actions:capas, assignmentChanges, effectivenessChecks, owners, readiness} = snapshot;
  const recommended = nextQualityStep(readiness);
  const [initial] = useState<QualityNextStep>(() => initialActionId ? { step:"capa", label:"Open selected CAPA", actionId:initialActionId } : recommended);
  const [section,setSection]=useState<Section>(initial.step);
  const [advanceRequested,setAdvanceRequested]=useState(false);
  const [navigationRevision,setNavigationRevision]=useState(0);
  const [investigationOpened, setInvestigationOpened] = useState(initial.step === "investigation");
  const [showClosureReturn, setShowClosureReturn] = useState(false);
  const [expandedActionId, setExpandedActionId] = useState(initial.actionId ?? "");
  const [openedActionIds, setOpenedActionIds] = useState(() => new Set(initial.actionId ? [initial.actionId] : []));
  const pendingCapaFocus = useRef<{ actionId: string | null } | null>(initial.step === "capa" ? { actionId: initial.actionId ?? null } : null);
  const pendingInvestigationFocus = useRef(false);
  const pendingClosureFocus = useRef(initial.step === "closure");
  const eventHeading = useRef<HTMLHeadingElement>(null);
  const lifecycleHeading = useRef<HTMLHeadingElement>(null);
  const capaHeading = useRef<HTMLHeadingElement>(null);
  const investigationHeading = useRef<HTMLHeadingElement>(null);
  const closureHeading = useRef<HTMLHeadingElement>(null);
  const addCapaDisclosure = useRef<HTMLDetailsElement>(null);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const submissionLock = useRef(false);
  const [refreshRequired,setRefreshRequired]=useState(false);
  const [refreshGeneration,setRefreshGeneration]=useState(0);
  const currentDraftGeneration=useRef(0);
  const [investigationPickerVersion,setInvestigationPickerVersion]=useState(0);
  const [verificationPickerVersions,setVerificationPickerVersions]=useState<Record<string,number>>({});
  const [findings,setFindings]=useState("");
  const [affectedScope,setAffectedScope]=useState("");
  const [evidenceSummary,setEvidenceSummary]=useState("");
  const [investigationEvidenceFileId,setInvestigationEvidenceFileId]=useState("");
  const [investigationEvidencePending,setInvestigationEvidencePending]=useState(false);
  const [rootCauseMethod,setRootCauseMethod]=useState<RootCauseMethod>("FIVE_WHYS");
  const [rootCause,setRootCause]=useState("");
  const [riskLikelihood,setRiskLikelihood]=useState(1);
  const [riskImpact,setRiskImpact]=useState(1);
  const [actionType,setActionType]=useState<"CORRECTIVE"|"PREVENTIVE">("CORRECTIVE");
  const [description,setDescription]=useState("");
  const [ownerUserId,setOwnerUserId]=useState("");
  const [dueAt,setDueAt]=useState("");
  const [completionEvidence,setCompletionEvidence]=useState<Record<string,string>>({});
  const [completionAttachments, setCompletionAttachments] = useState<Record<string, Attachment>>({});
  const [verificationEvidence,setVerificationEvidence]=useState<Record<string,string>>({});
  const [verificationAttachments, setVerificationAttachments] = useState<Record<string, Attachment>>({});
  const [verificationResult,setVerificationResult]=useState<Record<string,"PASS"|"FAIL"|"">>({});
  const [closureReason,setClosureReason]=useState("");
  const [password,setPassword]=useState("");
  const [confirmed,setConfirmed]=useState(false);

  function rememberOpenedAction(actionId: string) {
    setOpenedActionIds(current => current.has(actionId) ? current : new Set([...current, actionId]));
  }

  function openStep(target: QualityNextStep, fromClosure = false) {
    if (busy || submissionLock.current) return;
    // Passwords and signature confirmation are never carried to another stage.
    if (target.step !== "closure") { setPassword(""); setConfirmed(false); }
    setShowClosureReturn(fromClosure);
    setNavigationRevision(revision=>revision+1);
    setAdvanceRequested(Boolean(target.advance && canManage));
    pendingCapaFocus.current = null;
    pendingInvestigationFocus.current = target.step === "investigation";
    pendingClosureFocus.current = target.step === "closure";
    if (target.step === "investigation") setInvestigationOpened(true);
    if (target.step === "capa") {
      if (target.actionId || target.createAction) {
        setExpandedActionId(target.actionId ?? "");
        if (target.actionId) rememberOpenedAction(target.actionId);
        pendingCapaFocus.current = { actionId:target.actionId ?? null };
      }
    }
    if (target.step === "lifecycle" && section === "lifecycle") lifecycleHeading.current?.focus();
    setSection(target.step);
  }

  useEffect(() => { eventHeading.current?.focus(); }, []);
  useEffect(() => {
    if (section === "lifecycle") lifecycleHeading.current?.focus();
    if (section === "closure" && pendingClosureFocus.current) {
      pendingClosureFocus.current = false;
      closureHeading.current?.focus();
    }
    if (section === "investigation" && pendingInvestigationFocus.current) {
      pendingInvestigationFocus.current = false;
      investigationHeading.current?.focus();
    }
    const target = pendingCapaFocus.current;
    if (section !== "capa" || !target) return;
    pendingCapaFocus.current = null;
    if (!target.actionId) {
      const create = addCapaDisclosure.current;
      if (create) { create.open = true; create.querySelector("summary")?.focus(); }
      else capaHeading.current?.focus();
      return;
    }
    const row = document.getElementById(`capa-action-${target.actionId}`);
    if (row) row.focus(); else capaHeading.current?.focus();
  }, [section, capas, expandedActionId, navigationRevision]);

  function setSaving(value: boolean) { setBusy(value); onBusyChange(value); }

  async function refreshEvent() {
    if (submissionLock.current || busy) return;
    submissionLock.current = true; setSaving(true); setError("");
    try {
      const data = await refresh();
      onChanged(data.event); setRefreshRequired(false); currentDraftGeneration.current++; setRefreshGeneration(v=>v+1);
      setAdvanceRequested(false); setPassword(""); setConfirmed(false);
      {
        // Refresh discards unsaved drafts so no file selection or old entry
        // is silently attached to a refreshed assignment.
        setFindings("");setAffectedScope("");setEvidenceSummary("");setRootCause("");
        setInvestigationEvidenceFileId("");setInvestigationEvidencePending(false);
        setInvestigationPickerVersion(v=>v+1);setDescription("");setOwnerUserId("");setDueAt("");
        setCompletionEvidence({});setCompletionAttachments({});setVerificationEvidence({});setVerificationAttachments({});
        setVerificationResult({});setClosureReason("");
      }
      setNotice("Refreshed recorded history. Unsaved entries were cleared; review current records before saving again.");
    } catch { setError("Unable to refresh event evidence. No additional changes can be made until refresh succeeds."); setRefreshRequired(true); }
    finally { submissionLock.current=false; setSaving(false); }
  }

  async function submit(url:string,body:unknown,success:string,method:"POST"|"PATCH"="POST"){
    if(submissionLock.current || busy || refreshRequired || !canManage || event.status==="CLOSED")return false;
    submissionLock.current=true;setSaving(true);setError("");setNotice("");
    try {
      const response=await fetch(url,{method,credentials:"same-origin",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
      const result=await json(response);
      if(!response.ok){
        if(response.status>=500 || response.status===408) throw new Error("Unconfirmed save");
        if(response.status===403 || response.status===409 || (response.status===401 && result?.error!=="Reauthentication failed")) setRefreshRequired(true);
        setError(result?.error??"Quality event action failed");return false;
      }
      if(!result?.data || (url.endsWith("/closure")
        ? typeof result.data.closureId!=="string" || typeof result.data.signatureId!=="string" || result.data.status!=="CLOSED"
        : typeof result.data.id!=="string")) throw new Error("Unconfirmed save");
      setNotice(success);
      try {
        const data=await refresh();
        onChanged(data.event);
        setAdvanceRequested(false);
      } catch {
        setRefreshRequired(true);
        setNotice(success+" Records could not be refreshed. Refresh the event before making another change.");
      }
      return true;
    } catch {
      setRefreshRequired(true);
      setError("The save could not be confirmed. Refresh the event and check the recorded history before retrying.");
      return false;
    } finally {submissionLock.current=false;setSaving(false);}
  }
  async function addInvestigation(e: FormEvent) {
    e.preventDefault();
    if (investigationEvidencePending) return;
    if (await submit(`/api/quality/events/${event.id}/investigations`, {
      findings, affectedScope, evidenceSummary: evidenceSummary || null,
      evidenceFileId: investigationEvidenceFileId || null, rootCauseMethod, rootCause, riskLikelihood, riskImpact,
    }, "Investigation evidence recorded.")) {
      setFindings("");
      setAffectedScope("");
      setEvidenceSummary("");
      setInvestigationEvidenceFileId("");
      setInvestigationPickerVersion(value => value + 1);
      setRootCause("");
      setRiskLikelihood(1);setRiskImpact(1);
    }
  }
  async function addCapa(e:FormEvent){e.preventDefault();if(await submit(`/api/quality/events/${event.id}/capa`,{actionType,description,ownerUserId,dueAt},"CAPA action created.")){setDescription("");setOwnerUserId("");setDueAt("");}}
  async function complete(capa: Capa) {
    const attachment = completionAttachments[capa.id] ?? emptyAttachment;
    if (attachment.pending) return;
    if (await submit(`/api/quality/events/${event.id}/capa/${capa.id}`, {
      operation: "COMPLETE", expectedAssignmentVersion:capa.assignmentVersion, completionEvidence: completionEvidence[capa.id] ?? "",
      completionEvidenceFileId: attachment.fileId || null,
    }, "CAPA action completed.")) {
      setCompletionEvidence(current => ({ ...current, [capa.id]: "" }));
      setCompletionAttachments(current => updateAttachment(current, capa.id, emptyAttachment));
    }
  }

  async function verify(capa: Capa) {
    const attachment = verificationAttachments[capa.id] ?? emptyAttachment;
    if (attachment.pending || !verificationResult[capa.id]) return;
    if (await submit(`/api/quality/events/${event.id}/capa/${capa.id}`, {
      operation: "VERIFY", result: verificationResult[capa.id],
      evidence: verificationEvidence[capa.id] ?? "", evidenceFileId: attachment.fileId || null,
    }, "Effectiveness check recorded.")) {
      setVerificationEvidence(current => ({ ...current, [capa.id]: "" }));
      setVerificationResult(current => ({ ...current, [capa.id]: "" }));
      setVerificationAttachments(current => updateAttachment(current, capa.id, emptyAttachment));
      setVerificationPickerVersions(current => ({ ...current, [capa.id]: (current[capa.id] ?? 0) + 1 }));
    }
  }
  async function close(e:FormEvent){
    e.preventDefault();
    if (!confirmed || !password) return;
    const payload = {closureReason,password,confirmed};
    setPassword("");setConfirmed(false);
    if(await submit(`/api/quality/events/${event.id}/closure`,payload,"Quality event closed with electronic signature."))setClosureReason("");
  }

  const canChangeCapa = canManage && event.status !== "CLOSED";
  const canCreateCapa = canChangeCapa && canCreateCapaInStatus(event.status);
  const checksByAction = useMemo(() => {
    const grouped = new Map<string, EffectivenessCheck[]>();
    for (const check of effectivenessChecks) {
      const existing = grouped.get(check.capaActionId);
      if (existing) existing.push(check);
      else grouped.set(check.capaActionId, [check]);
    }
    return grouped;
  }, [effectivenessChecks]);

  const sections: {id:Section;label:string}[] = [
    {id:"lifecycle",label:"Status & assignment"},{id:"investigation",label:"Investigation"},{id:"capa",label:"CAPA & effectiveness"},{id:"closure",label:"Closure"},
  ];
  const blocked = busy || refreshRequired;
  const missingTarget = initialActionId && !capas.some(action => action.id === initialActionId);
  const targetResolved = initialActionId && (event.status === "CLOSED" || effectivenessChecks.some(check=>check.capaActionId===initialActionId && check.result==="PASS"));
  const nextButton = canManage || event.status === "CLOSED";

  return <div className="module-section-stack">
    <div className="section-heading"><div><h3 ref={eventHeading} tabIndex={-1}>{event.eventNumber} · {event.summary}</h3>
      <p>{event.status.replaceAll("_", " ")} · {event.severity} · {event.ownerName || "Unassigned"}{event.dueAt && ` · Due ${event.dueAt.slice(0,10)}`}</p></div>
      <button type="button" className="secondary-button" disabled={busy} onClick={() => void refreshEvent()} title="Reload current records and clear unsaved entry fields">Refresh event</button>
    </div>
    {!!snapshot.sources?.length&&<details className="workspace-disclosure">
      <summary>Linked source records ({snapshot.sources.length})</summary>
      <ul>{snapshot.sources.map(origin=><li key={origin.source+":"+origin.sourceId}><Link href={qualitySourceOriginUrl(origin)}>{origin.label}</Link></li>)}</ul>
    </details>}
    {missingTarget && <p role="alert">The selected CAPA action is unavailable in this event. Review the event before choosing another action.</p>}
    {targetResolved && <p role="status">The selected CAPA is no longer pending. Its recorded evidence remains available.</p>}
    {nextButton && !missingTarget && <div className="notice">
      <strong>{event.status === "CLOSED" ? "Signed closure" : "Recommended next step"}</strong>
      <button type="button" className="primary-button" disabled={blocked} onClick={() => openStep(recommended)}>{recommended.label}</button>
    </div>}
    <nav className="section-nav" aria-label={`Quality event stages for ${event.eventNumber}`}>{sections.map(item=><button key={item.id} type="button"
      className={section===item.id?"active":""} aria-current={section===item.id?"page":undefined} disabled={busy}
      onClick={()=>{if(section!==item.id) openStep({step:item.id,label:item.label});}}>{item.label}</button>)}</nav>
    {showClosureReturn && section !== "closure" && <button type="button" className="text-button" disabled={busy} onClick={() => openStep({step:"closure",label:"Closure"})}>Back to closure checklist</button>}
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}{busy&&<p role="status">Saving or refreshing quality event…</p>}
    {refreshRequired && <p role="alert">Refresh this event to reconcile the latest evidence before saving again.</p>}

    <div hidden={section !== "lifecycle"}>
      <h4 ref={lifecycleHeading} tabIndex={-1}>Status and ownership</h4>
      <QualityEventLifecyclePanel key={`${snapshot.lifecycleRevision}:${refreshGeneration}`} snapshot={snapshot} canManage={canManage}
        blocked={blocked} advanceRequested={advanceRequested} navigationRevision={navigationRevision} onSave={payload=>submit(`/api/quality/events/${event.id}`,payload,"Quality event lifecycle changes recorded with audit evidence.","PATCH")}/>
    </div>
    {investigationOpened && <div hidden={section !== "investigation"}>
      <div className="module-section-stack">
        <h4 ref={investigationHeading} tabIndex={-1}>Investigation</h4>
        <QualityInvestigationHistory investigations={investigations} />
        {canManage && event.status === "OPEN" && <button type="button" className="secondary-button" disabled={busy} onClick={()=>openStep({step:"lifecycle",label:"Start investigation",advance:true})}>Start investigation in status and assignment</button>}
        {canManage && event.status !== "OPEN" && event.status !== "CLOSED" && <details className="workspace-disclosure" open={!investigations.length}><summary>{investigations.length ? "Add investigation evidence" : "Record investigation and root cause"}</summary><form onSubmit={addInvestigation}><fieldset disabled={blocked} className="admin-form">
          <label>Findings<textarea required value={findings} onChange={e => setFindings(e.target.value)} maxLength={10000} /></label>
          <label>Affected scope<textarea required value={affectedScope} onChange={e => setAffectedScope(e.target.value)} maxLength={5000} /></label>
          <label>Evidence summary<textarea value={evidenceSummary} onChange={e => setEvidenceSummary(e.target.value)} maxLength={5000} /></label>
          <GovernedEvidenceFilePicker key={investigationPickerVersion} domain="quality" name="evidenceFileId"
            disabled={busy || refreshRequired} onSelectionChange={fileId=>{if(currentDraftGeneration.current===refreshGeneration)setInvestigationEvidenceFileId(fileId);}}
            onAttachmentPendingChange={pending=>{if(currentDraftGeneration.current===refreshGeneration)setInvestigationEvidencePending(pending);}} />
          <label>Root-cause method<select value={rootCauseMethod} onChange={e => setRootCauseMethod(e.target.value as RootCauseMethod)}>
            {Object.entries(rootCauseMethodLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label>Root cause<textarea required value={rootCause} onChange={e => setRootCause(e.target.value)} maxLength={5000} /></label>
          <label>Likelihood (1–5)<input type="number" min={1} max={5} value={riskLikelihood} onChange={e => setRiskLikelihood(Number(e.target.value))} /></label>
          <label>Impact (1–5)<input type="number" min={1} max={5} value={riskImpact} onChange={e => setRiskImpact(Number(e.target.value))} /></label>
          <button disabled={busy || refreshRequired || investigationEvidencePending}>{busy ? "Recording investigation…" : "Record investigation"}</button>
        </fieldset></form></details>}
      </div>
    </div>}

    <div hidden={section !== "capa"}>
      <div className="module-section-stack">
        <h4 ref={capaHeading} tabIndex={-1}>CAPA actions</h4>
        {event.status === "CLOSED" && <p>This event is closed. Its CAPA evidence is available for review.</p>}
        {capas.length ? <ul className="quality-capa-actions">{capas.map(action => {
          const checks = checksByAction.get(action.id) ?? [];
          const passing = checks.some(check => check.result === "PASS");
          const failed = checks.some(check => check.result === "FAIL");
          const completed = action.status === "COMPLETED";
          const expanded = expandedActionId === action.id;
          const detailsId = `capa-details-${action.id}`;
          const stage = !completed ? "Action open" : passing ? "Effectiveness verified"
            : failed ? "Effectiveness check failed" : "Awaiting effectiveness check";
          const actionLabel = !canChangeCapa ? "View details"
            : !completed ? "Open action" : passing ? "View evidence and checks" : "Open effectiveness check";

          return <li key={action.id} id={`capa-action-${action.id}`} tabIndex={-1}>
            <div className="quality-capa-action-heading">
              <div>
                <strong>{action.description}</strong>
                <p>{action.actionType === "CORRECTIVE" ? "Corrective" : "Preventive"} · {stage} · Due {action.dueAt.slice(0, 10)}{action.ownerName&&` · ${action.ownerName}`}</p>
              </div>
              {(canChangeCapa || completed || assignmentChanges.some(change=>change.capaActionId===action.id)) && <button type="button" className="secondary-button" disabled={busy}
                aria-expanded={expanded} aria-controls={detailsId} onClick={() => {
                  setExpandedActionId(expanded ? "" : action.id);
                  rememberOpenedAction(action.id);
                }}>
                {expanded ? "Hide details" : actionLabel}
              </button>}
            </div>
            <div id={detailsId} hidden={!expanded}>
              {expanded && completed && <CapaRecordedEvidence eventId={event.id} action={action} checks={checks} />}
              {expanded && assignmentChanges.some(change=>change.capaActionId===action.id) && <details className="workspace-disclosure">
                <summary>Assignment change history</summary>
                <div className="workspace-disclosure-content">{assignmentChanges.filter(change=>change.capaActionId===action.id).map(change=><article key={change.id}>
                  <strong>Revision {change.version}</strong><p>{change.previousOwnerName} → {change.nextOwnerName} · Due {change.previousDueAt.slice(0,10)} → {change.nextDueAt.slice(0,10)}</p>
                  <p>{change.reason}</p><p>Changed by {change.actorName} · {new Date(change.createdAt).toLocaleString()}</p>
                </article>)}</div>
              </details>}
              {expanded && canChangeCapa && !completed && <details key={`${action.assignmentVersion}:${refreshGeneration}`} className="workspace-disclosure">
                <summary>Change owner or due date</summary>
                <form className="admin-form" onSubmit={async eventForm=>{
                  eventForm.preventDefault();const form=eventForm.currentTarget;const values=new FormData(form);
                  if(await submit(`/api/quality/events/${event.id}/capa`,{capaActionId:action.id,expectedVersion:action.assignmentVersion,
                    ownerUserId:String(values.get("ownerUserId")),dueAt:String(values.get("dueAt")),reason:String(values.get("reason"))},
                    "CAPA assignment changed with audit history.","PATCH"))form.reset();
                }}>
                  <label>Responsible owner<select name="ownerUserId" defaultValue={owners.some(owner=>owner.id===action.ownerUserId)?action.ownerUserId:""} disabled={busy||refreshRequired} required>
                    {!owners.some(owner=>owner.id===action.ownerUserId)&&<option value="" disabled>Current owner unavailable — choose an active owner</option>}
                    {owners.map(owner=><option key={owner.id} value={owner.id}>{owner.firstName} {owner.lastName} · {owner.email}</option>)}
                  </select></label>
                  <label>Due date (UTC)<input type="date" name="dueAt" defaultValue={action.dueAt.slice(0,10)} disabled={busy||refreshRequired} required/></label>
                  <label>Reason<textarea name="reason" rows={2} maxLength={1000} required disabled={busy||refreshRequired}/></label>
                  <button type="submit" disabled={busy||refreshRequired||!owners.length}>Save assignment change</button>
                </form>
              </details>}
              {canChangeCapa && openedActionIds.has(action.id) && (completed ? <details className="workspace-disclosure" open={!passing}>
                <summary>{passing ? "Record an additional effectiveness check" : "Effectiveness evidence"}</summary>
                <div className="quality-capa-evidence-entry">
                <label>Effectiveness result
                  <select value={verificationResult[action.id] ?? ""} disabled={busy || refreshRequired}
                    onChange={event => setVerificationResult(current => ({ ...current, [action.id]: event.target.value as "PASS" | "FAIL" | "" }))}>
                    <option value="">Choose a result</option>
                    <option value="PASS">Pass</option>
                    <option value="FAIL">Fail</option>
                  </select>
                </label>
                <label>Effectiveness evidence
                  <textarea rows={3} value={verificationEvidence[action.id] ?? ""} disabled={busy || refreshRequired}
                    onChange={event => setVerificationEvidence(current => ({ ...current, [action.id]: event.target.value }))} />
                </label>
                <GovernedEvidenceFilePicker key={`${verificationPickerVersions[action.id] ?? 0}:${refreshGeneration}`} domain="quality"
                  name={`effectivenessEvidenceFileId-${action.id}`} disabled={busy || refreshRequired}
                  onSelectionChange={fileId => {if(currentDraftGeneration.current===refreshGeneration)setVerificationAttachments(current => updateAttachment(current, action.id, { fileId }));}}
                  onAttachmentPendingChange={pending => {if(currentDraftGeneration.current===refreshGeneration)setVerificationAttachments(current => updateAttachment(current, action.id, { pending }));}} />
                <button type="button" disabled={busy || refreshRequired || verificationAttachments[action.id]?.pending ||
                  !(verificationEvidence[action.id] ?? "").trim() || !verificationResult[action.id]}
                  onClick={() => void verify(action)}>{busy ? "Recording effectiveness…" : "Record effectiveness"}</button>
              </div></details> : <div className="quality-capa-evidence-entry">
                <label>Completion evidence
                  <textarea rows={3} value={completionEvidence[action.id] ?? ""} disabled={busy || refreshRequired}
                    onChange={event => setCompletionEvidence(current => ({ ...current, [action.id]: event.target.value }))} />
                </label>
                <GovernedEvidenceFilePicker key={refreshGeneration} domain="quality" name={`completionEvidenceFileId-${action.id}`}
                  disabled={busy || refreshRequired}
                  onSelectionChange={fileId => {if(currentDraftGeneration.current===refreshGeneration)setCompletionAttachments(current => updateAttachment(current, action.id, { fileId }));}}
                  onAttachmentPendingChange={pending => {if(currentDraftGeneration.current===refreshGeneration)setCompletionAttachments(current => updateAttachment(current, action.id, { pending }));}} />
                <button type="button" disabled={busy || refreshRequired || completionAttachments[action.id]?.pending ||
                  !(completionEvidence[action.id] ?? "").trim()}
                  onClick={() => void complete(action)}>{busy ? "Saving CAPA…" : "Complete CAPA"}</button>
              </div>)}
            </div>
          </li>;
        })}</ul> : <p>No CAPA actions recorded.</p>}
        {canChangeCapa && !canCreateCapa && (
          <div><p>Advance this event to Action Required before creating a CAPA action.</p><button type="button" className="secondary-button" disabled={busy} onClick={()=>openStep({step:"lifecycle",label:"Update status",advance:true})}>Open status and assignment</button></div>
        )}
        {canCreateCapa && <details ref={addCapaDisclosure} className="workspace-disclosure">
          <summary>Add CAPA action</summary>
          <form onSubmit={addCapa}><fieldset disabled={blocked} className="admin-form workspace-disclosure-content">
            {event.ownerUserId && owners.some(owner=>owner.id===event.ownerUserId) && <button type="button" className="secondary-button"
              onClick={()=>{setOwnerUserId(event.ownerUserId!);if(event.dueAt)setDueAt(event.dueAt.slice(0,10));}}>
              {event.dueAt ? "Use event owner and due date" : "Use event owner"}
            </button>}
            <label>Action type<select value={actionType} onChange={e => setActionType(e.target.value as "CORRECTIVE" | "PREVENTIVE")}><option value="CORRECTIVE">Corrective</option><option value="PREVENTIVE">Preventive</option></select></label>
            <label>Description<textarea required value={description} onChange={e => setDescription(e.target.value)} maxLength={5000} /></label>
            <label>Owner<select required value={ownerUserId} onChange={e => setOwnerUserId(e.target.value)}><option value="">Select an active user</option>{owners.map(owner => <option key={owner.id} value={owner.id}>{owner.firstName} {owner.lastName} · {owner.email}</option>)}</select></label>
            <label>Due date<input required type="date" value={dueAt} onChange={e => setDueAt(e.target.value)} /></label>
            <button disabled={busy || refreshRequired}>{busy ? "Creating CAPA…" : "Create CAPA"}</button>
          </fieldset></form>
        </details>}
      </div>
    </div>

    {section === "closure" && <div className="module-section-stack">
      <h4 ref={closureHeading} tabIndex={-1}>Controlled final closure</h4>
      {event.status === "CLOSED" ? <QualityClosureEvidence evidence={snapshot.closure} /> :
        <QualityClosureReadiness readiness={readiness} canManage={canManage} busy={busy}
          onOpenLifecycle={()=>openStep({step:"lifecycle",label:"Status and assignment"},true)}
          onOpenInvestigation={()=>openStep({step:"investigation",label:"Investigation"},true)}
          onOpenCapa={actionId=>openStep({step:"capa",label:"CAPA action",actionId:actionId??undefined,createAction:!actionId},true)}>
          <form onSubmit={close}><fieldset disabled={blocked} className="admin-form">
            <label>Closure reason<textarea required value={closureReason} onChange={e=>setClosureReason(e.target.value)} maxLength={5000} /></label>
            <label>Password<input required type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} /></label>
            <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} /> I confirm this quality event is complete, required CAPA actions have been implemented and verified effective, and the event may be closed.</label>
            <button disabled={busy || refreshRequired || !confirmed || !closureReason.trim() || !password}>{busy ? "Saving closure…" : "Close with electronic signature"}</button>
          </fieldset></form>
        </QualityClosureReadiness>}
    </div>}
  </div>;
}


function CapaRecordedEvidence({ eventId, action, checks }: { eventId: string; action: Capa; checks: EffectivenessCheck[] }) {
  const hasPassingCheck = checks.some(check => check.result === "PASS");

  return <div className="module-section-stack">
    <div>
      <h5>Completion evidence</h5>
      {action.completedAt && <p>Completed <UtcTimestamp value={action.completedAt} /></p>}
      <p>{action.completionEvidence}</p>
      {action.completionEvidenceFileId && <QualityEvidenceDownload eventId={eventId} fileId={action.completionEvidenceFileId} />}
    </div>
    <div>
      <h5>Effectiveness checks</h5>
      {checks.length ? <>
        <p>{hasPassingCheck ? "Passing check on record" : "Passing check still needed"}</p>
        <ol>
          {checks.map(check => <li key={check.id}>
            <strong>{check.result === "PASS" ? "Pass" : "Fail"}</strong>
            {" · "}{check.checkerName || "Recorded reviewer"}{" · "}<UtcTimestamp value={check.checkedAt} />
            <p>{check.evidence}</p>
            {check.evidenceFileId && <QualityEvidenceDownload eventId={eventId} fileId={check.evidenceFileId} />}
          </li>)}
        </ol>
      </> : <p>No effectiveness checks recorded.</p>}
    </div>
  </div>;
}

function UtcTimestamp({ value }: { value: string }) {
  return <time dateTime={value}>{value.slice(0, 10)} {value.slice(11, 19)} UTC</time>;
}
