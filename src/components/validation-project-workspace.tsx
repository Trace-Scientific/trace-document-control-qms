"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { QualitySourceFollowUpControl } from "./quality-source-follow-up";
import { GovernedEvidenceFilePicker } from "@/components/governed-evidence-file-picker";
import type { LaboratoryCatalog } from "@/lib/laboratory/catalog";
import {
  validationTransitionError,
  type ValidationProjectDetail,
  type ValidationProjectSummary,
  type ValidationStatus,
} from "@/lib/laboratory/validation-workspace";

const endpoint = "/api/laboratory/validation";
const statusLabels: Record<ValidationStatus, string> = {
  DRAFT: "Draft", IN_PROGRESS: "In progress", COMPLETED: "Completed", CANCELLED: "Cancelled",
};

type WorkspaceData = { projects: ValidationProjectSummary[]; catalog: LaboratoryCatalog | null };
type Save = (event: FormEvent<HTMLFormElement>, operation: string, confirmation: string, fields?: Record<string, string>) => Promise<void>;

async function validationRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...options, cache: "no-store" });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error ?? "Validation request failed.");
  return payload.data;
}

function Field({ name, children, maxLength, multiline = false }: {
  name: string; children: ReactNode; maxLength: number; multiline?: boolean;
}) {
  return <label>{children}
    {multiline ? <textarea name={name} maxLength={maxLength} rows={3} required /> :
      <input name={name} maxLength={maxLength} required />}
  </label>;
}

export function ValidationProjectWorkspace({ initialProjectId }: { initialProjectId?: string } = {}) {
  const [workspace, setWorkspace] = useState<WorkspaceData | null>(null);
  const [projectId, setProjectId] = useState(initialProjectId ?? "");
  const [revision, setRevision] = useState(0);
  const [loadedRevision, setLoadedRevision] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const loading = revision !== loadedRevision;
  const locked = busy || loading;

  useEffect(() => {
    const controller = new AbortController();
    validationRequest<WorkspaceData>(endpoint, { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        setWorkspace(data);
        setLoadedRevision(revision);
      })
      .catch(problem => {
        if (controller.signal.aborted) return;
        setWorkspace(null);
        setError(problem.message);
        setLoadedRevision(revision);
      });
    return () => controller.abort();
  }, [revision]);

  const save: Save = async (event, operation, confirmation, fields = {}) => {
    event.preventDefault();
    if (submitting.current || loading) return;
    const form = event.currentTarget;
    const formValues = Object.fromEntries(new FormData(form));
    const { evidenceFileId, ...values } = formValues;
    submitting.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await validationRequest<{ id?: string }>(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operation, ...values, ...fields, evidenceFileId: evidenceFileId || undefined }),
      });
      if (operation === "create-project" && result.id) setProjectId(result.id);
      setNotice(confirmation);
      setRevision(value => value + 1);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The change could not be saved.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  const selected = workspace?.projects.find(project => project.id === projectId);
  return <div className="client-billing-center">
    <h2>Validation projects</h2>
    <button type="button" disabled={locked} onClick={() => {
      setError(""); setNotice(""); setRevision(value => value + 1);
    }}>Refresh validation projects</button>
    {loading && <p role="status">Loading validation projects…</p>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {workspace && <>
      <section>
        <h3>Projects</h3>
        {workspace.projects.length === 0 ? <p>No validation projects have been recorded.</p> :
          <label>Validation project
            <select value={selected?.id ?? ""} disabled={locked} onChange={event => {
              setProjectId(event.target.value); setError(""); setNotice("");
            }}>
              <option value="">Select a project</option>
              {workspace.projects.map(project => <option key={project.id} value={project.id}>
                {project.projectNumber} · {project.title} · {statusLabels[project.status]}
              </option>)}
            </select>
          </label>}
      </section>
      {selected && <ProjectRecord key={selected.id + ":" + loadedRevision} id={selected.id}
        canManage={Boolean(workspace.catalog)} locked={locked} save={save} onFollowUpChanged={()=>setRevision(value=>value+1)} />}
      {workspace.catalog && <details className="workspace-disclosure">
        <summary>Create a validation project</summary>
        <div className="workspace-disclosure-content">
          <CreateProject key={loadedRevision} catalog={workspace.catalog} locked={locked} save={save} />
        </div>
      </details>}
    </>}
  </div>;
}

