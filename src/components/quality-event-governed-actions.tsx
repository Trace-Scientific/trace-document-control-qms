"use client";

import type { RootCauseMethod } from "@/lib/quality/investigations";
import { canCreateCapaInStatus, type CapaEffectivenessHistoryEntry, type CapaAssignmentChange } from "@/lib/quality/capa";
import type { QualityEventStatus } from "@/lib/quality/events";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { GovernedEvidenceFilePicker } from "./governed-evidence-file-picker";
import { QualityEvidenceDownload } from "./quality-evidence-download";
import { QualityClosureEvidence } from "./quality-closure-evidence";
import { QualityClosureReadiness } from "./quality-closure-readiness";
import { QualityInvestigationHistory, rootCauseMethodLabels, type Investigation } from "./quality-investigation-history";

type EventRef={id:string;eventNumber:string;status:QualityEventStatus};
type Capa={id:string;actionType:"CORRECTIVE"|"PREVENTIVE";description:string;ownerUserId:string;ownerName?:string;dueAt:string;assignmentVersion:number;status:"OPEN"|"COMPLETED";completionEvidence:string|null;completionEvidenceFileId:string|null;completedAt:string|null};
type EffectivenessCheck = Omit<CapaEffectivenessHistoryEntry, "checkedAt"> & { checkedAt: string };
type AssignmentChange=Omit<CapaAssignmentChange,"previousDueAt"|"nextDueAt"|"createdAt"> & {previousDueAt:string;nextDueAt:string;createdAt:string};
type OwnerOption={id:string;email:string;firstName:string;lastName:string};
type Section="investigation"|"capa"|"closure";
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

