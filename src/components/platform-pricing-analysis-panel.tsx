"use client";

import { useEffect, useState } from "react";
import styles from "./platform-administration-shell.module.css";

type Cost={
  id:string;planVersionId:string;infrastructureMonthlyCents:number;supportMonthlyCents:number;
  operationsMonthlyCents:number;paymentFeeBasisPoints:number;paymentFixedFeeCents:number;
  onboardingCostCents:number;notes:string|null;assumptionDate:string;lockVersion:number;
};
type Analysis={
  planVersionId:string;planCode:string;planName:string;version:number;status:string;
  billingCadence:"MONTHLY"|"ANNUAL"|"CUSTOM"|null;currency:string|null;baseAmountCents:number|null;
  cost:Cost|null;normalizedMonthlyRevenueCents:number|null;estimatedMonthlyCostCents:number|null;
  estimatedMonthlyGrossMarginCents:number|null;estimatedGrossMarginPercent:number|null;
};
type Competitor={
  id:string;competitorName:string;offeringName:string|null;billingCadence:string|null;currency:string|null;
  amountCents:number|null;includedUsers:number|null;sourceLabel:string;sourceUrl:string|null;
  observedOn:string;notes:string|null;createdAt:string;
};

function money(currency:string|null,cents:number|null){
  if(!currency||cents===null) return "Not available";
  try{return new Intl.NumberFormat(undefined,{style:"currency",currency}).format(cents/100);}
  catch{return currency+" "+(cents/100).toFixed(2);}
}

