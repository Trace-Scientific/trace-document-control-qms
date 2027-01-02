"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { GovernedEvidenceFilePicker } from "@/components/governed-evidence-file-picker";
import { QualitySourceFollowUpControl } from "./quality-source-follow-up";
import { QaMeasurementFollowUp } from "@/components/qa-measurement-follow-up";
import { ptEventTransitions } from "@/lib/laboratory/proficiency-testing-workspace";
import type { PtAssignmentOwner } from "@/lib/laboratory/pt-work-assignment";
import type { LaboratoryCatalog } from "@/lib/laboratory/catalog";
import type { PtEvent, PtEventRecord, PtEvidence, PtProgram } from "@/lib/laboratory/proficiency-testing-workspace";

const ptEndpoint = "/api/laboratory/proficiency-testing";
const catalogEndpoint = "/api/laboratory/tests-methods";
const statuses: Record<PtEvent["status"], string> = {
  SCHEDULED: "Scheduled", OPEN: "Open", SUBMITTED: "Submitted", SCORED: "Scored",
  CLOSED: "Closed", CANCELLED: "Cancelled",
};
const transitionLabels = { OPEN: "Open event", CANCELLED: "Cancel event", CLOSED: "Close event" };
const displayTime = (value: string) => new Date(value).toLocaleString();

type WorkspaceData = { programs: PtProgram[]; catalog: LaboratoryCatalog; canEscalate: boolean; canAssign: boolean; assignmentOwners: PtAssignmentOwner[] };
type Save = (
  event: FormEvent<HTMLFormElement>,
  action: string,
  message: string,
  fields?: Record<string, string|number>,
  endpoint?: string,
) => Promise<void>;

async function requestData<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...options });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error ?? "Request failed.");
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

export function ProficiencyTestingWorkspace({ canManage, initialEventId }: { canManage: boolean; initialEventId?: string }) {
  const [data, setData] = useState<WorkspaceData | null>(null);
  const [selection, setSelection] = useState({ programId: "", eventId: initialEventId ?? "" });
  const [revision, setRevision] = useState(0);
  const [loadedRevision, setLoadedRevision] = useState(-1);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const loading = loadedRevision !== revision;
  const locked = busy || loading;
  const program = data?.programs.find(item => selection.programId
    ? item.id === selection.programId : item.events.some(record => record.id === selection.eventId));
  const event = program?.events.find(item => item.id === selection.eventId);

  useEffect(() => {
    const controller = new AbortController();
    requestData<WorkspaceData>(ptEndpoint + "?view=workspace", { signal: controller.signal })
      .then(result => {
        if (controller.signal.aborted) return;
        setData(result);
        setLoadedRevision(revision);
      })
      .catch(problem => {
        if (controller.signal.aborted) return;
        setData(null);
        setError(problem.message);
        setLoadedRevision(revision);
      });
    return () => controller.abort();
  }, [revision]);

  const save: Save = async (submission, action, confirmation, fields = {}, endpoint = ptEndpoint) => {
    submission.preventDefault();
    if (saving.current || loading) return;
    const form = submission.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    saving.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const dueAt = typeof values.dueAt === "string" && values.dueAt
        ? new Date(values.dueAt).toISOString() : undefined;
      const result = await requestData<{ id?: string; eventNumber?: string; created?: boolean }>(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...values, ...fields, action, dueAt, ownerUserId:values.ownerUserId||undefined, evidenceFileId: values.evidenceFileId || undefined }),
      });
      form.reset();
      if (action === "create_program" && result.id) setSelection({ programId: result.id, eventId: "" });
      if (action === "create_event" && result.id) {
        setSelection({ programId: String(fields.proficiencyTestingProgramId), eventId: result.id });
      }
      setMessage(action === "escalate_event" && result.eventNumber
        ? `${result.created ? "Quality event created" : "Existing quality event"} · ${result.eventNumber}`
        : confirmation);
      setRevision(value => value + 1);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The change could not be saved.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  return <div className="client-billing-center">
    <h2>Proficiency testing</h2>
    <button type="button" disabled={locked} onClick={() => {
      setError(""); setMessage(""); setRevision(value => value + 1);
    }}>Refresh proficiency testing</button>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
    {loading && <p role="status">Loading proficiency testing…</p>}
    {data && <>
      {!loading&&selection.eventId&&!event&&<p role="alert">The linked PT event is unavailable. Choose a permitted program or event.</p>}
      <section>
        <h3>Provider programs</h3>
        {data.programs.length === 0 ? <p>No proficiency testing programs have been recorded.</p> :
          <label>Program
            <select value={program?.id ?? ""} onChange={change => {
              setSelection({ programId: change.target.value, eventId: "" });
              setError(""); setMessage("");
            }} disabled={locked}>
              <option value="">Select a program</option>
              {data.programs.map(item => <option key={item.id} value={item.id}>
                {item.programCode} · {item.providerName}
              </option>)}
            </select>
          </label>}
      </section>
      {program && <section key={program.id}>
        <h3>{program.programCode} · {program.providerName}</h3>
        <p>{program.status === "ACTIVE" ? "Active" : "Inactive"}</p>
        {program.events.length === 0 ? <p>No events have been scheduled for this program.</p> :
          <label>Event
            <select value={event?.id ?? ""} onChange={change => {
              setSelection({ programId: program.id, eventId: change.target.value });
              setError(""); setMessage("");
            }} disabled={locked}>
              <option value="">Select an event</option>
              {program.events.map(item => <option key={item.id} value={item.id}>
                {item.eventCode} · {statuses[item.status]}
              </option>)}
            </select>
          </label>}
        {event && <EventWorkspace key={event.id + ":" + loadedRevision} event={event} catalog={data.catalog}
          canManage={canManage} canEscalate={data.canEscalate} canAssign={data.canAssign} assignmentOwners={data.assignmentOwners} busy={locked} save={save} onFollowUpChanged={()=>setRevision(value=>value+1)} />}
        {canManage && program.status === "ACTIVE" && <details className="workspace-disclosure">
          <summary>Schedule an event</summary>
          <div className="workspace-disclosure-content">
            <fieldset disabled={locked}>
              <ScheduleEvent key={loadedRevision} program={program} catalog={data.catalog} save={save} assignmentOwners={data.assignmentOwners} canAssign={data.canAssign} />
            </fieldset>
          </div>
        </details>}
      </section>}
      {canManage && <details className="workspace-disclosure">
        <summary>Enroll a provider program</summary>
        <div className="workspace-disclosure-content">
          <fieldset disabled={locked}><EnrollProgram key={loadedRevision} catalog={data.catalog} save={save} /></fieldset>
        </div>
      </details>}
      {canManage && <CatalogSetup catalog={data.catalog} busy={locked} save={save} />}
    </>}
  </div>;
}

