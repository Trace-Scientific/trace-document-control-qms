"use client";

import { useEffect, useState } from "react";
import styles from "./platform-administration-shell.module.css";
import { PlatformCatalogAdministrationPanel } from "./platform-catalog-administration-panel";
import { PlatformPricingAnalysisPanel } from "./platform-pricing-analysis-panel";
import { TraceQmsQuotePanel } from "./trace-qms-quote-panel";

type Customer={id:string;accountCode:string;displayName:string;legalName:string;status:string;organizationId:string|null};
type Plan={planVersionId:string;planId:string;planCode:string;planName:string;version:number;billingCadence:"MONTHLY"|"ANNUAL"|"CUSTOM"|null;currency:string|null;baseAmountCents:number|null;includedFullUsers:number|null;additionalUserRateCents:number|null;storageAllowanceGb:number|null};
type Subscription={id:string;customerAccountId:string;planVersionId:string;status:"PENDING"|"ACTIVE"|"SUSPENDED"|"CANCELLED"|"EXPIRED";startsAt:string;endsAt:string|null;lockVersion:number;customerCode:string;customerName:string;planCode:string;planName:string;planVersion:number;contractBillingCadence:"MONTHLY"|"ANNUAL"|"CUSTOM"|null;contractCurrency:string|null;contractBaseAmountCents:number|null;contractIncludedFullUsers:number|null;contractAdditionalUserRateCents:number|null;contractStorageAllowanceGb:number|null;contractTermsNote:string|null;effectiveBillingCadence:"MONTHLY"|"ANNUAL"|"CUSTOM"|null;effectiveCurrency:string|null;effectiveBaseAmountCents:number|null;effectiveIncludedFullUsers:number|null;effectiveAdditionalUserRateCents:number|null;effectiveStorageAllowanceGb:number|null};
type Override={id:string;customerAccountId:string;customerCode:string;customerName:string;featureKey:string;featureName:string;decision:"ENABLE"|"DISABLE";effectiveFrom:string;effectiveTo:string|null;reason:string;createdAt:string};
type ActiveFeature={id:string;key:string;name:string;productId:string};

function money(currency:string|null,cents:number|null){
  if(!currency||cents===null) return "Not set";
  try{return new Intl.NumberFormat(undefined,{style:"currency",currency}).format(cents/100);}catch{return currency+" "+(cents/100).toFixed(2);}
}

