"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  competencyRequirementScopes,
  type CompetencyRequirementScope,
  type CompetencyRequirementPair,
  type CompetencyRequirementsView,
} from "@/lib/training/competency-requirements";
import { competencyRequirementNeedsAttention, matchCompetencyRequirementPair, prioritizeCompetencyRequirements } from "@/lib/training/competency-coverage";

import { submitWorkspaceChange } from "@/lib/workspace-submission";

const scopeLabels: Record<CompetencyRequirementScope, string> = {
  EMPLOYEE: "Employee",
  DEPARTMENT: "Department",
  JOB: "Job role",
};

const statusLabels = {
  MISSING_INITIAL: "Missing initial assessment",
  CURRENT: "Current",
  DUE_SOON: "Due within 30 days",
  EXPIRED: "Expired",
  CONDITIONAL: "Conditional",
  NOT_QUALIFIED: "Not qualified",
};

const endpoint = "/api/training/competency/requirements";

async function fetchRequirements(signal?: AbortSignal): Promise<CompetencyRequirementsView> {
  const response = await fetch(endpoint, { credentials: "same-origin", signal });
  if (response.status === 403) throw new Error("Competency requirements need access to training and personnel records.");
  if (!response.ok) throw new Error("Unable to load competency requirements. Refresh to retry.");
  const body=await response.json();
  if(!Array.isArray(body?.data?.rows)||!Array.isArray(body?.data?.requirements)||!body.data.targets)throw new Error("Competency requirements are unavailable.");
  return body.data;
}

export type CompetencyRequirementFilters = { query: string; overdueOnly: boolean; filter: string };
export const defaultCompetencyRequirementFilters: CompetencyRequirementFilters = { query: "", overdueOnly: false, filter: "ALL" };

