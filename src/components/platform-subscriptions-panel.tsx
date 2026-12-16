"use client";

import { useEffect, useRef, useState } from "react";
import { submitWorkspaceChange } from "@/lib/workspace-submission";
import styles from "./platform-administration-shell.module.css";
import { PlatformCatalogAdministrationPanel } from "./platform-catalog-administration-panel";
import { PlatformPricingAnalysisPanel } from "./platform-pricing-analysis-panel";
import { TraceQmsQuotePanel } from "./trace-qms-quote-panel";

type Customer={id:string;accountCode:string;displayName:string;legalName:string;status:string;organizationId:string|null};
type Plan={planVersionId:string;planId:string;planCode:string;planName:string;version:number;billingCadence:"MONTHLY"|"ANNUAL"|"CUSTOM"|null;currency:string|null;baseAmountCents:number|null;includedFullUsers:number|null;additionalUserRateCents:number|null;storageAllowanceGb:number|null};
type Subscription={id:string;customerAccountId:string;planVersionId:string;commercialProposalId:string|null;predecessorSubscriptionId:string|null;status:"PENDING"|"ACTIVE"|"SUSPENDED"|"CANCELLED"|"EXPIRED";startsAt:string;endsAt:string|null;lockVersion:number;customerCode:string;customerName:string;planCode:string;planName:string;planVersion:number;contractBillingCadence:"MONTHLY"|"ANNUAL"|"CUSTOM"|null;contractCurrency:string|null;contractBaseAmountCents:number|null;contractIncludedFullUsers:number|null;contractAdditionalUserRateCents:number|null;contractStorageAllowanceGb:number|null;contractTermsNote:string|null;effectiveBillingCadence:"MONTHLY"|"ANNUAL"|"CUSTOM"|null;effectiveCurrency:string|null;effectiveBaseAmountCents:number|null;effectiveIncludedFullUsers:number|null;effectiveAdditionalUserRateCents:number|null;effectiveStorageAllowanceGb:number|null};
type Override={id:string;customerAccountId:string;customerCode:string;customerName:string;featureKey:string;featureName:string;decision:"ENABLE"|"DISABLE";effectiveFrom:string;effectiveTo:string|null;reason:string;createdAt:string};
type ActiveFeature={id:string;key:string;name:string;productId:string};
type SubscriptionStatus = Subscription["status"];

const statusActions = {
  ACTIVE: "Activate",
  SUSPENDED: "Suspend",
  CANCELLED: "Cancel subscription",
  EXPIRED: "Mark expired",
} as const;

function money(currency:string|null,cents:number|null){
  if(!currency||cents===null) return "Not set";
  try{return new Intl.NumberFormat(undefined,{style:"currency",currency}).format(cents/100);}catch{return currency+" "+(cents/100).toFixed(2);}
}

function nextStatuses(status: SubscriptionStatus): (keyof typeof statusActions)[] {
  if(status==="PENDING") return ["ACTIVE","CANCELLED"];
  if(status==="ACTIVE") return ["SUSPENDED","CANCELLED","EXPIRED"];
  if(status==="SUSPENDED") return ["ACTIVE","CANCELLED","EXPIRED"];
  return [];
}

function contractedTerms(form: FormData) {
  const value = (name: string) => form.get(name)?.toString().trim() ?? "";
  const optionalInteger = (name: string) => value(name) === "" ? null : Number(value(name));
  return {
    contractBillingCadence: value("contractBillingCadence"),
    contractCurrency: value("contractCurrency").toUpperCase(),
    contractBaseAmountCents: Number(value("contractBaseAmountCents")),
    contractIncludedFullUsers: Number(value("contractIncludedFullUsers")),
    contractAdditionalUserRateCents: optionalInteger("contractAdditionalUserRateCents"),
    contractStorageAllowanceGb: optionalInteger("contractStorageAllowanceGb"),
    contractTermsNote: value("contractTermsNote") || null,
  };
}