function nextStatuses(status:Subscription["status"]):Subscription["status"][]{
  if(status==="PENDING") return ["ACTIVE","CANCELLED"];
  if(status==="ACTIVE") return ["SUSPENDED","CANCELLED","EXPIRED"];
  if(status==="SUSPENDED") return ["ACTIVE","CANCELLED","EXPIRED"];
  return [];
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
  const eligibleCustomers = customers.filter((customer) =>
    customer.organizationId && (customer.status === "ONBOARDING" || customer.status === "ACTIVE"),
  );
  const customerId = eligibleCustomers.some((customer) => customer.id === selectedCustomerId) ? selectedCustomerId : "";
  const selectedPlan = plans.find((plan) => plan.planVersionId === selectedPlanVersionId);

  async function load(){
    const r=await fetch("/api/platform/subscriptions/workspace",{cache:"no-store"});
    const p=await r.json().catch(()=>null);
    if(!r.ok) throw new Error(p?.error||"Subscriptions workspace could not be loaded.");
    setPlans(p.data.plans); setSubscriptions(p.data.subscriptions); setOverrides(p.data.overrides); setActiveFeatures(p.data.activeFeatures);
  }

  useEffect(()=>{void Promise.resolve().then(()=>load()).catch(e=>setError(e instanceof Error?e.message:"Subscriptions workspace could not be loaded."));},[]);

  async function createSubscription(){
    if (busy || !canManage || !customerId || !selectedPlan) return;
    const plan = selectedPlan;
    const planVersionId = plan.planVersionId;
    const reason=window.prompt("Reason for assigning this subscription");
    if(!reason?.trim()) return;
    setBusy(true);setError(null);setNotice(null);
    try{
      const custom=window.confirm("Use customer-specific contracted terms instead of inheriting all terms from the selected plan version?");
      let contracted:Record<string,unknown>={};
      if(custom){
        const cadence=(window.prompt("Contract billing cadence: MONTHLY, ANNUAL, or CUSTOM",plan?.billingCadence??"MONTHLY")||"").toUpperCase();
        if(!["MONTHLY","ANNUAL","CUSTOM"].includes(cadence)){setError("Contract billing cadence is invalid.");setBusy(false);return;}
        const currency=(window.prompt("Contract currency",plan?.currency??"USD")||"").toUpperCase();
        if(!/^[A-Z]{3}$/.test(currency)){setError("Contract currency must be a 3-letter code.");setBusy(false);return;}
        const baseRaw=window.prompt("Contract base amount in cents",String(plan?.baseAmountCents??0)); if(baseRaw===null){setBusy(false);return;}
        const usersRaw=window.prompt("Contract included full users",String(plan?.includedFullUsers??0)); if(usersRaw===null){setBusy(false);return;}
        const addRaw=window.prompt("Contract additional user rate in cents (optional)",plan?.additionalUserRateCents==null?"":String(plan.additionalUserRateCents)); if(addRaw===null){setBusy(false);return;}
        const storageRaw=window.prompt("Contract storage allowance GB (optional)",plan?.storageAllowanceGb==null?"":String(plan.storageAllowanceGb)); if(storageRaw===null){setBusy(false);return;}
        const note=window.prompt("Contract / grandfathering note (optional)","");
        const base=Number(baseRaw),users=Number(usersRaw),add=addRaw.trim()===""?null:Number(addRaw),storage=storageRaw.trim()===""?null:Number(storageRaw);
        if(!Number.isInteger(base)||base<0||!Number.isInteger(users)||users<0||(add!==null&&(!Number.isInteger(add)||add<0))||(storage!==null&&(!Number.isInteger(storage)||storage<0))){setError("Contract amounts and allowances must be non-negative integers.");setBusy(false);return;}
        contracted={contractBillingCadence:cadence,contractCurrency:currency,contractBaseAmountCents:base,contractIncludedFullUsers:users,contractAdditionalUserRateCents:add,contractStorageAllowanceGb:storage,contractTermsNote:note?.trim()||null};
      }
      const r=await fetch("/api/platform/subscriptions",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({customerAccountId:customerId,planVersionId,startsAt:new Date().toISOString(),...contracted,reason})});
      const p=await r.json().catch(()=>null);
      if(!r.ok) throw new Error(p?.error||"Subscription could not be created.");
      setSelectedCustomerId("");
      setSelectedPlanVersionId("");
      setNotice("Subscription created in PENDING state. Activate it only after commercial review.");
      await load();
    }catch(e){setError(e instanceof Error?e.message:"Subscription could not be created.");}
    finally{setBusy(false);}
  }

  async function transition(subscription:Subscription,toStatus:Subscription["status"]){
    const reason=window.prompt("Reason for changing "+subscription.customerName+" from "+subscription.status+" to "+toStatus);
    if(!reason?.trim()) return;
    setBusy(true);setError(null);setNotice(null);
    try{
      const r=await fetch("/api/platform/subscriptions/"+encodeURIComponent(subscription.id),{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({toStatus,expectedLockVersion:subscription.lockVersion,reason})});
      const p=await r.json().catch(()=>null);
      if(!r.ok) throw new Error(p?.error||"Subscription status could not be changed.");
      setNotice("Subscription changed to "+toStatus+". Historical subscription-change evidence was preserved.");
      await load();
    }catch(e){setError(e instanceof Error?e.message:"Subscription status could not be changed.");}
    finally{setBusy(false);}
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
    <TraceQmsQuotePanel />
    <article className={styles.card}>
      <h3>Active plan versions</h3>
      <p>Pricing and allowances come from immutable activated plan versions. Existing subscriptions remain pinned to their contracted version.</p>
      {plans.length===0?<p>No active plan version is available.</p>:plans.map(plan=><div key={plan.planVersionId}>
        <strong>{plan.planName} · v{plan.version}</strong>
        <p>{plan.billingCadence??"Cadence not set"} · {money(plan.currency,plan.baseAmountCents)} · {plan.includedFullUsers??0} included full users</p>
      </div>)}
      {canManage && (
        <form onSubmit={(event) => { event.preventDefault(); void createSubscription(); }}>
          <fieldset disabled={busy || eligibleCustomers.length === 0 || plans.length === 0}
            style={{ display: "grid", gap: 12, border: 0, padding: 0 }}>
            <label>
              Customer account
              <select required value={customerId} onChange={(event) => setSelectedCustomerId(event.target.value)}>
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
            <div>
              <button type="submit" disabled={!customerId || !selectedPlan}>
                {busy ? "Working…" : "Create pending subscription"}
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
        {canManage?nextStatuses(item.status).map(status=><button key={status} type="button" disabled={busy} onClick={()=>void transition(item,status)}>{status}</button>):null}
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
  </div>;
}
