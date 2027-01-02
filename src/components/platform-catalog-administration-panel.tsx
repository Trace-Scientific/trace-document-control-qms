"use client";

import { useEffect, useRef, useState } from "react";
import { submitWorkspaceChange } from "@/lib/workspace-submission";
import {
  TRACE_QMS_OPTIONAL_MODULES,
  traceQmsDraftTerms,
  type OptionalTraceQmsModule,
  type TraceQmsDraftPricing,
} from "@/lib/platform/trace-qms-pricing";
import styles from "./platform-administration-shell.module.css";

type Product={id:string;code:string;name:string;description:string|null;status:"DRAFT"|"ACTIVE"|"RETIRED"};
type Feature={id:string;productId:string;key:string;name:string;description:string|null;status:"DRAFT"|"ACTIVE"|"RETIRED"};
type Plan={id:string;productId:string;code:string;name:string;description:string|null;status:"DRAFT"|"ACTIVE"|"RETIRED"};
type PricingCode = TraceQmsDraftPricing["packageCode"];
type Version={id:string;planId:string;version:number;status:"DRAFT"|"ACTIVE"|"RETIRED";effectiveFrom:string|null;effectiveTo:string|null;activatedAt:string|null;billingCadence:"MONTHLY"|"ANNUAL"|"CUSTOM"|null;currency:string|null;baseAmountCents:number|null;includedFullUsers:number|null;additionalUserRateCents:number|null;storageAllowanceGb:number|null;businessApprovedAt:string|null;businessApprovedByIdentityId:string|null;businessApprovedByMembershipId:string|null;businessApprovalReason:string|null;commercialMetadata?:{traceQmsPricing?:{priceVersion:string;packageCode:PricingCode;moduleKeys:string[];users?:number;additionalSites?:number}}};

const packageNames: Record<PricingCode, string> = {
  essential: "Essential",
  professional: "Professional",
  enterprise: "Enterprise",
  custom: "Custom quote",
};

function previewPricing(input: TraceQmsDraftPricing | null) {
  if (!input) return null;
  try {
    return { terms: traceQmsDraftTerms(input), error: null };
  } catch (error) {
    return { terms: null, error: error instanceof Error ? error.message : "Invalid pricing selection." };
  }
}

type CatalogEditor =
  | { kind: "product" | "plan" }
  | { kind: "version" | "terms" | "activation"; id: string };

function field(form: FormData, name: string) {
  return String(form.get(name) ?? "").trim();
}