function EnrollProgram({ catalog, save }: { catalog: LaboratoryCatalog; save: Save }) {
  const [testId, setTestId] = useState("");
  const tests = catalog.tests.filter(test => test.status !== "RETIRED");
  const methods = catalog.methods.filter(method => method.laboratoryTestId === testId && method.status !== "RETIRED");
  if (!catalog.methods.some(method => method.status !== "RETIRED" && tests.some(test => test.id === method.laboratoryTestId))) {
    return <p>Add a test and method in Test and method setup to enroll a program.</p>;
  }
  return <form onSubmit={event => save(event, "create_program", "Program enrolled.")}>
    <Field name="programCode" maxLength={120}>Program code</Field>
    <Field name="providerName" maxLength={240}>Provider name</Field>
    <label>Laboratory test
      <select name="laboratoryTestId" required value={testId} onChange={event => setTestId(event.target.value)}>
        <option value="">Select a test</option>
        {tests.map(test => <option key={test.id} value={test.id}>{test.testCode} · {test.name}</option>)}
      </select>
    </label>
    <label>Method
      <select key={testId} name="laboratoryMethodId" required disabled={methods.length === 0}>
        <option value="">Select a method</option>
        {methods.map(method => <option key={method.id} value={method.id}>{method.methodCode} · {method.name}</option>)}
      </select>
    </label>
    <button disabled={methods.length === 0}>Enroll program</button>
  </form>;
}

function ScheduleEvent({ program, catalog, save,assignmentOwners,canAssign }: { program: PtProgram; catalog: LaboratoryCatalog; save: Save;assignmentOwners:PtAssignmentOwner[];canAssign:boolean }) {
  const versions = catalog.versions.filter(version => version.laboratoryMethodId === program.laboratoryMethodId);
  if (versions.length === 0) return <p>Add a version for this program’s method in Test and method setup.</p>;
  return <form onSubmit={event => save(event, "create_event", "Event scheduled.", {
    proficiencyTestingProgramId: program.id,
  })}>
    <Field name="eventCode" maxLength={120}>Event code</Field>
    <label>Method version
      <select name="laboratoryMethodVersionId" required defaultValue={versions.length === 1 ? versions[0].id : ""}>
        <option value="">Select a version</option>
        {versions.map(version => <option key={version.id} value={version.id}>{version.versionLabel}</option>)}
      </select>
    </label>
    <label>Submission deadline (local date and time)<input type="datetime-local" name="dueAt" /></label>
    {canAssign&&<PtOwnerSelect owners={assignmentOwners} optional/>}
    <button>Schedule event</button>
  </form>;
}

