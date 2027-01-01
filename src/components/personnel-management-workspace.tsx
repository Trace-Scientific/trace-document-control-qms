"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { loadWorkspaceRecords, submitWorkspaceChange } from "@/lib/workspace-submission";

type Employee = { id: string; employeeNumber: string; firstName: string; lastName: string; status: "ACTIVE" | "INACTIVE" | "TERMINATED"; hireDate: string | null; terminationDate: string | null };
type Job = { id: string; code: string; title: string; summary: string | null; active: boolean };
type Assignment = { id: string; employeeId: string; jobDescriptionId: string; siteId: string | null; departmentId: string | null; isPrimary: boolean; assignedAt: string; endedAt: string | null };
type PersonnelSection = "library" | "employee" | "assignments" | "jobs";
type PersonnelAction = Employee["status"] | "END" | "";

const employeeStatusLabel = { ACTIVE: "Active", INACTIVE: "Inactive", TERMINATED: "Terminated" };
const personnelActionLabel = { ACTIVE: "Activate employee", INACTIVE: "Mark employee inactive", TERMINATED: "Terminate employment", END: "End job assignment" };

function formatDateOnly(value: string | null) {
  if (!value) return "—";
  const datePart = value.slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datePart);
  if (!match) return datePart;
  const [, year, month, day] = match;
  return `${Number(month)}/${Number(day)}/${year}`;
}

