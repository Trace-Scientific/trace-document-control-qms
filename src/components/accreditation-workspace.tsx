"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { AuditAssignmentEntry,AuditAssignmentOwner } from "@/lib/audits/audit-work-assignment";
import { RequirementAccountability } from "./requirement-accountability";
import { QualitySourceFollowUpControl } from "./quality-source-follow-up";
import { linkedFollowUpAllowsCompletion } from "@/lib/quality/source-follow-up";
import { EvidenceDownloadButton } from "@/components/evidence-download-button";
import { RequirementSourceRecords } from "@/components/requirement-source-records";
import { GovernedEvidenceFilePicker } from "@/components/governed-evidence-file-picker";
import {
  allowedAuditTransitions, allowedFindingTransitions, assessmentOutcomes, evidenceTypes, findingSeverities,
  type AccreditationProgram, type AuditRecord, type AuditStatus, type AuditSummary, type Requirement,
  type EvidenceState, type RequirementCoverage, type RequirementEvidenceRecord,
} from "@/lib/audits/accreditation-workspace";

const auditEndpoint = "/api/audits/accreditation";
const evidenceEndpoint = "/api/audits/requirement-evidence";
const statuses = {
  PLANNED: "Planned", IN_PROGRESS: "In progress", COMPLETED: "Completed", CANCELLED: "Cancelled",
  OPEN: "Open", UNDER_REVIEW: "Under review", CLOSED: "Closed",
};
const outcomes = {
  NOT_ASSESSED: "Not assessed", COMPLIANT: "Compliant", PARTIALLY_COMPLIANT: "Partially compliant", NONCOMPLIANT: "Noncompliant",
};
const evidenceLabels = {
  POLICY: "Policy", PROCEDURE: "Procedure", RECORD: "Record", REPORT: "Report",
  AUDIT_EVIDENCE: "Audit evidence", MANAGEMENT_REVIEW: "Management review", OTHER: "Other",
};
const evidenceStates = { CURRENT: "Current", EXPIRED: "Expired", FUTURE: "Not yet effective", UNAVAILABLE: "File unavailable" };
const severities = { OBSERVATION: "Observation", MINOR: "Minor", MAJOR: "Major", CRITICAL: "Critical" };
const auditTransitions = { IN_PROGRESS: "Start audit", COMPLETED: "Complete audit", CANCELLED: "Cancel audit" };
const time = (value: string) => new Date(value).toLocaleString();

type Permissions = {
  auditRead: boolean; auditManage: boolean; programRead: boolean; programManage: boolean;
  evidenceRead: boolean; evidenceManage: boolean; reportExport: boolean;
};
type Worklist = { programs: AccreditationProgram[]; audits: AuditSummary[]; permissions: Permissions; assignmentOwners:AuditAssignmentOwner[] };
type AuditView = "active" | "closed" | "all";
type CoverageFilter = "all" | "no-current-evidence" | "not-assessed";
type FindingJump = { requirementId: string; findingId: string };
type Save = (event: FormEvent<HTMLFormElement>, operation: string, notice: string, options?: {
  fields?: Record<string, string|number>; endpoint?: string;
}) => Promise<boolean>;

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...options, cache: "no-store" });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error ?? "Accreditation request failed.");
  return payload.data;
}

function useRecords<T>(url: string, revision: number) {
  const [record, setRecord] = useState<{ url: string; revision: number; data?: T; error?: string }>();
  const current = record?.url === url ? record : undefined;
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    request<T>(url, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setRecord({ url, revision, data }); })
      .catch(error => { if (!controller.signal.aborted) setRecord({ url, revision, error: error.message }); });
    return () => controller.abort();
  }, [url, revision]);
  return { data: current?.data, error: current?.error, loading: Boolean(url) && current?.revision !== revision };
}

function LoadState({ loading, error }: { loading: boolean; error?: string }) {
  return <>{loading && <p role="status">Loading records…</p>}{error && <p role="alert">{error}</p>}</>;
}

function Field({ name, maxLength, children, multiline }: {
  name: string; maxLength: number; children: ReactNode; multiline?: boolean;
}) {
  return <label>{children}{multiline
    ? <textarea name={name} maxLength={maxLength} rows={3} required />
    : <input name={name} maxLength={maxLength} required />}</label>;
}