function EventWorkspace({ event, catalog, canManage, canEscalate, canAssign,assignmentOwners,busy, save,onFollowUpChanged }: {
  event: PtEvent; catalog: LaboratoryCatalog; canManage: boolean; canEscalate: boolean; canAssign:boolean;assignmentOwners:PtAssignmentOwner[];busy: boolean; save: Save; onFollowUpChanged:()=>void;
}) {
  const [record, setRecord] = useState<PtEventRecord | null>(null);
  const [error, setError] = useState("");
  const methodVersion = catalog.versions.find(version => version.id === event.laboratoryMethodVersionId);
  useEffect(() => {
    const controller = new AbortController();
    requestData<PtEventRecord>(ptEndpoint + "?eventId=" + encodeURIComponent(event.id), { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setRecord(result); })
      .catch(problem => { if (!controller.signal.aborted) setError(problem.message); });
    return () => controller.abort();
  }, [event.id]);

  const fields = { proficiencyTestingEventId: event.id };
  const status = record?.status ?? event.status;
  const transitions = record ? ptEventTransitions(status, record) : [];
  const nextTransition = transitions.find(transition => transition !== "CANCELLED");
  const needsFollowUp = status === "SCORED" && record?.score?.outcome === "UNSATISFACTORY" && !record.closureReady && !record.qualityEvent && record.followUps.length === 0;
  const canAddOptionalFollowUp = canManage && status === "SCORED" && (!needsFollowUp || canEscalate);
  const canCancel = canManage && transitions.some(transition => transition === "CANCELLED");
  const canLinkQualityEvent = canEscalate && record?.score?.outcome === "UNSATISFACTORY" &&
    !record.qualityEvent && (status === "SCORED" || status === "CLOSED");
  const followUpForm = <PtEvidenceForm busy={busy} legend={record?.qualityEvent?"PT-specific evidence or note":"Document corrective follow-up"} label="Save follow-up"
    onSubmit={form => save(form, "add_follow_up", "Corrective follow-up recorded.", fields)}>
    {needsFollowUp && <p>Document PT follow-up here only when it is not managed in a linked Quality Event.</p>}
    <Field name="description" maxLength={10000} multiline>{record?.qualityEvent?"PT-specific note (do not duplicate CAPA)":"Investigation and corrective follow-up"}</Field>
  </PtEvidenceForm>;

  return <section>
    <h4>{event.eventCode} · {statuses[status]}</h4>
    {event.dueAt && <p>Submission deadline <time dateTime={event.dueAt}>{displayTime(event.dueAt)}</time></p>}
    {methodVersion && <p>Method version {methodVersion.versionLabel}</p>}
    {error && <p role="alert">{error}</p>}
    {!record && !error && <p role="status">Loading event record…</p>}
    {record && <>
      <PtAssignmentPanel eventId={event.id} record={record} canAssign={canAssign} owners={assignmentOwners} busy={busy} save={save}/>
      {canManage && status === "OPEN" && <section aria-label="Next step">
        <PtEvidenceForm busy={busy} legend="Record the reported result" label="Save reported result"
          onSubmit={form => save(form, "submit_result", "Reported result saved.", fields)}>
          <Field name="reportedResult" maxLength={10000} multiline>Reported result</Field>
          <Field name="reason" maxLength={2000} multiline>Submission reason</Field>
        </PtEvidenceForm>
      </section>}
      {canManage && status === "SUBMITTED" && <section aria-label="Next step">
        <PtEvidenceForm busy={busy} legend="Record provider score" label="Save provider score"
          onSubmit={form => save(form, "score_event", "Provider score recorded.", fields)}>
            <label>Outcome<select name="outcome" required>
              <option value="">Select an outcome</option>
              <option value="SATISFACTORY">Satisfactory</option>
              <option value="UNSATISFACTORY">Unsatisfactory</option>
            </select></label>
            <Field name="scoreSummary" maxLength={10000} multiline>Score summary</Field>
            <Field name="reason" maxLength={2000} multiline>Scoring reason</Field>
        </PtEvidenceForm>
      </section>}
      {canManage && nextTransition && <EventTransition transition={nextTransition} eventId={event.id} busy={busy} save={save} />}
      {canManage && needsFollowUp && !canEscalate && followUpForm}
      {canLinkQualityEvent && <QualitySourceFollowUpControl source="PROFICIENCY_TESTING" sourceId={event.id} canLink={canLinkQualityEvent} locked={busy} onChanged={onFollowUpChanged}/>}
      {status==="SCORED"&&record.qualityEvent&&!record.closureReady&&<p>Complete and verify the linked Quality Event before closing this PT event. No separate corrective-action write-up is required.</p>}
      {record.submission && <div><h5>Reported result</h5><p>{record.submission.reportedResult}</p>
        <time dateTime={record.submission.submittedAt}>{displayTime(record.submission.submittedAt)}</time><PtEvidenceLink eventId={event.id} evidence={record.submission.evidence} /></div>}
      {record.score && <div><h5>Provider score</h5>
        <p>{record.score.outcome === "SATISFACTORY" ? "Satisfactory" : "Unsatisfactory"}</p>
        <p>{record.score.scoreSummary}</p>
        <time dateTime={record.score.scoredAt}>{displayTime(record.score.scoredAt)}</time><PtEvidenceLink eventId={event.id} evidence={record.score.evidence} /></div>}
      {record.followUps.length > 0 && <div><h5>Corrective follow-up</h5><ul>
        {record.followUps.map(item => <li key={item.id}>
          <time dateTime={item.recordedAt}>{displayTime(item.recordedAt)}</time> · {item.description}
          <PtEvidenceLink eventId={event.id} evidence={item.evidence} />
        </li>)}
      </ul></div>}
      {record.actions.length > 0 && <details className="workspace-disclosure"><summary>Event history</summary><ul>
        {record.actions.map(item => <li key={item.id}>
          <time dateTime={item.createdAt}>{displayTime(item.createdAt)}</time> · {statuses[item.toStatus]} · {item.reason}
        </li>)}
      </ul></details>}
      {record.qualityEvent && <div><h5>Linked quality event</h5><QaMeasurementFollowUp event={record.qualityEvent} /></div>}

      {(canCancel || canAddOptionalFollowUp) && <details className="workspace-disclosure">
        <summary>More event actions</summary>
        <div className="workspace-disclosure-content">
          {canAddOptionalFollowUp && <details className="workspace-disclosure">
            <summary>Add follow-up</summary>
            {followUpForm}
          </details>}
          {canCancel && <EventTransition transition="CANCELLED" eventId={event.id} busy={busy} save={save} />}

        </div>
      </details>}
    </>}
  </section>;
}