function CreateProject({ catalog, locked, save }: { catalog: LaboratoryCatalog; locked: boolean; save: Save }) {
  const [methodId, setMethodId] = useState("");
  const methods = catalog.methods.filter(method => method.status !== "RETIRED" &&
    catalog.versions.some(version => version.laboratoryMethodId === method.id));
  const versions = catalog.versions.filter(version => version.laboratoryMethodId === methodId);
  if (methods.length === 0) {
    return <p>Add a method and a method version under Proficiency testing → Test and method setup to create a validation project.</p>;
  }
  return <form onSubmit={event => save(event, "create-project", "Validation project created.")}>
    <fieldset disabled={locked}>
      <legend>Project details</legend>
      <Field name="projectNumber" maxLength={120}>Project number</Field>
      <Field name="title" maxLength={240}>Title</Field>
      <label>Laboratory method
        <select name="laboratoryMethodId" required value={methodId} onChange={event => setMethodId(event.target.value)}>
          <option value="">Select a method</option>
          {methods.map(method => <option key={method.id} value={method.id}>{method.methodCode} · {method.name}</option>)}
        </select>
      </label>
      <label>Method version
        <select key={methodId} name="laboratoryMethodVersionId" required disabled={!methodId}>
          <option value="">Select a version</option>
          {versions.map(version => <option key={version.id} value={version.id}>{version.versionLabel}</option>)}
        </select>
      </label>
      <Field name="objective" maxLength={10000} multiline>Objective</Field>
      <button disabled={!methodId}>Create project</button>
    </fieldset>
  </form>;
}

function ProjectRecord({ id, canManage, locked, save,onFollowUpChanged }: { id: string; canManage: boolean; locked: boolean; save: Save;onFollowUpChanged:()=>void }) {
  const [project, setProject] = useState<ValidationProjectDetail | null>(null);
  const [error, setError] = useState("");
  const [resultCriterionId, setResultCriterionId] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    validationRequest<ValidationProjectDetail>(endpoint + "?projectId=" + encodeURIComponent(id), { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setProject(data); })
      .catch(problem => { if (!controller.signal.aborted) setError(problem.message); });
    return () => controller.abort();
  }, [id]);

  if (error) return <p role="alert">{error}</p>;
  if (!project) return <p role="status">Loading project record…</p>;
  const fields = { validationProjectId: project.id };
  const results = project.criteria.map(criterion => criterion.result?.outcome ?? null);
  const startError = validationTransitionError(project.status, "IN_PROGRESS", results);
  const completeError = validationTransitionError(project.status, "COMPLETED", results);
  return <section>
    <h3>{project.projectNumber} · {project.title}</h3>
    <dl>
      <div><dt>Project status</dt><dd>{statusLabels[project.status]}</dd></div>
      <div><dt>Method and version</dt><dd>{project.methodCode} · {project.methodName} · {project.versionLabel}</dd></div>
      <div><dt>Method status</dt><dd>{({ DRAFT: "Draft", ACTIVE: "Active", RETIRED: "Retired" })[project.methodStatus]}</dd></div>
      <div><dt>Passing criteria</dt><dd>{results.filter(result => result === "PASS").length} of {results.length}</dd></div>
    </dl>
    <h4>Objective</h4>
    <p>{project.objective}</p>
    <h4>Acceptance criteria and results</h4>
    {project.criteria.length === 0 && <p>No acceptance criteria have been recorded.</p>}
    {project.criteria.length > 0 && <ul>
      {project.criteria.map(criterion => <li key={criterion.id}>
        <h5>{criterion.criterionCode} · {criterion.description}</h5>
        <p>Acceptance rule · {criterion.acceptanceRule}</p>
        {criterion.result ? <>
          <p><strong>{criterion.result.outcome === "PASS" ? "Pass" : "Fail"}</strong> · {criterion.result.observedResult}</p>
          <time dateTime={criterion.result.recordedAt}>{new Date(criterion.result.recordedAt).toLocaleString()}</time>
          {criterion.result.evidence && <p>{criterion.result.evidence.available
            ? <a href={endpoint + "/" + project.id + "/evidence/" + criterion.result.id}>
              Download {criterion.result.evidence.name}
            </a> : <>Evidence unavailable · {criterion.result.evidence.name}</>}
          </p>}
          {criterion.result.outcome==="FAIL"&&<>
            <p>Failed results remain part of the validation record, even after corrective action is verified.</p>
            <QualitySourceFollowUpControl source="VALIDATION_RESULT" sourceId={criterion.result.id} followUp={criterion.result.qualityFollowUp}
              canLink={Boolean(project.canLinkQualityFollowUp)&&(project.status==="IN_PROGRESS"||project.status==="CANCELLED")}
              locked={locked} onChanged={onFollowUpChanged}/>
          </>}
        </> : <>
          <p>Result pending</p>
          {canManage && project.status === "IN_PROGRESS" && <>
            <button type="button" disabled={locked}
              aria-label={`Record result for ${criterion.criterionCode}`}
              aria-expanded={resultCriterionId === criterion.id}
              aria-controls={resultCriterionId === criterion.id ? `validation-result-${criterion.id}` : undefined}
              onClick={() => setResultCriterionId(current => current === criterion.id ? "" : criterion.id)}>
              {resultCriterionId === criterion.id ? "Hide result form" : "Record result"}
            </button>
            {resultCriterionId === criterion.id && <RecordResult validationProjectId={project.id}
              validationCriterionId={criterion.id} locked={locked} save={save} />}
          </>}
        </>}
      </li>)}
    </ul>}
    {canManage && project.status === "DRAFT" && <>
      <form onSubmit={event => save(event, "add-criterion", "Acceptance criterion added.", fields)}>
        <fieldset disabled={locked}><legend>Add an acceptance criterion</legend>
          <Field name="criterionCode" maxLength={120}>Criterion code</Field>
          <Field name="description" maxLength={10000} multiline>Description</Field>
          <Field name="acceptanceRule" maxLength={10000} multiline>Acceptance rule</Field>
          <button>Add criterion</button>
        </fieldset>
      </form>
      {startError && <p>{startError}</p>}
      {!startError && <ReasonAction label="Start project" locked={locked} onSubmit={event =>
        save(event, "transition-project", "Validation project started.", { ...fields, toStatus: "IN_PROGRESS" })} />}
    </>}
    {canManage && project.status === "IN_PROGRESS" && <>
      {completeError && <p>{completeError}</p>}
      {!completeError && <ReasonAction label="Complete project" locked={locked} onSubmit={event =>
        save(event, "transition-project", "Validation project completed.", { ...fields, toStatus: "COMPLETED" })} />}
    </>}
    {canManage && (project.status === "DRAFT" || project.status === "IN_PROGRESS") &&
      <ReasonAction label="Cancel project" locked={locked} onSubmit={event =>
        save(event, "transition-project", "Validation project cancelled.", { ...fields, toStatus: "CANCELLED" })} />}
    {canManage && project.status === "COMPLETED" && project.methodStatus === "DRAFT" &&
      <ReasonAction label="Activate validated method" locked={locked} onSubmit={event =>
        save(event, "activate-method", "Validated method activated.", { ...fields, laboratoryMethodId: project.methodId })} />}
    {project.history.length > 0 && <details>
      <summary>Project status history</summary>
      <ul>{project.history.map(action => <li key={action.id}>
        <time dateTime={action.recordedAt}>{new Date(action.recordedAt).toLocaleString()}</time>
        {" · "}{statusLabels[action.toStatus]} · {action.reason}
      </li>)}</ul>
    </details>}
  </section>;
}