export function PlatformCatalogAdministrationPanel({ canManage, onPlanActivated }: {
  canManage: boolean;
  onPlanActivated?: (versionId: string) => Promise<void>;
}) {
  const [products,setProducts]=useState<Product[]>([]);
  const [features,setFeatures]=useState<Feature[]>([]);
  const [plans,setPlans]=useState<Plan[]>([]);
  const [versions,setVersions]=useState<Version[]>([]);
  const [error,setError]=useState<string|null>(null);
  const [notice,setNotice]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [editor, setEditor] = useState<CatalogEditor | null>(null);
  const [refreshRequired, setRefreshRequired] = useState(false);
  const saving = useRef(false);
  const availableProducts = products.filter(product => product.status !== "RETIRED");
  const blocked = busy || refreshRequired;
  const [packageDraft, setPackageDraft] = useState<{
    versionId: string; packageCode: PricingCode; cadence: "MONTHLY" | "ANNUAL";
    users: string; modules: OptionalTraceQmsModule[]; sites: string;
  } | null>(null);
  const [featureDraftId, setFeatureDraftId] = useState<string | null>(null);
  const [featureMatrixVersionId, setFeatureMatrixVersionId] = useState<string | null>(null);
  const pricingInput: TraceQmsDraftPricing | null = packageDraft && (packageDraft.packageCode === "custom" ? {
    packageCode: "custom", billingCadence: packageDraft.cadence, users: Number(packageDraft.users),
    modules: packageDraft.modules, additionalSites: Number(packageDraft.sites),
  } : { packageCode: packageDraft.packageCode, billingCadence: packageDraft.cadence });
  const packagePreview = previewPricing(pricingInput);

  async function load(){
    const r=await fetch("/api/platform/catalog/workspace",{cache:"no-store"});
    const p=await r.json().catch(()=>null);
    if(!r.ok) throw new Error(p?.error||"Catalog workspace could not be loaded.");
    setProducts(p.data.products);setFeatures(p.data.features);setPlans(p.data.plans);setVersions(p.data.versions);
  }
  useEffect(()=>{void Promise.resolve().then(()=>load()).catch(e=>setError(e instanceof Error?e.message:"Catalog workspace could not be loaded."));},[]);

  async function post(url:string,body:Record<string,unknown>,success:string){
    setBusy(true);setError(null);setNotice(null);
    try{
      const r=await fetch(url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
      const p=await r.json().catch(()=>null);
      if(!r.ok) throw new Error(p?.error||"Catalog action failed.");
      setNotice(success);await load();
      return true;
    }catch(e){setError(e instanceof Error?e.message:"Catalog action failed."); return false;}
    finally{setBusy(false);}
  }

  async function refreshCatalog() {
    setBusy(true);
    setError(null);
    try {
      await load();
      setRefreshRequired(false);
      setEditor(null);
    } catch {
      setError("Catalog could not be refreshed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function saveCatalogRecord(path: string, body: object, success: string, method: "POST" | "PATCH" = "POST", expectedId?: string) {
    if (!canManage || blocked || saving.current) return false;
    saving.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await submitWorkspaceChange(path, body, "Catalog change could not be saved.", method);
      if (result.status === "rejected") {
        setError(result.message);
        return false;
      }
      if (result.status === "unconfirmed" || (expectedId && result.id !== expectedId)) {
        setRefreshRequired(true);
        setError("The save could not be confirmed. Refresh the catalog before making another change.");
        return false;
      }
      setEditor(null);
      setNotice(success);
      try {
        await load();
      } catch {
        setRefreshRequired(true);
        setError("The change was saved. Refresh the catalog to see it.");
      }
      return true;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function createCatalogEntry(form: FormData, kind: "product" | "plan") {
    const code = field(form, "code");
    const name = field(form, "name");
    const reason = field(form, "reason");
    const productId = field(form, "productId");
    if (!/^[A-Za-z0-9._-]{1,120}$/.test(code) || !name || !reason ||
        (kind === "plan" && !availableProducts.some(product => product.id === productId))) {
      setError("Enter a valid code, name, and reason, and select a product when creating a plan.");
      return;
    }
    const path = kind === "plan" ? "/api/platform/catalog/plans" : "/api/platform/catalog/products";
    void saveCatalogRecord(path, { code, name, reason, ...(kind === "plan" && { productId }) },
      kind === "product" ? "Draft product created." : "Draft plan created.");
  }

  async function createFeature() {
    if (!availableProducts.length) { setError("Create a product first."); return; }
    const productId = window.prompt("Product ID", availableProducts[0].id); if (!productId) return;
    const key = window.prompt("Feature key"); if (!key) return;
    const name = window.prompt("Feature name"); if (!name) return;
    const reason = window.prompt("Reason for creating feature"); if (!reason?.trim()) return;
    await post("/api/platform/catalog/features", { productId, key, name, reason }, "Feature created in DRAFT state.");
  }

  function configure(version: Version, form: FormData) {
    const optionalAmount = (name: string) => field(form, name) ? Number(field(form, name)) : null;
    const reason = field(form, "reason");
    if (!reason) return;
    void saveCatalogRecord(`/api/platform/catalog/plan-versions/${encodeURIComponent(version.id)}/commercial-terms`, {
      billingCadence: field(form, "billingCadence"),
      currency: field(form, "currency").toUpperCase(),
      baseAmountCents: Number(field(form, "baseAmountCents")),
      includedFullUsers: Number(field(form, "includedFullUsers")),
      additionalUserRateCents: optionalAmount("additionalUserRateCents"),
      storageAllowanceGb: optionalAmount("storageAllowanceGb"),
      reason,
    }, "Draft commercial terms saved.", "PATCH", version.id);
  }

  async function applyPackage(reason: string) {
    if (!canManage || blocked || !packageDraft || !pricingInput || !packagePreview?.terms || !reason.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/platform/catalog/plan-versions/${encodeURIComponent(packageDraft.versionId)}/commercial-terms`, {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...pricingInput, reason }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || "Package pricing could not be applied.");
      setPackageDraft(null);
      setNotice("Pricing saved to the draft plan version.");
      await load();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Package pricing could not be applied.");
    } finally {
      setBusy(false);
    }
  }

  async function approveFeature(feature: Feature, reason: string) {
    if (!canManage || blocked || featureDraftId !== feature.id || feature.status !== "DRAFT" || !reason.trim()) return;
    const saved = await post(`/api/platform/catalog/features/${encodeURIComponent(feature.id)}/activate`,
      { reason }, `${feature.name} is active in the catalog.`);
    if (saved) setFeatureDraftId(null);
  }
  async function setFeature(version:Version, form: FormData){
    if (!canManage || blocked || featureMatrixVersionId !== version.id) return;
    const featureId = form.get("featureId")?.toString();
    const enabled = form.get("enabled") === "true";
    const reason = form.get("reason")?.toString().trim();
    if (!featureId || !reason) return;
    setBusy(true);setError(null);setNotice(null);
    try{
      const r=await fetch("/api/platform/catalog/plan-versions/"+encodeURIComponent(version.id)+"/features",{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({featureId,enabled,reason})});
      const p=await r.json().catch(()=>null);if(!r.ok) throw new Error(p?.error||"Plan feature could not be changed.");
      setFeatureMatrixVersionId(null);
      setNotice("Draft plan feature matrix updated.");await load();
    }catch(e){setError(e instanceof Error?e.message:"Plan feature could not be changed.");}
    finally{setBusy(false);}
  }
  async function activate(version: Version, form: FormData) {
    const reason = field(form, "reason");
    const businessApprovalReason = field(form, "businessApprovalReason");
    if (!reason || !businessApprovalReason) return;
    const saved = await saveCatalogRecord(`/api/platform/catalog/plan-versions/${encodeURIComponent(version.id)}/activate`,
      { reason, businessApprovalReason }, "Plan version activated with business approval.", "POST", version.id);
    if (saved) await onPlanActivated?.(version.id);
  }

  const entryKind = editor?.kind === "product" || editor?.kind === "plan" ? editor.kind : null;
  return <article className={styles.card}>
    <h3>Product, module & plan catalog</h3>
    <p>Build commercial packaging as versioned catalog data. Draft plan versions remain editable until explicit activation.</p>
    {canManage && <div>
      <button type="button" disabled={blocked || editor !== null} onClick={() => setEditor({ kind: "product" })}>Create product</button>
      <button type="button" disabled={blocked || editor !== null || !availableProducts.length} onClick={() => void createFeature()}>Create feature/module</button>
      <button type="button" disabled={blocked || editor !== null || !availableProducts.length} onClick={() => setEditor({ kind: "plan" })}>Create plan</button>
    </div>}
    {canManage && entryKind && <form key={entryKind} onSubmit={event => {
      event.preventDefault();
      createCatalogEntry(new FormData(event.currentTarget), entryKind);
    }}>
      <fieldset disabled={blocked}>
        <legend>{entryKind === "plan" ? "Create draft plan" : "Create draft product"}</legend>
        {entryKind === "plan" && <label>Product <select name="productId" required defaultValue={availableProducts.length === 1 ? availableProducts[0].id : ""}>
          <option value="">Select a product</option>
          {availableProducts.map(product => <option key={product.id} value={product.id}>{product.name} · {product.code}</option>)}
        </select></label>}
        <label>Code <input name="code" required maxLength={120} pattern="[A-Za-z0-9._\-]+" /></label>
        <label>Name <input name="name" required maxLength={240} /></label>
        <label>Reason <textarea name="reason" required maxLength={1000} /></label>
        <button type="submit">{entryKind === "plan" ? "Save draft plan" : "Save draft product"}</button>
        <button type="button" onClick={() => setEditor(null)}>Cancel</button>
      </fieldset>
    </form>}
    {(refreshRequired || error) && <button type="button" disabled={busy} onClick={() => void refreshCatalog()}>Refresh catalog</button>}
    <p>{products.length} products · {features.length} features/modules · {plans.length} plans · {versions.length} plan versions</p>
    {features.length > 0 && <section>
      <h4>Catalog features</h4>
      <ul>{features.map(feature => <li key={feature.id}>
        <strong>{feature.name}</strong> · {feature.key} · {feature.status}
        {canManage && feature.status === "DRAFT" && (
          featureDraftId === feature.id ? (
            <form onSubmit={event => {
              event.preventDefault();
              void approveFeature(feature, String(new FormData(event.currentTarget).get("reason") ?? ""));
            }}>
              <fieldset disabled={blocked}>
                <label>Release approval reason <textarea name="reason" required maxLength={1000} /></label>
                <button type="submit">Confirm feature activation</button>
                <button type="button" onClick={() => setFeatureDraftId(null)}>Cancel</button>
              </fieldset>
            </form>
          ) : (
            <button type="button" disabled={blocked || editor !== null || featureDraftId !== null} onClick={() => setFeatureDraftId(feature.id)}>
              Activate feature
            </button>
          )
        )}
      </li>)}</ul>
    </section>}
    {plans.map(plan=><div key={plan.id}>
      <strong>{plan.name} · {plan.code} · {plan.status}</strong>
      {canManage && plan.status !== "RETIRED" && (editor?.kind === "version" && editor.id === plan.id
        ? <form onSubmit={event => {
          event.preventDefault();
          const reason = field(new FormData(event.currentTarget), "reason");
          if (reason) void saveCatalogRecord(`/api/platform/catalog/plans/${encodeURIComponent(plan.id)}/versions`,
            { reason }, "Draft plan version created.");
        }}>
          <fieldset disabled={blocked}>
            <legend>New draft plan version</legend>
            <label>Reason <textarea name="reason" required maxLength={1000} /></label>
            <button type="submit">Save draft version</button>
            <button type="button" onClick={() => setEditor(null)}>Cancel</button>
          </fieldset>
        </form>
        : <button type="button" disabled={blocked || editor !== null} onClick={() => setEditor({ kind: "version", id: plan.id })}>New draft version</button>)}
      {versions.filter(v=>v.planId===plan.id).map(version=><div key={version.id}>
        <p>v{version.version} · {version.status} · {version.billingCadence??"terms incomplete"} · {version.currency??""} {version.baseAmountCents!==null?(version.baseAmountCents/100).toFixed(2):""}</p>
        {version.businessApprovedAt?<p>Business-approved {new Date(version.businessApprovedAt).toLocaleString()} · {version.businessApprovalReason}</p>:<p>Business approval not yet recorded.</p>}
        {version.commercialMetadata?.traceQmsPricing && (
          <p>Approved pricing: {packageNames[version.commercialMetadata.traceQmsPricing.packageCode]} · {version.commercialMetadata.traceQmsPricing.priceVersion}.
            Required catalog keys: {version.commercialMetadata.traceQmsPricing.moduleKeys.join(", ")}.</p>
        )}
        {canManage&&version.status==="DRAFT"?<>
          {!version.commercialMetadata?.traceQmsPricing && (
            editor?.kind === "terms" && editor.id === version.id ? <form onSubmit={event => {
              event.preventDefault();
              configure(version, new FormData(event.currentTarget));
            }}>
              <fieldset disabled={blocked}>
                <legend>Draft commercial terms</legend>
                <label>Billing cadence <select name="billingCadence" defaultValue={version.billingCadence ?? "MONTHLY"}>
                  <option value="MONTHLY">Monthly</option>
                  <option value="ANNUAL">Annual</option>
                  <option value="CUSTOM">Custom</option>
                </select></label>
                <label>Currency code <input name="currency" required pattern="[A-Za-z]{3}" maxLength={3} defaultValue={version.currency ?? "USD"} /></label>
                <label>Base amount (cents) <input name="baseAmountCents" type="number" required min={0} max={2147483647} step={1} defaultValue={version.baseAmountCents ?? 0} /></label>
                <label>Included full users <input name="includedFullUsers" type="number" required min={0} max={2147483647} step={1} defaultValue={version.includedFullUsers ?? 0} /></label>
                <label>Additional full-user rate (cents) <input name="additionalUserRateCents" type="number" min={0} max={2147483647} step={1} defaultValue={version.additionalUserRateCents ?? 0} /></label>
                <label>Storage allowance (GiB) <input name="storageAllowanceGb" type="number" min={0} max={2147483647} step={1} defaultValue={version.storageAllowanceGb ?? 0} /></label>
                <label>Reason <textarea name="reason" required maxLength={1000} /></label>
                <button type="submit">Save commercial terms</button>
                <button type="button" onClick={() => setEditor(null)}>Cancel</button>
              </fieldset>
            </form> : <button type="button" disabled={blocked || editor !== null} onClick={() => setEditor({ kind: "terms", id: version.id })}>Set commercial terms</button>
          )}
          {packageDraft?.versionId === version.id && packagePreview ? (
            <form onSubmit={event => {
              event.preventDefault();
              void applyPackage(String(new FormData(event.currentTarget).get("reason") ?? ""));
            }}>
              <fieldset disabled={blocked}>
                <legend>Apply approved pricing</legend>
                <label>Package <select value={packageDraft.packageCode} onChange={event => {
                  setPackageDraft({ ...packageDraft, packageCode: event.target.value as PricingCode });
                }}>
                  <option value="essential">Essential</option>
                  <option value="professional">Professional</option>
                  <option value="enterprise">Enterprise</option>
                  <option value="custom">Custom quote</option>
                </select></label>
                <label>Billing cadence <select value={packageDraft.cadence} onChange={event => {
                  setPackageDraft({ ...packageDraft, cadence: event.target.value === "ANNUAL" ? "ANNUAL" : "MONTHLY" });
                }}>
                  <option value="MONTHLY">Monthly</option>
                  <option value="ANNUAL">Annual prepay</option>
                </select></label>
                {packageDraft.packageCode === "custom" && <>
                  <label>Named users <input type="number" min={1} max={500} step={1} required value={packageDraft.users}
                    onChange={event => setPackageDraft({ ...packageDraft, users: event.target.value })} /></label>
                  <label>Additional laboratory sites <input type="number" min={0} step={1} required value={packageDraft.sites}
                    onChange={event => setPackageDraft({ ...packageDraft, sites: event.target.value })} /></label>
                  <fieldset>
                    <legend>Optional modules</legend>
                    {TRACE_QMS_OPTIONAL_MODULES.map(module => <label key={module} style={{ display: "block" }}>
                      <input type="checkbox" checked={packageDraft.modules.includes(module)} onChange={event => {
                        const modules = event.target.checked
                          ? [...packageDraft.modules, module] : packageDraft.modules.filter(item => item !== module);
                        setPackageDraft({ ...packageDraft, modules });
                      }} />
                      {features.find(feature => feature.productId === plan.productId && feature.key === module)?.name
                        ?? module.replaceAll("_", " ")}
                    </label>)}
                  </fieldset>
                </>}
                {packagePreview.terms && <p>{new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })
                  .format(packagePreview.terms.baseAmountCents / 100)} {packageDraft.cadence === "ANNUAL" ? "per year" : "per month"} · {packagePreview.terms.includedFullUsers} named users</p>}
                {packagePreview.error && <p role="alert">{packagePreview.error}</p>}
                <label>Reason <textarea name="reason" required maxLength={1000} /></label>
                <button type="submit" disabled={!packagePreview.terms}>Save pricing to draft</button>
                <button type="button" onClick={() => setPackageDraft(null)}>Cancel</button>
              </fieldset>
            </form>
          ) : (
            <button type="button" disabled={blocked || editor !== null || packageDraft !== null} onClick={() => setPackageDraft({
              versionId: version.id,
              packageCode: version.commercialMetadata?.traceQmsPricing?.packageCode ?? "essential",
              cadence: version.billingCadence === "ANNUAL" ? "ANNUAL" : "MONTHLY",
              users: String(version.commercialMetadata?.traceQmsPricing?.users ?? 10),
              sites: String(version.commercialMetadata?.traceQmsPricing?.additionalSites ?? 0),
              modules: TRACE_QMS_OPTIONAL_MODULES.filter(module =>
                version.commercialMetadata?.traceQmsPricing?.moduleKeys.includes(module)),
            })}>Apply approved pricing</button>
          )}
          {featureMatrixVersionId === version.id ? (
            <form onSubmit={event => {
              event.preventDefault();
              void setFeature(version, new FormData(event.currentTarget));
            }}>
              <fieldset disabled={blocked}>
                <legend>Set feature in this draft</legend>
                <label>Feature <select name="featureId" required defaultValue="">
                  <option value="">Select a feature</option>
                  {features.filter(feature => feature.productId === plan.productId && feature.status !== "RETIRED")
                    .map(feature => <option key={feature.id} value={feature.id}>{feature.name} · {feature.key} · {feature.status}</option>)}
                </select></label>
                <label>Include in plan <select name="enabled">
                  <option value="true">Enable</option>
                  <option value="false">Disable</option>
                </select></label>
                <label>Reason <textarea name="reason" required maxLength={1000} /></label>
                <button type="submit">Save draft feature</button>
                <button type="button" onClick={() => setFeatureMatrixVersionId(null)}>Cancel</button>
              </fieldset>
            </form>
          ) : (
            <button type="button" disabled={blocked || editor !== null || featureMatrixVersionId !== null ||
              !features.some(feature => feature.productId === plan.productId && feature.status !== "RETIRED")}
              onClick={() => setFeatureMatrixVersionId(version.id)}>Set feature/module</button>
          )}
          {editor?.kind === "activation" && editor.id === version.id ? <form onSubmit={event => {
            event.preventDefault();
            void activate(version, new FormData(event.currentTarget));
          }}>
            <fieldset disabled={blocked}>
              <legend>Activate plan version</legend>
              <p>Activated plan versions and their feature matrix become immutable.</p>
              <label>Business approval basis for this pricing/package version <textarea name="businessApprovalReason" required maxLength={1000} /></label>
              <label>Activation reason <textarea name="reason" required maxLength={1000} /></label>
              <button type="submit">Confirm plan activation</button>
              <button type="button" onClick={() => setEditor(null)}>Cancel</button>
            </fieldset>
          </form> : <button type="button" disabled={blocked || editor !== null ||
            !version.billingCadence || !version.currency || version.baseAmountCents === null}
            onClick={() => setEditor({ kind: "activation", id: version.id })}>Activate version</button>}
        </>:null}
      </div>)}
    </div>)}
    {error?<p role="alert">{error}</p>:null}{notice?<p role="status">{notice}</p>:null}
  </article>;
}