function PtOwnerSelect({owners,optional=false,excludeId,defaultId}:{owners:PtAssignmentOwner[];optional?:boolean;excludeId?:string;defaultId?:string}){
  return <label>Accountable owner<select name="ownerUserId" required={!optional} defaultValue={defaultId??""}>
    <option value="">{optional?"Unassigned — choose later":"Select an owner"}</option>
    {owners.filter(owner=>owner.id!==excludeId).map(owner=><option key={owner.id} value={owner.id}>{owner.firstName} {owner.lastName} ({owner.id.slice(0,8)})</option>)}
  </select></label>;
}

export function PtAssignmentPanel({eventId,record,canAssign,owners,busy,save}:{eventId:string;record:PtEventRecord;canAssign:boolean;owners:PtAssignmentOwner[];busy:boolean;save:Save}){
  const history=record.assignmentHistory??[],current=history[0];
  const active=record.status!=="CLOSED"&&record.status!=="CANCELLED";
  const canChangeDeadline=record.status==="SCHEDULED"||record.status==="OPEN";
  return <section aria-label="PT event accountability">
    <p><strong>Accountable owner:</strong> {current?current.ownerName:"Unassigned"}{current&&!current.ownerActive&&" (inactive)"}{active&&(!current||!current.ownerActive)&&" — assignment required"}</p>
    {active&&canAssign&&<details className="workspace-disclosure">
      <summary>{current?"Revise assignment":"Assign event"}</summary>
      <form onSubmit={e=>save(e,"revise_assignment","Event assignment recorded.",{proficiencyTestingEventId:eventId,expectedVersion:current?.version??0})}>
        <fieldset disabled={busy}>
          <PtOwnerSelect owners={owners} excludeId={canChangeDeadline?undefined:current?.ownerUserId} defaultId={canChangeDeadline&&current?.ownerActive?current.ownerUserId:undefined}/>
          {canChangeDeadline&&<label>Change submission deadline (local; leave blank to keep current)<input type="datetime-local" name="dueAt"/></label>}
          <Field name="reason" maxLength={1000} multiline>Assignment reason</Field>
          <button disabled={!owners.some(owner=>canChangeDeadline||owner.id!==current?.ownerUserId)}>Record assignment</button>
        </fieldset>
      </form>
    </details>}
    {history.length>0&&<details className="workspace-disclosure"><summary>Assignment history</summary>
      <ul>{history.map(item=><li key={item.version}>Revision {item.version} · {item.ownerName} · Deadline: {item.dueAt?displayTime(item.dueAt):"Not recorded"} · {item.reason} · Recorded by {item.actorName} · <time dateTime={item.recordedAt}>{displayTime(item.recordedAt)}</time></li>)}</ul>
    </details>}
  </section>;
}

