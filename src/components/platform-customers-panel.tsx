"use client";

import { useEffect, useRef, useState } from "react";
import { submitWorkspaceChange } from "@/lib/workspace-submission";
import { PlatformCustomerOnboarding } from "./platform-customer-onboarding";
import styles from "./platform-administration-shell.module.css";
import { PlatformOnboardingQueue } from "./platform-onboarding-queue";
import type { OnboardingQueueRow } from "@/lib/platform/customer-onboarding-readiness";

export type CustomerSubscriptionsOpener = (customerId: string, destination?: "contacts") => void;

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

function suggestAccountCode(name: string) {
  const code = name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 63).replace(/-+$/g, "");
  return code === "trace-qms" ? "" : code;
}

function isLaboratoryLoginCode(code: string) {
  return /^[a-z0-9][a-z0-9-]{2,62}$/.test(code) && code !== "trace-qms";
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
  onOpenSubscriptions?: CustomerSubscriptionsOpener;
}) {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const [notice, setNotice] = useState<{ message: string; activatedCustomerId?: string } | null>(null);
  const [statusDraft, setStatusDraft] = useState<{ id: string; status: string; enrolled?: boolean } | null>(null);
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
      } else if (result.status === "unconfirmed" || result.id !== customer.id) {
        setRefreshRequired(true);
        setError("The customer status could not be confirmed. Refresh customer accounts before trying again.");
      } else {
        setNotice({
          message: action.confirmation,
          activatedCustomerId: action.toStatus === "ACTIVE" ? customer.id : undefined,
        });
        const showActivation = action.toStatus === "ONBOARDING" && statusDraft?.enrolled;
        setStatusDraft(showActivation ? { id: customer.id, status: "ONBOARDING" } : null);
        setStatusReason(showActivation ? reason : "");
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
      setQueueVersion(n=>n+1);
      setError(null);
    } catch {
      setError("Customer accounts could not be refreshed. Try again.");
    } finally {
      setBusy(false);
    }
  }
  function openProvision(customer:CommercialCustomerAccount){
    const suggestedCode = customer.accountCode.trim().toLowerCase();
    setTenantCode(isLaboratoryLoginCode(suggestedCode) ? suggestedCode : "");
    setTenantReason("");setTenantConfirmed(false);setError(null);setNotice(null);setProvisioning(customer);
  }
  async function provision(){
    if(!provisioning||busy||refreshRequired||!canManage||!tenantConfirmed)return;
    const loginCode = tenantCode.trim();
    const reason = tenantReason.trim();
    if(!isLaboratoryLoginCode(loginCode)||!reason){
      setError("Enter a valid non-reserved login code and reason.");return;
    }
    setBusy(true);setError(null);setNotice(null);
    try{
      const r=await fetch("/api/platform/customers/"+encodeURIComponent(provisioning.id)+"/provision-organization",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({loginCode,expectedLockVersion:provisioning.lockVersion,reason,confirmation:"CREATE_INACTIVE_TENANT"})});
      const p=await r.json().catch(()=>null);
      if(!r.ok)throw new Error(p?.error||"Laboratory organization could not be created.");
      setProvisioning(null);setTenantCode("");setTenantReason("");setTenantConfirmed(false);
      setNotice({ message: "Inactive laboratory created. Invite its first administrator to continue." });
      try {
        await onReload();
        await loadEnrollment(p.data, { openInvite: true, reason });
      } catch {
        setRefreshRequired(true);
        setError("Organization created, but the list could not refresh. Reload before further changes.");
      }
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
    if(!linking||busy||refreshRequired||!canManage||!confirmed||!linkReason.trim()||!choices.some(o=>o.id===organizationId))return;
    setBusy(true);setError(null);setNotice(null);
    try{
      const r=await fetch("/api/platform/customers/"+encodeURIComponent(linking.id),{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({organizationId,expectedLockVersion:linking.lockVersion,reason:linkReason.trim()})});
      const p=await r.json().catch(()=>null);
      if(!r.ok)throw new Error(p?.error||"Organization could not be linked.");
      setLinking(null);setNotice({ message: "Organization linked with platform audit evidence. No subscription or user access was activated." });
      try{await onReload();}catch{setRefreshRequired(true);setError("Link saved, but the list could not refresh. Reload before further changes.");}
    }catch(e){setError(e instanceof Error?e.message:"Organization could not be linked.");}
    finally{setBusy(false);}
  }
  const [creating,setCreating]=useState(false);
  const [customerSearch,setCustomerSearch]=useState("");
  const [customerStatusFilter,setCustomerStatusFilter]=useState("");
  const [customerView,setCustomerView]=useState<"directory"|"queue">("directory");
  const [queueVisited,setQueueVisited]=useState(false),[queueVersion,setQueueVersion]=useState(0);
  const [queueSelection,setQueueSelection]=useState<{id:string;visit:number}|null>(null);
  const [openChecklist,setOpenChecklist]=useState(false);
  useEffect(()=>{if(queueSelection&&customerView==="directory")document.getElementById(`commercial-customer-${queueSelection.id}`)?.focus();},[queueSelection,customerView]);
  const [draft,setDraft]=useState({accountCode:"",legalName:"",displayName:"",reason:""});
  async function createCustomer(){
    if(busy||refreshRequired||!canManage)return;
    if(Object.values(draft).some(v=>!v.trim())){setError("Complete all required customer fields.");return;}
    setBusy(true);setError(null);setNotice(null);
    try{
      const r=await fetch("/api/platform/customers",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({accountCode:draft.accountCode.trim(),legalName:draft.legalName.trim(),displayName:draft.displayName.trim(),reason:draft.reason.trim()})});
      const p=await r.json().catch(()=>null);
      if(!r.ok)throw new Error(p?.error||"Customer account could not be created.");
      setCreating(false);setDraft({accountCode:"",legalName:"",displayName:"",reason:""});
      setNotice({ message: "Customer prospect created. No tenant or user has been provisioned." });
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
    if(!editing||busy||refreshRequired||!canManage)return;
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
      setNotice({ message: "Customer commercial profile updated with platform audit evidence." });
      try{await onReload();}catch{setRefreshRequired(true);setError("Profile saved, but the customer list could not refresh. Reload before editing again.");}
    }catch(e){
      setError(e instanceof Error?e.message:"Customer commercial profile could not be updated.");
    }finally{
      setBusy(false);
    }
  }


  const [enrollmentCustomerId, setEnrollmentCustomerId] = useState<string | null>(null);
  const enrollmentCustomer = customers.find(customer => customer.id === enrollmentCustomerId) ?? null;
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
      setNotice({ message: "Administrator invitation revoked. The previous link is no longer valid." });
    }catch(e){setError(e instanceof Error?e.message:"Invitation could not be revoked.");}
    finally{setBusy(false);}
  }
  const [invitationDraft,setInvitationDraft]=useState({firstName:"",lastName:"",email:"",reason:""});
  const [invitationConfirmed,setInvitationConfirmed]=useState(false);
  const [sendingForm,setSendingForm]=useState(false);
  const outstanding=enrollments.find(item=>["PENDING","EXPIRED"].includes(item.status));
  const enrollmentCompleted = enrollments.some(item => item.status === "COMPLETED");
  const canInvite = enrollmentCustomer?.status === "PROSPECT" || enrollmentCustomer?.status === "ONBOARDING";
  const enrolledStatusAction = enrollmentCustomer?.organizationId && enrollmentCompleted
    ? customerStatusAction(enrollmentCustomer)
    : null;

  async function sendInvitation(){
    if(!enrollmentCustomer||busy||refreshRequired||!canManage||!canInvite||enrollmentCompleted||!invitationConfirmed||Object.values(invitationDraft).some(v=>!v.trim()))return;
    const customer=enrollmentCustomer;
    setBusy(true);setError(null);setNotice(null);
    try{
      const response=await fetch("/api/platform/customers/"+encodeURIComponent(customer.id)+"/administrator-enrollment",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...invitationDraft,expectedLockVersion:customer.lockVersion,expectedInvitationId:outstanding?.id??null,replaceOutstanding:!!outstanding,confirmation:"SEND_ADMINISTRATOR_INVITATION"})});
      const payload=await response.json().catch(()=>null);
      await loadEnrollment(customer);
      if(!response.ok)throw new Error(typeof payload?.error==="string"?payload.error:"Invitation delivery could not be confirmed.");
      setNotice({ message: "Invitation accepted by the email provider. Inbox delivery is not confirmed." });
    }catch(e){setSendingForm(false);setInvitationConfirmed(false);setError(e instanceof Error?e.message:"Invitation delivery could not be confirmed. Refresh history before retrying.");}
    finally{setBusy(false);}
  }
  async function loadEnrollment(customer: CommercialCustomerAccount, options?: { openInvite: boolean; reason?: string }) {
    setSendingForm(false);setInvitationConfirmed(false);setInvitationDraft({firstName:"",lastName:"",email:"",reason:options?.reason ?? ""});
    setRevoking(null);setRevokeReason("");setRevokeConfirmed(false);
    setBusy(true);setError(null);setEnrollments([]);setEnrollmentCustomerId(customer.id);
    try{
      const response=await fetch("/api/platform/customers/"+encodeURIComponent(customer.id)+"/administrator-enrollment",{cache:"no-store"});
      const payload=await response.json();
      if(!response.ok||!Array.isArray(payload.data))throw new Error("Enrollment history could not be loaded.");
      setEnrollments(payload.data);
      if (options?.openInvite && (customer.status === "PROSPECT" || customer.status === "ONBOARDING") &&
        !payload.data.some((item: { status: string }) => ["PENDING", "EXPIRED", "COMPLETED"].includes(item.status))) {
        setSendingForm(true);
      }
    }catch{setEnrollmentCustomerId(null);setError("Enrollment history could not be loaded.");}
    finally{setBusy(false);}
  }
  const actionInProgress=busy||refreshRequired||statusId!==null||creating||editing!==null||linking!==null||provisioning!==null||enrollmentCustomer!==null;
  function queueActionLabel(row:OnboardingQueueRow){
    if ((row.step==="SUBSCRIPTION"||row.step==="CAPACITY")&&onOpenSubscriptions) return "Open subscriptions";
    if(row.step==="BILLING_CONTACTS"&&onOpenSubscriptions) return "View billing contacts";
    if(canManage&&(["CONTRACT","START_ONBOARDING","ENROLLMENT","LABORATORY"].includes(row.step)||row.step==="ACTIVATION"&&row.progress.customerStatus==="ONBOARDING"))return "Continue setup";
    return "View checklist";
  }
  function openQueueCustomer(row:OnboardingQueueRow){
    if(actionInProgress)return;
    const customer=customers.find(c=>c.id===row.id);
    if(!customer||customer.status!==row.progress.customerStatus||customer.lockVersion!==row.lockVersion){setError("Customer list has changed. Refresh customer accounts and the queue before continuing.");setRefreshRequired(true);return;}
    if((row.step==="SUBSCRIPTION"||row.step==="CAPACITY")&&onOpenSubscriptions){onOpenSubscriptions(customer.id);return;}
    if(row.step==="BILLING_CONTACTS"&&onOpenSubscriptions){onOpenSubscriptions(customer.id,"contacts");return;}
    setQueueSelection(previous=>({id:customer.id,visit:(previous?.visit??0)+1}));setOpenChecklist(true);
    setCustomerView("directory");setError(null);setNotice(null);
    if(!canManage)return;
    switch(row.step){
      case "CONTRACT":editProfile(customer);break;
      case "START_ONBOARDING":
      case "ACTIVATION":
        if(customerStatusAction(customer)){setStatusDraft({id:customer.id,status:customer.status});setStatusReason("");}
        break;
      case "LABORATORY":if(!customer.organizationId&&["PROSPECT","ONBOARDING"].includes(customer.status))openProvision(customer);break;
      case "ENROLLMENT":if(customer.organizationId)void loadEnrollment(customer,{openInvite:true});break;
    }
  }
  const visibleCustomers=customers.filter(customer=>customer.id===queueSelection?.id||customer.id===statusId||customer.id===enrollmentCustomerId||customer.id===provisioning?.id||customer.id===linking?.id||customer.id===editing?.id||(!customerStatusFilter||customer.status===customerStatusFilter)&&[customer.displayName,customer.legalName,customer.accountCode].some(value=>value.toLowerCase().includes(customerSearch.trim().toLowerCase())));
  return <div className={`${styles.grid} ${styles.customerGrid}`}>
    {error && <div className={styles.error} role="alert">{error}</div>}
    {notice && <div className={styles.notice}>
      <p role="status">{notice.message}</p>
      {notice.activatedCustomerId && onOpenSubscriptions && <button type="button" disabled={busy || refreshRequired}
        onClick={() => {
          if (notice.activatedCustomerId) onOpenSubscriptions(notice.activatedCustomerId);
        }}>Continue to subscriptions and billing</button>}
    </div>}
    <div className={styles.customerToolbar}><div role="group" className={styles.toolbar} aria-label="Customer workspaces">
      <button type="button" aria-pressed={customerView==="directory"} disabled={actionInProgress&&customerView!=="directory"} onClick={()=>setCustomerView("directory")}>Customer directory</button>
      <button type="button" aria-pressed={customerView==="queue"} disabled={actionInProgress&&customerView!=="queue"} onClick={()=>{setQueueVisited(true);setQueueVersion(n=>n+1);setCustomerView("queue");}}>Onboarding queue</button>
    </div></div>
    {queueVisited&&<div className={styles.customerToolbar} hidden={customerView!=="queue"}><PlatformOnboardingQueue version={queueVersion} active={customerView==="queue"} disabled={actionInProgress} onOpen={openQueueCustomer} actionLabel={queueActionLabel}/></div>}
    {customerView==="directory"&&<>
    {canManage&&!creating?<div className={styles.customerToolbar}><button className="primary-button" type="button" disabled={busy||refreshRequired||statusId!==null||provisioning!==null||linking!==null||editing!==null||enrollmentCustomer!==null} onClick={()=>{setDraft({accountCode:"",legalName:"",displayName:"",reason:""});setError(null);setNotice(null);setCreating(true);}}>Create customer prospect</button></div>:null}
    {creating&&canManage?<article className={styles.card}>
      <h3>Create customer prospect</h3>
      <p>This creates a commercial account only. Tenant provisioning and subscription activation are separate actions.</p>
      <form onSubmit={e=>{e.preventDefault();void createCustomer();}}>
        <fieldset disabled={busy} style={{display:"grid",gap:12,border:0,padding:0}}>
          <label>Legal name<input required maxLength={300} value={draft.legalName} onChange={e=>{const legalName=e.target.value;setDraft(previous=>({...previous,legalName,displayName:previous.displayName===previous.legalName?legalName:previous.displayName,accountCode:previous.accountCode===suggestAccountCode(previous.legalName)?suggestAccountCode(legalName):previous.accountCode}));}}/></label>
          <label>Display name<input required maxLength={300} value={draft.displayName} onChange={e=>setDraft({...draft,displayName:e.target.value})}/></label>
          <label>Account code<input required maxLength={120} value={draft.accountCode} onChange={e=>setDraft({...draft,accountCode:e.target.value})}/></label>
          <label>Reason for creation<textarea required maxLength={1000} value={draft.reason} onChange={e=>setDraft({...draft,reason:e.target.value})}/></label>
          <div className={styles.toolbar}><button type="submit">{busy?"Creating…":"Create prospect"}</button>{" "}<button type="button" onClick={()=>{setCreating(false);setError(null);}}>Cancel</button></div>
        </fieldset>
      </form>
    </article>:null}
    {queueSelection&&<div className={styles.customerToolbar}><p>Following up {customers.find(c=>c.id===queueSelection.id)?.displayName??"selected customer"}. <button type="button" disabled={actionInProgress} onClick={()=>{setQueueVersion(n=>n+1);setCustomerView("queue");}}>Back to onboarding queue</button>{" "}<button type="button" disabled={actionInProgress} onClick={()=>{setQueueSelection(null);setOpenChecklist(false);}}>Clear selection</button></p></div>}
    {customers.length===0?<div className={styles.notice}>No customer accounts are configured.</div>:null}
    {!creating && <div className={styles.customerToolbar}><label>Search customers<input type="search" disabled={busy||statusId!==null||editing!==null||linking!==null||provisioning!==null||enrollmentCustomer!==null} value={customerSearch} onChange={event=>setCustomerSearch(event.target.value)} placeholder="Name or account code"/></label><label>Status<select disabled={busy||statusId!==null||editing!==null||linking!==null||provisioning!==null||enrollmentCustomer!==null} value={customerStatusFilter} onChange={event=>setCustomerStatusFilter(event.target.value)}><option value="">All statuses</option>{Array.from(new Set(customers.map(customer=>customer.status))).sort().map(status=><option key={status} value={status}>{status}</option>)}</select></label><p role="status">{visibleCustomers.length} of {customers.length} customers</p></div>}
    {visibleCustomers.length===0 && customers.length>0 && <div className={styles.notice}>No customers match the selected filters.</div>}
    {visibleCustomers.map(customer => {
      const action = customerStatusAction(customer);
      return <article className={styles.card} key={customer.id}>
      <h3 id={`commercial-customer-${customer.id}`} tabIndex={-1}>{customer.displayName}</h3>
      <p>{customer.accountCode} · {customer.status}</p>
      <p>{customer.organizationId?"Tenant organization linked":"Prospect / no tenant linked"}</p>
      <details><summary>Commercial details</summary><p>Lead/source: {customer.leadSource||"Not set"}</p>
      <p>Contract: {customer.contractAt?new Date(customer.contractAt).toLocaleDateString():"Not set"} · Renewal: {customer.renewalAt?new Date(customer.renewalAt).toLocaleDateString():"Not set"}</p>
      <p>Onboarding charge: {money(customer.onboardingAmountCents)} · Discount: {discount(customer.discountBasisPoints)}</p>
      <p>Manage subscription terms in Subscriptions &amp; entitlements.</p>
      </details>
      <PlatformCustomerOnboarding key={customer.id+":"+(queueSelection?.id===customer.id?queueSelection.visit:0)} customerId={customer.id} initiallyOpen={queueSelection?.id===customer.id&&openChecklist}
        onOpenSubscriptions={onOpenSubscriptions && (() => onOpenSubscriptions(customer.id))}
        onViewBillingContacts={onOpenSubscriptions && (() => onOpenSubscriptions(customer.id, "contacts"))}
        actionsDisabled={busy||refreshRequired||statusId!==null||creating||editing!==null||linking!==null||provisioning!==null||enrollmentCustomer!==null}
        onEditProfile={canManage&&customer.status!=="TERMINATED"?()=>editProfile(customer):undefined}
        onProvision={canManage&&!customer.organizationId&&["PROSPECT","ONBOARDING"].includes(customer.status)?()=>openProvision(customer):undefined}
        onEnrollment={canManage&&customer.organizationId?()=>{setNotice(null);void loadEnrollment(customer,{openInvite:true});}:undefined}
        activationLabel={action?.label}
        onActivate={canManage&&action?()=>{setStatusDraft({id:customer.id,status:customer.status});setStatusReason("");setError(null);setNotice(null);}:undefined} />
      {canManage && <div className={styles.toolbar}>
        <label>Customer actions<select aria-label={`Actions for ${customer.displayName}`} value="" disabled={busy||refreshRequired||statusId!==null||creating||editing!==null||linking!==null||provisioning!==null||enrollmentCustomer!==null} onChange={event=>{
          switch(event.target.value){
            case "profile": editProfile(customer); break;
            case "link": void openLink(customer); break;
            case "provision": openProvision(customer); break;
            case "enrollment": setNotice(null); void loadEnrollment(customer,{openInvite:true}); break;
            case "status": setStatusDraft({id:customer.id,status:customer.status});setStatusReason("");setError(null);setNotice(null);break;
          }
        }}>
          <option value="">Choose action</option>
          {customer.status!=="TERMINATED"&&<option value="profile">Edit commercial profile</option>}
          {!customer.organizationId&&customer.status!=="TERMINATED"&&<option value="link">Link existing organization</option>}
          {!customer.organizationId&&["PROSPECT","ONBOARDING"].includes(customer.status)&&<option value="provision">Create laboratory organization</option>}
          {customer.organizationId&&<option value="enrollment">Administrator enrollment</option>}
          {action&&statusId!==customer.id&&<option value="status">{action.label}</option>}
        </select></label>
      </div>}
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
            <div className={styles.toolbar}>
              <button type="submit" disabled={refreshRequired || !statusReason.trim()}>
                {busy ? action.pendingLabel : action.confirmLabel}
              </button>{" "}
              <button type="button" onClick={() => { setStatusDraft(null); setStatusReason(""); }}>Cancel</button>
            </div>
          </fieldset>
        </form>
      )}
    {enrollmentCustomer?.id===customer.id&&canManage?<section className={styles.card}>
      <h3>Administrator enrollment — {enrollmentCustomer.displayName}</h3>
      {busy?<p role="status">Loading enrollment history…</p>:enrollments.length===0?<p>No administrator invitations recorded.</p>:<ul>{enrollments.map(item=><li key={item.id}><strong>{item.firstName} {item.lastName} — {item.status}</strong><p>{item.email}</p><p>Issued: {new Date(item.issuedAt).toLocaleString()} · Expires: {new Date(item.expiresAt).toLocaleString()}</p>{["PENDING","EXPIRED"].includes(item.status)&&<button type="button" disabled={busy||revoking!==null} onClick={()=>{setRevoking(item.id);setRevokeReason("");setRevokeConfirmed(false);setError(null);setNotice(null);}}>Revoke invitation</button>}{revoking===item.id&&<form onSubmit={event=>{event.preventDefault();void revokeInvitation();}}><fieldset disabled={busy} style={{display:"grid",gap:12,border:0,padding:0}}><label>Reason for revocation<textarea required maxLength={1000} value={revokeReason} onChange={event=>setRevokeReason(event.target.value)}/></label><label><input type="checkbox" required checked={revokeConfirmed} onChange={event=>setRevokeConfirmed(event.target.checked)}/> Invalidate this invitation permanently.</label><div className={styles.toolbar}><button type="submit" disabled={!revokeConfirmed||!revokeReason.trim()}>{busy?"Revoking…":"Confirm revocation"}</button>{" "}<button type="button" onClick={()=>{setRevoking(null);setRevokeReason("");setRevokeConfirmed(false);}}>Cancel</button></div></fieldset></form>}</li>)}</ul>}
      {!sendingForm && canInvite && !enrollmentCompleted && <div className={styles.toolbar}><button type="button" disabled={busy||refreshRequired||revoking!==null} onClick={()=>{setSendingForm(true);setInvitationConfirmed(false);setInvitationDraft({firstName:"",lastName:"",email:"",reason:""});setError(null);setNotice(null);}}>{outstanding?"Replace outstanding invitation":"Send administrator invitation"}</button></div>}
      {sendingForm&&<form onSubmit={event=>{event.preventDefault();void sendInvitation();}}><fieldset disabled={busy} style={{display:"grid",gap:12,border:0,padding:0}}>
        <p>Delivery requires configured email service and an allowed recipient. {outstanding?"The existing invitation will be invalidated before the new email is sent.":""}</p>
        <label>First name<input required maxLength={120} value={invitationDraft.firstName} onChange={event=>{setInvitationDraft({...invitationDraft,firstName:event.target.value});setInvitationConfirmed(false);}}/></label>
        <label>Last name<input required maxLength={120} value={invitationDraft.lastName} onChange={event=>{setInvitationDraft({...invitationDraft,lastName:event.target.value});setInvitationConfirmed(false);}}/></label>
        <label>Email<input type="email" required maxLength={320} value={invitationDraft.email} onChange={event=>{setInvitationDraft({...invitationDraft,email:event.target.value});setInvitationConfirmed(false);}}/></label>
        <label>Reason<textarea required maxLength={1000} value={invitationDraft.reason} onChange={event=>setInvitationDraft({...invitationDraft,reason:event.target.value})}/></label>
        <label><input type="checkbox" required checked={invitationConfirmed} onChange={event=>setInvitationConfirmed(event.target.checked)}/> I verified the recipient and authorize {outstanding?"replacement and delivery":"invitation delivery"}.</label>
        <div className={styles.toolbar}><button type="submit" disabled={refreshRequired||!invitationConfirmed}>{busy?"Sending…":"Confirm and send"}</button>{" "}<button type="button" onClick={()=>{setSendingForm(false);setInvitationConfirmed(false);}}>Cancel</button></div>
      </fieldset></form>}
      <div className={styles.toolbar}>
      {enrolledStatusAction && <button type="button" disabled={busy || refreshRequired} onClick={() => {
        setStatusDraft({ id: enrollmentCustomer.id, status: enrollmentCustomer.status, enrolled: true });
        setStatusReason("");
        setEnrollmentCustomerId(null);
        setError(null);
        setNotice(null);
      }}>{enrolledStatusAction.toStatus === "ONBOARDING" ? "Continue to activation" : enrolledStatusAction.label}</button>}
      <button type="button" disabled={busy} onClick={()=>{
        setNotice(null);
        void loadEnrollment(enrollmentCustomer);
      }}>Refresh history</button>{" "}<button type="button" disabled={busy} onClick={()=>{setEnrollmentCustomerId(null);setEnrollments([]);setRevoking(null);setRevokeReason("");setRevokeConfirmed(false);}}>Close</button>
      </div>
    </section>:null}
    {provisioning?.id===customer.id&&canManage?<section className={styles.card}>
      <h3>Create laboratory organization — {provisioning.displayName}</h3>
      <p>The organization will use the customer&apos;s legal and display names, remain inactive, and be permanently linked to this account. Administrator setup and activation are separate steps.</p>
      <form onSubmit={e=>{e.preventDefault();void provision();}}>
        <fieldset disabled={busy||refreshRequired} style={{display:"grid",gap:12,border:0,padding:0}}>
          <label>Organization login code<input required minLength={3} maxLength={63} pattern={"[a-z0-9][a-z0-9\\-]{2,62}"} value={tenantCode} onChange={e=>{setTenantCode(e.target.value);setTenantConfirmed(false);}} onBlur={e=>setTenantCode(e.target.value.trim())}/></label>
          <p>Use lowercase letters, numbers and hyphens. This code identifies the laboratory at sign-in.</p>
          <label>Reason for provisioning<textarea required maxLength={1000} value={tenantReason} onChange={e=>setTenantReason(e.target.value)}/></label>
          <label><input type="checkbox" required checked={tenantConfirmed} onChange={e=>setTenantConfirmed(e.target.checked)}/> I verified the customer and login code and authorize creation of an inactive organization.</label>
          <div className={styles.toolbar}><button type="submit" disabled={!tenantConfirmed||!tenantReason.trim()||!tenantCode}>{busy?"Creating…":"Create inactive organization"}</button>{" "}<button type="button" onClick={()=>{setProvisioning(null);setError(null);}}>Cancel</button></div>
        </fieldset>
      </form>
    </section>:null}
    {linking?.id===customer.id&&canManage?<section className={styles.card}>
      <h3>Link organization — {linking.displayName}</h3>
      <p>This binding cannot be reassigned or cleared through customer administration. Verify the exact organization before saving.</p>
      <form onSubmit={e=>{e.preventDefault();void saveLink();}}>
        <fieldset disabled={busy} style={{display:"grid",gap:12,border:0,padding:0}}>
          <label>Available organization<select required value={organizationId} onChange={e=>{setOrganizationId(e.target.value);setConfirmed(false);}}><option value="">Select organization</option>{choices.map(o=><option key={o.id} value={o.id}>{o.displayName} · {o.loginCode}</option>)}</select></label>
          {choices.length===0?<p>No active unbound organizations are available.</p>:null}
          <label>Reason for linking<textarea required maxLength={1000} value={linkReason} onChange={e=>setLinkReason(e.target.value)}/></label>
          <label><input type="checkbox" required checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I verified the organization and understand the binding cannot be reassigned.</label>
          <div className={styles.toolbar}><button type="submit" disabled={!organizationId||!confirmed||!linkReason.trim()}>{busy?"Linking…":"Link organization"}</button>{" "}<button type="button" onClick={()=>{setLinking(null);setError(null);}}>Cancel</button></div>
        </fieldset>
      </form>
    </section>:null}
    {editing?.id===customer.id&&canManage?<section className={styles.card}>
      <h3>Edit commercial profile — {editing.displayName}</h3>
      <form onSubmit={event=>{event.preventDefault();void saveProfile();}}>
        <fieldset disabled={busy} style={{display:"grid",gap:12,border:0,padding:0}}>
          <label>Lead/source<input value={form.leadSource} onChange={e=>setForm({...form,leadSource:e.target.value})}/></label>
          <label>Contract date/time (ISO or YYYY-MM-DD)<input value={form.contractAt} onChange={e=>setForm({...form,contractAt:e.target.value})}/></label>
          <label>Renewal date/time (ISO or YYYY-MM-DD)<input value={form.renewalAt} onChange={e=>setForm({...form,renewalAt:e.target.value})}/></label>
          <label>Onboarding charge (USD)<input inputMode="decimal" value={form.onboarding} onChange={e=>setForm({...form,onboarding:e.target.value})}/></label>
          <label>Discount (%)<input inputMode="decimal" value={form.discount} onChange={e=>setForm({...form,discount:e.target.value})}/></label>
          <label>Reason for updating customer commercial profile<textarea required maxLength={1000} value={form.reason} onChange={e=>setForm({...form,reason:e.target.value})}/></label>
          <div className={styles.toolbar}><button type="submit" disabled={busy}>{busy?"Saving…":"Save commercial profile"}</button>{" "}<button type="button" onClick={()=>{setEditing(null);setError(null);}}>Cancel</button></div>
        </fieldset>
      </form>
    </section>:null}
    </article>;
    })}
    </>}
    {refreshRequired && (
      <button type="button" disabled={busy} onClick={() => void refreshCustomerAccounts()}>
        Refresh customer accounts
      </button>
    )}
  </div>;
}
