"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { SiteAllowance } from "@/lib/billing/site-capacity";
import { classifyPresetRole, roleUsesOnlyOrganizationScope, sameRolePermissions, tenantRolePresets } from "@/lib/security/tenant-role-presets";
import { RecoveryAdministration } from "./recovery-administration";
import { AuditHistory } from "./audit-history";
import { MembershipAdministration } from "./membership-administration";
import { NotificationDeliveryAdministration } from "./notification-delivery-administration";
import { WorkflowTemplateAdministration } from "./workflow-template-administration";
import { TrainingEmployeeLinkAdministration } from "./training-employee-link-administration";

type AdminSection = "overview" | "organization" | "access" | "memberships" | "documents" | "workflows" | "notifications" | "audit";
type RoleAssignment = { userId: string; roleId: string; scopeType: "ORGANIZATION" | "SITE" | "DEPARTMENT"; scopeId: string | null; assignedAt: string; assignedBy: string | null };
type AdminData = { siteAllowance?: SiteAllowance; recoveryActions?: Array<"verify" | "revoke" | "reset">; canLinkTrainingEmployees?: boolean; organization: { displayName: string; loginCode: string }; sites: Array<{ id: string; name: string; active: boolean }>; departments: Array<{ id: string; name: string; siteId: string | null; active: boolean }>; users: Array<{ id: string; email: string; firstName: string; lastName: string; status: string; canChangeAccess?: boolean; canRevokeRoles?: boolean }>; roles: Array<{ id: string; name: string; permissions: Array<{ permission: { key: string } }> }>; permissions: Array<{ key: string; description: string | null }>; documentTypes: Array<{ id: string; code: string; name: string; reviewMonths: number | null; active: boolean }>; roleAssignments: RoleAssignment[] };

function permissionDescription(permission: { key: string; description: string | null }) {
  if (permission.description) return permission.description;
  const known: Record<string, string> = {
    "document.read": "View controlled documents and their version history.",
    "document.create": "Create and edit draft controlled documents.",
    "document.revise": "Create a successor revision from an existing controlled version.",
    "document.submit": "Submit a draft into controlled review.",
    "document.review": "Participate in controlled document review.",
    "document.review.complete": "Complete an assigned controlled-document review stage.",
    "document.review.manage": "Manage controlled-document review assignments and workflow progression.",
    "document.approve": "Approve a controlled document using the approved signature workflow.",
    "document.make_effective": "Make an approved version effective.",
    "document.retire": "Retire a controlled document version.",
    "document.distribute": "Create governed acknowledgment distributions.",
    "document.acknowledge": "Complete assigned read-and-understand acknowledgments.",
    "document.export": "Export an exact controlled document version with audit evidence.",
    "document.delete": "Archive eligible unlinked file objects; controlled history is not deleted.",
    "administration.manage": "Manage organization configuration, users, roles, sites, and departments.",
    "audit.read": "View append-only audit history.",
    "notification.manage": "Manage notification delivery diagnostics and operations.",
  };
  return known[permission.key] ?? permission.key;
}

function scopePayload(value: string) {
  if (value === "ORGANIZATION") return { scopeType: "ORGANIZATION", scopeId: null };
  const [scopeType, scopeId] = value.split(":", 2);
  return { scopeType, scopeId };
}

