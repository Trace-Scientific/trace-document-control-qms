"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { GovernedEvidenceFilePicker } from "@/components/governed-evidence-file-picker";
import { evidenceStatus,evidenceSuccessors } from "@/lib/personnel/evidence-renewal";
import { usePersonnelEvidenceWorkspace } from "./use-personnel-evidence-workspace";

type Qualification = { id: string; employeeId: string; qualificationType: string; qualificationScope: string | null; qualifiedAt: string; expiresAt: string | null; fileId: string | null; renewsId: string | null; createdAt: string };

function formatDateOnly(value: string | null) {
  if (!value) return "—";
  const calendar = value.slice(0, 10);
  const [year, month, day] = calendar.split("-").map(Number);
  if (!year || !month || !day) return calendar;
  return `${month}/${day}/${year}`;
}

export function PersonnelQualificationWorkspace({ canManage, today, initialRecordId }: { canManage: boolean; today: string; initialRecordId?: string }) {
  const {
    employees, records: qualifications, loading, loadError, retryLoad, refreshRequired,
    status, error, writesDisabled, attachmentPending, setAttachmentPending, pickerVersion, record,
  } = usePersonnelEvidenceWorkspace<Qualification>("qualification", canManage);
  const eligibleEmployees = employees.filter((employee) => employee.status !== "TERMINATED");

  const employeeById = useMemo(() => new Map(employees.map((employee) => [employee.id, employee])), [employees]);
  const [focusedId,setFocusedId]=useState(initialRecordId ?? "");
  const [renewingId,setRenewingId]=useState("");
  const renewalDate=useRef<HTMLInputElement>(null);
  useEffect(()=>{if(renewingId) renewalDate.current?.focus();},[renewingId]);
  const [filter,setFilter]=useState<"current"|"due"|"all">("current");
  const successors=useMemo(()=>evidenceSuccessors(qualifications),[qualifications]);
  const renewing=qualifications.find(item=>item.id===renewingId);
  const visible=qualifications.filter(item=>{
    if (focusedId) return item.id===focusedId;
    if (filter==="all") return true;
    const status=evidenceStatus(item,item.qualifiedAt,today,successors);
    return filter==="current"?status!=="RENEWED":employeeById.get(item.employeeId)?.status==="ACTIVE"&&(status==="EXPIRED"||status==="DUE WITHIN 30 DAYS");
  });

  async function createQualification(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const recordType = String(data.get("qualificationType"));
    const confirmed=await record(form, {
      employeeId: renewing?.employeeId ?? String(data.get("employeeId")),
      renewsId: renewing?.id ?? null,
      qualificationType: recordType,
      qualificationScope: String(data.get("qualificationScope")) || null,
      qualifiedAt: String(data.get("qualifiedAt")),
      expiresAt: String(data.get("expiresAt")) || null,
      fileId: String(data.get("fileId") ?? "") || null,
    }, `Qualification “${recordType.trim()}” recorded with audit evidence.`);
    if (confirmed) {setRenewingId("");setFocusedId("");setFilter("current");}
  }

  return <section className="workspace-section" aria-labelledby="personnel-qualification-heading">
    <div className="section-heading"><div><p className="eyebrow">Personnel qualifications</p><h2 id="personnel-qualification-heading">Qualification evidence</h2><p>Record governed qualification decisions and supporting evidence without rewriting historical qualification records.</p></div></div>
    <div role="status">{status}</div>
    {error && <p role="alert">{error}</p>}
    {loadError && !refreshRequired && (
      <div><p role="alert">Qualification records or employees could not be loaded.</p><button type="button" onClick={retryLoad}>Retry loading</button></div>
    )}
    {canManage && !loading && !loadError && !eligibleEmployees.length && <p>Add an eligible employee in People &amp; assignments before recording a qualification.</p>}
    {canManage && <form key={renewingId} onSubmit={createQualification} className="admin-form">
      {renewing && <div><strong>Renewing the selected qualification</strong><p>Record the new effective date and extended expiration. The previous entry remains in history.</p><button type="button" disabled={writesDisabled||attachmentPending} onClick={()=>setRenewingId("")}>Cancel renewal</button></div>}
      <label>Employee<select name="employeeId" disabled={writesDisabled||!!renewing} defaultValue={renewing?.employeeId??""} required><option value="" disabled>Select employee</option>{eligibleEmployees.map((employee) => <option key={employee.id} value={employee.id}>{employee.employeeNumber} · {employee.lastName}, {employee.firstName}</option>)}</select></label>
      <label>Qualification type<input name="qualificationType" readOnly={!!renewing} defaultValue={renewing?.qualificationType??""} disabled={writesDisabled} maxLength={160} required /></label>
      <label>Qualification scope<textarea name="qualificationScope" readOnly={!!renewing} defaultValue={renewing?.qualificationScope??""} disabled={writesDisabled} maxLength={500} /></label>
      <label>Qualified date<input ref={renewalDate} name="qualifiedAt" disabled={writesDisabled} type="date" required max={renewing?today:undefined} /></label>
      <label>Expiration date<input name="expiresAt" disabled={writesDisabled} type="date" required={!!renewing} /></label>
      <GovernedEvidenceFilePicker key={pickerVersion} disabled={writesDisabled} onAttachmentPendingChange={setAttachmentPending} />
      <button type="submit" disabled={writesDisabled || attachmentPending || !eligibleEmployees.length}>{renewing?"Record renewal":"Record qualification"}</button>
    </form>}
    <div className="form-actions">
      {focusedId ? <button type="button" disabled={!!renewing} onClick={()=>setFocusedId("")}>Show register</button> : <label>Records<select value={filter} onChange={event=>setFilter(event.target.value as typeof filter)}><option value="current">Current entries</option><option value="due">Active employees · due within 30 days or expired</option><option value="all">All history</option></select></label>}
      {focusedId&&!loading&&!loadError&&!visible.length&&<p role="status">The requested qualification is not available in this register.</p>}
    </div>
    <div className="table-wrap"><table><thead><tr><th>Employee</th><th>Qualification</th><th>Scope</th><th>Qualified</th><th>Expires</th><th>Status</th><th>Evidence</th><th>Renewal</th></tr></thead><tbody>
      {visible.map((qualification) => {
        const employee = employeeById.get(qualification.employeeId);
        const status=evidenceStatus(qualification,qualification.qualifiedAt,today,successors);
        const successor=successors.get(qualification.id);
        const canRenew=canManage&&!writesDisabled&&!attachmentPending&&!renewing&&!!employee&&employee.status!=="TERMINATED"&&!!qualification.expiresAt&&status!=="RENEWED"&&status!=="NOT YET EFFECTIVE"&&(!qualification.qualifiedAt||qualification.qualifiedAt.slice(0,10)<today);
        return <tr key={qualification.id}><td>{employee ? `${employee.employeeNumber} · ${employee.lastName}, ${employee.firstName}` : qualification.employeeId}</td><td>{qualification.qualificationType}</td><td>{qualification.qualificationScope ?? "—"}</td><td>{formatDateOnly(qualification.qualifiedAt)}</td><td>{formatDateOnly(qualification.expiresAt)}</td><td>{status}</td><td>{qualification.fileId ? "Attached" : "—"}</td><td>{successor?<button type="button" disabled={!!renewing} onClick={()=>setFocusedId(successor)}>View renewal</button>:canRenew?<button type="button" onClick={()=>{setRenewingId(qualification.id);setFocusedId(qualification.id);}}>Renew</button>:"—"}{qualification.renewsId&&<button type="button" disabled={!!renewing} onClick={()=>setFocusedId(qualification.renewsId!)}>Prior entry</button>}</td></tr>;
      })}
      {!loading && !loadError && !visible.length && <tr><td colSpan={8}>No qualifications match this view.</td></tr>}
    </tbody></table></div>
  </section>;
}