export function AccreditationWorkspace({ initialAuditId,initialProgramId,initialRequirementId,initialFindingId }: { initialAuditId?: string;initialProgramId?:string;initialRequirementId?:string;initialFindingId?:string } = {}) {
  const [revision, setRevision] = useState(0);
  const [section, setSection] = useState<"audits" | "programs">(initialProgramId?"programs":"audits");
  const [programId, setProgramId] = useState(initialProgramId??"");
  const [auditId, setAuditId] = useState(initialAuditId ?? "");
  const [auditView, setAuditView] = useState<AuditView>("active");
  const [auditQuery, setAuditQuery] = useState("");
  const [requirementId, setRequirementId] = useState(initialProgramId?initialRequirementId??"":"");
  const [findingJump, setFindingJump] = useState<FindingJump | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const saving = useRef(false);
  const [focusedAuditFinding,setFocusedAuditFinding]=useState(initialFindingId??"");
  const work = useRecords<Worklist>(auditEndpoint, revision);
  const selectedProgram = work.data?.programs.find(program => program.id === programId);
  const selectedAudit = work.data?.audits.find(audit => audit.id === auditId);
  const locked = busy || work.loading;

  const save: Save = async (event, operation, message, options = {}) => {
    event.preventDefault();
    if (saving.current || locked) return false;
    const form = event.currentTarget;
    const { scheduledStartAt, effectiveAt, expiresAt, initialOwner, initialDueOn, ...values } = Object.fromEntries(new FormData(form));
    const localInstant = (value: FormDataEntryValue | undefined) => typeof value === "string" && value
      ? new Date(value).toISOString() : undefined;
    const fields = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== ""));
    if(Boolean(initialOwner)!==Boolean(initialDueOn)){setNotice("");setError("Select both an owner and due date, or leave both empty.");return false;}
    const assignment=initialOwner&&initialDueOn?{ownerUserId:initialOwner,dueOn:initialDueOn}:undefined;
    saving.current = true;
    setBusy(true);
    setError(""); setNotice("");
    try {
      const result = await request<{ id?: string }>(options.endpoint ?? auditEndpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...fields, ...options.fields, operation, assignment, scheduledStartAt: localInstant(scheduledStartAt),
          effectiveAt: localInstant(effectiveAt), expiresAt: localInstant(expiresAt) }),
      });
      form.reset();
      if (result.id && operation === "create-program") { setProgramId(result.id); setRequirementId(""); setFindingJump(null); }
      if (result.id && operation === "create-audit") { setAuditId(result.id); setFindingJump(null);setFocusedAuditFinding(""); }
      if (result.id && operation === "add-requirement") setRequirementId(result.id);
      setNotice(message);
      setRevision(value => value + 1);
      return true;
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The change could not be saved.");
      return false;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const permissions = work.data?.permissions;
  const showAudits = Boolean(permissions?.auditRead);
  const showPrograms = Boolean(permissions?.programRead || permissions?.evidenceRead);
  const activeSection = !showAudits ? "programs" : !showPrograms ? "audits" : section;
  const audits = work.data?.audits ?? [];
  const auditTerms = auditQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matchingAudits = audits.filter(audit => {
    const active = audit.status === "IN_PROGRESS" || audit.status === "PLANNED";
    const text = `${audit.auditNumber} ${audit.title}`.toLowerCase();
    return (auditView === "all" || active === (auditView === "active")) && auditTerms.every(term => text.includes(term));
  });
  const pinnedAudit = selectedAudit && !matchingAudits.some(audit => audit.id === selectedAudit.id) ? selectedAudit : undefined;
  return <div className="client-billing-center">
    <h2>Audits and accreditation evidence</h2>
    <button type="button" disabled={locked} onClick={() => {
      setError(""); setNotice(""); setRevision(value => value + 1);
    }}>Refresh records</button>
    <LoadState loading={work.loading} error={work.error} />
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {work.data && permissions && <>
      {showAudits && showPrograms && <nav className="section-nav" aria-label="Audit workspace sections">
        <button type="button" aria-current={activeSection === "audits" ? "page" : undefined}
          className={activeSection === "audits" ? "active" : ""} disabled={locked}
          onClick={() => { setSection("audits"); setError(""); setNotice(""); }}>Audits</button>
        <button type="button" aria-current={activeSection === "programs" ? "page" : undefined}
          className={activeSection === "programs" ? "active" : ""} disabled={locked}
          onClick={() => { setSection("programs"); setError(""); setNotice(""); }}>Accreditation programs</button>
      </nav>}
      {showPrograms && <div hidden={activeSection !== "programs"}><section>
        <h3>Accreditation programs</h3>
        {work.data.programs.length ? <label>Program
          <select value={selectedProgram?.id ?? ""} disabled={locked} onChange={event => {
            setProgramId(event.target.value); setRequirementId(""); setFindingJump(null);
          }}>
            <option value="">Select a program</option>
            {work.data.programs.map(program => <option key={program.id} value={program.id}>
              {program.programCode} · {program.name}
            </option>)}
          </select>
        </label> : <p>No accreditation programs have been recorded.</p>}
        {selectedProgram && <ProgramRecord key={selectedProgram.id} program={selectedProgram} requirementId={requirementId}
          onSelect={id => { setRequirementId(id); setFindingJump(null); }} revision={revision}
          findingJump={findingJump} onReturnToFinding={findingId => {
            setFocusedAuditFinding(findingId);
            setSection("audits");
          }} permissions={permissions} locked={locked} save={save} />}
        {permissions.programRead && permissions.programManage && <details className="workspace-disclosure"><summary>Create an accreditation program</summary>
          <form onSubmit={event => save(event, "create-program", "Accreditation program created.")}>
            <fieldset disabled={locked}><legend>Program details</legend>
              <Field name="programCode" maxLength={120}>Program code</Field>
              <Field name="name" maxLength={240}>Program name</Field>
              <Field name="authorityName" maxLength={240}>Authority name</Field>
              <button>Create program</button>
            </fieldset>
          </form>
        </details>}
      </section></div>}
      {showAudits && <div hidden={activeSection !== "audits"}><section>
        <h3>Audits</h3>
        {audits.length ? <>
          <div className="audit-record-filters">
            <label>Audit status
              <select value={auditView} onChange={event => setAuditView(event.target.value as AuditView)}>
                <option value="active">Active audits</option>
                <option value="closed">Completed or cancelled</option>
                <option value="all">All audits</option>
              </select>
            </label>
            <label>Find an audit
              <input type="search" value={auditQuery} placeholder="Audit number or title"
                onChange={event => setAuditQuery(event.target.value)} />
            </label>
          </div>
          <p role="status">{matchingAudits.length
            ? `${matchingAudits.length} ${matchingAudits.length === 1 ? "audit matches" : "audits match"}`
            : "No audits match these filters."}</p>
          {(pinnedAudit || matchingAudits.length > 0) && <label>Audit
            <select value={selectedAudit?.id ?? ""} disabled={locked} onChange={event => {
              setAuditId(event.target.value); setFindingJump(null);setFocusedAuditFinding("");
            }}>
              <option value="">Select an audit</option>
              {pinnedAudit && <option value={pinnedAudit.id}>
                {pinnedAudit.auditNumber} · {pinnedAudit.title} · {statuses[pinnedAudit.status]} (current selection)
              </option>}
              {matchingAudits.map(audit => <option key={audit.id} value={audit.id}>
                {audit.auditNumber} · {audit.title} · {statuses[audit.status]}
              </option>)}
            </select>
          </label>}
        </> : <p>No audits have been scheduled.</p>}
        {!work.loading && auditId && !selectedAudit && <p role="status">The selected audit is unavailable.</p>}
        {selectedAudit && <AuditDetails key={selectedAudit.id+":"+focusedAuditFinding} auditId={selectedAudit.id} initialFindingId={focusedAuditFinding||undefined} revision={revision} onFollowUpChanged={()=>setRevision(v=>v+1)}
          locked={locked} canManage={permissions.auditManage} assignmentOwners={work.data.assignmentOwners??[]}
          openRequirement={permissions.programRead ? (targetProgramId, jump) => {
            setProgramId(targetProgramId);
            setRequirementId(jump.requirementId);
            setFindingJump(jump);
            setSection("programs");
          } : undefined} save={save} />}
        {permissions.auditManage && <details className="workspace-disclosure"><summary>Schedule an audit</summary>
          <form onSubmit={event => save(event, "create-audit", "Audit created.")}>
            <fieldset disabled={locked}><legend>Audit details</legend>
              <Field name="auditNumber" maxLength={120}>Audit number</Field>
              <Field name="title" maxLength={240}>Audit title</Field>
              <Field name="scope" maxLength={10000} multiline>Scope</Field>
              {permissions.programRead && <label>Accreditation program
                <select name="accreditationProgramId">
                  <option value="">No linked program</option>
                  {work.data.programs.filter(program => program.status === "ACTIVE").map(program =>
                    <option key={program.id} value={program.id}>{program.programCode} · {program.name}</option>)}
                </select>
              </label>}
              <label>Scheduled start (local)<input name="scheduledStartAt" type="datetime-local" /></label>
              <InitialAssignmentFields owners={work.data.assignmentOwners??[]}/>
              <button>Create audit</button>
            </fieldset>
          </form>
        </details>}
      </section></div>}
    </>}
  </div>;
}