export function AccessAdministration({initialSection="overview"}:{initialSection?:AdminSection}={}) {
  const [roleName, setRoleName] = useState(""), [rolePermissions, setRolePermissions] = useState<string[]>([]);
  const [rolePreset, setRolePreset] = useState("");
  const [assignmentUserId, setAssignmentUserId] = useState("");
  const assignmentRoleInput = useRef<HTMLSelectElement>(null);
  const [assignmentRoleId, setAssignmentRoleId] = useState("");
  const [assignmentScope, setAssignmentScope] = useState("");
  const [showTemporaryPassword, setShowTemporaryPassword] = useState(false), [passwordMismatch, setPasswordMismatch] = useState(false);
  const [userSearch, setUserSearch] = useState("");
  const [structureSearch,setStructureSearch]=useState(""),[structureSite,setStructureSite]=useState(""),[structureStatus,setStructureStatus]=useState("ACTIVE");
  const [departmentSite,setDepartmentSite]=useState("");
  const departmentName=useRef<HTMLInputElement>(null);
  const siteName=useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const [pendingOperation, setPendingOperation] = useState<string | null>(null), [actionFeedback, setActionFeedback] = useState<{ kind: "success" | "error"; message: string } | null>(null);
  const [data, setData] = useState<AdminData | null>(null), [error, setError] = useState(""), [notice, setNotice] = useState(""), [section, setSection] = useState<AdminSection>(initialSection), [platformAccess, setPlatformAccess] = useState(false);
  async function load() { const response = await fetch("/api/admin"); const body = await response.json().catch(() => null); if (response.ok && body?.data) { setData(body.data); setError(""); } else throw new Error(body?.error ?? "Administration could not be loaded."); }
  useEffect(() => { let active = true; fetch("/api/admin").then(async (response) => ({ response, body: await response.json().catch(() => null) })).then(({ response, body }) => { if (!active) return; if (response.ok) setData(body.data); else setError(body?.error ?? "Administration could not be loaded."); }).catch(() => { if (active) setError("Administration could not be loaded."); }); return () => { active = false; }; }, []);
  useEffect(() => { let active = true; fetch("/api/platform/me", { cache: "no-store" }).then((response) => { if (active) setPlatformAccess(response.ok); }).catch(() => { if (active) setPlatformAccess(false); }); return () => { active = false; }; }, []);
  async function command(payload: Record<string, unknown>) {
    if (inFlight.current) return;
    inFlight.current = true;
    const operation = String(payload.operation ?? "Change");
    setPendingOperation(operation);
    setActionFeedback(null);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/commands", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        const details = Array.isArray(body?.details) ? body.details.map((item: { field?: string; message?: string }) => `${item.field || "Request"}: ${item.message || "Invalid value"}`).join("; ") : "";
        const message = [body?.error ?? "Change could not be completed.", details].filter(Boolean).join(" — ");
        setError(message);
        setActionFeedback({ kind: "error", message });
        return;
      }
      if (["CREATE_ROLE", "PREPARE_ROLE_PRESET"].includes(operation) && typeof body?.data?.entityId === "string") {
        setAssignmentRoleId(body.data.entityId);
        setAssignmentScope("");
        setRolePreset("");
        setRoleName("");
        setRolePermissions([]);
      }
      if(operation==="CREATE_DEPARTMENT"&&departmentName.current)departmentName.current.value="";
      if(operation==="CREATE_SITE"&&siteName.current)siteName.current.value="";
      const label = operation.replaceAll("_", " ").toLowerCase();
      const message = operation === "PREPARE_ROLE_PRESET"
        ? "Role prepared. Choose the user and scope in Assign role. No access has been granted."
        : operation === "CREATE_ROLE"
        ? "Role created. Choose a user in Assign role to grant access."
        : operation === "SET_USER_ACCESS_STATUS"
          ? payload.status === "ACTIVE" ? "Account access restored." : "Account deactivated and sessions ended."
          : operation === "ASSIGN_ROLE" ? payload.expectedAssignedAt ? "Role scope updated." : "Role assigned."
            : operation === "REVOKE_ROLE" ? "Role removed. The change was audited."
              : `Successfully completed: ${label}. The change was audited.`;
      setNotice(message);
      setActionFeedback({ kind: "success", message });
      try { await load(); } catch { setActionFeedback({ kind: "error", message: `The ${label} request succeeded, but the administration list could not refresh. Reload to verify.` }); }
    } catch {
      const message = "Unable to confirm the result due to a connection error. Refresh the list before trying again to avoid duplicates.";
      setError(message);
      setActionFeedback({ kind: "error", message });
    } finally {
      inFlight.current = false;
      setPendingOperation(null);
    }
  }
  function form(operation: string, fields: (form: FormData) => Record<string, unknown>) {
    return (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (pendingOperation) return;
      const formData = new FormData(event.currentTarget);
      void command({ operation, ...fields(formData) });
    };
  }
  if (!data) return <section className="panel documents-panel"><p>{error || "Loading access administration…"}</p></section>;

  const sections: Array<{ id: AdminSection; label: string; description: string }> = [
    { id: "overview", label: "Overview", description: "Choose an administration workspace." },
    { id: "organization", label: "Organization", description: "Sites and departments." },
    { id: "access", label: "Users & access", description: "Users, roles, permissions, and assignments." },
    { id: "memberships", label: "Memberships", description: "Authoritative site and department memberships." },
    { id: "documents", label: "Document configuration", description: "Document types and review intervals." },
    { id: "workflows", label: "Workflow templates", description: "Immutable, versioned review-stage definitions." },
    { id: "notifications", label: "Notifications", description: "Delivery monitoring and governed recovery actions." },
    { id: "audit", label: "Audit trail", description: "Append-only administration history." },
  ];

  const roleById = new Map(data.roles.map((role) => [role.id, role]));
  const availablePermissionKeys = new Set(data.permissions.map(permission => permission.key));
  const selectedPreset = tenantRolePresets.find(item => item.name === rolePreset);
  const exactPreset = selectedPreset && roleName === selectedPreset.name && sameRolePermissions(rolePermissions, selectedPreset.permissions) ? selectedPreset : undefined;
  const presetState = exactPreset ? classifyPresetRole(exactPreset, data.roles.map(role => ({ id: role.id, name: role.name, permissions: role.permissions.map(item => item.permission.key) }))) : undefined;
  const assignmentRole = roleById.get(assignmentRoleId);
  const organizationScopeOnly = roleUsesOnlyOrganizationScope(
    assignmentRole?.permissions.map(({ permission }) => permission.key) ?? [],
  );
  const scopeTarget = organizationScopeOnly ? "ORGANIZATION" : assignmentScope;
  const currentAssignment = data.roleAssignments.find(({ userId, roleId }) => userId === assignmentUserId && roleId === assignmentRoleId);
  const currentScope = currentAssignment?.scopeType === "ORGANIZATION" ? "ORGANIZATION"
    : currentAssignment ? `${currentAssignment.scopeType}:${currentAssignment.scopeId}` : "";
  const canSubmitAssignment = pendingOperation === null && assignmentUserId && assignmentRole && scopeTarget && scopeTarget !== currentScope;
  const userById = new Map(data.users.map((user) => [user.id, user]));
  const normalizedSearch = userSearch.trim().toLowerCase();
  const visibleUsers = data.users.filter(user =>
    `${user.firstName} ${user.lastName} ${user.email}`.toLowerCase().includes(normalizedSearch),
  );
  const sites = data.sites;
  const activeSiteCount = sites.filter(site => site.active).length;
  const siteAllowance = data.siteAllowance;
  const siteLimitReached = siteAllowance?.status === "LIMITED" && activeSiteCount >= siteAllowance.allowance;
  const siteCapacityUnavailable = siteAllowance?.status === "UNAVAILABLE";
  const showSiteAllowance = siteAllowance?.status === "LIMITED" || siteCapacityUnavailable;
  const departments = data.departments;
  const structureTerm=structureSearch.trim().toLowerCase();
  const matchesStatus=(active:boolean)=>structureStatus==="ALL"||active===(structureStatus==="ACTIVE");
  const visibleSites=sites.filter(site=>matchesStatus(site.active)&&(!structureSite||structureSite===site.id)&&
    (site.name.toLowerCase().includes(structureTerm)||departments.some(d=>d.siteId===site.id&&d.name.toLowerCase().includes(structureTerm))));
  const visibleDepartments=departments.filter(department=>matchesStatus(department.active)&&
    (!structureSite||structureSite==="ORGANIZATION"&&department.siteId===null||department.siteId===structureSite)&&
    `${department.name} ${sites.find(site=>site.id===department.siteId)?.name??"Organization-wide"}`.toLowerCase().includes(structureTerm));
  function scopeLabel(assignment: RoleAssignment) {
    if (assignment.scopeType === "ORGANIZATION") return "Entire organization";
    if (assignment.scopeType === "SITE") return `Site · ${sites.find((site) => site.id === assignment.scopeId)?.name ?? "Unknown site"}`;
    return `Department · ${departments.find((department) => department.id === assignment.scopeId)?.name ?? "Unknown department"}`;
  }

  return <>
    <section className="panel documents-panel admin-hub">
      <div className="panel-header"><div><h2>Administration</h2><p>{data.organization.displayName} · {data.organization.loginCode}</p></div></div>
      {error && <div className="detail-error" role="alert">{error}</div>}{notice && <div className="detail-notice">{notice}</div>}
      {(pendingOperation || actionFeedback) && <div role={actionFeedback?.kind === "error" ? "alert" : "status"} aria-live="polite" style={{ position: "fixed", right: 20, bottom: 20, zIndex: 1000, maxWidth: 420, padding: "14px 18px", borderRadius: 10, border: "1px solid #cbd5e1", boxShadow: "0 8px 24px #0002", background: actionFeedback?.kind === "error" ? "#fff1f2" : "#eff6ff", color: "#172554" }}>
        <strong>{pendingOperation ? "Processing…" : actionFeedback?.kind === "error" ? "Action needs attention" : "Action completed"}</strong>
        <p style={{ margin: "6px 0 0" }}>{pendingOperation ? "Please wait. Do not submit again." : actionFeedback?.message}</p>
        {!pendingOperation && <button type="button" className="secondary-button" onClick={() => setActionFeedback(null)} style={{ marginTop: 8 }}>Dismiss</button>}
      </div>}
      <nav className="section-nav" aria-label="Administration sections">{sections.map((item) => <button type="button" key={item.id} className={section === item.id ? "active" : ""} aria-current={section === item.id ? "page" : undefined} onClick={() => setSection(item.id)}>{item.label}</button>)}</nav>

      {section === "overview" && <section className="detail-section" aria-labelledby="setup-heading">
        <h3 id="setup-heading">Laboratory setup</h3>
        <p>Review the recorded configuration. These counts are not a compliance or release determination.</p>
        <div className="admin-overview-grid">
          <button type="button" className="admin-overview-card" onClick={() => setSection("organization")}><strong>Sites & departments</strong><span>{activeSiteCount} active sites · {departments.filter(item => item.active).length} active departments</span></button>
          <button type="button" className="admin-overview-card" onClick={() => setSection("access")}><strong>Accounts & access</strong><span>{data.users.filter(user => user.status === "ACTIVE").length} active accounts · {data.roleAssignments.length} role assignments</span></button>
          <button type="button" className="admin-overview-card" onClick={() => setSection("memberships")}><strong>Review memberships</strong><span>Verify site and department access separately from role assignments.</span></button>
          <button type="button" className="admin-overview-card" onClick={() => setSection("documents")}><strong>Document configuration</strong><span>{data.documentTypes.filter(item => item.active).length} active document types</span></button>
        </div>
        <a href="/help?context=administration">Administration guidance</a>
      </section>}

      {section === "overview" && <div className="admin-overview-grid">{sections.filter((item) => !["overview", "organization", "access", "memberships", "documents"].includes(item.id)).map((item) => <button type="button" className="admin-overview-card" key={item.id} onClick={() => setSection(item.id)}><strong>{item.label}</strong><span>{item.description}</span></button>)}{platformAccess ? <a className="admin-overview-card" href="/platform"><strong>Platform Administration</strong><span>Open the separate Trace control plane for Help &amp; User Manual and other platform-governed functions.</span></a> : null}</div>}

      {section === "organization" && <div className="admin-section-stack"><div className="section-heading"><h3>Organization</h3><p>Maintain the controlled site and department structure.</p></div><div className="template-layout">
        <form className="template-form" onSubmit={form("CREATE_SITE", (f) => ({ name: String(f.get("name")) }))}>
          <strong>Add site</strong>
          {showSiteAllowance && <div id="site-capacity" aria-live="polite">
            {siteAllowance?.status === "LIMITED" && <p>{activeSiteCount} of {siteAllowance.allowance} contracted sites active.</p>}
            {(siteLimitReached || siteCapacityUnavailable) && <>
              <p>{siteCapacityUnavailable ? "Site allowance is unavailable." : "Site allowance reached."} Ask your Trace QMS administrator to review the subscription.</p>
              <button type="button" className="secondary-button" onClick={() => void load().catch(() => setError("Site allowance could not be refreshed."))}>Refresh site allowance</button>
            </>}
          </div>}
          <label>Name<input ref={siteName} name="name" required maxLength={120}/></label>
          <button type="submit" className="primary-button" aria-describedby={showSiteAllowance ? "site-capacity" : undefined}
            disabled={pendingOperation !== null || siteLimitReached || siteCapacityUnavailable}>Create site</button>
        </form>
        <form className="template-form" onSubmit={form("CREATE_DEPARTMENT", (f) => ({ name: String(f.get("name")), siteId: String(f.get("siteId")) || null }))}><strong>Add department</strong><label>Name<input ref={departmentName} name="name" required maxLength={120}/></label><label>Site<select name="siteId" value={departmentSite} onChange={e=>setDepartmentSite(e.target.value)}><option value="">Organization-wide</option>{data.sites.filter(site=>site.active).map((site) => <option value={site.id} key={site.id}>{site.name}</option>)}</select></label><button type="submit" className="primary-button" disabled={pendingOperation !== null}>Create department</button></form>
      </div>
      <section className="detail-section" aria-label="Site and department register">
        <h3>Sites and departments</h3>
        <div className="admin-form"><label>Search structure<input type="search" value={structureSearch} onChange={e=>setStructureSearch(e.target.value)} placeholder="Site or department name"/></label>
          <label>Site<select value={structureSite} onChange={e=>setStructureSite(e.target.value)}><option value="">All sites</option><option value="ORGANIZATION">Organization-wide departments</option>{sites.map(site=><option key={site.id} value={site.id}>{site.name}</option>)}</select></label>
          <label>Status<select value={structureStatus} onChange={e=>setStructureStatus(e.target.value)}><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option><option value="ALL">All</option></select></label></div>
        <p>{activeSiteCount} active sites · {departments.filter(d=>d.active).length} active departments</p>
        <div className="table-wrap"><table><caption>Sites</caption><thead><tr><th>Site</th><th>Status</th><th>Active departments</th><th>Action</th></tr></thead><tbody>
          {visibleSites.map(site=><tr key={site.id}><td>{site.name}</td><td>{site.active?"Active":"Inactive"}</td><td>{departments.filter(d=>d.active&&d.siteId===site.id).length}</td><td>{site.active&&<button type="button" disabled={pendingOperation!==null} onClick={()=>{setDepartmentSite(site.id);departmentName.current?.focus();}}>Add department here</button>}</td></tr>)}
          {!visibleSites.length&&<tr><td colSpan={4}>No matching sites.</td></tr>}</tbody></table></div>
        <div className="table-wrap"><table><caption>Departments</caption><thead><tr><th>Department</th><th>Site</th><th>Status</th></tr></thead><tbody>
          {visibleDepartments.map(department=><tr key={department.id}><td>{department.name}</td><td>{department.siteId?sites.find(site=>site.id===department.siteId)?.name??"Unavailable":"Organization-wide"}</td><td>{department.active?"Active":"Inactive"}</td></tr>)}
          {!visibleDepartments.length&&<tr><td colSpan={3}>No matching departments.</td></tr>}</tbody></table></div>
      </section></div>}

      {section === "access" && <div className="admin-section-stack"><div className="section-heading"><h3>Users &amp; access</h3><p>Create accounts, define least-privilege roles, and assign scoped access.</p></div><div className="template-layout">
        <form method="post" className="template-form" onSubmit={(event) => {
          event.preventDefault();
          const element = event.currentTarget;
          const fields = new FormData(element);
          const password = String(fields.get("temporaryPassword") ?? "");
          const confirmation = String(fields.get("confirmTemporaryPassword") ?? "");
          if (password !== confirmation) { setPasswordMismatch(true); return; }
          setPasswordMismatch(false);
          void command({ operation: "CREATE_USER", email: String(fields.get("email")), firstName: String(fields.get("firstName")), lastName: String(fields.get("lastName")), temporaryPassword: password });
          element.reset();
          setShowTemporaryPassword(false);
        }}>
          <strong>Add user</strong>
          <label>First name<input name="firstName" required /></label>
          <label>Last name<input name="lastName" required /></label>
          <label>Email<input name="email" type="email" required /></label>
          <label>Temporary password
            <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input name="temporaryPassword" type={showTemporaryPassword ? "text" : "password"} minLength={12} required autoComplete="new-password" onChange={() => setPasswordMismatch(false)} style={{ flex: 1, minWidth: 0 }} />
              <button type="button" className="secondary-button" aria-label={showTemporaryPassword ? "Hide passwords" : "Show passwords"} aria-pressed={showTemporaryPassword} onClick={() => setShowTemporaryPassword((value) => !value)}>{showTemporaryPassword ? "Hide" : "Show"}</button>
            </span>
          </label>
          <label>Confirm temporary password
            <input name="confirmTemporaryPassword" type={showTemporaryPassword ? "text" : "password"} minLength={12} required autoComplete="new-password" aria-invalid={passwordMismatch} aria-describedby={passwordMismatch ? "temporary-password-error" : undefined} onChange={() => setPasswordMismatch(false)} />
          </label>
          {passwordMismatch && <p id="temporary-password-error" className="detail-error" role="alert">Passwords do not match. Please enter the same password in both fields.</p>}
          <button type="submit" className="primary-button" disabled={pendingOperation !== null}>Create user</button>
        </form>
        <form className="template-form" onSubmit={event => {
          event.preventDefault();
          if (presetState?.kind === "CONFLICT") return;
          if (exactPreset) void command({ operation: "PREPARE_ROLE_PRESET", presetName: exactPreset.name });
          else void command({ operation: "CREATE_ROLE", name: roleName, permissionKeys: rolePermissions });
        }}>
          <strong>Add role</strong>
          <label>Role preset (optional)
            <select value={rolePreset} onChange={event => {
              const preset = tenantRolePresets.find(item => item.name === event.currentTarget.value);
              setRolePreset(preset?.name ?? "");
              if (preset && preset.permissions.every(key => availablePermissionKeys.has(key))) {
                setRoleName(preset.name);
                setRolePermissions([...preset.permissions]);
              }
            }}>
              <option value="">Select a preset or configure manually</option>
              {tenantRolePresets.map(preset => {
                const available = preset.permissions.every(key => availablePermissionKeys.has(key));
                return <option key={preset.name} value={preset.name} disabled={!available}>{preset.name}{!available && " · unavailable"}</option>;
              })}
            </select>
          </label>
          <label>Name<input name="name" value={roleName} onChange={(event) => setRoleName(event.target.value)} required /></label>
          {rolePermissions.length > 0 && rolePermissions.length <= 6 && <p>
            <strong>Selected permissions</strong> · {rolePermissions.join(", ")}
          </p>}
          <details className="workspace-disclosure">
            <summary>Permissions · {rolePermissions.length} selected</summary>
            <fieldset className="role-permissions workspace-disclosure-content">
              <legend>Role permissions</legend>
              <div className="role-permission-columns">
                {Array.from(new Set(data.permissions.map((permission) => permission.key.split(".")[0]))).map((category) => (
                  <div key={category} className="role-permission-group">
                    <h4>{category.replaceAll("_", " ")}</h4>
                    <div className="role-permission-options">
                      {data.permissions.filter((permission) => permission.key.split(".")[0] === category).map((permission) => (
                        <label key={permission.key} className="role-permission-option">
                          <input
                            type="checkbox"
                            name="permissionKeys"
                            value={permission.key}
                            checked={rolePermissions.includes(permission.key)}
                            onChange={(event) => setRolePermissions((current) => event.target.checked ? [...current, permission.key] : current.filter((key) => key !== permission.key))}
                          />
                          <span>
                            <strong>{permission.key}</strong>
                            <small>{permissionDescription(permission)}</small>
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </fieldset>
          </details>
          {exactPreset && <p>{roleUsesOnlyOrganizationScope(exactPreset.permissions) ? "Organization-wide scope required. " : "Choose the smallest applicable scope. "}{presetState?.kind === "CONFLICT" ? "An existing role has this name but different permissions. Choose a different custom name or review the existing role." : "Preparing a role does not assign it to anyone."}</p>}
          <button type="submit" className="primary-button" disabled={pendingOperation !== null || rolePermissions.length === 0 || presetState?.kind === "CONFLICT"}>{presetState?.kind === "REUSE" ? "Use existing role" : exactPreset ? "Prepare preset role" : "Create custom role"}</button>
        </form>
        <form className="template-form" aria-labelledby="assign-role-heading" onSubmit={event => {
          event.preventDefault();
          if (!canSubmitAssignment) return;
          void command({
            operation: "ASSIGN_ROLE", userId: assignmentUserId, roleId: assignmentRoleId, ...scopePayload(scopeTarget),
            expectedAssignedAt: currentAssignment?.assignedAt ?? null,
          });
        }}>
          <strong id="assign-role-heading">Assign role</strong>
          <label>User<select name="userId" value={assignmentUserId} onChange={event => {
            setAssignmentUserId(event.target.value);
            setAssignmentScope("");
          }} required>
            <option value="" disabled>Select a user</option>
            {data.users.map(user => <option value={user.id} key={user.id}>{user.firstName} {user.lastName} · {user.email}</option>)}
          </select></label>
          <label>Role<select ref={assignmentRoleInput} name="roleId" required value={assignmentRoleId} onChange={event => {
            setAssignmentRoleId(event.target.value);
            setAssignmentScope("");
          }}>
            <option value="" disabled>Select a role</option>
            {data.roles.map(role => <option value={role.id} key={role.id}>{role.name}</option>)}
          </select></label>
          {currentAssignment && <p>Current scope · {scopeLabel(currentAssignment)}</p>}
          <label>Scope<select name="scopeTarget" required value={scopeTarget} onChange={event => setAssignmentScope(event.target.value)}>
            {!organizationScopeOnly && <option value="" disabled>Select a scope</option>}
            <option value="ORGANIZATION">Entire organization</option>
            {!organizationScopeOnly && <>
              {data.sites.filter(site => site.active).map(site => <option value={`SITE:${site.id}`} key={`site-${site.id}`}>Site · {site.name}</option>)}
              {data.departments.filter(department => department.active).map(department =>
                <option value={`DEPARTMENT:${department.id}`} key={`department-${department.id}`}>Department · {department.name}</option>,
              )}
            </>}
          </select></label>
          <p>{organizationScopeOnly ? "This role requires organization-wide scope." : "Choose the smallest scope required."}</p>
          <button type="submit" className="primary-button" disabled={!canSubmitAssignment}>
            {currentAssignment ? "Update scope" : "Assign role"}
          </button>
        </form>
      </div>
      {section === "access" && <RecoveryAdministration users={data.users} actions={data.recoveryActions ?? []} />}
      {data.canLinkTrainingEmployees && <TrainingEmployeeLinkAdministration users={data.users} />}
      <div className="detail-section">
        <h3>User accounts</h3>
        <label>Find a user<input type="search" value={userSearch} onChange={(event) => setUserSearch(event.target.value)} placeholder="Name or email" /></label>
        {visibleUsers.length === 0 && <p>{data.users.length ? "No users match your search." : "No user accounts yet."}</p>}
        {visibleUsers.map((user) => {
          const assignments = data.roleAssignments.filter((assignment) => assignment.userId === user.id);
          const effectivePermissions = [...new Set(assignments.flatMap((assignment) =>
            roleById.get(assignment.roleId)?.permissions.map((item) => item.permission.key) ?? [],
          ))].sort();
          const isActive = user.status === "ACTIVE";
          const statusLabel = user.status.charAt(0) + user.status.slice(1).toLowerCase();
          const accessAction = isActive ? "Deactivate account" : "Restore access";
          return <details className="template-form" key={user.id}>
            <summary><strong>{user.firstName} {user.lastName}</strong> · {statusLabel} · {user.email}</summary>
            {user.canChangeAccess && <details key={user.status}>
              <summary>{accessAction}</summary>
              <form onSubmit={form("SET_USER_ACCESS_STATUS", (fields) => ({
                userId: user.id, status: isActive ? "INACTIVE" : "ACTIVE", reason: String(fields.get("reason")),
              }))}>
                <p>{isActive ? "Ends current sessions and blocks sign-in." : "Restores the existing role assignments and requires a new sign-in."}</p>
                <label>Reason<textarea name="reason" required maxLength={500} rows={2} /></label>
                <button type="submit" className="secondary-button" disabled={pendingOperation !== null}>{accessAction}</button>
              </form>
            </details>}
            <button type="button" className="secondary-button" disabled={pendingOperation !== null} onClick={() => {
              setAssignmentUserId(user.id);
              setAssignmentRoleId("");
              setAssignmentScope("");
              assignmentRoleInput.current?.focus();
            }}>Assign role</button>
            {assignments.length === 0 ? <p>No role assignments.</p> : <div className="table-scroll">
              <table>
                <thead><tr><th>Role</th><th>Scope</th><th>Assigned</th><th>Assigned by</th>
                  {user.canRevokeRoles && <th>Actions</th>}
                </tr></thead>
                <tbody>{assignments.map((assignment) => {
                  const assigner = assignment.assignedBy ? userById.get(assignment.assignedBy) : null;
                  const roleName = roleById.get(assignment.roleId)?.name ?? "Unknown role";
                  return <tr key={assignment.roleId}>
                    <td>{roleName}</td>
                    <td>{scopeLabel(assignment)}</td>
                    <td>{new Date(assignment.assignedAt).toLocaleString()}</td>
                    <td>{assigner ? `${assigner.firstName} ${assigner.lastName}` : "System / historical"}</td>
                    {user.canRevokeRoles && <td>
                      <details key={assignment.assignedAt}>
                        <summary aria-label={`Remove role ${roleName}`}>Remove role</summary>
                        <form onSubmit={form("REVOKE_ROLE", fields => ({
                          userId: user.id, roleId: assignment.roleId, expectedAssignedAt: assignment.assignedAt,
                          reason: String(fields.get("reason")),
                        }))}>
                          <label>Reason<textarea name="reason" required maxLength={500} rows={2} /></label>
                          <button type="submit" className="secondary-button" disabled={pendingOperation !== null}>Confirm removal</button>
                        </form>
                      </details>
                    </td>}
                  </tr>;
                })}</tbody>
              </table>
            </div>}
            <details>
              <summary>Effective permissions ({effectivePermissions.length})</summary>
              {effectivePermissions.length === 0 ? <p>No permissions granted.</p> : <ul className="qms-two-column-list effective-permission-list">
                {effectivePermissions.map((permission) => <li key={permission}>{permission}</li>)}
              </ul>}
            </details>
          </details>;
        })}
      </div></div>}

      {section === "memberships" && <MembershipAdministration embedded />}

      {section === "documents" && <div className="admin-section-stack"><div className="section-heading"><h3>Document configuration</h3><p>Manage governed document types and their review intervals.</p></div><div className="template-layout">
        <form className="template-form" onSubmit={form("CREATE_DOCUMENT_TYPE", (f) => ({ code: String(f.get("code")), name: String(f.get("name")), reviewMonths: String(f.get("reviewMonths") || "").trim() ? Number(f.get("reviewMonths")) : null }))}><strong>Add document type</strong><label>Code<input name="code" required maxLength={30} placeholder="SOP" /></label><label>Name<input name="name" required maxLength={120} placeholder="Procedure" /></label><label>Review interval (months)<input name="reviewMonths" type="number" min={1} max={120} /></label><button type="submit" className="primary-button" disabled={pendingOperation !== null}>Create document type</button></form>
      </div><div className="detail-section"><h3>Document types</h3>{data.documentTypes.length === 0 ? <p>No document types configured. Create one above before starting a controlled document.</p> : <div className="qms-two-column-list">{data.documentTypes.map((type) => <div className="template-form" key={type.id}><strong>{type.code} · {type.name}</strong><p>{type.reviewMonths ? `Review every ${type.reviewMonths} months` : "No default review interval"} · {type.active ? "Active" : "Inactive"}</p><form onSubmit={form("UPDATE_DOCUMENT_TYPE_REVIEW_INTERVAL", (f) => ({ documentTypeId: type.id, reviewMonths: Number(f.get("reviewMonths")) }))}><label>Review interval (months)<input name="reviewMonths" type="number" min={1} max={120} defaultValue={type.reviewMonths ?? ""} required /></label><button className="secondary-button">Save review interval</button></form><button type="button" className="secondary-button" onClick={() => command({ operation: "SET_DOCUMENT_TYPE_ACTIVE", documentTypeId: type.id, active: !type.active })}>{type.active ? "Deactivate" : "Activate"}</button></div>)}</div>}</div></div>}

      {section === "workflows" && <WorkflowTemplateAdministration />}
      {section === "notifications" && <NotificationDeliveryAdministration />}
    </section>
    {section === "audit" && <AuditHistory />}
  </>;
}