function EventTransition({ transition, eventId, busy, save }: {
  transition: keyof typeof transitionLabels; eventId: string; busy: boolean; save: Save;
}) {
  const label = transitionLabels[transition];
  return <details className="workspace-disclosure">
    <summary>{label}</summary>
    <div className="workspace-disclosure-content">
      <form onSubmit={form => save(form, "transition_event", "Event status updated.", {
        proficiencyTestingEventId: eventId, toStatus: transition,
      })}>
        <fieldset disabled={busy}>
          <Field name="reason" maxLength={2000} multiline>Reason</Field>
          <button>{label}</button>
        </fieldset>
      </form>
    </div>
  </details>;
}

function PtEvidenceLink({ eventId, evidence }: { eventId: string; evidence?: PtEvidence | null }) {
  if (!evidence) return null;
  return <p>{evidence.available
    ? <a href={`${ptEndpoint}/${eventId}/evidence/${evidence.id}`}>Download {evidence.name}</a>
    : <>Evidence unavailable · {evidence.name}</>}</p>;
}

function PtEvidenceForm({ busy, legend, label, children, onSubmit }: {
  busy: boolean; legend: string; label: string; children: ReactNode;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  return <form onSubmit={event => {
    if (pending) { event.preventDefault(); return; }
    void onSubmit(event);
  }}>
    <fieldset disabled={busy}><legend>{legend}</legend>
      {children}
      <GovernedEvidenceFilePicker domain="proficiency-testing" name="evidenceFileId"
        disabled={busy} onAttachmentPendingChange={setPending} />
      <button disabled={pending}>{label}</button>
    </fieldset>
  </form>;
}

function CatalogSetup({ catalog, busy, save }: { catalog: LaboratoryCatalog; busy: boolean; save: Save }) {
  const tests = catalog.tests.filter(test => test.status !== "RETIRED");
  const methods = catalog.methods.filter(method => method.status !== "RETIRED");
  return <details className="workspace-disclosure">
    <summary>Test and method setup</summary>
    <form onSubmit={event => save(event, "create_test", "Laboratory test added.", {}, catalogEndpoint)}>
      <fieldset disabled={busy}><legend>Add a test</legend>
        <Field name="testCode" maxLength={120}>Test code</Field>
        <Field name="name" maxLength={240}>Test name</Field>
        <button>Add test</button>
      </fieldset>
    </form>
    {tests.length > 0 && <form onSubmit={event => save(event, "create_method", "Laboratory method added.", {}, catalogEndpoint)}>
      <fieldset disabled={busy}><legend>Add a method</legend>
        <label>Test<select name="laboratoryTestId" required>
          <option value="">Select a test</option>
          {tests.map(test => <option key={test.id} value={test.id}>{test.testCode} · {test.name}</option>)}
        </select></label>
        <Field name="methodCode" maxLength={120}>Method code</Field>
        <Field name="name" maxLength={240}>Method name</Field>
        <button>Add method</button>
      </fieldset>
    </form>}
    {methods.length > 0 && <form onSubmit={event => save(event, "create_method_version", "Method version added.", {}, catalogEndpoint)}>
      <fieldset disabled={busy}><legend>Add a method version</legend>
        <label>Method<select name="laboratoryMethodId" required>
          <option value="">Select a method</option>
          {methods.map(method => <option key={method.id} value={method.id}>{method.methodCode} · {method.name}</option>)}
        </select></label>
        <Field name="versionLabel" maxLength={80}>Version label</Field>
        <Field name="changeSummary" maxLength={5000} multiline>Change summary</Field>
        <button>Add version</button>
      </fieldset>
    </form>}
  </details>;
}