function ProgramRecord({ program, requirementId, onSelect, revision, findingJump, onReturnToFinding, permissions, locked, save }: {
  program: AccreditationProgram; requirementId: string; onSelect: (id: string) => void;
  findingJump: FindingJump | null; onReturnToFinding: (findingId: string) => void;
  revision: number; permissions: Permissions; locked: boolean; save: Save;
}) {
  const [requirementQuery, setRequirementQuery] = useState("");
  const [coverageFilter, setCoverageFilter] = useState<CoverageFilter>("all");
  const searchInput = useRef<HTMLInputElement>(null);
  const requirementHeading = useRef<HTMLHeadingElement>(null);
  const focusRequirement = useRef(false);
  const focusedJump = useRef<FindingJump | null>(null);
  const query = "?programId=" + encodeURIComponent(program.id);
  const requirements = useRecords<Requirement[]>(permissions.programRead ? auditEndpoint + query : "", revision);
  const coverage = useRecords<RequirementCoverage[]>(permissions.evidenceRead ? evidenceEndpoint + query : "", revision);
  const rows = requirements.data ?? coverage.data;
  const selected = rows?.find(row => row.id === requirementId);
  const selectionLocked = locked || requirements.loading || coverage.loading;
  const terms = requirementQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matchesQuery = (row: Pick<Requirement, "requirementCode" | "title">) => {
    const text = `${row.requirementCode} ${row.title}`.toLowerCase();
    return terms.every(term => text.includes(term));
  };
  const coverageRows = coverage.data?.filter(row => matchesQuery(row) &&
    (coverageFilter === "all" || (coverageFilter === "no-current-evidence" ? row.currentEvidenceCount === 0 :
      !row.latestOutcome || row.latestOutcome === "NOT_ASSESSED")));
  const matchingRequirements = coverageRows ?? rows?.filter(matchesQuery) ?? [];

  useEffect(() => {
    const jumpPending = findingJump && findingJump !== focusedJump.current && findingJump.requirementId === selected?.id;
    if (!selected || (!focusRequirement.current && !jumpPending)) return;
    focusRequirement.current = false;
    focusedJump.current = findingJump;
    requirementHeading.current?.focus();
  }, [selected, findingJump]);

  function selectRequirement(id: string) {
    if (id === requirementId) {
      requirementHeading.current?.focus();
      return;
    }
    focusRequirement.current = Boolean(id);
    onSelect(id);
  }

  return <>
    <h4>{program.programCode} · {program.name}</h4>
    <p>{program.authorityName} · {program.status === "ACTIVE" ? "Active" : "Inactive"}</p>
    {permissions.evidenceRead && permissions.reportExport && <details className="workspace-disclosure">
      <summary>Reports and inspection exports</summary>
      <div className="workspace-disclosure-content">
        <p><a href={evidenceEndpoint + "?exportProgramId=" + encodeURIComponent(program.id)}>Download coverage CSV</a></p>
        <EvidenceDownloadButton method="POST"
          endpoint={evidenceEndpoint + "/inspection-packet/" + encodeURIComponent(program.id)}
          fallbackName={`accreditation-inspection-${program.id}.zip`} label="Download inspection packet"
          errorMessage="Unable to download the inspection packet." />
      </div>
    </details>}
    <LoadState loading={requirements.loading || coverage.loading} error={requirements.error ?? coverage.error} />
    {rows?.length === 0 && <p>No requirements have been recorded.</p>}
    {!!rows?.length && <>
      <div className="audit-record-filters">
        <label>Find a requirement
          <input type="search" ref={searchInput} value={requirementQuery} placeholder="Requirement code or title"
            onChange={event => setRequirementQuery(event.target.value)} />
        </label>
        {!!coverage.data?.length && <label>Coverage filter
          <select value={coverageFilter} onChange={event => setCoverageFilter(event.target.value as CoverageFilter)}>
            <option value="all">All requirements</option>
            <option value="no-current-evidence">No current evidence</option>
            <option value="not-assessed">Not assessed</option>
          </select>
        </label>}
      </div>
      <p role="status">{matchingRequirements.length
        ? `Showing ${matchingRequirements.length} of ${rows.length} requirements` : "No requirements match these filters."}</p>
    </>}
    {!coverageRows && !coverage.loading && !!matchingRequirements.length && <label>Requirement
      <select value={selected?.id ?? ""} disabled={selectionLocked} onChange={event => selectRequirement(event.target.value)}>
        <option value="">Select a requirement</option>
        {selected && !matchingRequirements.some(row => row.id === selected.id) && <option value={selected.id}>
          {selected.requirementCode} · {selected.title} (current selection)
        </option>}
        {matchingRequirements.map(row => <option key={row.id} value={row.id}>{row.requirementCode} · {row.title}</option>)}
      </select>
    </label>}
    {!!coverageRows?.length && <div className="table-wrap">
      <table>
        <caption>Requirement evidence coverage</caption>
        <thead><tr><th scope="col">Requirement</th><th scope="col">Mapped evidence</th>
          <th scope="col">Current evidence</th><th scope="col">Latest internal assessment</th></tr></thead>
        <tbody>{coverageRows.map(row => <tr key={row.id}>
          <th scope="row"><button type="button" disabled={selectionLocked} aria-pressed={requirementId === row.id}
            onClick={() => selectRequirement(row.id)}>{row.requirementCode} · {row.title}</button></th>
          <td>{row.evidenceCount}</td><td>{row.currentEvidenceCount}</td><td>{outcomes[row.latestOutcome ?? "NOT_ASSESSED"]}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {selected && <section>
      <h5 ref={requirementHeading} tabIndex={-1}>{selected.requirementCode} · {selected.title}</h5>
      {findingJump?.requirementId === selected.id && <button type="button" disabled={selectionLocked}
        onClick={() => onReturnToFinding(findingJump.findingId)}>Back to audit finding</button>}
      <button type="button" onClick={() => searchInput.current?.focus()}>Back to requirement search</button>
      {"requirementText" in selected && <p>{selected.requirementText}</p>}
      {permissions.programRead && permissions.evidenceRead && <RequirementAccountability key={selected.id} requirementId={selected.id} refreshVersion={revision} locked={selectionLocked}/>}
      {permissions.evidenceRead && <EvidenceRecord key={selected.id} requirementId={selected.id} revision={revision}
        canManage={permissions.evidenceManage} locked={selectionLocked} save={save} />}
    </section>}
    {program.status === "ACTIVE" && permissions.programRead && permissions.programManage &&
      <details className="workspace-disclosure"><summary>Add a requirement</summary>
        <form onSubmit={event => save(event, "add-requirement", "Requirement added.", { fields: { accreditationProgramId: program.id } })}>
          <fieldset disabled={selectionLocked}><legend>Requirement details</legend>
            <Field name="requirementCode" maxLength={120}>Requirement code</Field>
            <Field name="title" maxLength={240}>Title</Field>
            <Field name="requirementText" maxLength={10000} multiline>Requirement summary</Field>
            <button>Add requirement</button>
          </fieldset>
        </form>
      </details>}
  </>;
}

const requirementViews = [
  ["files", "Evidence files"], ["sources", "Linked records"], ["assessments", "Internal assessments"],
] as const;

function EvidenceRecord({ requirementId, revision, canManage, locked, save }: {
  requirementId: string; revision: number; canManage: boolean; locked: boolean; save: Save;
}) {
  const record = useRecords<RequirementEvidenceRecord>(evidenceEndpoint + "?requirementId=" + encodeURIComponent(requirementId), revision);
  const [view, setView] = useState<typeof requirementViews[number][0]>("files");
  const [sourcesOpened, setSourcesOpened] = useState(false);
  const [pending, setPending] = useState(false);
  const [attachmentRevision, setAttachmentRevision] = useState(0);
  const fields = { accreditationRequirementId: requirementId };
  const options = { endpoint: evidenceEndpoint, fields };
  const currentEvidence = record.data?.evidence.some(item => item.state === "CURRENT");
  const [latestAssessment, ...earlierAssessments] = record.data?.assessments ?? [];
  return <>
    <nav className="audit-detail-sections" aria-label="Selected requirement sections">
      {requirementViews.map(([value, label]) => <button type="button" key={value}
        aria-current={view === value ? "page" : undefined} aria-controls={`requirement-${requirementId}-${value}`}
        onClick={() => {
          setView(value);
          if (value === "sources") setSourcesOpened(true);
        }}>{label}</button>)}
    </nav>
    <div id={`requirement-${requirementId}-sources`} hidden={view !== "sources"}>
      {sourcesOpened && <RequirementSourceRecords requirementId={requirementId} locked={locked} />}
    </div>
    <LoadState loading={record.loading} error={record.error} />
    <div id={`requirement-${requirementId}-files`} hidden={view !== "files"}>
      {record.data && <>
        {canManage && <details className="workspace-disclosure">
          <summary>Map supporting evidence</summary>
          <form onSubmit={async event => {
            if (pending) { event.preventDefault(); return; }
            if (await save(event, "add-evidence", "Evidence mapped.", options)) setAttachmentRevision(value => value + 1);
          }}>
            <fieldset disabled={locked || record.loading}><legend>Evidence mapping</legend>
              <label>Evidence type<select name="evidenceType" required>
                <option value="">Select an evidence type</option>
                {evidenceTypes.map(type => <option key={type} value={type}>{evidenceLabels[type]}</option>)}
              </select></label>
              <Field name="description" maxLength={10000} multiline>Description</Field>
              <label>Effective date and time (local)<input type="datetime-local" name="effectiveAt" /></label>
              <label>Expiration date and time (local)<input type="datetime-local" name="expiresAt" /></label>
              <GovernedEvidenceFilePicker key={attachmentRevision} domain="accreditation" name="evidenceFileId" required
                disabled={locked || record.loading} onAttachmentPendingChange={setPending} />
              <button disabled={pending}>Map evidence</button>
            </fieldset>
          </form>
        </details>}
        <MappedEvidence requirementId={requirementId} evidence={record.data.evidence} />
      </>}
    </div>
    <div id={`requirement-${requirementId}-assessments`} hidden={view !== "assessments"}>
      {record.data && <>
        {canManage && <details className="workspace-disclosure">
          <summary>Record an internal assessment</summary>
          <form onSubmit={event => save(event, "assess-requirement", "Internal assessment recorded.", options)}>
            <fieldset disabled={locked || record.loading}><legend>Internal assessment</legend>
              <label>Outcome<select name="outcome" required>
                <option value="">Select an outcome</option>
                {assessmentOutcomes.map(outcome => <option key={outcome} value={outcome}
                  disabled={outcome === "COMPLIANT" && !currentEvidence}>{outcomes[outcome]}</option>)}
              </select></label>
              <Field name="rationale" maxLength={10000} multiline>Rationale</Field>
              <button>Record assessment</button>
            </fieldset>
          </form>
        </details>}
        <h6>Latest internal assessment</h6>
        {latestAssessment ? <>
          <p><strong>{outcomes[latestAssessment.outcome]}</strong> · <time dateTime={latestAssessment.assessedAt}>
            {time(latestAssessment.assessedAt)}</time></p>
          <p className="accreditation-record-text">{latestAssessment.rationale}</p>
        </> : <p>No internal assessment has been recorded.</p>}
        {earlierAssessments.length > 0 && <details className="workspace-disclosure">
          <summary>Earlier assessments ({earlierAssessments.length})</summary>
          <div className="workspace-disclosure-content">
            <ul>{earlierAssessments.map(item => <li key={item.id}>
              <strong>{outcomes[item.outcome]}</strong> · <time dateTime={item.assessedAt}>{time(item.assessedAt)}</time>
              <p className="accreditation-record-text">{item.rationale}</p>
            </li>)}</ul>
          </div>
        </details>}
      </>}
    </div>
  </>;
}

function MappedEvidence({ requirementId, evidence }: {
  requirementId: string; evidence: RequirementEvidenceRecord["evidence"];
}) {
  const [state, setState] = useState<EvidenceState | "all">("all");
  const ordered = [...evidence].sort((left, right) => Number(right.state === "CURRENT") - Number(left.state === "CURRENT"));
  const count = state === "all" ? evidence.length : evidence.filter(item => item.state === state).length;
  return <>
    <h6>Mapped evidence</h6>
    {evidence.length > 0 ? <>
      <label>Evidence status
        <select value={state} onChange={event => setState(event.target.value as EvidenceState | "all")}>
          <option value="all">All mapped evidence</option>
          {(Object.keys(evidenceStates) as EvidenceState[]).map(value =>
            <option key={value} value={value}>{evidenceStates[value]}</option>)}
        </select>
      </label>
      <p role="status">{count ? `Showing ${count} of ${evidence.length} mapped records` : "No evidence matches this status."}</p>
      {ordered.map(item => <details key={item.id} className="workspace-disclosure" hidden={state !== "all" && item.state !== state}>
        <summary className="accreditation-record-text">{evidenceLabels[item.evidenceType]} · {evidenceStates[item.state]}
          {item.file?.name && <> · {item.file.name}</>}
        </summary>
        <div className="workspace-disclosure-content">
          <p className="accreditation-record-text">{item.description}</p>
          {item.effectiveAt && <p>Effective <time dateTime={item.effectiveAt}>{time(item.effectiveAt)}</time></p>}
          {item.expiresAt && <p>Expires <time dateTime={item.expiresAt}>{time(item.expiresAt)}</time></p>}
          {item.file?.available && <a href={evidenceEndpoint + "/" + requirementId + "/files/" + item.id}>Download {item.file.name}</a>}
        </div>
      </details>)}
    </> : <p>No evidence has been mapped.</p>}
  </>;
}

function AuditDetails({ auditId, revision, locked, canManage, openRequirement, save,onFollowUpChanged,initialFindingId,assignmentOwners }: {
  assignmentOwners:AuditAssignmentOwner[]; auditId: string; initialFindingId?:string; revision: number; locked: boolean; canManage: boolean; save: Save; onFollowUpChanged:()=>void;
  openRequirement?: (programId: string, jump: FindingJump) => void;
}) {
  const [view, setView] = useState<"overview" | "findings">(initialFindingId?"findings":"overview");
  const [targetFindingId,setTargetFindingId]=useState(initialFindingId??"");
  const [findingQuery, setFindingQuery] = useState("");
  const [severityFilter, setSeverityFilter] = useState<typeof findingSeverities[number] | "all">("all");
  const findingHeading = useRef<HTMLHeadingElement>(null);
  const focusFindings = useRef(Boolean(initialFindingId));
  const record = useRecords<AuditRecord>(auditEndpoint + "?auditId=" + encodeURIComponent(auditId), revision);
  useEffect(() => {
    if (view !== "findings" || !focusFindings.current || !record.data) return;
    focusFindings.current = false;
    const target=targetFindingId?document.getElementById("audit-finding-"+targetFindingId):null;
    (target??findingHeading.current)?.focus();
  }, [view,record.data,targetFindingId]);

  const audit = record.data;
  if (!audit) return <LoadState loading={record.loading} error={record.error} />;
  const activeFindings = audit.findings.filter(finding => finding.status !== "CLOSED")
    .sort((left, right) => findingSeverities.indexOf(right.severity) - findingSeverities.indexOf(left.severity));
  const closedFindings = audit.findings.filter(finding => finding.status === "CLOSED");
  const hasOpen = activeFindings.length > 0;
  const findingTerms = findingQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const findings = activeFindings.map(finding => {
    const text = `${finding.findingNumber} ${finding.description} ${finding.requirementCode ?? ""}`.toLowerCase();
    return { finding, visible: (!targetFindingId||finding.id===targetFindingId) && (severityFilter === "all" || severityFilter === finding.severity) &&
      findingTerms.every(term => text.includes(term)) };
  });
  const visibleCount = findings.filter(item => item.visible).length;
  const disabled = locked || record.loading;
  const transitions = canManage ? allowedAuditTransitions(audit.status).filter(next => next !== "COMPLETED" || !hasOpen) : [];
  const programId = audit.programId;
  const viewRequirement = programId && openRequirement ? (jump: FindingJump) => openRequirement(programId, jump) : undefined;
  return <section>
    <h4>{audit.auditNumber} · {audit.title}</h4>
    <p>{statuses[audit.status]}{audit.programName && <> · {audit.programName}</>}</p>
    {audit.scheduledStartAt && <p>Scheduled {time(audit.scheduledStartAt)}</p>}
    <LoadState loading={record.loading} error={record.error} />
    <nav className="audit-detail-sections" aria-label="Selected audit sections">
      <button type="button" aria-current={view === "overview" ? "page" : undefined}
        aria-controls={`audit-overview-${auditId}`} onClick={() => setView("overview")}>Overview</button>
      <button type="button" aria-current={view === "findings" ? "page" : undefined}
        aria-controls={`audit-findings-${auditId}`} onClick={() => setView("findings")}>Findings</button>
    </nav>
    <div id={`audit-overview-${auditId}`} hidden={view !== "overview"}>
      <p>{audit.scope}</p>
      <AssignmentControl history={audit.assignmentHistory??[]} auditId={auditId} owners={assignmentOwners}
        editable={canManage&&["PLANNED","IN_PROGRESS"].includes(audit.status)} locked={disabled} save={save}/>
      {canManage && audit.status === "IN_PROGRESS" && hasOpen && <p>Close all findings before completing the audit.</p>}
      {hasOpen && <button type="button" onClick={() => {
        focusFindings.current = true;
        setView("findings");
      }}>Review open findings ({activeFindings.length})</button>}
      {transitions.length > 0 && <AuditStatusAction key={audit.status} locked={disabled} transitions={transitions}
        onSubmit={(event, toStatus) => save(event, "transition-audit", "Audit status updated.", { fields: { auditId, toStatus } })} />}
      <History label="Audit status history" entries={audit.history} />
    </div>
    <div id={`audit-findings-${auditId}`} hidden={view !== "findings"}>
      <h5 ref={findingHeading} tabIndex={-1}>Findings</h5>
      {canManage && audit.status === "IN_PROGRESS" && <details className="workspace-disclosure"><summary>Record an audit finding</summary>
        <form onSubmit={event => save(event, "add-finding", "Finding recorded.", { fields: { auditId } })}>
          <fieldset disabled={disabled}><legend>Finding details</legend>
            <Field name="findingNumber" maxLength={120}>Finding number</Field>
            <label>Severity<select name="severity" required>
              <option value="">Select a severity</option>
              {findingSeverities.map(severity => <option key={severity} value={severity}>{severities[severity]}</option>)}
            </select></label>
            {!!audit.requirements.length && <label>Linked requirement<select name="requirementId">
              <option value="">No linked requirement</option>
              {audit.requirements.map(requirement => <option key={requirement.id} value={requirement.id}>
                {requirement.requirementCode} · {requirement.title}
              </option>)}
            </select></label>}
            <Field name="description" maxLength={10000} multiline>Finding description</Field>
            <InitialAssignmentFields owners={assignmentOwners}/><button>Record finding</button>
          </fieldset>
        </form>
      </details>}
      {targetFindingId&&<p role="status">{audit.findings.some(f=>f.id===targetFindingId)?"Showing the selected audit finding.":"The selected audit finding is unavailable."} <button type="button" onClick={()=>setTargetFindingId("")}>Show all findings</button></p>}
      {hasOpen ? <>
        <div className="audit-record-filters">
          <label>Find open findings
            <input type="search" value={findingQuery} placeholder="Number, description, or requirement"
              onChange={event => setFindingQuery(event.target.value)} />
          </label>
          <label>Severity
            <select value={severityFilter} onChange={event => setSeverityFilter(event.target.value as typeof severityFilter)}>
              <option value="all">All severities</option>
              {findingSeverities.map(severity => <option key={severity} value={severity}>{severities[severity]}</option>)}
            </select>
          </label>
        </div>
        <p role="status">{visibleCount ? `Showing ${visibleCount} of ${activeFindings.length} open findings`
          : "No open findings match these filters."}</p>
        <ul>{findings.map(({ finding, visible }) => (
          <AuditFinding key={finding.id} finding={finding} auditId={auditId} assignmentOwners={assignmentOwners} assignmentEditable={audit.status==="IN_PROGRESS"&&canManage} hidden={!visible} canManage={canManage}
            locked={disabled} viewRequirement={viewRequirement} save={save} canLinkFollowUp={Boolean(audit.canLinkQualityFollowUp)&&audit.status==="IN_PROGRESS"} onFollowUpChanged={onFollowUpChanged} />
        ))}</ul>
      </> : <p>{closedFindings.length > 0 ? "No open findings." : "No findings have been recorded."}</p>}
      {targetFindingId&&closedFindings.some(f=>f.id===targetFindingId)&&<ul>{closedFindings.filter(f=>f.id===targetFindingId).map(finding=><AuditFinding key={finding.id} finding={finding} auditId={auditId} assignmentOwners={assignmentOwners} assignmentEditable={false} canManage={canManage} locked={disabled} viewRequirement={viewRequirement} save={save} canLinkFollowUp={false} onFollowUpChanged={onFollowUpChanged}/>)}</ul>}
      {!targetFindingId&&closedFindings.length > 0 && <details className="workspace-disclosure">
        <summary>Closed findings ({closedFindings.length})</summary>
        <div className="workspace-disclosure-content"><ul>{closedFindings.map(finding => (
          <AuditFinding key={finding.id} finding={finding} auditId={auditId} assignmentOwners={assignmentOwners} assignmentEditable={false} canManage={canManage} locked={disabled}
            viewRequirement={viewRequirement} save={save} canLinkFollowUp={false} onFollowUpChanged={onFollowUpChanged} />
        ))}</ul></div>
      </details>}
    </div>
  </section>;
}

function InitialAssignmentFields({owners}:{owners:AuditAssignmentOwner[]}){
  if(!owners.length)return null;
  return <>
    <label>Owner (optional, requires audit access)<select name="initialOwner"><option value="">Unassigned</option>
      {owners.map(u=><option key={u.id} value={u.id}>{u.firstName} {u.lastName}</option>)}</select></label>
    <label>Due date (UTC calendar)<input name="initialDueOn" type="date"/></label>
  </>;
}

function AssignmentControl({history,auditId,findingId,owners,editable,locked,save}:{
  history:AuditAssignmentEntry[];auditId:string;findingId?:string;owners:AuditAssignmentOwner[];editable:boolean;locked:boolean;save:Save;
}){
  const current=history[0];
  return <div>
    <p>{current?<><strong>Owner:</strong> {current.ownerName}{!current.ownerActive&&" (inactive)"} · <strong>Due:</strong> {current.dueOn}</>: "Unassigned · no due date"}</p>
    {editable&&owners.length>0&&<details className="workspace-disclosure">
      <summary>{current?"Revise assignment":"Assign owner and due date"}</summary>
      <form key={current?.version??0} onSubmit={event=>save(event,"revise-assignment","Assignment saved.",{
        fields:{auditId,...(findingId?{findingId}:{}),expectedVersion:current?.version??0},
      })}>
        <fieldset disabled={locked}><legend>Assignment</legend>
          <label>Owner (requires audit access)<select required name="ownerUserId" defaultValue={current?.ownerActive?current.ownerUserId:""}>
            <option value="">Select an active owner</option>{owners.map(u=><option key={u.id} value={u.id}>{u.firstName} {u.lastName}</option>)}
          </select></label>
          <label>Due date (UTC calendar)<input required name="dueOn" type="date" defaultValue={current?.dueOn}/></label>
          <Field name="reason" maxLength={1000} multiline>Reason</Field>
          <button>Save assignment</button>
        </fieldset>
      </form>
    </details>}
    {history.length>0&&<details className="workspace-disclosure"><summary>Assignment history ({history.length})</summary>
      <ol>{history.map(entry=><li key={entry.version}>Revision {entry.version} · {entry.ownerName} · due {entry.dueOn} —
        Recorded by {entry.actorName} on {time(entry.recordedAt)} · {entry.reason}</li>)}</ol>
    </details>}
  </div>;
}

const findingTransitionLabels = { OPEN: "Return to open", UNDER_REVIEW: "Begin finding review", CLOSED: "Close finding" };

function AuditFinding({ finding, auditId, assignmentOwners, assignmentEditable, hidden, canManage, locked, viewRequirement, save,canLinkFollowUp,onFollowUpChanged }: {
  auditId:string; assignmentOwners:AuditAssignmentOwner[]; assignmentEditable:boolean; finding: AuditRecord["findings"][number]; hidden?: boolean; canManage: boolean; locked: boolean; save: Save; canLinkFollowUp:boolean;onFollowUpChanged:()=>void;
  viewRequirement?: (jump: FindingJump) => void;
}) {
  const transitions = allowedFindingTransitions(finding.status).filter(status=>status!=="CLOSED"||linkedFollowUpAllowsCompletion(finding.qualityFollowUp));
  const requirementId = finding.requirementId;
  return <li id={`audit-finding-${finding.id}`} tabIndex={-1} hidden={hidden}>
    <strong>{finding.findingNumber} · {severities[finding.severity]} · {statuses[finding.status]}</strong>
    {finding.requirementCode && <p>{requirementId && viewRequirement
      ? <button type="button" disabled={locked}
        onClick={() => viewRequirement({ requirementId, findingId: finding.id })}>Open requirement {finding.requirementCode}</button>
      : <>Requirement {finding.requirementCode}</>}</p>}
    <p>{finding.description}</p>
    <AssignmentControl history={finding.assignmentHistory??[]} auditId={auditId} findingId={finding.id} owners={assignmentOwners}
      editable={assignmentEditable&&finding.status!=="CLOSED"} locked={locked} save={save}/>
    <QualitySourceFollowUpControl source="AUDIT_FINDING" sourceId={finding.id} followUp={finding.qualityFollowUp} canLink={canLinkFollowUp&&finding.status!=="CLOSED"} locked={locked} onChanged={onFollowUpChanged}/>
    {canManage && transitions.length > 0 && <details className="workspace-disclosure">
      <summary>Update finding status</summary>
      <div className="workspace-disclosure-content">
        <form onSubmit={event => save(event, "transition-finding", "Finding status updated.", {
          fields: { auditFindingId: finding.id },
        })}>
          <fieldset disabled={locked}>
            <label>Status change<select required name="toStatus" defaultValue="">
              <option value="" disabled>Choose a status change</option>
              {transitions.map(transition => <option key={transition} value={transition}>{findingTransitionLabels[transition]}</option>)}
            </select></label>
            <Field name="reason" maxLength={2000} multiline>Reason</Field>
            <button>Save finding status</button>
          </fieldset>
        </form>
      </div>
    </details>}
    <History label="Finding status history" entries={finding.history} />
  </li>;
}

function AuditStatusAction({ transitions, locked, onSubmit }: {
  transitions: readonly Exclude<AuditStatus, "PLANNED">[]; locked: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>, toStatus: Exclude<AuditStatus, "PLANNED">) => Promise<boolean>;
}) {
  const [choice, setChoice] = useState("");
  const transition = transitions.find(status => status === choice);
  return <details className="workspace-disclosure">
    <summary>Update audit status</summary>
    <div className="workspace-disclosure-content">
      <form onSubmit={event => {
        event.preventDefault();
        if (transition && !locked) void onSubmit(event, transition);
      }}>
        <fieldset disabled={locked}>
          <label>Status change
            <select value={transition ?? ""} onChange={event => setChoice(event.target.value)} required>
              <option value="">Select a status change</option>
              {transitions.map(status => <option key={status} value={status}>{auditTransitions[status]}</option>)}
            </select>
          </label>
          {transition && <>
            <Field key={transition} name="reason" maxLength={2000} multiline>Reason</Field>
            <button>{auditTransitions[transition]}</button>
          </>}
        </fieldset>
      </form>
    </div>
  </details>;
}

function History({ label, entries }: {
  label: string; entries: { id: string; status: keyof typeof statuses; reason: string; recordedAt: string }[];
}) {
  if (!entries.length) return null;
  return <details className="workspace-disclosure"><summary>{label}</summary><ul>{entries.map(entry => <li key={entry.id}>
    <time dateTime={entry.recordedAt}>{time(entry.recordedAt)}</time> · {statuses[entry.status]} · {entry.reason}
  </li>)}</ul></details>;
}
