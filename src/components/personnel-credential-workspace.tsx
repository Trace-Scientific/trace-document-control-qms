"use client";

import { useMemo, type FormEvent } from "react";
import { GovernedEvidenceFilePicker } from "@/components/governed-evidence-file-picker";
import { usePersonnelEvidenceWorkspace } from "./use-personnel-evidence-workspace";

type Credential = { id: string; employeeId: string; credentialType: string; credentialNumber: string | null; issuingAuthority: string | null; issuedAt: string | null; expiresAt: string | null; fileId: string | null; createdAt: string };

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

export function PersonnelCredentialWorkspace({ canManage, today }: { canManage: boolean; today: string }) {
  const {
    employees, records: credentials, loading, loadError, retryLoad, refreshRequired,
    status, error, writesDisabled, attachmentPending, setAttachmentPending, pickerVersion, record,
  } = usePersonnelEvidenceWorkspace<Credential>("credential", canManage);
  const eligibleEmployees = employees.filter((employee) => employee.status !== "TERMINATED");

  const employeeById = useMemo(() => new Map(employees.map((employee) => [employee.id, employee])), [employees]);
  const todayStart = useMemo(() => dateOnlyTime(today) ?? 0, [today]);

  async function createCredential(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const recordType = String(data.get("credentialType"));
    await record(form, {
      employeeId: String(data.get("employeeId")),
      credentialType: recordType,
      credentialNumber: String(data.get("credentialNumber")) || null,
      issuingAuthority: String(data.get("issuingAuthority")) || null,
      issuedAt: String(data.get("issuedAt")) || null,
      expiresAt: String(data.get("expiresAt")) || null,
      fileId: String(data.get("fileId") ?? "") || null,
    }, `Credential “${recordType.trim()}” recorded with audit evidence. Renewals should be recorded as new credential entries.`);
  }

  return <section className="workspace-section" aria-labelledby="personnel-credential-heading">
    <div className="section-heading"><div><p className="eyebrow">Personnel credentials</p><h2 id="personnel-credential-heading">Credential and expiration tracking</h2><p>Track licenses, certifications, registrations, and other governed credentials without rewriting credential history.</p></div></div>
    <div role="status">{status}</div>
    {error && <p role="alert">{error}</p>}
    {loadError && !refreshRequired && (
      <div><p role="alert">Credential records or employees could not be loaded.</p><button type="button" onClick={retryLoad}>Retry loading</button></div>
    )}
    {canManage && !loading && !loadError && !eligibleEmployees.length && <p>Add an eligible employee in People &amp; assignments before recording a credential.</p>}
    {canManage && <form onSubmit={createCredential} className="admin-form">
      <label>Employee<select name="employeeId" disabled={writesDisabled} defaultValue="" required><option value="" disabled>Select employee</option>{eligibleEmployees.map((employee) => <option key={employee.id} value={employee.id}>{employee.employeeNumber} · {employee.lastName}, {employee.firstName}</option>)}</select></label>
      <label>Credential type<input name="credentialType" disabled={writesDisabled} maxLength={160} required /></label>
      <label>Credential number<input name="credentialNumber" disabled={writesDisabled} maxLength={160} /></label>
      <label>Issuing authority<input name="issuingAuthority" disabled={writesDisabled} maxLength={240} /></label>
      <label>Issue date<input name="issuedAt" disabled={writesDisabled} type="date" /></label>
      <label>Expiration date<input name="expiresAt" disabled={writesDisabled} type="date" /></label>
      <GovernedEvidenceFilePicker key={pickerVersion} disabled={writesDisabled} onAttachmentPendingChange={setAttachmentPending} />
      <button type="submit" disabled={writesDisabled || attachmentPending || !eligibleEmployees.length}>Record credential</button>
    </form>}
    <div className="table-wrap"><table><thead><tr><th>Employee</th><th>Credential</th><th>Number</th><th>Issuer</th><th>Issued</th><th>Expires</th><th>Status</th><th>Evidence</th></tr></thead><tbody>
      {credentials.map((credential) => {
        const employee = employeeById.get(credential.employeeId);
        const expirationTime = dateOnlyTime(credential.expiresAt);
        const expired = expirationTime !== null ? expirationTime < todayStart : false;
        return <tr key={credential.id}><td>{employee ? `${employee.employeeNumber} · ${employee.lastName}, ${employee.firstName}` : credential.employeeId}</td><td>{credential.credentialType}</td><td>{credential.credentialNumber ?? "—"}</td><td>{credential.issuingAuthority ?? "—"}</td><td>{formatDateOnly(credential.issuedAt)}</td><td>{formatDateOnly(credential.expiresAt)}</td><td>{expired ? "EXPIRED" : "CURRENT"}</td><td>{credential.fileId ? "Attached" : "—"}</td></tr>;
      })}
      {!loading && !loadError && !credentials.length && <tr><td colSpan={8}>No governed personnel credentials have been recorded.</td></tr>}
    </tbody></table></div>
  </section>;
}