export function QualityEventGovernedActions({event,canManage,onChanged,onOpenLifecycle,initialActionId,openClosureInitially = false}:{event:EventRef;canManage:boolean;onChanged:()=>Promise<void>;onOpenLifecycle:()=>void;initialActionId?:string;openClosureInitially?:boolean}){
  const [investigations,setInvestigations]=useState<Investigation[] | null>(null);
  const [capas,setCapas]=useState<Capa[]>([]);
  const [assignmentChanges,setAssignmentChanges]=useState<AssignmentChange[]>([]);
  const [effectivenessChecks, setEffectivenessChecks] = useState<EffectivenessCheck[]>([]);
  const [owners,setOwners]=useState<OwnerOption[]>([]);
  const [section,setSection]=useState<Section>(openClosureInitially ? "closure" : initialActionId ? "capa" : "investigation");
  const [investigationOpened, setInvestigationOpened] = useState(!openClosureInitially && !initialActionId);
  const [showClosureReturn, setShowClosureReturn] = useState(false);
  const [expandedActionId, setExpandedActionId] = useState(initialActionId ?? "");
  const [openedActionIds, setOpenedActionIds] = useState(() => new Set(initialActionId ? [initialActionId] : []));
  const pendingCapaFocus = useRef<{ actionId: string | null } | null>(initialActionId ? { actionId: initialActionId } : null);
  const pendingInvestigationFocus = useRef(false);
  const pendingClosureFocus = useRef(openClosureInitially);
  const capaHeading = useRef<HTMLHeadingElement>(null);
  const investigationHeading = useRef<HTMLHeadingElement>(null);
  const closureHeading = useRef<HTMLHeadingElement>(null);
  const addCapaDisclosure = useRef<HTMLDetailsElement>(null);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const submissionLock = useRef(false);
  const [refreshRequired,setRefreshRequired]=useState(false);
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
  const [verificationResult,setVerificationResult]=useState<Record<string,"PASS"|"FAIL">>({});
  const [closureReason,setClosureReason]=useState("");
  const [password,setPassword]=useState("");
  const [confirmed,setConfirmed]=useState(false);

  function rememberOpenedAction(actionId: string) {
    setOpenedActionIds(current => current.has(actionId) ? current : new Set([...current, actionId]));
  }

  function openCapaPrerequisite(actionId: string | null) {
    setExpandedActionId(actionId ?? "");
    if (actionId) rememberOpenedAction(actionId);
    pendingCapaFocus.current = { actionId };
    setShowClosureReturn(true);
    setSection("capa");
    void load().catch(() => setError("Unable to refresh CAPA actions."));
  }

  useEffect(() => {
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
    if (!target.actionId) {
      pendingCapaFocus.current = null;
      const create = addCapaDisclosure.current;
      if (create) {
        create.open = true;
        create.querySelector("summary")?.focus();
      } else {
        capaHeading.current?.focus();
      }
      return;
    }
    const row = document.getElementById(`capa-action-${target.actionId}`);
    if (row) {
      pendingCapaFocus.current = null;
      row.focus();
    } else {
      capaHeading.current?.focus();
    }
  }, [section, capas]);

  async function load(){
    const requests=[fetch(`/api/quality/events/${event.id}/investigations`,{credentials:"same-origin"}),fetch(`/api/quality/events/${event.id}/capa`,{credentials:"same-origin"})];
    if(canManage)requests.push(fetch("/api/quality/events/owners",{credentials:"same-origin"}));
    const responses=await Promise.all(requests);const [i,c,o]=responses;const ib=await json(i!);const cb=await json(c!);
    if(i!.ok)setInvestigations(ib?.data??[]);else { setInvestigations(null); setError(ib?.error??"Unable to load investigations"); }
    if(c!.ok){setCapas(cb?.data??[]);setEffectivenessChecks(cb?.effectivenessChecks??[]);setAssignmentChanges(cb?.assignmentChanges??[]);}else setError(cb?.error??"Unable to load CAPA actions");
    if(o){const ob=await json(o);if(o.ok)setOwners(ob?.data??[]);}
    return Boolean(i?.ok && c?.ok && (!o || o.ok));
  }
  useEffect(()=>{let active=true;const requests=[fetch(`/api/quality/events/${event.id}/investigations`,{credentials:"same-origin"}),fetch(`/api/quality/events/${event.id}/capa`,{credentials:"same-origin"})];if(canManage)requests.push(fetch("/api/quality/events/owners",{credentials:"same-origin"}));Promise.all(requests).then(async responses=>({i:responses[0],c:responses[1],o:responses[2],ib:await json(responses[0]!),cb:await json(responses[1]!),ob:responses[2]?await json(responses[2]):null})).then(({i,c,o,ib,cb,ob})=>{if(!active)return;if(i!.ok)setInvestigations(ib?.data??[]);else { setInvestigations(null); setError(ib?.error??"Unable to load investigations"); }if(c!.ok){setCapas(cb?.data??[]);setEffectivenessChecks(cb?.effectivenessChecks??[]);setAssignmentChanges(cb?.assignmentChanges??[]);}else setError(cb?.error??"Unable to load CAPA actions");if(o?.ok)setOwners(ob?.data??[]);});return()=>{active=false;};},[event.id,canManage]);
  async function submit(url:string,body:unknown,success:string,method:"POST"|"PATCH"="POST"){
    if(submissionLock.current || busy || refreshRequired)return false;
    submissionLock.current=true;setBusy(true);setError("");setNotice("");
    try {
      const response=await fetch(url,{method,credentials:"same-origin",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
      const result=await json(response);
      if(!response.ok){setError(result?.error??"Quality event action failed");return false;}
      setNotice(success);
      try {
        const refreshed=await load();
        await onChanged();
        if(!refreshed)throw new Error("Refresh failed");
      } catch {
        setRefreshRequired(true);
        setNotice(success+" Records could not be refreshed. Reload before making another change.");
      }
      return true;
    } catch {
      setRefreshRequired(true);
      setError("The save could not be confirmed. Reload and check the recorded history before retrying.");
      return false;
    } finally {submissionLock.current=false;setBusy(false);}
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
    }
  }
  async function addCapa(e:FormEvent){e.preventDefault();if(await submit(`/api/quality/events/${event.id}/capa`,{actionType,description,ownerUserId,dueAt},"CAPA action created.")){setDescription("");setOwnerUserId("");setDueAt("");}}
  async function complete(capa: Capa) {
    const attachment = completionAttachments[capa.id] ?? emptyAttachment;
    if (attachment.pending) return;
    if (await submit(`/api/quality/events/${event.id}/capa/${capa.id}`, {
      operation: "COMPLETE", completionEvidence: completionEvidence[capa.id] ?? "",
      completionEvidenceFileId: attachment.fileId || null,
    }, "CAPA action completed.")) {
      setCompletionEvidence(current => ({ ...current, [capa.id]: "" }));
      setCompletionAttachments(current => updateAttachment(current, capa.id, emptyAttachment));
    }
  }

  async function verify(capa: Capa) {
    const attachment = verificationAttachments[capa.id] ?? emptyAttachment;
    if (attachment.pending) return;
    if (await submit(`/api/quality/events/${event.id}/capa/${capa.id}`, {
      operation: "VERIFY", result: verificationResult[capa.id] ?? "PASS",
      evidence: verificationEvidence[capa.id] ?? "", evidenceFileId: attachment.fileId || null,
    }, "Effectiveness check recorded.")) {
      setVerificationEvidence(current => ({ ...current, [capa.id]: "" }));
      setVerificationAttachments(current => updateAttachment(current, capa.id, emptyAttachment));
      setVerificationPickerVersions(current => ({ ...current, [capa.id]: (current[capa.id] ?? 0) + 1 }));
    }
  }
  async function close(e:FormEvent){e.preventDefault();if(await submit(`/api/quality/events/${event.id}/closure`,{closureReason,password,confirmed},"Quality event closed with electronic signature.")){setClosureReason("");setPassword("");setConfirmed(false);}}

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

  const sections=[{id:"investigation" as const,label:"Investigation & root cause",description:"Findings, affected scope, root-cause method, and risk assessment."},{id:"capa" as const,label:"CAPA & effectiveness",description:"Corrective/preventive actions, completion evidence, and effectiveness checks."},{id:"closure" as const,label:"Controlled closure",description:"Final closure prerequisites and electronic signature."}];

  return <div className="module-section-stack">
    <div className="section-heading"><div><h3>Investigation, CAPA, and closure — {event.eventNumber}</h3><p>Open one governed quality action at a time.</p></div></div>
    <nav className="module-subnav" aria-label={`Governed actions for ${event.eventNumber}`}>{sections.map(item=><button key={item.id} type="button" className={section===item.id?"active":""} aria-current={section===item.id?"page":undefined} disabled={busy} onClick={()=>{
      if (section === item.id) return;
      pendingCapaFocus.current = null;
      pendingInvestigationFocus.current = false;
      if (item.id === "investigation") setInvestigationOpened(true);
      setShowClosureReturn(false);
      setSection(item.id);
    }}><strong>{item.label}</strong><span>{item.description}</span></button>)}</nav>
    {showClosureReturn && section !== "closure" && <button type="button" className="text-button" disabled={busy} onClick={() => {
      setShowClosureReturn(false);
      pendingCapaFocus.current = null;
      pendingClosureFocus.current = true;
      setSection("closure");
    }}>Back to closure checklist</button>}
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}{busy&&<p role="status">Saving quality action…</p>}

    {investigationOpened && <div hidden={section !== "investigation"}>
      <div className="module-section-stack">
        <h4 ref={investigationHeading} tabIndex={-1}>Investigation</h4>
        <QualityInvestigationHistory investigations={investigations} />
        {canManage && event.status !== "OPEN" && event.status !== "CLOSED" && <form onSubmit={addInvestigation} className="admin-form">
          <label>Findings<textarea required value={findings} onChange={e => setFindings(e.target.value)} maxLength={10000} /></label>
          <label>Affected scope<textarea required value={affectedScope} onChange={e => setAffectedScope(e.target.value)} maxLength={5000} /></label>
          <label>Evidence summary<textarea value={evidenceSummary} onChange={e => setEvidenceSummary(e.target.value)} maxLength={5000} /></label>
          <GovernedEvidenceFilePicker key={investigationPickerVersion} domain="quality" name="evidenceFileId"
            disabled={busy || refreshRequired} onSelectionChange={setInvestigationEvidenceFileId}
            onAttachmentPendingChange={setInvestigationEvidencePending} />
          <label>Root-cause method<select value={rootCauseMethod} onChange={e => setRootCauseMethod(e.target.value as RootCauseMethod)}>
            {Object.entries(rootCauseMethodLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label>Root cause<textarea required value={rootCause} onChange={e => setRootCause(e.target.value)} maxLength={5000} /></label>
          <label>Likelihood (1–5)<input type="number" min={1} max={5} value={riskLikelihood} onChange={e => setRiskLikelihood(Number(e.target.value))} /></label>
          <label>Impact (1–5)<input type="number" min={1} max={5} value={riskImpact} onChange={e => setRiskImpact(Number(e.target.value))} /></label>
          <button disabled={busy || refreshRequired || investigationEvidencePending}>{busy ? "Recording investigation…" : "Record investigation"}</button>
        </form>}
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
              {expanded && canChangeCapa && !completed && <details key={action.assignmentVersion} className="workspace-disclosure">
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
              {canChangeCapa && openedActionIds.has(action.id) && (completed ? <div className="quality-capa-evidence-entry">
                <label>Effectiveness result
                  <select value={verificationResult[action.id] ?? "PASS"} disabled={busy || refreshRequired}
                    onChange={event => setVerificationResult(current => ({ ...current, [action.id]: event.target.value as "PASS" | "FAIL" }))}>
                    <option value="PASS">Pass</option>
                    <option value="FAIL">Fail</option>
                  </select>
                </label>
                <label>Effectiveness evidence
                  <textarea rows={3} value={verificationEvidence[action.id] ?? ""} disabled={busy || refreshRequired}
                    onChange={event => setVerificationEvidence(current => ({ ...current, [action.id]: event.target.value }))} />
                </label>
                <GovernedEvidenceFilePicker key={verificationPickerVersions[action.id] ?? 0} domain="quality"
                  name={`effectivenessEvidenceFileId-${action.id}`} disabled={busy || refreshRequired}
                  onSelectionChange={fileId => setVerificationAttachments(current => updateAttachment(current, action.id, { fileId }))}
                  onAttachmentPendingChange={pending => setVerificationAttachments(current => updateAttachment(current, action.id, { pending }))} />
                <button type="button" disabled={busy || refreshRequired || verificationAttachments[action.id]?.pending ||
                  !(verificationEvidence[action.id] ?? "").trim()}
                  onClick={() => void verify(action)}>{busy ? "Recording effectiveness…" : "Record effectiveness"}</button>
              </div> : <div className="quality-capa-evidence-entry">
                <label>Completion evidence
                  <textarea rows={3} value={completionEvidence[action.id] ?? ""} disabled={busy || refreshRequired}
                    onChange={event => setCompletionEvidence(current => ({ ...current, [action.id]: event.target.value }))} />
                </label>
                <GovernedEvidenceFilePicker domain="quality" name={`completionEvidenceFileId-${action.id}`}
                  disabled={busy || refreshRequired}
                  onSelectionChange={fileId => setCompletionAttachments(current => updateAttachment(current, action.id, { fileId }))}
                  onAttachmentPendingChange={pending => setCompletionAttachments(current => updateAttachment(current, action.id, { pending }))} />
                <button type="button" disabled={busy || refreshRequired || completionAttachments[action.id]?.pending ||
                  !(completionEvidence[action.id] ?? "").trim()}
                  onClick={() => void complete(action)}>{busy ? "Saving CAPA…" : "Complete CAPA"}</button>
              </div>)}
            </div>
          </li>;
        })}</ul> : <p>No CAPA actions recorded.</p>}
        {canChangeCapa && !canCreateCapa && (
          <p>In Lifecycle, advance this event to Action Required before creating a CAPA action.</p>
        )}
        {canCreateCapa && <details ref={addCapaDisclosure} className="workspace-disclosure">
          <summary>Add CAPA action</summary>
          <form onSubmit={addCapa} className="admin-form workspace-disclosure-content">
            <label>Action type<select value={actionType} onChange={e => setActionType(e.target.value as "CORRECTIVE" | "PREVENTIVE")}><option value="CORRECTIVE">Corrective</option><option value="PREVENTIVE">Preventive</option></select></label>
            <label>Description<textarea required value={description} onChange={e => setDescription(e.target.value)} maxLength={5000} /></label>
            <label>Owner<select required value={ownerUserId} onChange={e => setOwnerUserId(e.target.value)}><option value="">Select an active user</option>{owners.map(owner => <option key={owner.id} value={owner.id}>{owner.firstName} {owner.lastName} · {owner.email}</option>)}</select></label>
            <label>Due date<input required type="date" value={dueAt} onChange={e => setDueAt(e.target.value)} /></label>
            <button disabled={busy || refreshRequired}>{busy ? "Creating CAPA…" : "Create CAPA"}</button>
          </form>
        </details>}
      </div>
    </div>

    {section === "closure" && <div className="module-section-stack">
      <h4 ref={closureHeading} tabIndex={-1}>Controlled final closure</h4>
      {event.status === "CLOSED" ? <QualityClosureEvidence eventId={event.id} /> :
        <QualityClosureReadiness eventId={event.id} canManage={canManage} busy={busy} onOpenLifecycle={onOpenLifecycle}
          onOpenInvestigation={() => {
            pendingInvestigationFocus.current = true;
            setInvestigationOpened(true);
            setShowClosureReturn(true);
            setSection("investigation");
          }} onOpenCapa={openCapaPrerequisite}>
          <form onSubmit={close} className="admin-form">
            <label>Closure reason<textarea required value={closureReason} onChange={e=>setClosureReason(e.target.value)} maxLength={5000} /></label>
            <label>Password<input required type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} /></label>
            <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} /> I confirm this quality event is complete, required CAPA actions have been implemented and verified effective, and the event may be closed.</label>
            <button disabled={busy || refreshRequired || !confirmed || !closureReason.trim() || !password}>{busy ? "Saving closure…" : "Close with electronic signature"}</button>
          </form>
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