function ReasonAction({ label, onSubmit, locked }: {
  label: string; onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>; locked: boolean;
}) {
  return <details>
    <summary>{label}</summary>
    <form onSubmit={onSubmit}>
      <fieldset disabled={locked}><legend>{label}</legend>
        <Field name="reason" maxLength={2000} multiline>Reason</Field>
        <button>{label}</button>
      </fieldset>
    </form>
  </details>;
}

function RecordResult({ validationProjectId, validationCriterionId, locked, save }: {
  validationProjectId: string; validationCriterionId: string; locked: boolean; save: Save;
}) {
  const [attachmentPending, setAttachmentPending] = useState(false);
  return <form id={`validation-result-${validationCriterionId}`} onSubmit={event => {
    if (attachmentPending) {
      event.preventDefault();
      return;
    }
    void save(event, "record-result", "Criterion result recorded.", { validationProjectId, validationCriterionId });
  }}>
    <fieldset disabled={locked}><legend>Record criterion result</legend>
      <label>Outcome
        <select name="outcome" required defaultValue="">
          <option value="">Select an outcome</option>
          <option value="PASS">Pass</option>
          <option value="FAIL">Fail</option>
        </select>
      </label>
      <Field name="observedResult" maxLength={10000} multiline>Observed result</Field>
      <GovernedEvidenceFilePicker domain="validation" name="evidenceFileId" disabled={locked}
        onAttachmentPendingChange={setAttachmentPending} />
      <button disabled={attachmentPending}>Save result</button>
    </fieldset>
  </form>;
}