export function CompetencyRequirementsMatrix({ canManage, programs, today, onAssess, filters, onFiltersChange,focusedPair,onClearFocus }: {
  canManage: boolean;
  programs: { id: string; code: string; title: string; scopeLabel?: string | null }[];
  today: string;
  filters: CompetencyRequirementFilters;
  onFiltersChange: (filters: CompetencyRequirementFilters) => void;
  focusedPair?: CompetencyRequirementPair;
  onClearFocus:()=>void;
  onAssess: (employeeId: string, programId: string) => void;
}) {
  const [view, setView] = useState<CompetencyRequirementsView>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [fresh,setFresh]=useState(false);
  const submitting=useRef(false);
  const [notice, setNotice] = useState("");
  const [scope, setScope] = useState<CompetencyRequirementScope>("EMPLOYEE");
  const [retiringId, setRetiringId] = useState("");
  const { query, overdueOnly, filter } = filters;
  const writesDisabled=loading||saving||!fresh;

  useEffect(() => {
    const controller = new AbortController();
    void fetchRequirements(controller.signal).then((data) => {
      if (!controller.signal.aborted) {
        setView(data);setFresh(true);
        setLoading(false);
      }
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setFresh(false);
        setNotice(error instanceof Error ? error.message : "Unable to load competency requirements. Refresh to retry.");
        setLoading(false);
      }
    });
    return () => controller.abort();
  }, []);

  async function refresh() {
    setLoading(true);setFresh(false);
    setNotice("");
    try {
      setView(await fetchRequirements());setFresh(true);
    } catch {
      setView(undefined);setNotice("Unable to refresh competency requirements. Retry to load current records.");
    } finally {
      setLoading(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>, operation: "CREATE" | "RETIRE") {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const payload = operation === "CREATE"
      ? { operation, scope, programId: values.get("programId"), targetId: values.get("targetId") }
      : { operation, requirementId: retiringId, reason: values.get("reason") };
    if(!canManage||writesDisabled||submitting.current)return;
    submitting.current=true;
    setSaving(true);
    setNotice("");
    try {
      const result=await submitWorkspaceChange(endpoint,payload,"Unable to save the competency requirement.");
      if(result.status==="rejected"){setNotice(result.message);return;}
      if(result.status==="unconfirmed"){setFresh(false);setNotice("The save could not be confirmed. Refresh requirements before retrying.");return;}
      form.reset();
      setRetiringId("");
      setFresh(false);
      try {
        setView(await fetchRequirements());setFresh(true);
        setNotice(operation==="CREATE"?"Competency requirement added.":"Competency requirement retired.");
      } catch {
        setView(undefined);setNotice("The change was saved. Refresh to load the updated requirements.");
      }
    } finally {
      submitting.current=false;setSaving(false);
    }
  }

  const rows = prioritizeCompetencyRequirements(view?.rows??[],today);
  const searchWords = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const visibleRows = focusedPair?matchCompetencyRequirementPair(rows,focusedPair):rows.filter((row) => {
    const matchesStatus = filter === "ATTENTION" ? competencyRequirementNeedsAttention(row) : filter === "ALL" || row.status === filter;
    const text = `${row.employeeLabel} ${row.programLabel}`.toLowerCase();
    return matchesStatus && (!overdueOnly || row.schedule?.overdue) && searchWords.every((word) => text.includes(word));
  });
  const requirementsById = new Map(view?.requirements.map((requirement) => [requirement.id, requirement]) ?? []);

  return <div className="module-section-stack">
    <div className="section-heading">
      <div><h3>Competency requirements</h3><p>See who needs an initial assessment or reassessment for each required program.</p></div>
      <button type="button" disabled={loading || saving} onClick={() => void refresh()}>Refresh requirements</button>
    </div>
    {loading && <p role="status">Loading competency requirements…</p>}
    {notice && <p role="status">{notice}</p>}
    {view&&!fresh&&!loading&&<p role="status">Review the current requirements after refreshing before recording or changing evidence.</p>}
    {view && <>
      <p>{rows.length} required employee–program pairs · {rows.filter((row) => row.status === "MISSING_INITIAL").length} missing initial assessment · {rows.filter((row) => row.schedule?.overdue).length} past due</p>
      {focusedPair?<div className="module-action-row"><p>Selected employee–program requirement from Inspection Readiness.</p><button type="button" onClick={onClearFocus} disabled={loading||saving}>Show full requirements matrix</button></div>:<>
      <div className="module-action-row">
        <button type="button" disabled={filter==="ATTENTION"&&!overdueOnly&&!query} onClick={()=>onFiltersChange({ query: "", overdueOnly: false, filter: "ATTENTION" })}>Requires attention ({rows.filter(competencyRequirementNeedsAttention).length})</button>
        <button type="button" disabled={overdueOnly&&filter==="ALL"&&!query} onClick={()=>onFiltersChange({ query: "", overdueOnly: true, filter: "ALL" })}>Past due ({rows.filter(row=>row.schedule?.overdue).length})</button>
        <button type="button" disabled={filter==="ALL"&&!overdueOnly&&!query} onClick={()=>onFiltersChange(defaultCompetencyRequirementFilters)}>Show all requirements</button>
      </div>
      <label>Search requirements
        <input type="search" value={query} onChange={(event) => onFiltersChange({ ...filters, query: event.target.value })} placeholder="Employee or program" />
      </label>
      <label>Assessment status
        <select value={filter} onChange={(event) => onFiltersChange({ ...filters, filter: event.target.value })}>
          <option value="ALL">All statuses</option><option value="ATTENTION">Requires attention</option>
          {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label><input type="checkbox" checked={overdueOnly} onChange={(event) => onFiltersChange({ ...filters, overdueOnly: event.target.checked })} /> Past-due assessments only</label></>}
      <div className="table-wrap">
        <table>
          <thead><tr><th>Employee</th><th>Program</th><th>Required by</th><th>Status</th><th>Assessment due</th><th>Qualification expires</th>{canManage && <th>Action</th>}</tr></thead>
          <tbody>
            {visibleRows.map((row) => <tr key={`${row.employeeId}:${row.programId}`}>
              <td>{row.employeeLabel}</td><td>{row.programLabel}</td>
              <td>{row.requirementIds.map((id) => {
                const requirement = requirementsById.get(id);
                return requirement ? <div key={id}>{scopeLabels[requirement.scope]} · {requirement.targetLabel}</div> : null;
              })}</td>
              <td>{statusLabels[row.status]}</td>
              <td>{row.schedule ? <><time dateTime={row.schedule.dueOn}>{row.schedule.dueOn}</time>{row.schedule.overdue ? <div>Past due</div> : row.assessmentDueSoon ? <div>Due within 30 days</div> : null}</> : "—"}</td>
              <td>{row.assessment?.expiresAt ?? "—"}</td>
              {canManage && <td><button type="button" disabled={writesDisabled} onClick={() => onAssess(row.employeeId, row.programId)}>
                {row.assessment ? "Reassess" : "Record initial assessment"}
              </button></td>}
            </tr>)}
            {!visibleRows.length && <tr><td colSpan={canManage ? 7 : 6}>
              {focusedPair?"The requested employee–program pair is not in the current requirements.":rows.length ? "No requirements match the selected filters." : "No active employees currently match a competency requirement."}
            </td></tr>}
          </tbody>
        </table>
      </div>
      {canManage && !focusedPair && <>
        <h4>Add a requirement</h4>
        <form className="admin-form" onSubmit={(event) => void save(event, "CREATE")}>
          <label>Program<select name="programId" defaultValue="" required>
            <option value="">Select an active program</option>
            {programs.map((program) => <option key={program.id} value={program.id}>{[program.code, program.title, program.scopeLabel].filter(Boolean).join(" · ")}</option>)}
          </select></label>
          <label>Applies to<select value={scope} onChange={(event) => setScope(event.target.value as CompetencyRequirementScope)}>
            {competencyRequirementScopes.map((value) => <option key={value} value={value}>{scopeLabels[value]}</option>)}
          </select></label>
          <label>{scopeLabels[scope]}<select key={scope} name="targetId" defaultValue="" required>
            <option value="">Select a target</option>
            {view.targets[scope].map((target) => <option key={target.id} value={target.id}>{target.label}</option>)}
          </select></label>
          <button type="submit" disabled={writesDisabled}>Add competency requirement</button>
        </form>
        <h4>Active requirement rules</h4>
        {view.requirements.length ? <ul>
          {view.requirements.map((requirement) => <li key={requirement.id}>
            {requirement.programLabel} · {scopeLabels[requirement.scope]} · {requirement.targetLabel}{" "}
            <button type="button" disabled={writesDisabled} onClick={() => setRetiringId(requirement.id)}>Retire</button>
            {retiringId === requirement.id && <form className="admin-form" onSubmit={(event) => void save(event, "RETIRE")}>
              <label>Reason for retiring<input name="reason" maxLength={1000} required /></label>
              <button type="submit" disabled={writesDisabled}>Confirm retirement</button>
              <button type="button" disabled={saving} onClick={() => setRetiringId("")}>Cancel</button>
            </form>}
          </li>)}
        </ul> : <p>No active requirement rules.</p>}
      </>}
    </>}
  </div>;
}
