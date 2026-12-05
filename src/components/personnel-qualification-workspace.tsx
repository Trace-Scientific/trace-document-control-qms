"use client";

import { useMemo, type FormEvent } from "react";
import { GovernedEvidenceFilePicker } from "@/components/governed-evidence-file-picker";
import { usePersonnelEvidenceWorkspace } from "./use-personnel-evidence-workspace";

type Qualification = { id: string; employeeId: string; qualificationType: string; qualificationScope: string | null; qualifiedAt: string; expiresAt: string | null; fileId: string | null; createdAt: string };

function formatDateOnly(value: string | null) {
  if (!value) return "—";
  const calendar = value.slice(0, 10);
  const [year, month, day] = calendar.split("-").map(Number);
  if (!year || !month || !day) return calendar;
  return `${month}/${day}/${year}`;
}

function dateOnlyTime(value: string | null) {
  if (!value) return null;
  const calendar = value.slice(0, 10);
  const [year, month, day] = calendar.split("-").map(Number);
  if (!year || !month || !day) return null;
  return Date.UTC(year, month - 1, day);
}

export function PersonnelQualificationWorkspace({ canManage, today }: { canManage: boolean; today: string }) {
  const {
    employees, records: qualifications, loading, loadError, retryLoad, refreshRequired,
    status, error, writesDisabled, attachmentPending, setAttachmentPending, pickerVersion, record,
  } = usePersonnelEvidenceWorkspace<Qualification>("qualification", canManage);
  const eligibleEmployees = employees.filter((employee) => employee.status !== "TERMINATED");

  const employeeById = useMemo(() => new Map(employees.map((employee) => [employee.id, employee])), [employees]);
  const todayStart = useMemo(() => dateOnlyTime(today) ?? 0, [today]);

  async function createQualification(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const recordType = String(data.get("qualificationType"));
    await record(form, {
      employeeId: String(data.get("employeeId")),
      qualificationType: recordType,
      qualificationScope: String(data.get("qualificationScope")) || null,
      qualifiedAt: String(data.get("qualifiedAt")),
      expiresAt: String(data.get("expiresAt")) || null,
      fileId: String(data.get("fileId") ?? "") || null,
    }, `Qualification “${recordType.trim()}” recorded with audit evidence. Requalification should be recorded as a new entry.`);
  }

  return <section className="workspace-section" aria-labelledby="personnel-qualification-heading">
    <div className="section-heading"><div><p className="eyebrow">Personnel qualifications</p><h2 id="personnel-qualification-heading">Qualification evidence</h2><p>Record governed qualification decisions and supporting evidence without rewriting historical qualification records.</p></div></div>
    <div role="status">{status}</div>
    {error && <p role="alert">{error}</p>}
    {loadError && !refreshRequired && (
      <div><p role="alert">Qualification records or employees could not be loaded.</p><button type="button" onClick={retryLoad}>Retry loading</button></div>
    )}
    {canManage && !loading && !loadError && !eligibleEmployees.length && <p>Add an eligible employee in People &amp; assignments before recording a qualification.</p>}
    {canManage && <form onSubmit={createQualification} className="admin-form">
      <label>Employee<select name="employeeId" disabled={writesDisabled} defaultValue="" required><option value="" disabled>Select employee</option>{eligibleEmployees.map((employee) => <option key={employee.id} value={employee.id}>{employee.employeeNumber} · {employee.lastName}, {employee.firstName}</option>)}</select></label>
      <label>Qualification type<input name="qualificationType" disabled={writesDisabled} maxLength={160} required /></label>
      <label>Qualification scope<textarea name="qualificationScope" disabled={writesDisabled} maxLength={500} /></label>
      <label>Qualified date<input name="qualifiedAt" disabled={writesDisabled} type="date" required /></label>
      <label>Expiration date<input name="expiresAt" disabled={writesDisabled} type="date" /></label>
      <GovernedEvidenceFilePicker key={pickerVersion} disabled={writesDisabled} onAttachmentPendingChange={setAttachmentPending} />
      <button type="submit" disabled={writesDisabled || attachmentPending || !eligibleEmployees.length}>Record qualification</button>
    </form>}
    <div className="table-wrap"><table><thead><tr><th>Employee</th><th>Qualification</th><th>Scope</th><th>Qualified</th><th>Expires</th><th>Status</th><th>Evidence</th></tr></thead><tbody>
      {qualifications.map((qualification) => {
        const employee = employeeById.get(qualification.employeeId);
        const expirationTime = dateOnlyTime(qualification.expiresAt);
        const expired = expirationTime !== null ? expirationTime < todayStart : false;
        return <tr key={qualification.id}><td>{employee ? `${employee.employeeNumber} · ${employee.lastName}, ${employee.firstName}` : qualification.employeeId}</td><td>{qualification.qualificationType}</td><td>{qualification.qualificationScope ?? "—"}</td><td>{formatDateOnly(qualification.qualifiedAt)}</td><td>{formatDateOnly(qualification.expiresAt)}</td><td>{expired ? "EXPIRED" : "CURRENT"}</td><td>{qualification.fileId ? "Attached" : "—"}</td></tr>;
      })}
      {!loading && !loadError && !qualifications.length && <tr><td colSpan={7}>No governed personnel qualifications have been recorded.</td></tr>}
    </tbody></table></div>
  </section>;
}