export function PersonnelManagementWorkspace({ canManage,initialEmployeeId }: { canManage: boolean;initialEmployeeId?:string }) {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [query, setQuery] = useState("");
  const [focusedEmployeeId,setFocusedEmployeeId]=useState(initialEmployeeId??"");
  const [notice, setNotice] = useState("");
  const [saveError, setSaveError] = useState("");
  const [pending, setPending] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [refreshRequired, setRefreshRequired] = useState(false);
  const [section, setSection] = useState<PersonnelSection>("library");
  const [managedEmployeeId, setManagedEmployeeId] = useState("");
  const [personnelAction, setPersonnelAction] = useState<PersonnelAction>("");
  const [endingAssignmentId, setEndingAssignmentId] = useState("");
  const [preselectedEmployeeId, setPreselectedEmployeeId] = useState("");
  const assignmentEmployeeSelect = useRef<HTMLSelectElement>(null);
  const submitting = useRef(false);
  const busy = pending !== "";
  const writesDisabled = busy || loading || Boolean(loadError) || refreshRequired;

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const [people, descriptions, jobAssignments] = await Promise.allSettled([
        loadWorkspaceRecords<Employee>("/api/personnel", signal),
        loadWorkspaceRecords<Job>("/api/personnel/jobs", signal),
        loadWorkspaceRecords<Assignment>("/api/personnel/assignments", signal),
      ]);
      if (signal?.aborted) return false;
      if (people.status === "fulfilled") setEmployees(people.value);
      if (descriptions.status === "fulfilled") setJobs(descriptions.value);
      if (jobAssignments.status === "fulfilled") setAssignments(jobAssignments.value);

      const loaded = [people, descriptions, jobAssignments].every((result) => result.status === "fulfilled");
      setLoadError(loaded ? "" : "Some personnel records could not be loaded.");
      return loaded;
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const request = new AbortController();
    void load(request.signal);
    return () => request.abort();
  }, [load]);

  function refresh() {
    setLoading(true);
    setLoadError("");
    return load();
  }

  const jobById = useMemo(() => new Map(jobs.map((job) => [job.id, job])), [jobs]);
  const visibleEmployees = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return employees.filter((employee) => (!focusedEmployeeId||employee.id===focusedEmployeeId)&&[
      employee.employeeNumber,
      `${employee.firstName} ${employee.lastName}`,
      `${employee.lastName}, ${employee.firstName}`,
      employee.status,
    ].some((value) => value.toLowerCase().includes(normalized)));
  }, [employees, query,focusedEmployeeId]);
  const activeJobs = jobs.filter((job) => job.active);
  const activeEmployees = employees.filter((employee) => employee.status === "ACTIVE");
  const activeAssignmentsByEmployee = new Map<string, Assignment[]>();
  for (const assignment of assignments) {
    if (assignment.endedAt) continue;
    const active = activeAssignmentsByEmployee.get(assignment.employeeId) ?? [];
    active.push(assignment);
    activeAssignmentsByEmployee.set(assignment.employeeId, active);
  }

  useEffect(() => {
    if (section === "assignments" && preselectedEmployeeId) assignmentEmployeeSelect.current?.focus();
  }, [preselectedEmployeeId, section]);

  async function saveChange(
    path: string,
    input: object,
    { saving, success, failure }: { saving: string; success: string; failure: string },
    form?: HTMLFormElement,
  ) {
    if (!canManage || writesDisabled || submitting.current) return;
    submitting.current = true;
    setPending(saving);
    setNotice("");
    setSaveError("");
    try {
      const result = await submitWorkspaceChange(path, input, failure);
      if (result.status === "rejected") {
        setSaveError(result.message);
        return;
      }
      if (result.status === "unconfirmed") {
        setRefreshRequired(true);
        setSaveError("The save could not be confirmed. Reload the page and check the personnel records before retrying.");
        return;
      }
      form?.reset();
      setPending("Refreshing personnel records…");
      if (await refresh()) {
        setNotice(success);
      } else {
        setRefreshRequired(true);
        setNotice(`${success} The personnel records could not be refreshed. Reload the page to see the saved change.`);
      }
      return true;
    } finally {
      submitting.current = false;
      setPending("");
    }
  }

  async function createEmployee(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const employeeNumber = String(data.get("employeeNumber"));
    await saveChange("/api/personnel", {
      employeeNumber,
      firstName: String(data.get("firstName")),
      lastName: String(data.get("lastName")),
      hireDate: String(data.get("hireDate")) || null,
    }, {
      saving: "Creating employee…",
      success: `Employee ${employeeNumber.trim().toUpperCase()} created with audit evidence.`,
      failure: "Employee could not be created.",
    }, form);
  }

  async function createJob(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const code = String(data.get("code"));
    await saveChange("/api/personnel/jobs", {
      code,
      title: String(data.get("title")),
      summary: String(data.get("summary")) || null,
    }, {
      saving: "Creating job description…",
      success: `Job description ${code.trim().toUpperCase()} created with audit evidence.`,
      failure: "Job description could not be created.",
    }, form);
  }

  async function createAssignment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const employeeId = String(data.get("employeeId"));
    const jobDescriptionId = String(data.get("jobDescriptionId"));
    const employee = employees.find((person) => person.id === employeeId);
    const job = jobById.get(jobDescriptionId);
    const success = employee && job
      ? `Job ${job.code} assigned to employee ${employee.employeeNumber} with audit evidence.`
      : "Job assignment created with audit evidence.";
    await saveChange("/api/personnel/assignments", {
      employeeId,
      jobDescriptionId,
      assignedAt: String(data.get("assignedAt")),
      isPrimary: data.get("isPrimary") === "on",
    }, {
      saving: "Creating job assignment…",
      success,
      failure: "Job assignment could not be created.",
    }, form);
  }

  function selectEmployeeToManage(employeeId: string) {
    setManagedEmployeeId(employeeId === managedEmployeeId ? "" : employeeId);
    setPersonnelAction("");
    setEndingAssignmentId("");
    setSaveError("");
  }

  async function applyPersonnelAction(event: FormEvent<HTMLFormElement>, employee: Employee) {
    event.preventDefault();
    if (!personnelAction) return;
    const data = new FormData(event.currentTarget);
    const reason = String(data.get("reason") ?? "").trim();
    if (!reason) {
      setSaveError("Enter a reason before saving the change.");
      return;
    }

    const date = String(data.get("effectiveDate") ?? "") || null;
    const saved = personnelAction === "END"
      ? await saveChange("/api/personnel/assignments", { operation: "END", assignmentId: endingAssignmentId, endedAt: date, reason }, {
        saving: "Ending job assignment…",
        success: "Job assignment ended.",
        failure: "Job assignment could not be ended.",
      })
      : await saveChange("/api/personnel", { operation: "SET_STATUS", employeeId: employee.id, targetStatus: personnelAction, effectiveDate: date, reason }, {
        saving: "Changing employee status…",
        success: `Employee ${employee.employeeNumber} is now ${employeeStatusLabel[personnelAction].toLowerCase()}.`,
        failure: "Personnel status could not be changed.",
      });
    if (saved) {
      setPersonnelAction("");
      setEndingAssignmentId("");
    }
  }

  const canAssignJob = activeEmployees.length > 0 && activeJobs.length > 0;
  const sections = [
    { id: "library" as const, label: "Personnel library", description: "Search, browse, and manage governed personnel records." },
    ...(canManage ? [
      { id: "employee" as const, label: "Add employee", description: "Create a governed employee identity separate from login accounts." },
      { id: "assignments" as const, label: "Job assignments", description: "Assign approved job descriptions and preserve assignment history." },
      { id: "jobs" as const, label: "Job descriptions", description: "Configure governed job codes, titles, and summaries." },
    ] : []),
  ];

  return <section className="workspace-section" aria-labelledby="personnel-management-heading">
    <div className="section-heading"><div><p className="eyebrow">Personnel</p><h2 id="personnel-management-heading">Personnel management</h2></div></div>
    <nav className="module-subnav" aria-label="Personnel management sections">{sections.map((item) => <button key={item.id} type="button" className={section === item.id ? "active" : ""} disabled={busy} aria-current={section === item.id ? "page" : undefined} onClick={() => { setPreselectedEmployeeId(""); setSection(item.id); if (item.id === "library" && !loading && !refreshRequired) void refresh(); }}><strong>{item.label}</strong><span>{item.description}</span></button>)}</nav>
    <div role="status">{pending || (loading ? "Loading personnel records…" : notice)}</div>
    {saveError && <p role="alert">{saveError}</p>}
    {loadError && !refreshRequired && <div><p role="alert">{loadError}</p><button type="button" onClick={() => void refresh()}>Retry loading personnel</button></div>}

    {section === "library" && <div className="module-section-stack">
      <div className="section-heading"><h3>Personnel library</h3></div>
      {focusedEmployeeId&&<div className="notice" role="status"><strong>Linked employee</strong><p>Showing the exact employee from your report.</p><button type="button" disabled={busy} onClick={()=>{setFocusedEmployeeId("");setQuery("");setManagedEmployeeId("");setPersonnelAction("");setEndingAssignmentId("");}}>Show all personnel</button></div>}
      <label>Search personnel<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Employee number, name, or status" /></label>
      <div className="table-wrap"><table>
        <thead><tr><th>Employee</th><th>Name</th><th>Status</th><th>Hire date</th><th>Active assignments</th>{canManage && <th>Actions</th>}</tr></thead>
        <tbody>
          {visibleEmployees.map((employee) => {
            const active = activeAssignmentsByEmployee.get(employee.id) ?? [];
            const canOpenActions = canManage && (employee.status !== "TERMINATED" || active.length > 0);
            const open = canOpenActions && managedEmployeeId === employee.id;
            const controlsId = `employee-actions-${employee.id}`;
            const endingAssignment = active.find((assignment) => assignment.id === endingAssignmentId);
            return <Fragment key={employee.id}>
              <tr>
                <th scope="row">{employee.employeeNumber}</th>
                <td>{employee.lastName}, {employee.firstName}</td>
                <td>{employeeStatusLabel[employee.status]}{employee.terminationDate ? ` · ${formatDateOnly(employee.terminationDate)}` : ""}</td>
                <td>{formatDateOnly(employee.hireDate)}</td>
                <td>{active.length ? active.map((assignment) => (
                  `${jobById.get(assignment.jobDescriptionId)?.code ?? assignment.jobDescriptionId}${assignment.isPrimary ? " (Primary)" : ""}`
                )).join(", ") : "—"}</td>
                {canManage && <td>{canOpenActions ? <button type="button" aria-label={`Manage ${employee.firstName} ${employee.lastName} (${employee.employeeNumber})`}
                  aria-expanded={open} aria-controls={open ? controlsId : undefined} disabled={busy}
                  onClick={() => selectEmployeeToManage(employee.id)}>Manage</button> : "—"}</td>}
              </tr>
              {open && <tr id={controlsId}><td colSpan={6}>
                {employee.status === "ACTIVE" && activeJobs.length > 0 && <button type="button" disabled={writesDisabled}
                  onClick={() => { setPreselectedEmployeeId(employee.id); setSection("assignments"); }}>Assign a job</button>}
                <form className="admin-form" onSubmit={(event) => void applyPersonnelAction(event, employee)}>
                  <label>Action<select value={personnelAction} disabled={writesDisabled} onChange={(event) => {
                    setPersonnelAction(event.target.value as PersonnelAction);
                    setEndingAssignmentId("");
                    setSaveError("");
                  }}>
                    <option value="">Choose an action</option>
                    {employee.status === "INACTIVE" && <option value="ACTIVE">{personnelActionLabel.ACTIVE}</option>}
                    {employee.status === "ACTIVE" && <option value="INACTIVE">{personnelActionLabel.INACTIVE}</option>}
                    {employee.status !== "TERMINATED" && <option value="TERMINATED">{personnelActionLabel.TERMINATED}</option>}
                    {active.length > 0 && <option value="END">{personnelActionLabel.END}</option>}
                  </select></label>
                  {personnelAction === "END" && <label>Assignment<select value={endingAssignmentId} disabled={writesDisabled} required
                    onChange={(event) => setEndingAssignmentId(event.target.value)}>
                    <option value="">Select assignment</option>
                    {active.map((assignment) => <option key={assignment.id} value={assignment.id}>
                      {jobById.get(assignment.jobDescriptionId)?.title ?? "Job assignment"} · {formatDateOnly(assignment.assignedAt)}
                    </option>)}
                  </select></label>}
                  {(personnelAction === "TERMINATED" || personnelAction === "END") && <label>
                    {personnelAction === "TERMINATED" ? "Termination date" : "End date"}
                    <input key={endingAssignmentId || personnelAction} name="effectiveDate" type="date" min={endingAssignment?.assignedAt.slice(0, 10)} disabled={writesDisabled} required />
                  </label>}
                  {personnelAction && <>
                    <label>Reason<textarea key={endingAssignmentId || personnelAction} name="reason" required maxLength={1000} rows={2} disabled={writesDisabled} /></label>
                    <button type="submit" disabled={writesDisabled || (personnelAction === "END" && !endingAssignment)}>{personnelActionLabel[personnelAction]}</button>
                  </>}
                </form>
              </td></tr>}
            </Fragment>;
          })}
          {!loading && !loadError && !visibleEmployees.length && <tr><td colSpan={canManage ? 6 : 5}>
            {focusedEmployeeId?"The linked employee is unavailable or does not match the current search.":employees.length ? "No personnel match the current search." : "No governed personnel records have been created."}
          </td></tr>}
        </tbody>
      </table></div>
    </div>}

    {section === "employee" && canManage && <div className="module-section-stack"><div className="section-heading"><div><h3>Add employee</h3><p>Create a governed employee identity independently from application login accounts.</p></div></div><form onSubmit={createEmployee} className="admin-form"><label>Employee number<input name="employeeNumber" disabled={writesDisabled} maxLength={80} required /></label><label>First name<input name="firstName" disabled={writesDisabled} maxLength={120} required /></label><label>Last name<input name="lastName" disabled={writesDisabled} maxLength={120} required /></label><label>Hire date<input name="hireDate" disabled={writesDisabled} type="date" /></label><button type="submit" disabled={writesDisabled}>Create employee</button></form></div>}

    {section === "assignments" && canManage && <div className="module-section-stack"><div className="section-heading"><div><h3>Job assignments</h3><p>Assign an active job description to an active employee while retaining historical assignment evidence.</p></div></div>{!loading && !loadError && !canAssignJob && <p>Add an active employee and an active job description before creating an assignment.</p>}<form onSubmit={createAssignment} className="admin-form"><label>Employee<select ref={assignmentEmployeeSelect} name="employeeId" disabled={writesDisabled} defaultValue={preselectedEmployeeId} required><option value="" disabled>Select employee</option>{activeEmployees.map((employee) => <option key={employee.id} value={employee.id}>{employee.employeeNumber} · {employee.lastName}, {employee.firstName}</option>)}</select></label><label>Job description<select name="jobDescriptionId" disabled={writesDisabled} defaultValue="" required><option value="" disabled>Select job</option>{activeJobs.map((job) => <option key={job.id} value={job.id}>{job.code} · {job.title}</option>)}</select></label><label>Assigned date<input name="assignedAt" disabled={writesDisabled} type="date" required /></label><label><input name="isPrimary" disabled={writesDisabled} type="checkbox" /> Primary assignment</label><button type="submit" disabled={writesDisabled || !canAssignJob}>Create job assignment</button></form></div>}

    {section === "jobs" && canManage && <div className="module-section-stack"><div className="section-heading"><div><h3>Job descriptions</h3><p>Configure governed job descriptions used by personnel assignments.</p></div></div><form onSubmit={createJob} className="admin-form"><label>Job code<input name="code" disabled={writesDisabled} maxLength={40} required /></label><label>Job title<input name="title" disabled={writesDisabled} maxLength={200} required /></label><label>Summary<textarea name="summary" disabled={writesDisabled} maxLength={2000} /></label><button type="submit" disabled={writesDisabled}>Create job description</button></form></div>}
  </section>;
}
