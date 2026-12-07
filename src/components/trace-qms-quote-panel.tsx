"use client";

import { useMemo, useState } from "react";
import { downloadCommercialCsv } from "@/lib/platform/commercial-csv";
import { calculateTraceQmsProposal } from "@/lib/platform/trace-qms-proposal";
import {
  TRACE_QMS_MODULES,
  TRACE_QMS_PRICE_VERSION,
  type OptionalTraceQmsModule,
  type TraceQmsPackage,
} from "@/lib/platform/trace-qms-pricing";

const optionalModules = Object.keys(TRACE_QMS_MODULES).filter(
  (key): key is OptionalTraceQmsModule => key !== "document_control",
);
const names: Record<OptionalTraceQmsModule, string> = {
  personnel: "Personnel management",
  training: "Training management",
  competency: "Competency assessment",
  quality_events: "Quality events & CAPA",
  laboratory_operations: "Laboratory operations",
  records: "Records management",
  reporting_analytics: "Reporting & analytics",
};
const money = (cents: number) => new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD",
}).format(cents / 100);

/** Read-only quote preview: never creates subscriptions or modifies entitlements. */
export function TraceQmsQuotePanel({ onUseApprovedProposal }: { onUseApprovedProposal?: (id: string) => void } = {}) {
  const [pipeline, setPipeline] = useState<{evaluatedAt:string;currency:string;stages:Array<{stage:string;proposalCount:number;annualRecurringCents:string;foundingDiscountMonthlyCents:string}>}|null>(null);
  const [pipelineError, setPipelineError] = useState("");
  const [pipelineLoading, setPipelineLoading] = useState(false);
  async function loadPipeline() {
    setPipelineLoading(true); setPipelineError(""); setPipeline(null);
    try {
      const response = await fetch("/api/platform/commercial-proposals/pipeline", {cache:"no-store"});
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Pipeline unavailable");
      setPipeline(payload.data);
    } catch (error) { setPipelineError(error instanceof Error ? error.message : "Pipeline unavailable"); }
    finally { setPipelineLoading(false); }
  }
  const [packageCode, setPackageCode] = useState<"custom" | TraceQmsPackage>("essential");
  const [users, setUsers] = useState(10);
  const [modules, setModules] = useState<OptionalTraceQmsModule[]>([]);
  const [additionalSites, setAdditionalSites] = useState(0);
  const [annualPrepay, setAnnualPrepay] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [foundingDiscountPercent, setFoundingDiscountPercent] = useState(0);
  const [preparedBy, setPreparedBy] = useState("");
  const [approvalConfirmed, setApprovalConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");
  const [savedProposals, setSavedProposals] = useState<Array<{id:string;customerName:string;status:string;priceVersion:string;revision:number}>>([]);
  const quote = useMemo(() => {
    try {
      return { value: calculateTraceQmsProposal({
        customerName: customerName || "Internal estimate", foundingDiscountPercent,
        users: packageCode === "essential" ? 10 : packageCode === "professional" ? 25 : packageCode === "enterprise" ? 50 : users,
        ...(packageCode === "custom" ? { modules } : { package: packageCode }),
        additionalSites, annualPrepay,
      }), error: null };
    } catch (error) {
      return { value: null, error: error instanceof Error ? error.message : "Invalid quote." };
    }
  }, [packageCode, users, modules, additionalSites, annualPrepay, customerName, foundingDiscountPercent]);
  async function saveDraft() {
    if (!quote.value || !customerName.trim()) return;
    setSaving(true); setSaveMessage("");
    try {
      const input = {
        customerName: customerName.trim(), foundingDiscountPercent,
        users: packageCode === "essential" ? 10 : packageCode === "professional" ? 25 : packageCode === "enterprise" ? 50 : users,
        ...(packageCode === "custom" ? { modules } : { package: packageCode }),
        additionalSites, annualPrepay,
      };
      const response = await fetch("/api/platform/commercial-proposals", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || "Unable to save draft proposal.");
      setSaveMessage("Draft quotation saved. Proposal ID: " + payload.data.id);
    } catch (error) { setSaveMessage(error instanceof Error ? error.message : "Unable to save draft proposal."); }
    finally { setSaving(false); }
  }
  const [auditSummary, setAuditSummary] = useState<{checkedAt:string;totalFindings:number;findingsByCode:Array<{findingCode:string;findingCount:number;affectedProposals:number}>}|null>(null);
  const [auditSummaryError, setAuditSummaryError] = useState("");
  async function loadAuditSummary() {
    setAuditSummaryError("");
    try {
      const response = await fetch("/api/platform/commercial-proposals/audit-summary", { cache: "no-store" });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || "Unable to load audit summary.");
      setAuditSummary(payload.data);
    } catch (error) { setAuditSummary(null); setAuditSummaryError(error instanceof Error ? error.message : "Unable to load audit summary."); }
  }
  const [auditProposalId, setAuditProposalId] = useState("");
  const [auditFindings, setAuditFindings] = useState<Array<{proposalId:string;findingCode:string;eventRevision:number|null}>>([]);
  const [auditLoaded, setAuditLoaded] = useState(false);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState("");
  async function loadAuditFindings() {
    setAuditLoading(true); setAuditError(""); setAuditLoaded(false); setAuditFindings([]);
    try {
      const query = auditProposalId.trim() ? "?proposalId=" + encodeURIComponent(auditProposalId.trim()) : "";
      const response = await fetch("/api/platform/commercial-proposals/audit-findings" + query, { cache: "no-store" });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || "Unable to load audit findings.");
      setAuditFindings(payload.data); setAuditLoaded(true);
    } catch (error) { setAuditError(error instanceof Error ? error.message : "Unable to load audit findings."); }
    finally { setAuditLoading(false); }
  }
  const auditDescriptions: Record<string,string> = {
    EVENT_COUNT_MISMATCH: "Proposal revision does not match recorded event count or latest event revision.",
    LATEST_STATUS_MISMATCH: "Proposal status differs from its latest recorded approval event.",
    EVENT_CHAIN_MISMATCH: "Approval event revisions, status sequence, or action transitions are inconsistent.",
    CREATOR_SELF_APPROVAL: "Proposal creator appears as the actor for an approval or rejection.",
  };
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [history, setHistory] = useState<Array<{revision:number;action:string;fromStatus:string;toStatus:string;actorIdentityId:string;reason:string;occurredAt:string}>>([]);
  async function viewHistory(proposalId: string) {
    setSaveMessage(""); setHistoryId(null); setHistory([]);
    try {
      const response = await fetch("/api/platform/commercial-proposals/history?proposalId=" + encodeURIComponent(proposalId), { cache: "no-store" });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || "Unable to retrieve history.");
      setHistory(payload.data); setHistoryId(proposalId);
    } catch (error) { setSaveMessage(error instanceof Error ? error.message : "Unable to retrieve history."); }
  }
  const [transitioning, setTransitioning] = useState<string | null>(null);
  async function transitionSaved(item: {id:string;revision:number}, action: "SUBMIT" | "APPROVE" | "REJECT") {
    const reason = window.prompt("Reason for " + action.toLowerCase() + " (required)");
    if (!reason?.trim()) return;
    setTransitioning(item.id); setSaveMessage("");
    try {
      const response = await fetch("/api/platform/commercial-proposals/transition", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ proposalId: item.id, expectedRevision: item.revision, action, reason: reason.trim() }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || "Proposal transition failed.");
      setSaveMessage("Proposal " + action.toLowerCase() + " completed.");
      await loadSaved(true);
    } catch (error) {
      setSaveMessage(error instanceof Error ? error.message : "Proposal transition failed.");
    } finally { setTransitioning(null); }
  }
  async function loadSaved(preserveMessage = false) {
    if (!preserveMessage) setSaveMessage("");
    try {
      const response = await fetch("/api/platform/commercial-proposals", { cache: "no-store" });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || "Unable to load saved proposals.");
      setSavedProposals(payload.data);
    } catch (error) { setSaveMessage(error instanceof Error ? error.message : "Unable to load saved proposals."); }
  }
  return <article style={{border:"1px solid var(--border, #d1d5db)",borderRadius:12,padding:20}}>
    <h3>Trace QMS subscription quote preview</h3>
    <section aria-label="Commercial proposal pipeline">
      <h4>Commercial proposal pipeline</h4>
      <p>Unweighted quoted values by stage, not forecast revenue. Converted proposals include any linked subscription regardless of its status. Multiple proposals may represent the same customer.</p>
      <button type="button" disabled={pipelineLoading} onClick={()=>void loadPipeline()}>{pipelineLoading ? "Loading…" : "Refresh proposal pipeline"}</button>
      {pipelineError && <p role="alert">{pipelineError}</p>}
      {pipeline && <div>
        <p>As of {new Date(pipeline.evaluatedAt).toLocaleString()} · USD</p>
        <button type="button" onClick={() => downloadCommercialCsv("trace-qms-proposal-pipeline.csv", [
          ["Snapshot UTC","Currency","Stage","Proposal count","Quoted annual recurring cents","Monthly founding discount cents"],
          ...pipeline.stages.map(row => [pipeline.evaluatedAt,pipeline.currency,row.stage,row.proposalCount,row.annualRecurringCents,row.foundingDiscountMonthlyCents])
        ])}>Download proposal pipeline CSV</button>
        {pipeline.stages.length === 0 && <p>No saved proposals.</p>}
        {pipeline.stages.map(row => <div key={row.stage}>
          <strong>{row.stage} · {row.proposalCount} proposals</strong>
          <p>Quoted 12-month recurring value: {money(Number(row.annualRecurringCents))} · Monthly founding discount: {money(Number(row.foundingDiscountMonthlyCents))}</p>
        </div>)}
      </div>}
    </section>
    <p>Internal estimate · Pricing {TRACE_QMS_PRICE_VERSION} · USD. Does not create a customer subscription or authorize access.</p>
    <label>Prepared by <input value={preparedBy} maxLength={120} onChange={e=>setPreparedBy(e.target.value)} placeholder="Trace Scientific representative"/></label>
    <label>Customer / laboratory name <input value={customerName} maxLength={200} onChange={e=>setCustomerName(e.target.value)} placeholder="Prospective laboratory"/></label>
    <label>Founding-customer discount (%) <input type="number" min={0} max={15} step={1} value={foundingDiscountPercent} onChange={e=>setFoundingDiscountPercent(Number(e.target.value))}/></label>
    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(190px,1fr))",gap:12}}>
      <label>Package
        <select aria-label="Package" value={packageCode} onChange={e=>setPackageCode(e.target.value as typeof packageCode)}>
          <option value="essential">Essential · 10 users</option>
          <option value="professional">Professional · 25 users</option>
          <option value="enterprise">Enterprise · 50 users</option>
          <option value="custom">Custom module selection</option>
        </select>
      </label>
      {packageCode==="custom"?<label>Named active users
        <input type="number" min={1} max={500} step={1} value={users} onChange={e=>setUsers(Number(e.target.value))}/>
      </label>:null}
      <label>Additional laboratory sites
        <input type="number" min={0} step={1} value={additionalSites} onChange={e=>setAdditionalSites(Number(e.target.value))}/>
      </label>
      <label style={{display:"flex",gap:8,alignItems:"center"}}>
        <input type="checkbox" checked={annualPrepay} onChange={e=>setAnnualPrepay(e.target.checked)}/>
        Annual prepayment (10% off recurring fees)
      </label>
    </div>
    {packageCode==="custom"?<fieldset style={{marginTop:12}}>
      <legend>Optional modules (core Document Control is always included)</legend>
      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(210px,1fr))",gap:8}}>
        {optionalModules.map(module=><label key={module} style={{display:"flex",gap:8,alignItems:"center"}}>
          <input type="checkbox" checked={modules.includes(module)} onChange={e=>setModules(current=>e.target.checked?[...current,module]:current.filter(x=>x!==module))}/>
          {names[module]} · {money(TRACE_QMS_MODULES[module])}/mo
        </label>)}
      </div>
    </fieldset>:null}
    {quote.error?<p role="alert">{quote.error}</p>:null}
    {quote.value? <div aria-live="polite" style={{marginTop:16}}>
      <p>Core platform: {money(quote.value.quote.coreCents)}/mo · Optional modules: {money(quote.value.quote.optionalModulesCents)}/mo</p>
      <p>{quote.value.quote.users} users × {money(quote.value.quote.userRateCents)}: {money(quote.value.quote.usersCents)}/mo · Additional sites: {money(quote.value.quote.additionalSitesCents)}/mo</p>
      {quote.value.quote.packageDiscountCents>0?<p>Package discount: −{money(quote.value.quote.packageDiscountCents)}/mo</p>:null}
      <p><strong>Monthly subscription subtotal: {money(quote.value.quote.monthlySubtotalCents)}</strong></p>
      {annualPrepay?<p>Annual prepayment equivalent: {money(quote.value.quote.monthlyEquivalentCents)}/mo after 10% discount</p>:null}
      {quote.value.foundingDiscountCents>0?<p>Founding-customer discount (approval required): −{money(quote.value.foundingDiscountCents)}/mo</p>:null}
      <p><strong>Customer recurring monthly rate: {money(quote.value.discountedMonthlyCents)}</strong></p>
      <p><strong>12-month recurring subscription: {money(quote.value.annualRecurringCents)}</strong></p>
      {quote.value.quote.setupCents!==null?<p>One-time onboarding (not included above): {money(quote.value.quote.setupCents)}</p>:<p>Onboarding, migration, and custom integrations: separately quoted.</p>}
      {quote.value.estimatedFirstYearCents!==null?<p>Estimated first year including onboarding: {money(quote.value.estimatedFirstYearCents)}</p>:null}
      {quote.value.requiresCommercialApproval?<label style={{display:"flex",gap:8,alignItems:"center"}}><input type="checkbox" checked={approvalConfirmed} onChange={e=>setApprovalConfirmed(e.target.checked)}/> I confirm the founding-customer discount has received commercial approval.</label>:null}
      <button type="button" disabled={saving || !customerName.trim()} onClick={()=>void saveDraft()}>{saving ? "Saving…" : "Save draft quotation"}</button>
      <button type="button" onClick={()=>void loadSaved()}>View saved quotations</button>
      <section aria-label="Commercial approval audit findings" style={{border:"1px solid var(--border, #d1d5db)",borderRadius:8,padding:12,marginTop:16}}>
        <h4>Commercial approval audit findings</h4>
        <button type="button" onClick={()=>void loadAuditSummary()}>Refresh audit monitoring summary</button>
        {auditSummaryError?<p role="alert">{auditSummaryError}</p>:null}
        {auditSummary?<div aria-live="polite">
          <p>On-demand check: {new Date(auditSummary.checkedAt).toLocaleString()} · Total findings: {auditSummary.totalFindings}</p>
          {auditSummary.findingsByCode.length>0?<ul>{auditSummary.findingsByCode.map(row=><li key={row.findingCode}>{row.findingCode}: {row.findingCount} finding(s) across {row.affectedProposals} proposal(s)</li>)}</ul>:<p>No inconsistencies detected by the current checks.</p>}
          <p>This is a manual snapshot, not an automatic alert or scheduled monitor.</p>
        </div>:null}
        <p>Read-only consistency checks. Results do not prove the absence of privileged database tampering.</p>
        <label>Filter by proposal ID (optional)
          <input aria-label="Audit proposal ID" value={auditProposalId} onChange={e=>setAuditProposalId(e.target.value)} placeholder="UUID or leave blank for all" />
        </label>
        <button type="button" disabled={auditLoading} onClick={()=>void loadAuditFindings()}>{auditLoading?"Loading…":"Check audit findings"}</button>
        {auditError?<p role="alert">{auditError}</p>:null}
        {auditLoaded?<div role="status">{auditFindings.length===0?<p>No inconsistencies detected by the current checks.</p>:<>
          <p>{auditFindings.length} finding(s) returned (maximum 200). Review each discrepancy before taking action.</p>
          <div style={{overflowX:"auto"}}><table><thead><tr><th scope="col">Proposal ID</th><th scope="col">Finding</th><th scope="col">Event revision</th></tr></thead><tbody>
            {auditFindings.map((finding,index)=><tr key={finding.proposalId+"-"+finding.findingCode+"-"+index}>
              <td>{finding.proposalId}</td>
              <td><strong>{finding.findingCode}</strong><p>{auditDescriptions[finding.findingCode]??"Unrecognized audit finding; investigate."}</p></td>
              <td>{finding.eventRevision??"—"}</td>
            </tr>)}
          </tbody></table></div>
        </>}</div>:null}
      </section>
      {saveMessage?<p role="status">{saveMessage}</p>:null}
      {savedProposals.length>0?<ul>{savedProposals.map(item=><li key={item.id}>
        <strong>{item.customerName}</strong> · {item.status} · revision {item.revision} · {item.priceVersion}
        {item.status === "APPROVED" && onUseApprovedProposal && (
          <a href="#pending-subscription" onClick={() => onUseApprovedProposal(item.id)}>Use in subscription</a>
        )}
        <button type="button" onClick={()=>void viewHistory(item.id)}>View approval history</button>
        {historyId===item.id?<div><p>Recorded approval events:</p>{history.length===0?<p>No transitions recorded.</p>:<ol>{history.map(event=><li key={event.revision}>
          Revision {event.revision}: {event.fromStatus} → {event.toStatus} ({event.action}) · {new Date(event.occurredAt).toLocaleString()} · Actor ID: {event.actorIdentityId} · Reason: {event.reason}
        </li>)}</ol>}</div>:null}
        {item.status==="DRAFT"?<button type="button" disabled={transitioning!==null} onClick={()=>void transitionSaved(item,"SUBMIT")}>Submit for approval</button>:null}
        {item.status==="SUBMITTED"?<>
          <button type="button" disabled={transitioning!==null} onClick={()=>void transitionSaved(item,"APPROVE")}>Approve</button>
          <button type="button" disabled={transitioning!==null} onClick={()=>void transitionSaved(item,"REJECT")}>Reject</button>
        </>:null}
      </li>)}</ul>:null}
      <button type="button" disabled={!customerName.trim() || !preparedBy.trim() || (quote.value.requiresCommercialApproval && !approvalConfirmed)} onClick={()=>window.print()}>Print / save customer quotation as PDF</button>
      <p>Prepared for: {quote.value.customerName} · Prepared by: {preparedBy || "Not specified"} · Pricing version: {TRACE_QMS_PRICE_VERSION}</p>
      <p>Quotation preview only; subject to final commercial approval and execution of a separate agreement. No subscription is activated by this document.</p>
      <p>Estimate excludes applicable taxes and custom services. Feature availability must be confirmed before contracting. Existing customer pricing is unaffected.</p>
    </div>:null}
  </article>;
}
