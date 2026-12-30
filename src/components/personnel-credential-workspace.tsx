"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { GovernedEvidenceFilePicker } from "@/components/governed-evidence-file-picker";
import { evidenceStatus,evidenceSuccessors } from "@/lib/personnel/evidence-renewal";
import { usePersonnelEvidenceWorkspace } from "./use-personnel-evidence-workspace";

type Credential = { id: string; employeeId: string; credentialType: string; credentialNumber: string | null; issuingAuthority: string | null; issuedAt: string | null; expiresAt: string | null; fileId: string | null; renewsId: string | null; createdAt: string };

function formatDateOnly(value: string | null) {
  if (!value) return "—";
  const calendar = value.slice(0, 10);
  const [year, month, day] = calendar.split("-").map(Number);
  if (!year || !month || !day) return calendar;
  return `${month}/${day}/${year}`;
}

export function PersonnelCredentialWorkspace({ canManage, today, initialRecordId }: { canManage: boolean; today: string; initialRecordId?: string }) {
  const {
    employees, records: credentials, loading, loadError, retryLoad, refreshRequired,
    status, error, writesDisabled, attachmentPending, setAttachmentPending, pickerVersion, record,
  } = usePersonnelEvidenceWorkspace<Credential>("credential", canManage);
  const eligibleEmployees = employees.filter((employee) => employee.status !== "TERMINATED");

  const employeeById = useMemo(() => new Map(employees.map((employee) => [employee.id, employee])), [employees]);
  const [focusedId,setFocusedId]=useState(initialRecordId ?? "");
  const [renewingId,setRenewingId]=useState("");
  const renewalDate=useRef<HTMLInputElement>(null);
  useEffect(()=>{if(renewingId) renewalDate.current?.focus();},[renewingId]);
  const [filter,setFilter]=useState<"current"|"due"|"all">("current");
  const successors=useMemo(()=>evidenceSuccessors(credentials),[credentials]);
  const renewing=credentials.find(item=>item.id===renewingId);
  const visible=credentials.filter(item=>{
    if (focusedId) return item.id===focusedId;
    if (filter==="all") return true;
    const status=evidenceStatus(item,item.issuedAt,today,successors);
    return filter==="current"?status!=="RENEWED":employeeById.get(item.employeeId)?.status==="ACTIVE"&&(status==="EXPIRED"||status==="DUE WITHIN 30 DAYS");
  });

  async function createCredential(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const recordType = String(data.get("credentialType"));
    const confirmed=await record(form, {
      employeeId: renewing?.employeeId ?? String(data.get("employeeId")),
      renewsId: renewing?.id ?? null,
      credentialType: recordType,
      credentialNumber: String(data.get("credentialNumber")) || null,
      issuingAuthority: String(data.get("issuingAuthority")) || null,
      issuedAt: String(data.get("issuedAt")) || null,
      expiresAt: String(data.get("expiresAt")) || null,
      fileId: String(data.get("fileId") ?? "") || null,
    }, `Credential “${recordType.trim()}” recorded with audit evidence.`);
    if (confirmed) {setRenewingId("");setFocusedId("");setFilter("current");}
  }

  return <section className="workspace-section" aria-labelledby="personnel-credential-heading">
    <div className="section-heading"><div><p className="eyebrow">Personnel credentials</p><h2 id="personnel-credential-heading">Credential and expiration tracking</h2><p>Track licenses, certifications, registrations, and other governed credentials without rewriting credential history.</p></div></div>
    <div role="status">{status}</div>
    {error && <p role="alert">{error}</p>}
    {loadError && !refreshRequired && (
      <div><p role="alert">Credential records or employees could not be loaded.</p><button type="button" onClick={retryLoad}>Retry loading</button></div>
    )}
    {canManage && !loading && !loadError && !eligibleEmployees.length && <p>Add an eligible employee in People &amp; assignments before recording a credential.</p>}
    {canManage && <form key={renewingId} onSubmit={createCredential} className="admin-form">
      {renewing && <div><strong>Renewing the selected credential</strong><p>Record the new effective date and extended expiration. The previous entry remains in history.</p><button type="button" disabled={writesDisabled||attachmentPending} onClick={()=>setRenewingId("")}>Cancel renewal</button></div>}
      <label>Employee<select name="employeeId" disabled={writesDisabled||!!renewing} defaultValue={renewing?.employeeId??""} required><option value="" disabled>Select employee</option>{eligibleEmployees.map((employee) => <option key={employee.id} value={employee.id}>{employee.employeeNumber} · {employee.lastName}, {employee.firstName}</option>)}</select></label>
      <label>Credential type<input name="credentialType" readOnly={!!renewing} defaultValue={renewing?.credentialType??""} disabled={writesDisabled} maxLength={160} required /></label>
      <label>Credential number<input name="credentialNumber" defaultValue={renewing?.credentialNumber??""} disabled={writesDisabled} maxLength={160} /></label>
      <label>Issuing authority<input name="issuingAuthority" readOnly={!!renewing} defaultValue={renewing?.issuingAuthority??""} disabled={writesDisabled} maxLength={240} /></label>
      <label>Issue date<input ref={renewalDate} name="issuedAt" disabled={writesDisabled} type="date" required={!!renewing} max={renewing?today:undefined} /></label>
      <label>Expiration date<input name="expiresAt" disabled={writesDisabled} type="date" required={!!renewing} /></label>
      <GovernedEvidenceFilePicker key={pickerVersion} disabled={writesDisabled} onAttachmentPendingChange={setAttachmentPending} />
      <button type="submit" disabled={writesDisabled || attachmentPending || !eligibleEmployees.length}>{renewing?"Record renewal":"Record credential"}</button>
    </form>}
    <div className="form-actions">
      {focusedId ? <button type="button" disabled={!!renewing} onClick={()=>setFocusedId("")}>Show register</button> : <label>Records<select value={filter} onChange={event=>setFilter(event.target.value as typeof filter)}><option value="current">Current entries</option><option value="due">Active employees · due within 30 days or expired</option><option value="all">All history</option></select></label>}
      {focusedId&&!loading&&!loadError&&!visible.length&&<p role="status">The requested credential is not available in this register.</p>}
    </div>
    <div className="table-wrap"><table><thead><tr><th>Employee</th><th>Credential</th><th>Number</th><th>Issuer</th><th>Issued</th><th>Expires</th><th>Status</th><th>Evidence</th><th>Renewal</th></tr></thead><tbody>
      {visible.map((credential) => {
        const employee = employeeById.get(credential.employeeId);
        const status=evidenceStatus(credential,credential.issuedAt,today,successors);
        const successor=successors.get(credential.id);
        const canRenew=canManage&&!writesDisabled&&!attachmentPending&&!renewing&&!!employee&&employee.status!=="TERMINATED"&&!!credential.expiresAt&&status!=="RENEWED"&&status!=="NOT YET EFFECTIVE"&&(!credential.issuedAt||credential.issuedAt.slice(0,10)<today);
        return <tr key={credential.id}><td>{employee ? `${employee.employeeNumber} · ${employee.lastName}, ${employee.firstName}` : credential.employeeId}</td><td>{credential.credentialType}</td><td>{credential.credentialNumber ?? "—"}</td><td>{credential.issuingAuthority ?? "—"}</td><td>{formatDateOnly(credential.issuedAt)}</td><td>{formatDateOnly(credential.expiresAt)}</td><td>{status}</td><td>{credential.fileId ? "Attached" : "—"}</td><td>{successor?<button type="button" disabled={!!renewing} onClick={()=>setFocusedId(successor)}>View renewal</button>:canRenew?<button type="button" onClick={()=>{setRenewingId(credential.id);setFocusedId(credential.id);}}>Renew</button>:"—"}{credential.renewsId&&<button type="button" disabled={!!renewing} onClick={()=>setFocusedId(credential.renewsId!)}>Prior entry</button>}</td></tr>;
      })}
      {!loading && !loadError && !visible.length && <tr><td colSpan={9}>No credentials match this view.</td></tr>}
    </tbody></table></div>
  </section>;
}
