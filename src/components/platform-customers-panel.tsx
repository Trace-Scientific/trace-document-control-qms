"use client";

import { useRef, useState } from "react";
import { submitWorkspaceChange } from "@/lib/workspace-submission";
import { PlatformCustomerOnboarding } from "./platform-customer-onboarding";
import styles from "./platform-administration-shell.module.css";

export type CommercialCustomerAccount = {
  id:string;
  accountCode:string;
  displayName:string;
  legalName:string;
  status:string;
  organizationId:string|null;
  leadSource:string|null;
  contractAt:string|null;
  renewalAt:string|null;
  onboardingAmountCents:number|null;
  discountBasisPoints:number|null;
  lockVersion:number;
};

function money(cents:number|null){
  return cents===null ? "Not set" : new Intl.NumberFormat(undefined,{style:"currency",currency:"USD"}).format(cents/100);
}

function discount(basisPoints:number|null){
  return basisPoints===null ? "Not set" : (basisPoints/100).toFixed(2)+"%";
}

function customerStatusAction(customer: CommercialCustomerAccount) {
  if (customer.status === "PROSPECT") return {
    toStatus: "ONBOARDING",
    label: "Start onboarding",
    confirmLabel: "Confirm onboarding",
    pendingLabel: "Starting onboarding…",
    reasonLabel: "Reason for starting onboarding",
    confirmation: `Onboarding started for ${customer.displayName}.`,
  } as const;
  if (customer.status === "ONBOARDING" && customer.organizationId) return {
    toStatus: "ACTIVE",
    label: "Activate customer",
    confirmLabel: "Confirm activation",
    pendingLabel: "Activating customer…",
    reasonLabel: "Reason for activating customer",
    confirmation: `${customer.displayName} is active.`,
  } as const;
  return null;
}