export function PlatformPricingAnalysisPanel({canManage}:{canManage:boolean}){
  const [analysis,setAnalysis]=useState<Analysis[]>([]);
  const [competitors,setCompetitors]=useState<Competitor[]>([]);
  const [error,setError]=useState<string|null>(null);
  const [notice,setNotice]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);

  async function load(){
    const r=await fetch("/api/platform/pricing-analysis/workspace",{cache:"no-store"});
    const p=await r.json().catch(()=>null);
    if(!r.ok) throw new Error(p?.error||"Commercial pricing analysis could not be loaded.");
    setAnalysis(p.data.analysis);setCompetitors(p.data.competitors);
  }

  useEffect(()=>{void Promise.resolve().then(()=>load()).catch(e=>setError(e instanceof Error?e.message:"Commercial pricing analysis could not be loaded."));},[]);

  const [editor,setEditor]=useState<{kind:"cost";item:Analysis}|{kind:"competitor"}|null>(null);
  const [fields,setFields]=useState<Record<string,string>>({});
  const today=()=>new Date().toISOString().slice(0,10);
  const major=(n:number)=> (n/100).toFixed(2);
  function setCosts(item:Analysis){
    const c=item.cost;
    setFields({infra:major(c?.infrastructureMonthlyCents??0),support:major(c?.supportMonthlyCents??0),ops:major(c?.operationsMonthlyCents??0),bps:major(c?.paymentFeeBasisPoints??0),fixed:major(c?.paymentFixedFeeCents??0),onboarding:major(c?.onboardingCostCents??0),date:c?.assumptionDate?.slice(0,10)??today(),notes:c?.notes??"",reason:""});
    setError(null);setNotice(null);setEditor({kind:"cost",item});
  }
  function addCompetitor(){
    setFields({name:"",offering:"",cadence:"MONTHLY",currency:"USD",amount:"",users:"",source:"",url:"",date:today(),notes:"",reason:""});
    setError(null);setNotice(null);setEditor({kind:"competitor"});
  }
  const minor=(v:string)=>/^\d+(\.\d{1,2})?$/.test(v.trim())?Math.round(Number(v)*100):NaN;
  const valid=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=2147483647;
  async function save(){
    if(!editor||busy||!canManage)return;
    if(!fields.reason.trim()){setError("Enter a reason for the change.");return;}
    if(editor.kind==="cost"){
      const values=["infra","support","ops","bps","fixed","onboarding"].map(k=>minor(fields[k]));
      if(values.some(v=>!valid(v))||values[3]>10000){setError("Enter valid non-negative costs and a payment fee of 0–100%.");return;}
      await post("/api/platform/pricing-analysis/costs",{planVersionId:editor.item.planVersionId,infrastructureMonthlyCents:values[0],supportMonthlyCents:values[1],operationsMonthlyCents:values[2],paymentFeeBasisPoints:values[3],paymentFixedFeeCents:values[4],onboardingCostCents:values[5],assumptionDate:fields.date,notes:fields.notes.trim()||null,expectedLockVersion:editor.item.cost?.lockVersion??null,reason:fields.reason},"Cost assumptions saved with platform audit evidence.");
    }else{
      const amount=fields.amount.trim()?minor(fields.amount):null;
      const users=fields.users.trim()?(/^\d+$/.test(fields.users.trim())?Number(fields.users):NaN):null;
      const currency=fields.currency.trim().toUpperCase();
      if((amount!==null&&!valid(amount))||(users!==null&&!valid(users))||(currency&&!/^[A-Z]{3}$/.test(currency))){setError("Enter valid price, user count and currency.");return;}
      if(!fields.name.trim()||!fields.source.trim()){setError("Competitor and source are required.");return;}
      await post("/api/platform/pricing-analysis/competitors",{competitorName:fields.name,offeringName:fields.offering.trim()||null,billingCadence:fields.cadence||null,currency:currency||null,amountCents:amount,includedUsers:users,sourceLabel:fields.source,sourceUrl:fields.url.trim()||null,observedOn:fields.date,notes:fields.notes.trim()||null,reason:fields.reason},"Competitive pricing observation recorded.");
    }
  }

  async function post(url:string,body:Record<string,unknown>,success:string){
    setBusy(true);setError(null);setNotice(null);
    try{
      const r=await fetch(url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
      const p=await r.json().catch(()=>null);if(!r.ok)throw new Error(p?.error||"Pricing analysis action failed.");
      setEditor(null);setNotice(success);try{await load();}catch{setError("Saved, but the list could not refresh. Reload before making further changes.");}
    }catch(e){setError(e instanceof Error?e.message:"Pricing analysis action failed.");}
    finally{setBusy(false);}
  }

  return <article className={styles.card}>
    <h3>Commercial pricing analysis</h3>
    <p>Internal planning only. Public pricing remains configurable and business-approved; this workspace does not publish prices.</p>
    {analysis.length===0?<p>No plan versions are available.</p>:analysis.map(item=><div key={item.planVersionId}>
      <strong>{item.planName} · v{item.version} · {item.status}</strong>
      <p>Catalog: {item.billingCadence??"No cadence"} · {money(item.currency,item.baseAmountCents)}</p>
      <p>Normalized monthly revenue: {money(item.currency,item.normalizedMonthlyRevenueCents)} · estimated monthly cost: {money(item.currency,item.estimatedMonthlyCostCents)}</p>
      <p>Estimated monthly gross margin: {money(item.currency,item.estimatedMonthlyGrossMarginCents)}{item.estimatedGrossMarginPercent===null?"":" · "+item.estimatedGrossMarginPercent.toFixed(2)+"%"}</p>
      <p>Assumptions: {item.cost?new Date(item.cost.assumptionDate).toLocaleDateString()+" · onboarding cost "+money(item.currency,item.cost.onboardingCostCents):"Not entered"}</p>
      {canManage?<button type="button" disabled={busy||editor!==null} onClick={()=>void setCosts(item)}>{item.cost?"Update cost assumptions":"Add cost assumptions"}</button>:null}
    </div>)}

    <h4>Competitive pricing observations</h4>
    <p>Observations are dated and source-attributed because competitor pricing changes.</p>
    {canManage?<button type="button" disabled={busy||editor!==null} onClick={()=>void addCompetitor()}>Record competitor observation</button>:null}
    {competitors.length===0?<p>No competitor observations recorded.</p>:competitors.map(item=><div key={item.id}>
      <strong>{item.competitorName}{item.offeringName?" · "+item.offeringName:""}</strong>
      <p>{item.billingCadence??"Cadence not recorded"} · {money(item.currency,item.amountCents)}{item.includedUsers===null?"":" · "+item.includedUsers+" users"}</p>
      <p>Observed {new Date(item.observedOn).toLocaleDateString()} · Source: {item.sourceLabel}</p>
      {item.sourceUrl?<p><a href={item.sourceUrl} target="_blank" rel="noreferrer">Open recorded source</a></p>:null}
    </div>)}
    {editor&&canManage?<form onSubmit={e=>{e.preventDefault();void save();}}>
      <h4>{editor.kind==="cost"?"Cost assumptions — "+editor.item.planName:"Record competitor observation"}</h4>
      <fieldset disabled={busy} style={{display:"grid",gap:12,border:0,padding:0}}>
        {(editor.kind==="cost"?[["infra","Monthly infrastructure cost"],["support","Monthly support cost"],["ops","Monthly operations cost"],["bps","Payment fee (%)"],["fixed","Fixed payment fee"],["onboarding","One-time onboarding cost"]]:[["name","Competitor name"],["offering","Offering / plan"],["currency","Currency code"],["amount","Observed price (major currency units)"],["users","Included users"],["source","Source label"],["url","Source URL"]]).map(([key,label])=><label key={key}>{label}<input value={fields[key]} onChange={e=>setFields({...fields,[key]:e.target.value})}/></label>)}
        {editor.kind==="cost"?<p>Enter monetary amounts in major currency units ({editor.item.currency??"plan currency"}), not cents.</p>:<label>Billing cadence<select value={fields.cadence} onChange={e=>setFields({...fields,cadence:e.target.value})}><option value="">Not recorded</option><option value="MONTHLY">Monthly</option><option value="ANNUAL">Annual</option><option value="CUSTOM">Custom</option></select></label>}
        <label>Date<input type="date" required value={fields.date} onChange={e=>setFields({...fields,date:e.target.value})}/></label>
        <label>Notes<textarea value={fields.notes} onChange={e=>setFields({...fields,notes:e.target.value})}/></label>
        <label>Reason for change<textarea required value={fields.reason} onChange={e=>setFields({...fields,reason:e.target.value})}/></label>
        <div><button type="submit">{busy?"Saving…":"Save"}</button>{" "}<button type="button" onClick={()=>{setEditor(null);setError(null);}}>Cancel</button></div>
      </fieldset>
    </form>:null}
    {error?<div className={styles.error} role="alert">{error}</div>:null}
    {notice?<div className={styles.notice} role="status">{notice}</div>:null}
  </article>;
}