export function PlatformSubscriptionsPanel({customers,canManage,canManageEntitlements}:{customers:Customer[];canManage:boolean;canManageEntitlements:boolean}){
  const [plans,setPlans]=useState<Plan[]>([]);
  const [subscriptions,setSubscriptions]=useState<Subscription[]>([]);
  const [overrides,setOverrides]=useState<Override[]>([]);
  const [activeFeatures,setActiveFeatures]=useState<ActiveFeature[]>([]);
  const [error,setError]=useState<string|null>(null);
  const [notice,setNotice]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [selectedPlanVersionId, setSelectedPlanVersionId] = useState("");
  const [customTerms, setCustomTerms] = useState(false);
  const [useApprovedProposal, setUseApprovedProposal] = useState(false);
  const [approvedProposalId, setApprovedProposalId] = useState("");
  const [renewalId, setRenewalId] = useState("");
  const renewal = subscriptions.find(item => item.id === renewalId);
  const [statusDraft, setStatusDraft] = useState<{
    id: string; lockVersion: number; toStatus: keyof typeof statusActions;
  } | null>(null);
  const [refreshRequired, setRefreshRequired] = useState(false);
  const savingSubscription = useRef(false);
  const eligibleCustomers = customers.filter((customer) =>
    customer.organizationId && (customer.status === "ONBOARDING" || customer.status === "ACTIVE"),
  );
  const selectedCustomer = eligibleCustomers.find((customer) => customer.id === selectedCustomerId);
  const selectedPlan = plans.find((plan) => plan.planVersionId === selectedPlanVersionId);
  const statusChange = subscriptions.some((subscription) =>
    subscription.id === statusDraft?.id && subscription.lockVersion === statusDraft.lockVersion,
  ) ? statusDraft : null;

  async function load(){
    const r=await fetch("/api/platform/subscriptions/workspace",{cache:"no-store"});
    const p=await r.json().catch(()=>null);
    if(!r.ok) throw new Error(p?.error||"Subscriptions workspace could not be loaded.");
    setPlans(p.data.plans); setSubscriptions(p.data.subscriptions); setOverrides(p.data.overrides); setActiveFeatures(p.data.activeFeatures);
  }

  useEffect(()=>{void Promise.resolve().then(()=>load()).catch(e=>setError(e instanceof Error?e.message:"Subscriptions workspace could not be loaded."));},[]);

  async function saveSubscription(change: {
    path: string; method: "POST" | "PATCH"; input: object;
    confirmation: string; onSaved: () => void;
  }) {
    if (!canManage || busy || refreshRequired || savingSubscription.current) return;
    savingSubscription.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await submitWorkspaceChange(change.path, change.input, "Subscription could not be saved.", change.method);
      if (result.status === "rejected") {
        setError(result.message);
      } else if (result.status === "unconfirmed") {
        setRefreshRequired(true);
        setError("The save could not be confirmed. Refresh subscriptions and check the list before retrying.");
      } else {
        change.onSaved();
        setNotice(change.confirmation);
        try {
          await load();
        } catch {
          setRefreshRequired(true);
          setError("Refresh subscriptions to see the saved change.");
        }
      }
    } finally {
      savingSubscription.current = false;
      setBusy(false);
    }
  }

  function createSubscription(form: HTMLFormElement) {
    const data = new FormData(form);
    const reason = data.get("reason")?.toString().trim();
    if (!reason) { setError("Enter a reason for creating the subscription."); return; }
    if (!selectedCustomer || !selectedPlan) return;
    if (useApprovedProposal && !approvedProposalId.trim()) return;
    if (renewalId && (!renewal?.endsAt || renewal.customerAccountId !== selectedCustomer.id || !useApprovedProposal)) return;
    void saveSubscription({
      path: "/api/platform/subscriptions",
      method: "POST",
      input: {
        customerAccountId: selectedCustomer.id, planVersionId: selectedPlan.planVersionId,
        startsAt: renewal?.endsAt ?? new Date().toISOString(), reason,
        ...(renewal && { predecessorSubscriptionId: renewal.id }),
        ...(useApprovedProposal
          ? { commercialProposalId: approvedProposalId.trim() }
          : customTerms && contractedTerms(data)),
      },
      confirmation: `Pending subscription created for ${selectedCustomer.displayName}.`,
      onSaved: () => {
        form.reset();
        setSelectedCustomerId("");
        setSelectedPlanVersionId("");
        setCustomTerms(false);
        setUseApprovedProposal(false);
        setApprovedProposalId("");
        setRenewalId("");
      },
    });
  }

  function transition(subscription: Subscription, form: HTMLFormElement) {
    const reason = new FormData(form).get("reason")?.toString().trim();
    if (!reason) { setError("Enter a reason for changing the subscription status."); return; }
    if (!statusChange || statusChange.id !== subscription.id) return;
    void saveSubscription({
      path: `/api/platform/subscriptions/${encodeURIComponent(subscription.id)}`,
      method: "PATCH",
      input: { toStatus: statusChange.toStatus, expectedLockVersion: subscription.lockVersion, reason },
      confirmation: `${subscription.customerName} subscription changed to ${statusChange.toStatus.toLowerCase()}.`,
      onSaved: () => setStatusDraft(null),
    });
  }

  async function refreshSubscriptions() {
    setBusy(true);
    try {
      await load();
      setRefreshRequired(false);
      setError(null);
    } catch {
      setError("Subscriptions could not be refreshed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function createOverride(){
    const eligible=customers.filter(c=>c.status==="ACTIVE"&&c.organizationId);
    if(!eligible.length){setError("No active tenant-linked customer is available.");return;}
    if(!activeFeatures.length){setError("No active feature/module is available.");return;}
    const customerId=window.prompt("Customer account ID",eligible[0].id); if(!customerId) return;
    const featureId=window.prompt("Active feature/module ID",activeFeatures[0].id); if(!featureId) return;
    const decision=(window.prompt("Override decision: ENABLE or DISABLE","ENABLE")||"").toUpperCase();
    if(decision!=="ENABLE"&&decision!=="DISABLE"){setError("Decision must be ENABLE or DISABLE.");return;}
    const reason=window.prompt("Reason for this entitlement override"); if(!reason?.trim()) return;
    setBusy(true);setError(null);setNotice(null);
    try{
      const r=await fetch("/api/platform/entitlements/overrides",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({customerAccountId:customerId,featureId,decision,effectiveFrom:new Date().toISOString(),reason})});
      const p=await r.json().catch(()=>null); if(!r.ok) throw new Error(p?.error||"Entitlement override could not be created.");
      setNotice("Effective-dated entitlement override created. Tenant RBAC was not changed.");
      await load();
    }catch(e){setError(e instanceof Error?e.message:"Entitlement override could not be created.");}
    finally{setBusy(false);}
  }

  async function revokeOverride(item:Override){
    const reason=window.prompt("Reason for revoking this entitlement override"); if(!reason?.trim()) return;
    setBusy(true);setError(null);setNotice(null);
    try{
      const r=await fetch("/api/platform/entitlements/overrides/"+encodeURIComponent(item.id)+"/revoke",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({reason})});
      const p=await r.json().catch(()=>null); if(!r.ok) throw new Error(p?.error||"Entitlement override could not be revoked.");
      setNotice("Entitlement override revoked with audit evidence preserved.");
      await load();
    }catch(e){setError(e instanceof Error?e.message:"Entitlement override could not be revoked.");}
    finally{setBusy(false);}
  }

  return <div className={styles.grid}>
    <PlatformCatalogAdministrationPanel canManage={canManage} />
    <PlatformPricingAnalysisPanel canManage={canManage} />
    <TraceQmsQuotePanel onUseApprovedProposal={canManage ? (id) => {
      setUseApprovedProposal(true);
      setApprovedProposalId(id);
    } : undefined} />
    <article className={styles.card}>
      <h3>Active plan versions</h3>
      <p>Pricing and allowances come from immutable activated plan versions. Existing subscriptions remain pinned to their contracted version.</p>
      {plans.length===0?<p>No active plan version is available.</p>:plans.map(plan=><div key={plan.planVersionId}>
        <strong>{plan.planName} · v{plan.version}</strong>
        <p>{plan.billingCadence??"Cadence not set"} · {money(plan.currency,plan.baseAmountCents)} · {plan.includedFullUsers??0} included full users</p>
      </div>)}
      {canManage && (
        <form id="pending-subscription" onSubmit={(event) => { event.preventDefault(); createSubscription(event.currentTarget); }}>
          <fieldset disabled={busy || refreshRequired || statusChange !== null || eligibleCustomers.length === 0 || plans.length === 0}
            style={{ display: "grid", gap: 12, border: 0, padding: 0 }}>
            {renewalId && <div>
              <strong>Prepare successor subscription</strong>
              <p>{renewal?.customerName} · Starts {renewal?.endsAt ? new Date(renewal.endsAt).toISOString() : "Unavailable"}</p>
              <button type="button" onClick={() => { setRenewalId(""); setApprovedProposalId(""); }}>Cancel renewal</button>
            </div>}
            <label>
              Customer account
              <select required disabled={!!renewalId} value={selectedCustomer?.id ?? ""} onChange={(event) => setSelectedCustomerId(event.target.value)}>
                <option value="">Select a customer</option>
                {eligibleCustomers.map((customer) => (
                  <option key={customer.id} value={customer.id}>
                    {customer.displayName} · {customer.accountCode} · {customer.status}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Active plan version
              <select required value={selectedPlan?.planVersionId ?? ""}
                onChange={(event) => setSelectedPlanVersionId(event.target.value)}>
                <option value="">Select a plan version</option>
                {plans.map((plan) => (
                  <option key={plan.planVersionId} value={plan.planVersionId}>
                    {plan.planName} · {plan.planCode} · v{plan.version}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <input type="checkbox" checked={useApprovedProposal} disabled={!!renewalId} onChange={(event) => setUseApprovedProposal(event.target.checked)} />
              Use an approved commercial proposal
            </label>
            {useApprovedProposal && <label>
              Approved proposal ID
              <input value={approvedProposalId} required onChange={(event) => setApprovedProposalId(event.target.value)} />
            </label>}
            {useApprovedProposal && <p>The proposal supplies the recurring price and a 12-month term. Select its customer and a plan with matching modules.</p>}
            {!useApprovedProposal && <label>
              <input type="checkbox" checked={customTerms} disabled={!selectedPlan}
                onChange={(event) => setCustomTerms(event.target.checked)} />
              Use customer-specific contract terms
            </label>}
            {!useApprovedProposal && customTerms && selectedPlan && (
              <fieldset key={selectedPlan.planVersionId} style={{ display: "grid", gap: 12 }}>
                <legend>Contract terms</legend>
                <label>
                  Billing cadence
                  <select name="contractBillingCadence" defaultValue={selectedPlan.billingCadence ?? "MONTHLY"} required>
                    <option value="MONTHLY">Monthly</option>
                    <option value="ANNUAL">Annual</option>
                    <option value="CUSTOM">Custom</option>
                  </select>
                </label>
                <label>
                  Currency code
                  <input name="contractCurrency" defaultValue={selectedPlan.currency ?? "USD"}
                    pattern="[A-Za-z]{3}" maxLength={3} required />
                </label>
                <label>
                  Base amount (cents)
                  <input name="contractBaseAmountCents" type="number" min={0} max={2147483647} step={1}
                    defaultValue={selectedPlan.baseAmountCents ?? 0} required />
                </label>
                <label>
                  Included full users
                  <input name="contractIncludedFullUsers" type="number" min={0} max={2147483647} step={1}
                    defaultValue={selectedPlan.includedFullUsers ?? 0} required />
                </label>
                <label>
                  Additional user rate (cents)
                  <input name="contractAdditionalUserRateCents" type="number" min={0} max={2147483647} step={1}
                    defaultValue={selectedPlan.additionalUserRateCents ?? ""} />
                </label>
                <label>
                  Storage allowance (GB)
                  <input name="contractStorageAllowanceGb" type="number" min={0} max={2147483647} step={1}
                    defaultValue={selectedPlan.storageAllowanceGb ?? ""} />
                </label>
                <label>
                  Contract note
                  <textarea name="contractTermsNote" maxLength={1000} />
                </label>
              </fieldset>
            )}
            <label>
              Reason for creating the subscription
              <textarea name="reason" required maxLength={1000} />
            </label>
            <div>
              <button type="submit" disabled={!selectedCustomer || !selectedPlan}>
                {busy && !statusChange ? "Working…" : renewalId ? "Create pending successor" : "Create pending subscription"}
              </button>
            </div>
          </fieldset>
          {eligibleCustomers.length === 0 && <p>Link a laboratory to an onboarding or active customer before preparing a subscription.</p>}
        </form>
      )}
    </article>

    <article className={styles.card}>
      <h3>Customer subscriptions</h3>
      <p>Commercial subscription state is separate from tenant QMS roles and does not rewrite governed historical records.</p>
      {subscriptions.length===0?<p>No subscriptions are configured.</p>:subscriptions.map(item=><div key={item.id}>
        <strong>{item.customerName} · {item.planName} v{item.planVersion}</strong>
        <p>{item.status} · starts {new Date(item.startsAt).toLocaleDateString()}</p>
        <p>Effective terms: {item.effectiveBillingCadence??"Cadence not set"} · {money(item.effectiveCurrency,item.effectiveBaseAmountCents)} · {item.effectiveIncludedFullUsers??0} included full users</p>
        <p>{item.contractBaseAmountCents!==null||item.contractBillingCadence!==null||item.contractCurrency!==null?"Customer-specific contracted / grandfathered terms":"Inherits immutable plan-version terms"}{item.contractTermsNote?" · "+item.contractTermsNote:""}</p>
        {item.commercialProposalId && <p>Approved proposal {item.commercialProposalId}
          {item.endsAt && <> · Term ends {new Date(item.endsAt).toLocaleDateString()}</>}
        </p>}
        {item.predecessorSubscriptionId && <p>Renews subscription {item.predecessorSubscriptionId}</p>}
        {subscriptions.some(other => other.predecessorSubscriptionId === item.id) && <p>Successor subscription already prepared.</p>}
        {canManage && item.commercialProposalId && item.endsAt &&
          (item.status === "ACTIVE" || item.status === "EXPIRED") &&
          !subscriptions.some(other => other.predecessorSubscriptionId === item.id) &&
          eligibleCustomers.some(customer => customer.id === item.customerAccountId) &&
          <button type="button" disabled={busy || refreshRequired || !!statusChange || !!renewalId}
            onClick={() => {
              setRenewalId(item.id);
              setSelectedCustomerId(item.customerAccountId);
              setSelectedPlanVersionId("");
              setUseApprovedProposal(true);
              setApprovedProposalId("");
              setCustomTerms(false);
              document.getElementById("pending-subscription")?.scrollIntoView({ block: "start" });
            }}>Renew subscription</button>}
        {canManage && (statusChange?.id === item.id ? (
          <form onSubmit={(event) => { event.preventDefault(); transition(item, event.currentTarget); }}>
            <fieldset disabled={busy} style={{ display: "grid", gap: 12, border: 0, padding: 0 }}>
              <label>
                Reason to change this subscription from {item.status.toLowerCase()} to {statusChange.toStatus.toLowerCase()}
                <textarea name="reason" required maxLength={1000} />
              </label>
              <div>
                <button type="submit" disabled={refreshRequired}>
                  {busy ? "Updating subscription…" : statusActions[statusChange.toStatus]}
                </button>{" "}
                <button type="button" onClick={() => setStatusDraft(null)}>Back</button>
              </div>
            </fieldset>
          </form>
        ) : nextStatuses(item.status).map((status) => (
          <button key={status} type="button" disabled={busy || refreshRequired || statusChange !== null || !!renewalId}
            onClick={() => {
              setError(null);
              setNotice(null);
              setStatusDraft({ id: item.id, lockVersion: item.lockVersion, toStatus: status });
            }}>
            {statusActions[status]}
          </button>
        )))}
      </div>)}
    </article>

    <article className={styles.card}>
      <h3>Active entitlement overrides</h3>
      <p>Overrides are effective-dated commercial feature decisions. They do not create tenant permissions.</p>
      {canManageEntitlements?<button type="button" disabled={busy} onClick={()=>void createOverride()}>Create entitlement override</button>:null}
      {overrides.length===0?<p>No active entitlement overrides.</p>:overrides.map(item=><div key={item.id}>
        <strong>{item.customerName} · {item.featureName}</strong>
        <p>{item.decision} · effective {new Date(item.effectiveFrom).toLocaleDateString()}</p>
        {canManageEntitlements?<button type="button" disabled={busy} onClick={()=>void revokeOverride(item)}>Revoke override</button>:null}
      </div>)}
    </article>

    {error?<div className={styles.error} role="alert">{error}</div>:null}
    {notice?<div className={styles.notice} role="status">{notice}</div>:null}
    {refreshRequired && <button type="button" disabled={busy} onClick={() => void refreshSubscriptions()}>
      Refresh subscriptions
    </button>}
  </div>;
}