export function PlatformCustomersPanel({
  customers,
  canManage,
  onReload,
  onOpenSubscriptions,
}: {
  customers: CommercialCustomerAccount[];
  canManage: boolean;
  onReload: () => Promise<void>;
  onOpenSubscriptions?: (customerId: string) => void;
}) {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const [notice,setNotice]=useState<string|null>(null);
  const [statusDraft, setStatusDraft] = useState<{ id: string; status: string } | null>(null);
  const [statusReason, setStatusReason] = useState("");
  const updatingStatus = useRef(false);
  const statusId = customers.find((customer) =>
    customer.id === statusDraft?.id && customer.status === statusDraft.status,
  )?.id ?? null;

  const [provisioning,setProvisioning]=useState<CommercialCustomerAccount|null>(null);
  const [tenantCode,setTenantCode]=useState("");
  const [tenantReason,setTenantReason]=useState("");
  const [tenantConfirmed,setTenantConfirmed]=useState(false);
  const [refreshRequired,setRefreshRequired]=useState(false);

  async function updateCustomerStatus(customer: CommercialCustomerAccount) {
    const reason = statusReason.trim();
    const action = customerStatusAction(customer);
    if (!canManage || busy || refreshRequired || !reason || !action ||
        customer.id !== statusId || updatingStatus.current) return;

    updatingStatus.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await submitWorkspaceChange(
        `/api/platform/customers/${encodeURIComponent(customer.id)}/status`,
        {
          toStatus: action.toStatus, expectedLockVersion: customer.lockVersion, reason,
          ...(action.toStatus === "ACTIVE" && { activateOrganization: true }),
        },
        "Customer status could not be updated.",
      );
      if (result.status === "rejected") {
        setError(result.message);
      } else if (result.status === "unconfirmed") {
        setRefreshRequired(true);
        setError("The customer status could not be confirmed. Refresh customer accounts before trying again.");
      } else {
        setStatusDraft(null);
        setStatusReason("");
        setNotice(action.confirmation);
        try {
          await onReload();
        } catch {
          setRefreshRequired(true);
          setError("Refresh customer accounts to see the updated status.");
        }
      }
    } finally {
      updatingStatus.current = false;
      setBusy(false);
    }
  }

  async function refreshCustomerAccounts() {
    setBusy(true);
    try {
      await onReload();
      setRefreshRequired(false);
      setError(null);
    } catch {
      setError("Customer accounts could not be refreshed. Try again.");
    } finally {
      setBusy(false);
    }
  }
  function openProvision(customer:CommercialCustomerAccount){
    setTenantCode("");setTenantReason("");setTenantConfirmed(false);setError(null);setNotice(null);setProvisioning(customer);
  }
  async function provision(){
    if(!provisioning||busy||refreshRequired||!canManage||!tenantConfirmed)return;
    if(!/^[a-z0-9][a-z0-9-]{2,62}$/.test(tenantCode)||tenantCode==="trace-qms"||!tenantReason.trim()){
      setError("Enter a valid non-reserved login code and reason.");return;
    }
    setBusy(true);setError(null);setNotice(null);
    try{
      const r=await fetch("/api/platform/customers/"+encodeURIComponent(provisioning.id)+"/provision-organization",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({loginCode:tenantCode,expectedLockVersion:provisioning.lockVersion,reason:tenantReason.trim(),confirmation:"CREATE_INACTIVE_TENANT"})});
      const p=await r.json().catch(()=>null);
      if(!r.ok)throw new Error(p?.error||"Laboratory organization could not be created.");
      setProvisioning(null);setTenantCode("");setTenantReason("");setTenantConfirmed(false);
      setNotice("Inactive laboratory organization created and linked. No users or credentials were created.");
      try{await onReload();}catch{setRefreshRequired(true);setError("Organization created, but the list could not refresh. Reload before further changes.");}
    }catch(e){setError(e instanceof Error?e.message:"Laboratory organization could not be created.");}
    finally{setBusy(false);}
  }
  const [linking,setLinking]=useState<CommercialCustomerAccount|null>(null);
  const [choices,setChoices]=useState<Array<{id:string;displayName:string;loginCode:string}>>([]);
  const [organizationId,setOrganizationId]=useState("");
  const [linkReason,setLinkReason]=useState("");
  const [confirmed,setConfirmed]=useState(false);
  async function openLink(customer:CommercialCustomerAccount){
    setBusy(true);setError(null);setNotice(null);setChoices([]);setOrganizationId("");setLinkReason("");setConfirmed(false);
    try{
      const r=await fetch("/api/platform/customers/available-organizations",{cache:"no-store"});
      const p=await r.json().catch(()=>null);
      if(!r.ok)throw new Error(p?.error||"Available organizations could not be loaded.");
      setChoices(p.data);setLinking(customer);
    }catch(e){setError(e instanceof Error?e.message:"Available organizations could not be loaded.");}
    finally{setBusy(false);}
  }
  async function saveLink(){
    if(!linking||busy||!canManage||!confirmed||!linkReason.trim()||!choices.some(o=>o.id===organizationId))return;
    setBusy(true);setError(null);setNotice(null);
    try{
      const r=await fetch("/api/platform/customers/"+encodeURIComponent(linking.id),{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({organizationId,expectedLockVersion:linking.lockVersion,reason:linkReason.trim()})});
      const p=await r.json().catch(()=>null);
      if(!r.ok)throw new Error(p?.error||"Organization could not be linked.");
      setLinking(null);setNotice("Organization linked with platform audit evidence. No subscription or user access was activated.");
      try{await onReload();}catch{setRefreshRequired(true);setError("Link saved, but the list could not refresh. Reload before further changes.");}
    }catch(e){setError(e instanceof Error?e.message:"Organization could not be linked.");}
    finally{setBusy(false);}
  }
  const [creating,setCreating]=useState(false);
  const [draft,setDraft]=useState({accountCode:"",legalName:"",displayName:"",reason:""});
  async function createCustomer(){
    if(busy||!canManage)return;
    if(Object.values(draft).some(v=>!v.trim())){setError("Complete all required customer fields.");return;}
    setBusy(true);setError(null);setNotice(null);
    try{
      const r=await fetch("/api/platform/customers",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({accountCode:draft.accountCode.trim(),legalName:draft.legalName.trim(),displayName:draft.displayName.trim(),reason:draft.reason.trim()})});
      const p=await r.json().catch(()=>null);
      if(!r.ok)throw new Error(p?.error||"Customer account could not be created.");
      setCreating(false);setDraft({accountCode:"",legalName:"",displayName:"",reason:""});
      setNotice("Customer prospect created. No tenant or user has been provisioned.");
      try{await onReload();}catch{setRefreshRequired(true);setError("Customer saved, but the list could not refresh. Reload before creating another account.");}
    }catch(e){setError(e instanceof Error?e.message:"Customer account could not be created.");}
    finally{setBusy(false);}
  }
  const [editing,setEditing]=useState<CommercialCustomerAccount|null>(null);
  const [form,setForm]=useState({leadSource:"",contractAt:"",renewalAt:"",onboarding:"",discount:"",reason:""});
  function editProfile(customer:CommercialCustomerAccount){
    setError(null);setNotice(null);
    setForm({leadSource:customer.leadSource??"",contractAt:customer.contractAt??"",renewalAt:customer.renewalAt??"",onboarding:customer.onboardingAmountCents===null?"":(customer.onboardingAmountCents/100).toFixed(2),discount:customer.discountBasisPoints===null?"":(customer.discountBasisPoints/100).toFixed(2),reason:""});
    setEditing(customer);
  }
  async function saveProfile(){
    if(!editing||busy||!canManage)return;
    const customer=editing;
    const {leadSource,reason}=form;
    if(!reason.trim()){setError("Enter a reason for the change.");return;}
    const contractAt=form.contractAt.trim()?new Date(form.contractAt):null;
    const renewalAt=form.renewalAt.trim()?new Date(form.renewalAt):null;
    if((contractAt&&Number.isNaN(contractAt.getTime()))||(renewalAt&&Number.isNaN(renewalAt.getTime()))){setError("Enter valid contract and renewal dates.");return;}
    if(contractAt&&renewalAt&&renewalAt<=contractAt){setError("Renewal must follow the contract date.");return;}
    const parseMinor=(value:string)=>value.trim()===""?null:/^\d+(\.\d{1,2})?$/.test(value.trim())?Math.round(Number(value)*100):NaN;
    const onboardingAmountCents=parseMinor(form.onboarding);
    const discountBasisPoints=parseMinor(form.discount);
    if(onboardingAmountCents!==null&&(!Number.isSafeInteger(onboardingAmountCents)||onboardingAmountCents>2147483647)){setError("Enter a valid non-negative onboarding charge in dollars.");return;}
    if(discountBasisPoints!==null&&(!Number.isInteger(discountBasisPoints)||discountBasisPoints>10000)){setError("Enter a discount between 0 and 100 percent.");return;}
    setBusy(true);setError(null);setNotice(null);
    try{
      const r=await fetch("/api/platform/customers/"+encodeURIComponent(customer.id),{
        method:"PATCH",
        headers:{"content-type":"application/json"},
        body:JSON.stringify({
          leadSource:leadSource.trim()||null,
          contractAt:contractAt?.toISOString()??null,
          renewalAt:renewalAt?.toISOString()??null,
          onboardingAmountCents,
          discountBasisPoints,
          expectedLockVersion:customer.lockVersion,
          reason
        })
      });
      const p=await r.json().catch(()=>null);
      if(!r.ok) throw new Error(p?.error||"Customer commercial profile could not be updated.");
      setEditing(null);
      setNotice("Customer commercial profile updated with platform audit evidence.");
      try{await onReload();}catch{setRefreshRequired(true);setError("Profile saved, but the customer list could not refresh. Reload before editing again.");}
    }catch(e){
      setError(e instanceof Error?e.message:"Customer commercial profile could not be updated.");
    }finally{
      setBusy(false);
    }
  }


  const [enrollmentCustomer,setEnrollmentCustomer]=useState<CommercialCustomerAccount|null>(null);
  const [enrollments,setEnrollments]=useState<Array<{id:string;email:string;firstName:string;lastName:string;issuedAt:string;expiresAt:string;status:string}>>([]);
  const [revoking,setRevoking]=useState<string|null>(null);
  const [revokeReason,setRevokeReason]=useState("");
  const [revokeConfirmed,setRevokeConfirmed]=useState(false);
  async function revokeInvitation(){
    if(!enrollmentCustomer||!revoking||!revokeConfirmed||!revokeReason.trim()||busy||!canManage)return;
    const customer=enrollmentCustomer;
    setBusy(true);setError(null);setNotice(null);
    try{
      const response=await fetch("/api/platform/customers/"+encodeURIComponent(customer.id)+"/administrator-enrollment",{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({invitationId:revoking,reason:revokeReason.trim(),confirmation:"REVOKE_INVITATION"})});
      if(!response.ok)throw new Error("Invitation could not be revoked. Refresh history before retrying.");
      setEnrollments(items=>items.map(item=>item.id===revoking?{...item,status:"REVOKED"}:item));
      setRevoking(null);setRevokeReason("");setRevokeConfirmed(false);
      await loadEnrollment(customer);
      setNotice("Administrator invitation revoked. The previous link is no longer valid.");
    }catch(e){setError(e instanceof Error?e.message:"Invitation could not be revoked.");}
    finally{setBusy(false);}
  }
  const [invitationDraft,setInvitationDraft]=useState({firstName:"",lastName:"",email:"",reason:""});
  const [invitationConfirmed,setInvitationConfirmed]=useState(false);
  const [sendingForm,setSendingForm]=useState(false);
  const outstanding=enrollments.find(item=>["PENDING","EXPIRED"].includes(item.status));
  async function sendInvitation(){
    if(!enrollmentCustomer||busy||!canManage||!invitationConfirmed||Object.values(invitationDraft).some(v=>!v.trim()))return;
    const customer=enrollmentCustomer;
    setBusy(true);setError(null);setNotice(null);
    try{
      const response=await fetch("/api/platform/customers/"+encodeURIComponent(customer.id)+"/administrator-enrollment",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...invitationDraft,expectedLockVersion:customer.lockVersion,expectedInvitationId:outstanding?.id??null,replaceOutstanding:!!outstanding,confirmation:"SEND_ADMINISTRATOR_INVITATION"})});
      const payload=await response.json().catch(()=>null);
      await loadEnrollment(customer);
      if(!response.ok)throw new Error(typeof payload?.error==="string"?payload.error:"Invitation delivery could not be confirmed.");
      setNotice("Invitation accepted by the email provider. Inbox delivery is not confirmed.");
    }catch(e){setSendingForm(false);setInvitationConfirmed(false);setError(e instanceof Error?e.message:"Invitation delivery could not be confirmed. Refresh history before retrying.");}
    finally{setBusy(false);}
  }
  async function loadEnrollment(customer:CommercialCustomerAccount){
    setSendingForm(false);setInvitationConfirmed(false);setInvitationDraft({firstName:"",lastName:"",email:"",reason:""});
    setRevoking(null);setRevokeReason("");setRevokeConfirmed(false);
    setBusy(true);setError(null);setNotice(null);setEnrollments([]);setEnrollmentCustomer(customer);
    try{
      const response=await fetch("/api/platform/customers/"+encodeURIComponent(customer.id)+"/administrator-enrollment",{cache:"no-store"});
      const payload=await response.json();
      if(!response.ok||!Array.isArray(payload.data))throw new Error("Enrollment history could not be loaded.");
      setEnrollments(payload.data);
    }catch{setEnrollmentCustomer(null);setError("Enrollment history could not be loaded.");}
    finally{setBusy(false);}
  }
  return <div className={styles.grid}>
    {canManage&&!creating?<button type="button" disabled={busy||refreshRequired||statusId!==null||provisioning!==null||linking!==null||editing!==null} onClick={()=>{setDraft({accountCode:"",legalName:"",displayName:"",reason:""});setError(null);setNotice(null);setCreating(true);}}>Create customer prospect</button>:null}
    {creating&&canManage?<article className={styles.card}>
      <h3>Create customer prospect</h3>
      <p>This creates a commercial account only. Tenant provisioning and subscription activation are separate actions.</p>
      <form onSubmit={e=>{e.preventDefault();void createCustomer();}}>
        <fieldset disabled={busy} style={{display:"grid",gap:12,border:0,padding:0}}>
          <label>Account code<input required maxLength={120} value={draft.accountCode} onChange={e=>setDraft({...draft,accountCode:e.target.value})}/></label>
          <label>Legal name<input required maxLength={300} value={draft.legalName} onChange={e=>setDraft({...draft,legalName:e.target.value})}/></label>
          <label>Display name<input required maxLength={300} value={draft.displayName} onChange={e=>setDraft({...draft,displayName:e.target.value})}/></label>
          <label>Reason for creation<textarea required maxLength={1000} value={draft.reason} onChange={e=>setDraft({...draft,reason:e.target.value})}/></label>
          <div><button type="submit">{busy?"Creating…":"Create prospect"}</button>{" "}<button type="button" onClick={()=>{setCreating(false);setError(null);}}>Cancel</button></div>
        </fieldset>
      </form>
    </article>:null}
    {customers.length===0?<div className={styles.notice}>No customer accounts are configured.</div>:null}
    {customers.map(customer => {
      const action = customerStatusAction(customer);
      return <article className={styles.card} key={customer.id}>
      <h3>{customer.displayName}</h3>
      <p>{customer.accountCode} · {customer.status}</p>
      <p>{customer.organizationId?"Tenant organization linked":"Prospect / no tenant linked"}</p>
      <p>Lead/source: {customer.leadSource||"Not set"}</p>
      <p>Contract: {customer.contractAt?new Date(customer.contractAt).toLocaleDateString():"Not set"} · Renewal: {customer.renewalAt?new Date(customer.renewalAt).toLocaleDateString():"Not set"}</p>
      <p>Onboarding charge: {money(customer.onboardingAmountCents)} · Discount: {discount(customer.discountBasisPoints)}</p>
      <p>Plan, billing cadence, subscription amount, enabled modules, and subscription status remain governed in Subscriptions & entitlements rather than duplicated here.</p>
      <PlatformCustomerOnboarding customerId={customer.id}
        onOpenSubscriptions={onOpenSubscriptions && (() => onOpenSubscriptions(customer.id))} />
      {canManage&&customer.status!=="TERMINATED"?<button type="button" disabled={busy||refreshRequired||statusId!==null||provisioning!==null||linking!==null||creating||editing!==null} onClick={()=>editProfile(customer)}>Edit commercial profile</button>:null}
      {canManage&&!customer.organizationId&&customer.status!=="TERMINATED"?<button type="button" disabled={busy||refreshRequired||statusId!==null||provisioning!==null||creating||editing!==null||linking!==null} onClick={()=>void openLink(customer)}>Link existing organization</button>:null}
      {canManage&&!customer.organizationId&&["PROSPECT","ONBOARDING"].includes(customer.status)?<button type="button" disabled={busy||refreshRequired||statusId!==null||creating||editing!==null||linking!==null||provisioning!==null} onClick={()=>openProvision(customer)}>Create laboratory organization</button>:null}
      {canManage&&customer.organizationId?<button type="button" disabled={busy||statusId!==null||creating||editing!==null||linking!==null||provisioning!==null} onClick={()=>void loadEnrollment(customer)}>Administrator enrollment history</button>:null}
      {canManage && action && statusId !== customer.id && (
        <button type="button"
          disabled={busy || refreshRequired || statusId !== null || creating || editing !== null ||
            linking !== null || provisioning !== null || enrollmentCustomer !== null}
          onClick={() => {
            setStatusDraft({ id: customer.id, status: customer.status });
            setStatusReason("");
            setError(null);
            setNotice(null);
          }}>
          {action.label}
        </button>
      )}
      {canManage && action && statusId === customer.id && (
        <form onSubmit={(event) => { event.preventDefault(); void updateCustomerStatus(customer); }}>
          <fieldset disabled={busy} style={{ display: "grid", gap: 12, border: 0, padding: 0 }}>
            {action.toStatus === "ACTIVE" && (
              <p>A newly provisioned lab needs a completed administrator enrollment. Activation enables lab sign-in.</p>
            )}
            <label>
              {action.reasonLabel}
              <textarea required maxLength={1000} value={statusReason}
                onChange={(event) => setStatusReason(event.target.value)} />
            </label>
            <div>
              <button type="submit" disabled={refreshRequired || !statusReason.trim()}>
                {busy ? action.pendingLabel : action.confirmLabel}
              </button>{" "}
              <button type="button" onClick={() => { setStatusDraft(null); setStatusReason(""); }}>Cancel</button>
            </div>
          </fieldset>
        </form>
      )}
    </article>;
    })}
    {enrollmentCustomer&&canManage?<article className={styles.card}>
      <h3>Administrator enrollment — {enrollmentCustomer.displayName}</h3>
      {busy?<p role="status">Loading enrollment history…</p>:enrollments.length===0?<p>No administrator invitations recorded.</p>:<ul>{enrollments.map(item=><li key={item.id}><strong>{item.firstName} {item.lastName} — {item.status}</strong><p>{item.email}</p><p>Issued: {new Date(item.issuedAt).toLocaleString()} · Expires: {new Date(item.expiresAt).toLocaleString()}</p>{["PENDING","EXPIRED"].includes(item.status)&&<button type="button" disabled={busy||revoking!==null} onClick={()=>{setRevoking(item.id);setRevokeReason("");setRevokeConfirmed(false);setError(null);setNotice(null);}}>Revoke invitation</button>}{revoking===item.id&&<form onSubmit={event=>{event.preventDefault();void revokeInvitation();}}><fieldset disabled={busy} style={{display:"grid",gap:12,border:0,padding:0}}><label>Reason for revocation<textarea required maxLength={1000} value={revokeReason} onChange={event=>setRevokeReason(event.target.value)}/></label><label><input type="checkbox" required checked={revokeConfirmed} onChange={event=>setRevokeConfirmed(event.target.checked)}/> Invalidate this invitation permanently.</label><div><button type="submit" disabled={!revokeConfirmed||!revokeReason.trim()}>{busy?"Revoking…":"Confirm revocation"}</button>{" "}<button type="button" onClick={()=>{setRevoking(null);setRevokeReason("");setRevokeConfirmed(false);}}>Cancel</button></div></fieldset></form>}</li>)}</ul>}
      {["PROSPECT","ONBOARDING"].includes(enrollmentCustomer.status)&&!enrollments.some(item=>item.status==="COMPLETED")&&!sendingForm&&<button type="button" disabled={busy||revoking!==null} onClick={()=>{setSendingForm(true);setInvitationConfirmed(false);setInvitationDraft({firstName:"",lastName:"",email:"",reason:""});setError(null);setNotice(null);}}>{outstanding?"Replace outstanding invitation":"Send administrator invitation"}</button>}
      {sendingForm&&<form onSubmit={event=>{event.preventDefault();void sendInvitation();}}><fieldset disabled={busy} style={{display:"grid",gap:12,border:0,padding:0}}>
        <p>Delivery requires configured email service and an allowed recipient. {outstanding?"The existing invitation will be invalidated before the new email is sent.":""}</p>
        <label>First name<input required maxLength={120} value={invitationDraft.firstName} onChange={event=>{setInvitationDraft({...invitationDraft,firstName:event.target.value});setInvitationConfirmed(false);}}/></label>
        <label>Last name<input required maxLength={120} value={invitationDraft.lastName} onChange={event=>{setInvitationDraft({...invitationDraft,lastName:event.target.value});setInvitationConfirmed(false);}}/></label>
        <label>Email<input type="email" required maxLength={320} value={invitationDraft.email} onChange={event=>{setInvitationDraft({...invitationDraft,email:event.target.value});setInvitationConfirmed(false);}}/></label>
        <label>Reason<textarea required maxLength={1000} value={invitationDraft.reason} onChange={event=>setInvitationDraft({...invitationDraft,reason:event.target.value})}/></label>
        <label><input type="checkbox" required checked={invitationConfirmed} onChange={event=>setInvitationConfirmed(event.target.checked)}/> I verified the recipient and authorize {outstanding?"replacement and delivery":"invitation delivery"}.</label>
        <div><button type="submit" disabled={!invitationConfirmed}>{busy?"Sending…":"Confirm and send"}</button>{" "}<button type="button" onClick={()=>{setSendingForm(false);setInvitationConfirmed(false);}}>Cancel</button></div>
      </fieldset></form>}
      <button type="button" disabled={busy} onClick={()=>void loadEnrollment(enrollmentCustomer)}>Refresh history</button>{" "}<button type="button" disabled={busy} onClick={()=>{setEnrollmentCustomer(null);setEnrollments([]);setRevoking(null);setRevokeReason("");setRevokeConfirmed(false);}}>Close</button>
    </article>:null}
    {provisioning&&canManage?<article className={styles.card}>
      <h3>Create laboratory organization — {provisioning.displayName}</h3>
      <p>The organization will use the customer&apos;s legal and display names, remain inactive, and be permanently linked to this account. Administrator setup and activation are separate steps.</p>
      <form onSubmit={e=>{e.preventDefault();void provision();}}>
        <fieldset disabled={busy||refreshRequired} style={{display:"grid",gap:12,border:0,padding:0}}>
          <label>Organization login code<input required minLength={3} maxLength={63} pattern="[a-z0-9][a-z0-9\\-]{2,62}" value={tenantCode} onChange={e=>{setTenantCode(e.target.value);setTenantConfirmed(false);}}/></label>
          <p>Use lowercase letters, numbers and hyphens. This code identifies the laboratory at sign-in.</p>
          <label>Reason for provisioning<textarea required maxLength={1000} value={tenantReason} onChange={e=>setTenantReason(e.target.value)}/></label>
          <label><input type="checkbox" required checked={tenantConfirmed} onChange={e=>setTenantConfirmed(e.target.checked)}/> I verified the customer and login code and authorize creation of an inactive organization.</label>
          <div><button type="submit" disabled={!tenantConfirmed||!tenantReason.trim()||!tenantCode}>{busy?"Creating…":"Create inactive organization"}</button>{" "}<button type="button" onClick={()=>{setProvisioning(null);setError(null);}}>Cancel</button></div>
        </fieldset>
      </form>
    </article>:null}
    {linking&&canManage?<article className={styles.card}>
      <h3>Link organization — {linking.displayName}</h3>
      <p>This binding cannot be reassigned or cleared through customer administration. Verify the exact organization before saving.</p>
      <form onSubmit={e=>{e.preventDefault();void saveLink();}}>
        <fieldset disabled={busy} style={{display:"grid",gap:12,border:0,padding:0}}>
          <label>Available organization<select required value={organizationId} onChange={e=>{setOrganizationId(e.target.value);setConfirmed(false);}}><option value="">Select organization</option>{choices.map(o=><option key={o.id} value={o.id}>{o.displayName} · {o.loginCode}</option>)}</select></label>
          {choices.length===0?<p>No active unbound organizations are available.</p>:null}
          <label>Reason for linking<textarea required maxLength={1000} value={linkReason} onChange={e=>setLinkReason(e.target.value)}/></label>
          <label><input type="checkbox" required checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I verified the organization and understand the binding cannot be reassigned.</label>
          <div><button type="submit" disabled={!organizationId||!confirmed||!linkReason.trim()}>{busy?"Linking…":"Link organization"}</button>{" "}<button type="button" onClick={()=>{setLinking(null);setError(null);}}>Cancel</button></div>
        </fieldset>
      </form>
    </article>:null}
    {editing&&canManage?<article className={styles.card}>
      <h3>Edit commercial profile — {editing.displayName}</h3>
      <form onSubmit={event=>{event.preventDefault();void saveProfile();}}>
        <fieldset disabled={busy} style={{display:"grid",gap:12,border:0,padding:0}}>
          <label>Lead/source<input value={form.leadSource} onChange={e=>setForm({...form,leadSource:e.target.value})}/></label>
          <label>Contract date/time (ISO or YYYY-MM-DD)<input value={form.contractAt} onChange={e=>setForm({...form,contractAt:e.target.value})}/></label>
          <label>Renewal date/time (ISO or YYYY-MM-DD)<input value={form.renewalAt} onChange={e=>setForm({...form,renewalAt:e.target.value})}/></label>
          <label>Onboarding charge (USD)<input inputMode="decimal" value={form.onboarding} onChange={e=>setForm({...form,onboarding:e.target.value})}/></label>
          <label>Discount (%)<input inputMode="decimal" value={form.discount} onChange={e=>setForm({...form,discount:e.target.value})}/></label>
          <label>Reason for updating customer commercial profile<textarea required maxLength={1000} value={form.reason} onChange={e=>setForm({...form,reason:e.target.value})}/></label>
          <div><button type="submit" disabled={busy}>{busy?"Saving…":"Save commercial profile"}</button>{" "}<button type="button" onClick={()=>{setEditing(null);setError(null);}}>Cancel</button></div>
        </fieldset>
      </form>
    </article>:null}
    {error?<div className={styles.error} role="alert">{error}</div>:null}
    {notice?<div className={styles.notice} role="status">{notice}</div>:null}
    {refreshRequired && (
      <button type="button" disabled={busy} onClick={() => void refreshCustomerAccounts()}>
        Refresh customer accounts
      </button>
    )}
  </div>;
}
