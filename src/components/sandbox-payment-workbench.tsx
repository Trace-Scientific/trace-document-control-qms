"use client";
import { useEffect,useRef,useState,type FormEvent } from "react";
import Link from "next/link";
import {SandboxAutopayWorkbench} from "./sandbox-autopay-workbench";
import type { WorkbenchPageData,WorkbenchDetailData,WorkbenchReviewerData,WorkbenchHistoryData,WorkbenchSettlementData,WorkbenchSettlementHistoryData,WorkbenchLedgerData,WorkbenchLedgerHistoryData,WorkbenchRecoveryData,WorkbenchRecoveryHistoryData,WorkbenchRetryData,WorkbenchRetryHistoryData,WorkbenchReconciliationData,WorkbenchReconciliationHistoryData,WorkbenchCommercialHandoffData } from "@/lib/billing/stripe-sandbox-workbench";
import { workbenchReviewerPageSize,workbenchFollowUpReasons,workbenchReviewReasons,workbenchRevokeReasons,type WorkbenchCommand,type workbenchHistoryKinds } from "@/lib/billing/stripe-sandbox-workbench-input";

type HistoryKind=typeof workbenchHistoryKinds[number];
type CommandDraft=Exclude<WorkbenchCommand,{action:"issue"}>|Omit<Extract<WorkbenchCommand,{action:"issue"}>,"issuanceId">;
const endpoint="/api/billing/sandbox-workbench";
const labels:Record<string,string>={CLOSED:"Synthetic reconciliation recorded",HELD:"Held for review",MATCHED:"Matched evidence",NO_ATTEMPT:"Awaiting acceptance",RECOVERY_REQUIRED:"Interrupted checkout",RETRY_FENCED:"Retry fence — review required",RETRY_REPLACED:"Replaced — original retained",AUTHORIZED:"One synthetic replacement authorized",BINDING_UNAVAILABLE:"Binding unavailable",UNASSIGNED:"Unassigned",ASSIGNED:"Assigned",OVERDUE:"Overdue",NOT_REQUIRED:"Not required",ACKNOWLEDGE_MATCHED:"Acknowledge matched evidence",KEEP_HELD:"Keep held",ALREADY_ISSUED:"Original authorization confirmed",ISSUED:"Authorization recorded",REVOKED:"Authorization revoked",ALREADY_REVOKED:"Original revocation confirmed",ACKNOWLEDGED:"Evidence acknowledgement recorded",ALREADY_REVIEWED:"Original review confirmed",HELD_REVIEW_RECORDED:"Held review recorded",RECORDED:"Action recorded",PROPOSED:"Sandbox settlement proposal recorded",CONFIRMED:"Sandbox settlement rehearsal confirmed",POSTED:"Synthetic ledger posting recorded",NO_CHANGE:"No new synthetic settlement effects",READY:"Ready for independent rehearsal"};
function label(value:string|null|undefined){return value?labels[value]??value.replaceAll("_"," ").toLowerCase().replace(/^./,s=>s.toUpperCase()):"—";}
function utc(value:string|null|undefined){return value?value.replace("T"," ").replace(/\.\d{3}Z$/," UTC"):"—";}
function money(cents:number,currency:string){return new Intl.NumberFormat("en-US",{style:"currency",currency}).format(cents/100);}
function useWorkbenchData<T>(query:string,refresh:number){
  const key=query+"#"+refresh;
  const [result,setResult]=useState<{key:string;data?:T;error?:string}>({key:""});
  useEffect(()=>{
    if(!query)return;
    const controller=new AbortController();
    fetch(endpoint+"?"+query,{cache:"no-store",signal:controller.signal})
      .then(async response=>{
        if(!response.ok)throw new Error(response.status===403?"Sandbox workbench access denied":response.status===401?"Sign in to continue":"Unable to load sandbox records");
        return (await response.json()).data as T;
      }).then(data=>{if(!controller.signal.aborted)setResult({key,data});})
      .catch(error=>{if(!controller.signal.aborted)setResult({key,error:error.message});});
    return ()=>controller.abort();
  },[query,key]);
  return result.key===key?result:{key};
}
function pager({offset,hasMore,disabled,onChange}:{offset:number;hasMore:boolean;disabled:boolean;onChange:(n:number)=>void}){
  return <nav aria-label="Result pages" className="sandbox-workbench-pager">
    <button type="button" disabled={disabled||offset===0} onClick={()=>onChange(Math.max(0,offset-10))}>Previous</button>
    <span>Page {Math.floor(offset/10)+1}</span>
    <button type="button" disabled={disabled||!hasMore||offset>=10000} onClick={()=>onChange(offset+10)}>Next</button>
  </nav>;
}
const Pager=pager;
function Status({value}:{value:string}){
  return <span className={"sandbox-workbench-status "+(value==="OVERDUE"||value==="HELD"||value==="RETRY_FENCED"?"sandbox-workbench-warning":value==="MATCHED"?"sandbox-workbench-matched":"")}>{label(value)}</span>;
}
type CaseSection="evidence"|"settlement"|"ledger"|"reconciliation"|"handoff"|"history";
const caseSections:ReadonlyArray<{id:CaseSection;label:string}>=[{id:"evidence",label:"Evidence & exceptions"},{id:"settlement",label:"Settlement rehearsal"},{id:"ledger",label:"Synthetic ledger"},{id:"reconciliation",label:"Reconciliation"},{id:"handoff",label:"Commercial readiness"},{id:"history",label:"History"}];
function nextStep(row:WorkbenchPageData["rows"][number]):{label:string;section:CaseSection}{
  if(row.status==="HELD"||row.status==="RETRY_FENCED")return {label:row.exception?.status==="OVERDUE"?"Overdue exception review":row.exception?.status==="UNASSIGNED"?"Assign exception reviewer":"Review held evidence",section:"evidence"};
  if(!("reconciliation" in row)||!row.reconciliation)return {label:"Review evidence",section:"evidence"};
  const r=row.reconciliation;
  if(r.kind==="CLOSED")return {label:"Review recorded closeout",section:"reconciliation"};
  if(r.kind==="READY")return {label:r.canClose?"Review & close reconciliation":"Independent closeout reviewer required",section:"reconciliation"};
  if(r.reason==="CONFIRM_CURRENT_REHEARSAL")return {label:"Review settlement rehearsal",section:"settlement"};
  if(r.reason==="POST_CURRENT_SYNTHETIC_EFFECTS")return {label:"Review synthetic ledger",section:"ledger"};
  if(r.reason==="INVOICE_CHANGED")return {label:"Review changed invoice",section:"reconciliation"};
  return {label:"Review current evidence",section:"evidence"};
}
export function SandboxWorkbenchList({data,busy,onSelect,onPage,operations=false}:{data:WorkbenchPageData;busy:boolean;onSelect:(id:string,recovery?:boolean,section?:CaseSection)=>void;onPage:(offset:number)=>void;operations?:boolean}){
  return <>
    <section aria-label="Current page totals">
      <h2>{operations?"Payment operations queue":"Payment review queue"}</h2>
      <p className="sandbox-workbench-muted">Counts from the current page of sandbox reservations only.</p>
      <dl className="sandbox-workbench-metrics">
        <div><dt>Awaiting acceptance or recovery</dt><dd>{data.counts.awaiting}</dd></div>
        <div><dt>Matched evidence</dt><dd>{data.counts.matched}</dd></div>
        <div><dt>Held for review</dt><dd>{data.counts.held}</dd></div>
        <div><dt>Unassigned exceptions</dt><dd>{data.counts.unassigned}</dd></div>
        <div><dt>Overdue follow-ups</dt><dd>{data.counts.overdue}</dd></div>
        {operations&&<><div><dt>Ready for closeout</dt><dd>{data.rows.filter(r=>"reconciliation" in r&&r.reconciliation?.kind==="READY").length}</dd></div>
          <div><dt>Current closeouts</dt><dd>{data.rows.filter(r=>"reconciliation" in r&&r.reconciliation?.kind==="CLOSED").length}</dd></div>
          <div><dt>Reopened closeouts</dt><dd>{data.rows.filter(r=>"reconciliation" in r&&r.reconciliation?.reopened).length}</dd></div></>}
      </dl>
    </section>
    <section>
      <h2>Sandbox transactions</h2>
      {data.rows.length===0?<p>No sandbox payment reservations on this page.</p>:<div className="sandbox-workbench-table"><table>
        <thead><tr><th scope="col">Invoice</th><th scope="col">Reserved amount</th><th scope="col">Evidence</th><th scope="col">Exception</th><th scope="col">Last observation (UTC)</th>{operations&&<th scope="col">Reconciliation</th>}<th scope="col">Review</th></tr></thead>
        <tbody>{data.rows.map(row=><tr key={row.requestId}><td><Link href={"/billing?invoice="+row.invoiceId}>{row.invoiceNumber}</Link></td>
          <td>{money(row.amountCents,row.currency)}</td><td><Status value={row.status}/></td>
          <td>{row.exception?<><Status value={row.exception.status}/>{row.exception.assignment&&<small>{utc(row.exception.assignment.dueAt)}</small>}</>:"—"}</td>
          <td>{utc(row.observedAt)}</td>{operations&&<td>{"reconciliation" in row&&row.reconciliation?<>{row.reconciliation.kind==="READY"?<span className="sandbox-workbench-status">Ready for closeout</span>:<Status value={row.reconciliation.kind}/>} {row.reconciliation.reopened&&<small>Prior closeout reopened</small>}{row.reconciliation.reason&&<small>{label(row.reconciliation.reason)}</small>}</>:"—"}</td>}
          <td>{row.hasSession?<button type="button" disabled={busy} onClick={()=>onSelect(row.requestId,false,operations?nextStep(row).section:"evidence")}>{operations?nextStep(row).label:"Open case"}</button>:(row.status==="RECOVERY_REQUIRED"||row.status==="RETRY_FENCED"||row.status==="RETRY_REPLACED")?<button type="button" disabled={busy} onClick={()=>onSelect(row.requestId,true)}>Open recovery</button>:<span>Requires binding review</span>}</td></tr>)}</tbody>
      </table></div>}
      <Pager offset={data.offset} hasMore={data.hasMore} disabled={busy} onChange={onPage}/>
    </section>
  </>;
}
function Actor({id,detail}:{id:string|null|undefined;detail:WorkbenchDetailData}){
  if(!id)return <>—</>;
  const person=detail.people.find(p=>p.id===id);
  return <span title={id}>{id===detail.actorUserId?"You":person?.name||id}</span>;
}
function PeopleSelect({detail,value,onChange,excludeSelf=false,labelText}:{detail:WorkbenchDetailData;value:string;onChange:(s:string)=>void;excludeSelf?:boolean;labelText:string}){
  const [opened,setOpened]=useState(false),[draft,setDraft]=useState(""),[search,setSearch]=useState(""),[offset,setOffset]=useState(0);
  const [refresh,setRefresh]=useState(0);
  const query=opened?new URLSearchParams({view:"reviewers",requestId:detail.requestId,role:excludeSelf?"collector":"assignee",search,offset:String(offset)}).toString():"";
  const result=useWorkbenchData<WorkbenchReviewerData>(query,refresh);
  const rows=opened?result.data?.rows??[]:detail.people.filter(p=>!excludeSelf||p.id!==detail.actorUserId);
  function changePage(next:number){onChange("");setOffset(next);}
  function openSearch(){onChange("");setOpened(true);setSearch(draft.trim());setOffset(0);setRefresh(v=>v+1);}
  return <div>
    {opened?<div>
      <label>Search eligible {labelText.toLowerCase()}s<input type="search" value={draft} maxLength={120} onChange={e=>setDraft(e.target.value)}
        onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();openSearch();}}} placeholder="Name or user ID"/></label>
      <button type="button" onClick={openSearch}>Search reviewers</button>
      <button type="button" onClick={()=>{onChange("");setOpened(false);setDraft("");setSearch("");setOffset(0);}}>Return to initial list</button>
      {result.error?<p role="alert">{result.error}</p>:!result.data?<p role="status">Loading eligible reviewers…</p>:<p role="status">{rows.length?("Showing "+rows.length+" eligible reviewers on page "+(Math.floor(offset/workbenchReviewerPageSize)+1)):"No eligible reviewers match this page."}</p>}
      <nav aria-label={labelText+" search pages"}>
        <button type="button" disabled={!offset||!result.data} onClick={()=>changePage(Math.max(0,offset-workbenchReviewerPageSize))}>Previous reviewers</button>
        <button type="button" disabled={!result.data?.hasMore||offset>=10000} onClick={()=>changePage(offset+workbenchReviewerPageSize)}>Next reviewers</button>
      </nav>
    </div>:<button type="button" onClick={openSearch}>Search all eligible reviewers</button>}
    <label>{labelText}<select required value={rows.some(p=>p.id===value)?value:""} onChange={e=>onChange(e.target.value)} disabled={opened&&!result.data}>
      <option value="">Choose reviewer</option>{rows.map(p=><option key={p.id} value={p.id}>{p.name} ({p.id.slice(0,8)})</option>)}
    </select></label>
  </div>;
}

function ReasonSelect({labelText,values,value,onChange}:{labelText:string;values:readonly string[];value:string;onChange:(s:string)=>void}){
  return <label>{labelText}<select required value={value} onChange={e=>onChange(e.target.value)}><option value="">Choose reason</option>
    {values.map(v=><option value={v} key={v}>{label(v)}</option>)}</select></label>;
}
export function SandboxWorkbenchCase({detail,busy,onAction}:{detail:WorkbenchDetailData;busy:boolean;onAction:(c:CommandDraft)=>void}){
  const [collector,setCollector]=useState(""),[minutes,setMinutes]=useState(5),[attested,setAttested]=useState(false);
  const [decision,setDecision]=useState<"KEEP_HELD"|"ACKNOWLEDGE_MATCHED">("KEEP_HELD"),[reason,setReason]=useState("");
  const [assignee,setAssignee]=useState(""),[dueHours,setDueHours]=useState(24),[followUp,setFollowUp]=useState("");
  const current=detail.current,assignment=current?.exception.assignment,requestId=detail.requestId;
  function submit(e:FormEvent,command:CommandDraft){e.preventDefault();if(!busy)onAction(command);}
  return <>
    <section>
      <div className="sandbox-workbench-heading"><div><h2>Invoice {detail.invoiceNumber}</h2><p><Link href={"/billing?invoice="+detail.invoiceId}>View ledger invoice</Link></p></div><Status value={detail.status}/></div>
      <dl><div><dt>Reserved sandbox amount</dt><dd>{money(detail.amountCents,detail.currency)}</dd></div><div><dt>Checkout owner</dt><dd><Actor id={detail.ownerUserId} detail={detail}/></dd></div>
        <div><dt>Current observation</dt><dd>{utc(current?.observedAt)}</dd></div><div><dt>Independent review</dt><dd>{label(current?.review?.decision)}</dd></div>
        <div><dt>Current exception</dt><dd>{label(current?.exception.status)}</dd></div>
        {assignment&&<><div><dt>Assigned reviewer</dt><dd><Actor id={assignment.assigneeUserId} detail={detail}/></dd></div><div><dt>Due (UTC)</dt><dd>{utc(assignment.dueAt)}</dd></div></>}
      </dl>
      {detail.status==="RETRY_FENCED"&&<p role="alert">The original checkout or its replacement is fenced for review. No new financial posting is authorized.</p>}
      {current?<><h3>Evidence review</h3>{current.financialSummary&&<dl aria-label="Observed provider amounts">
          <div><dt>Observed capture</dt><dd>{money(current.financialSummary.capturedCents,current.financialSummary.currency)}</dd></div>
          <div><dt>Observed succeeded refunds</dt><dd>{money(current.financialSummary.refundedCents,current.financialSummary.currency)}</dd></div>
          <div><dt>Refund activity</dt><dd>{label(current.financialSummary.refundActivity)}</dd></div>
          <div><dt>Dispute activity</dt><dd>{label(current.financialSummary.dispute)}</dd></div>
        </dl>}{current.flags.length?<ul>{current.flags.map(flag=><li key={flag}>{label(flag)}</li>)}</ul>:<p>Current normalized evidence matches. This is not approval to post or release funds.</p>}
        {current.review&&<p>Review: {label(current.review.decision)} — {label(current.review.reason)} by <Actor id={current.review.reviewerUserId} detail={detail}/> at {utc(current.review.createdAt)}.</p>}
        <details><summary>Correlated refund and dispute receipts ({current.receiptCount})</summary>
          {current.truncated&&<p role="alert">Evidence is incomplete or exceeds the inspection limit. Acknowledgement is blocked.</p>}
          {current.events.length===0?<p>No eligible correlated receipts.</p>:<div className="sandbox-workbench-table"><table><thead><tr><th scope="col">Event</th><th scope="col">Status</th><th scope="col">Amount</th><th scope="col">Received (UTC)</th></tr></thead><tbody>
            {current.events.map((e,i)=><tr key={i}><td>{e.eventType}{e.conflict?" — conflict":""}</td><td>{label(e.status)}</td><td>{money(e.amountCents,e.currency)}</td><td>{utc(e.recordedAt)}</td></tr>)}
          </tbody></table></div>}
        </details>
      </>:<p>No financial observation has been recorded. An independent operator may authorize a later synthetic read-only evidence collection; this interface does not execute it.</p>}
    </section>
    {(detail.canAuthorize||detail.canAssign||detail.canApprove||assignment?.assigneeUserId===detail.actorUserId)&&<section>
      <h2>Review actions</h2>
      {detail.peopleTruncated&&<p role="alert">The initial list is limited to 100 eligible reviewers. Search all eligible reviewers by name or user ID for additional matches.</p>}
      <fieldset disabled={busy}>
        {detail.canAuthorize&&<form onSubmit={e=>submit(e,{action:"issue",requestId,collectorId:collector,minutes,attestation:"SYNTHETIC_READ_ONLY_ACCEPTANCE"})}>
          <h3>Authorize synthetic evidence collection</h3>
          <PeopleSelect detail={detail} value={collector} onChange={setCollector} excludeSelf labelText="Evidence collector"/>
          <label>Validity<select value={minutes} onChange={e=>setMinutes(Number(e.target.value))}>{[3,5,10,15].map(n=><option key={n} value={n}>{n} minutes</option>)}</select></label>
          <label className="sandbox-workbench-check"><input type="checkbox" required checked={attested} onChange={e=>setAttested(e.target.checked)}/> I independently verified that this is synthetic data in the dedicated test merchant account.</label>
          <button type="submit" disabled={!collector||!attested||busy}>Record read-only authorization</button>
          <p className="sandbox-workbench-muted">No payment or provider request will be initiated.</p>
        </form>}
        {current&&detail.canApprove&&!current.review&&<form onSubmit={e=>submit(e,{action:"review",requestId,revision:current.revision,decision,reason:decision==="ACKNOWLEDGE_MATCHED"?"MATCHED_EVIDENCE":reason as typeof workbenchReviewReasons[number]})}>
          <h3>Independent evidence review</h3>
          <label>Decision<select value={decision==="ACKNOWLEDGE_MATCHED"&&current.status!=="MATCHED"?"KEEP_HELD":decision} onChange={e=>setDecision(e.target.value as typeof decision)}>
            <option value="KEEP_HELD">Keep held</option>{current.status==="MATCHED"&&<option value="ACKNOWLEDGE_MATCHED">Acknowledge matched evidence</option>}</select></label>
          {(decision==="KEEP_HELD"||current.status!=="MATCHED")&&<ReasonSelect labelText="Reason" values={workbenchReviewReasons} value={reason} onChange={setReason}/>}
          <button type="submit" disabled={busy||(decision==="ACKNOWLEDGE_MATCHED"&&current.status!=="MATCHED")||(decision==="KEEP_HELD"&&!reason)}>Record independent review</button>
        </form>}
        {current?.status==="HELD"&&detail.canAssign&&<form onSubmit={e=>submit(e,{action:"assign",requestId,revision:current.revision,previousId:assignment?.id??null,assigneeId:assignee,dueAt:new Date(Date.now()+dueHours*3600000).toISOString()})}>
          <h3>{assignment?"Reassign exception":"Assign exception"}</h3>
          <PeopleSelect detail={detail} value={assignee} onChange={setAssignee} labelText="Assigned reviewer"/>
          <label>Follow-up due in<select value={dueHours} onChange={e=>setDueHours(Number(e.target.value))}>{[1,4,24,72,168].map(n=><option key={n} value={n}>{n} hours</option>)}</select></label>
          <button type="submit" disabled={!assignee||busy}>{assignment?"Record reassignment":"Record assignment"}</button>
        </form>}
        {current?.status==="HELD"&&assignment?.assigneeUserId===detail.actorUserId&&<form onSubmit={e=>submit(e,{action:"followUp",requestId,revision:current.revision,previousId:assignment.id,reason:followUp as typeof workbenchFollowUpReasons[number]})}>
          <h3>Record follow-up</h3>
          <ReasonSelect labelText="Follow-up reason" values={workbenchFollowUpReasons} value={followUp} onChange={setFollowUp}/>
          <button type="submit" disabled={!followUp||busy}>Record follow-up</button><p>Follow-up preserves the current due date and hold.</p>
        </form>}
      </fieldset>
    </section>}
  </>;
}
function CaseHistory({detail,busy,refresh,onAction}:{detail:WorkbenchDetailData;busy:boolean;refresh:number;onAction:(c:CommandDraft)=>void}){
  const [kind,setKind]=useState<HistoryKind>("observations"),[offset,setOffset]=useState(0),[reason,setReason]=useState("");
  const selected=kind==="authorizations"&&!detail.canReadAuthorizations?"observations":kind;
  const query=new URLSearchParams({view:"history",requestId:detail.requestId,history:selected,offset:String(offset)}).toString();
  const result=useWorkbenchData<WorkbenchHistoryData>(query,refresh);
  const kinds:HistoryKind[]=detail.canReadAuthorizations?["observations","authorizations","reviews","exceptions"]:["observations","reviews","exceptions"];
  return <section><h2>Case history</h2><nav aria-label="Case history views">{kinds.map(k=><button type="button" aria-pressed={k===selected} disabled={busy} key={k} onClick={()=>{setKind(k);setOffset(0);}}>{label(k)}</button>)}</nav>
    {result.error?<p role="alert">{result.error}</p>:!result.data?<p role="status">Loading history…</p>:<>
      {selected==="authorizations"&&detail.canAuthorize&&<ReasonSelect labelText="Revocation reason" values={workbenchRevokeReasons} value={reason} onChange={setReason}/>}
      {result.data.rows.length===0?<p>No records in this history.</p>:<div className="sandbox-workbench-table"><table>
        <thead><tr><th scope="col">Recorded (UTC)</th><th scope="col">Actor</th><th scope="col">Action / status</th><th scope="col">Details</th>{selected==="authorizations"&&detail.canAuthorize&&<th scope="col">Actions</th>}</tr></thead><tbody>
          {result.data.rows.map(row=><tr key={row.id}><td>{utc(row.at)}</td><td><Actor id={row.actorUserId} detail={detail}/></td><td>{label(row.event)}{row.state&&<> — {label(row.state)}</>}</td>
            <td>{label(row.detail)}{row.collectorUserId&&<small>Collector: <Actor id={row.collectorUserId} detail={detail}/> · Expires {utc(row.expiresAt)}</small>}
              {row.used&&<small>Used for evidence collection</small>}{row.revokedAt&&<small>Revoked {utc(row.revokedAt)} by <Actor id={row.revokedBy} detail={detail}/> — {label(row.revocationReason)}</small>}
              {row.assigneeUserId&&<small>Assigned to: <Actor id={row.assigneeUserId} detail={detail}/> · Due {utc(row.dueAt)}</small>}
              {row.revisionSha256&&<small>{row.revisionSha256===detail.current?.revision?"Current revision":"Historical revision"}</small>}</td>
            {selected==="authorizations"&&detail.canAuthorize&&<td>{row.approvalId&&!row.revoked&&row.collectorUserId!==detail.actorUserId?<button type="button" disabled={!reason||busy} onClick={()=>onAction({action:"revoke",requestId:detail.requestId,approvalId:row.approvalId!,reason:reason as typeof workbenchRevokeReasons[number]})}>Revoke</button>:"—"}</td>}</tr>)}
        </tbody></table></div>}
      <Pager offset={offset} hasMore={result.data.hasMore} disabled={busy} onChange={setOffset}/>
    </>}
  </section>;
}
export function SettlementRehearsal({data,detail,busy,onAction}:{data:WorkbenchSettlementData;detail:WorkbenchDetailData;busy:boolean;onAction:(c:CommandDraft)=>void}){
  const [attested,setAttested]=useState(false);
  const currency=detail.currency;
  return <>
    <h2>Sandbox settlement rehearsal</h2>
    <p>Simulated totals only. Confirmation does not pay the invoice, release a reservation, refund a card, or change the commercial ledger.</p>
    <Status value={data.kind}/>
    {data.prior&&<p>Last confirmed synthetic net: {money(data.prior.netCents,currency)} ({utc(data.prior.confirmedAt)})</p>}
    {data.kind==="HELD"?<ul>{data.flags.map(flag=><li key={flag}>{label(flag)}</li>)}</ul>:<>
      <dl aria-label="Projected synthetic settlement">
        <div><dt>Capture</dt><dd>{money(data.totals.capturedCents,currency)}</dd></div>
        <div><dt>Succeeded refunds</dt><dd>{money(data.totals.refundedCents,currency)}</dd></div>
        <div><dt>Dispute losses</dt><dd>{money(data.totals.disputedLossCents,currency)}</dd></div>
        <div><dt>Projected net</dt><dd>{money(data.totals.netCents,currency)}</dd></div>
        <div><dt>Change from confirmed net</dt><dd>{money(data.delta.netCents,currency)}</dd></div>
      </dl>
      {data.kind==="READY"&&<>
        {data.proposal?<p>Proposed by <Actor detail={detail} id={data.proposal.proposerUserId}/> on {utc(data.proposal.createdAt)}. Independent confirmation required.</p>:<p>Independent proposal required.</p>}
        {((data.canPropose&&!data.proposal)||(data.canConfirm&&data.proposal))&&<fieldset disabled={busy}>
          <label><input type="checkbox" checked={attested} onChange={e=>setAttested(e.target.checked)}/> I understand this records synthetic evidence only.</label>
          {data.canPropose&&!data.proposal&&<button type="button" disabled={!attested} onClick={()=>onAction({action:"proposeSettlement",requestId:detail.requestId,revision:data.revision,attestation:"SYNTHETIC_SETTLEMENT_REHEARSAL"})}>Propose sandbox settlement</button>}
          {data.canConfirm&&data.proposal&&<button type="button" disabled={!attested} onClick={()=>onAction({action:"confirmSettlement",requestId:detail.requestId,revision:data.revision,proposalId:data.proposal!.id,attestation:"SYNTHETIC_SETTLEMENT_REHEARSAL"})}>Confirm sandbox rehearsal</button>}
        </fieldset>}
      </>}
    </>}
  </>;
}
function CaseSettlement({detail,busy,refresh,onAction}:{detail:WorkbenchDetailData;busy:boolean;refresh:number;onAction:(c:CommandDraft)=>void}){
  const [offset,setOffset]=useState(0);
  const result=useWorkbenchData<WorkbenchSettlementData>(new URLSearchParams({view:"settlement",requestId:detail.requestId}).toString(),refresh);
  const history=useWorkbenchData<WorkbenchSettlementHistoryData>(new URLSearchParams({view:"settlementHistory",requestId:detail.requestId,offset:String(offset)}).toString(),refresh);
  return <section>
    {result.error?<p role="alert">{result.error}</p>:!result.data?<p role="status">Loading sandbox settlement rehearsal…</p>:<SettlementRehearsal key={refresh} data={result.data} detail={detail} busy={busy} onAction={onAction}/>}
    <h3>Confirmed rehearsal history</h3>
    {history.error?<p role="alert">{history.error}</p>:!history.data?<p role="status">Loading rehearsal history…</p>:<>
      {history.data.rows.length===0?<p>No confirmed sandbox rehearsals.</p>:<div className="sandbox-workbench-table"><table>
        <thead><tr><th scope="col">Confirmed (UTC)</th><th scope="col">Proposer</th><th scope="col">Confirmer</th><th scope="col">Capture</th><th scope="col">Refunds</th><th scope="col">Dispute losses</th><th scope="col">Net</th></tr></thead>
        <tbody>{history.data.rows.map(row=><tr key={row.id}><td>{utc(row.confirmedAt)}</td><td><Actor detail={detail} id={row.proposerUserId}/></td><td><Actor detail={detail} id={row.actorUserId}/></td><td>{money(row.capturedCents,detail.currency)}</td><td>{money(row.refundedCents,detail.currency)}</td><td>{money(row.disputedLossCents,detail.currency)}</td><td>{money(row.netCents,detail.currency)}</td></tr>)}</tbody>
      </table></div>}
      <Pager offset={offset} hasMore={history.data.hasMore} disabled={busy} onChange={setOffset}/>
    </>}
  </section>;
}
export function ShadowLedger({data,detail,busy,onAction}:{data:WorkbenchLedgerData;detail:WorkbenchDetailData;busy:boolean;onAction:(c:CommandDraft)=>void}){
  const [attested,setAttested]=useState(false);
  const currency=detail.currency;
  return <>
    <h2>Synthetic posting ledger</h2>
    <p>Simulation only. These postings do not collect or transfer money, change the commercial invoice, or release checkout reservations.</p>
    {data.prior&&<p>Last recorded shadow balance: {money(data.prior.balanceAfterCents,currency)}.</p>}
    {data.kind==="HELD"?<p role="status">Held: {label(data.reason)}</p>:<>
      <p>{data.kind==="READY"?"Ready for independent posting":"No new synthetic effects to post"}</p>
      <dl className="sandbox-workbench-metrics">
        <div><dt>Prior shadow balance</dt><dd>{money(data.balanceBeforeCents,currency)}</dd></div>
        <div><dt>Capture this posting</dt><dd>{money(data.delta.capturedCents,currency)}</dd></div>
        <div><dt>Refunds this posting</dt><dd>{money(data.delta.refundedCents,currency)}</dd></div>
        <div><dt>Dispute losses this posting</dt><dd>{money(data.delta.disputedLossCents,currency)}</dd></div>
        <div><dt>Resulting shadow balance</dt><dd>{money(data.balanceAfterCents,currency)}</dd></div>
      </dl>
      {data.canPost&&<fieldset disabled={busy}>
        <label><input type="checkbox" checked={attested} onChange={e=>setAttested(e.target.checked)}/> I confirm this is a synthetic posting only.</label>
        <button type="button" disabled={!attested} onClick={()=>onAction({action:"postLedger",requestId:detail.requestId,revision:data.revision,confirmationId:data.confirmationId,attestation:"SYNTHETIC_LEDGER_POSTING"})}>Record synthetic posting</button>
      </fieldset>}
    </>}
  </>;
}
function CaseLedger({detail,busy,refresh,onAction}:{detail:WorkbenchDetailData;busy:boolean;refresh:number;onAction:(c:CommandDraft)=>void}){
  const [offset,setOffset]=useState(0);
  const result=useWorkbenchData<WorkbenchLedgerData>(new URLSearchParams({view:"ledger",requestId:detail.requestId}).toString(),refresh);
  const history=useWorkbenchData<WorkbenchLedgerHistoryData>(new URLSearchParams({view:"ledgerHistory",requestId:detail.requestId,offset:String(offset)}).toString(),refresh);
  return <section>
    {result.error?<p role="alert">{result.error}</p>:!result.data?<p role="status">Loading synthetic ledger…</p>:<ShadowLedger key={refresh} data={result.data} detail={detail} busy={busy} onAction={onAction}/>}
    <h3>Posting history and synthetic receipts</h3>
    {history.error?<p role="alert">{history.error}</p>:!history.data?<p role="status">Loading posting history…</p>:<>
      {history.data.rows.length===0?<p>No recorded synthetic postings.</p>:<div className="sandbox-workbench-table"><table>
      <thead><tr><th scope="col">Recorded (UTC)</th><th scope="col">Poster</th><th scope="col">Capture</th><th scope="col">Refunds</th><th scope="col">Losses</th><th scope="col">Shadow balance</th><th scope="col">Receipt</th></tr></thead>
      <tbody>{history.data.rows.map(row=><tr key={row.id}><td>{utc(row.createdAt)}</td><td><Actor detail={detail} id={row.actorUserId}/></td><td>{money(row.deltaCapturedCents,detail.currency)}</td><td>{money(row.deltaRefundedCents,detail.currency)}</td><td>{money(row.deltaDisputedLossCents,detail.currency)}</td><td>{money(row.balanceAfterCents,detail.currency)}</td><td><a href={endpoint+"?"+new URLSearchParams({view:"ledgerReceipt",requestId:detail.requestId,receiptId:row.id}).toString()} download>Download synthetic receipt</a></td></tr>)}</tbody>
      </table></div>}
      <Pager offset={offset} hasMore={history.data.hasMore} disabled={busy} onChange={setOffset}/>
    </>}
  </section>;
}
export function ReconciliationCloseout({data,detail,busy,onAction}:{data:WorkbenchReconciliationData;detail:WorkbenchDetailData;busy:boolean;onAction:(c:CommandDraft)=>void}){
  const [attested,setAttested]=useState(false);
  return <>
    <h2>Sandbox reconciliation closeout</h2>
    <p>Compare current signed and independently observed test evidence with the shadow posting. This checkpoint does not settle the commercial invoice or approve production payments.</p>
    {data.rootRequestId!==data.requestId&&<p>Replacement checkout — the original reservation is retained and its evidence is checked for contradictions.</p>}
    {data.kind==="HELD"?<p role="status">Review required: {label(data.reason)}.</p>:<>
      <p role="status">{data.kind==="CLOSED"?"Current synthetic evidence independently reconciled.":"Ready for independent reconciliation."}</p>
      <dl className="sandbox-workbench-metrics">
        <div><dt>Commercial balance (unchanged)</dt><dd>{money(data.commercialBalanceCents,data.currency)}</dd></div>
        <div><dt>Sandbox shadow balance</dt><dd>{money(data.shadowBalanceCents,data.currency)}</dd></div>
      </dl>
      {data.kind==="READY"&&data.canClose&&<fieldset disabled={busy}>
        <label><input type="checkbox" checked={attested} onChange={e=>setAttested(e.target.checked)}/> I reviewed this exact synthetic evidence revision and understand that no commercial balance changes.</label>
        <button type="button" disabled={!attested} onClick={()=>onAction({action:"closeReconciliation",requestId:data.requestId,postingId:data.postingId,revision:data.revision,attestation:"SYNTHETIC_RECONCILIATION_ONLY"})}>Record independent closeout</button>
      </fieldset>}
    </>}
    {data.historical&&<p>Last closeout: {utc(data.historical.createdAt)} by <Actor id={data.historical.actorUserId} detail={detail}/>. {data.kind!=="CLOSED"?"Historical only; new or stale evidence requires review.":""}</p>}
  </>;
}
function CaseReconciliation({detail,busy,refresh,onAction}:{detail:WorkbenchDetailData;busy:boolean;refresh:number;onAction:(c:CommandDraft)=>void}){
  const [offset,setOffset]=useState(0);
  const result=useWorkbenchData<WorkbenchReconciliationData>(new URLSearchParams({view:"reconciliation",requestId:detail.requestId}).toString(),refresh);
  const history=useWorkbenchData<WorkbenchReconciliationHistoryData>(new URLSearchParams({view:"reconciliationHistory",requestId:detail.requestId,offset:String(offset)}).toString(),refresh);
  return <section>
    {result.error?<p role="alert">{result.error}</p>:!result.data?<p role="status">Loading reconciliation…</p>:<ReconciliationCloseout key={result.data.kind==="HELD"?refresh:result.data.revision} data={result.data} detail={detail} busy={busy} onAction={onAction}/>}
    <h3>Independent closeout history</h3>
    {history.error?<p role="alert">{history.error}</p>:!history.data?<p role="status">Loading closeout history…</p>:<>
      {history.data.rows.length===0?<p>No recorded closeouts.</p>:<div className="sandbox-workbench-table"><table>
        <thead><tr><th scope="col">Recorded (UTC)</th><th scope="col">Reviewer</th><th scope="col">Synthetic posting</th></tr></thead>
        <tbody>{history.data.rows.map(row=><tr key={row.id}><td>{utc(row.createdAt)}</td><td><Actor id={row.actorUserId} detail={detail}/></td><td><a href={endpoint+"?"+new URLSearchParams({view:"ledgerReceipt",requestId:detail.requestId,receiptId:row.postingId}).toString()} download>View synthetic receipt</a></td></tr>)}</tbody>
      </table></div>}
      <Pager offset={offset} hasMore={history.data.hasMore} disabled={busy} onChange={setOffset}/>
    </>}
  </section>;
}
export function CommercialHandoffPreview({data}:{data:WorkbenchCommercialHandoffData}){
  return <>
    <h2>Commercial settlement projection</h2>
    <p>Development what-if only. No actual payment entry, accounting export, refund or credit is created.</p>
    {data.kind==="HELD"?<p role="status">Review required: {label(data.reason)}.</p>:<>
      <dl className="sandbox-workbench-metrics">
        <div><dt>Current commercial balance (unchanged)</dt><dd>{money(data.commercialBalanceCents,data.currency)}</dd></div>
        <div><dt>Hypothetical capture</dt><dd>{money(data.projectedPaymentCents,data.currency)}</dd></div>
        <div><dt>Hypothetical balance</dt><dd>{money(data.hypotheticalBalanceCents,data.currency)}</dd></div>
      </dl>
      <p role="status">Projection only; live payment execution is disabled.</p>
    </>}
  </>;
}
function CaseCommercialHandoff({detail,refresh}:{detail:WorkbenchDetailData;refresh:number}){
  const result=useWorkbenchData<WorkbenchCommercialHandoffData>(new URLSearchParams({view:"commercialHandoff",requestId:detail.requestId}).toString(),refresh);
  return <section>{result.error?<p role="alert">{result.error}</p>:!result.data?<p role="status">Loading commercial settlement projection…</p>:<CommercialHandoffPreview data={result.data}/>}</section>;
}
export function RecoveryReadiness({data,busy,onAction}:{data:WorkbenchRecoveryData;busy:boolean;onAction:(c:CommandDraft)=>void}){
  const [attested,setAttested]=useState(false);
  return <>
    <h2>Interrupted checkout recovery — {data.invoiceNumber}</h2>
    <p>Reserved amount: {money(data.amountCents,data.currency)}. The original invoice reservation remains held by this decision. A separate, independent retry authorization is required; readiness alone does not authorize a checkout or payment.</p>
    <p>Latest lookup: {label(data.status)}</p>
    {data.prior&&<p>Last readiness record: {utc(data.prior.createdAt)}. This does not release the reservation.</p>}
    {data.kind==="HELD"?<p role="status">Held: {label(data.reason)}. A fresh owner recovery lookup and independent review may be required.</p>:<p role="status">{data.kind==="RECORDED"?"Readiness recorded; reservation retained.":"Terminal unpaid evidence available for independent review."}</p>}
    {data.kind==="READY"&&data.canRecord&&<fieldset disabled={busy}>
      <label><input type="checkbox" checked={attested} onChange={e=>setAttested(e.target.checked)}/> I understand this records readiness only and retains the reservation.</label>
      <button type="button" disabled={!attested} onClick={()=>onAction({action:"recordRecoveryDisposition",requestId:data.requestId,revision:data.revision,lookupId:data.lookupId,attestation:"READINESS_ONLY_RESERVATION_RETAINED"})}>Record recovery readiness</button>
    </fieldset>}
  </>;
}
export function RetryAuthorization({data,busy,onAction}:{data:WorkbenchRetryData;busy:boolean;onAction:(c:CommandDraft)=>void}){
  const [attested,setAttested]=useState(false);
  return <section>
    <h3>One-time synthetic checkout replacement</h3>
    <p>The original record is permanently retained. This action authorizes one replacement only; it does not contact Stripe, collect funds, or enable live payments.</p>
    {data.authorization&&<p>Authorization recorded {utc(data.authorization.createdAt)} by {data.authorization.actorUserId}.</p>}
    {data.kind==="HELD"?<p role="status">Held: {label(data.reason)}.</p>:data.kind==="CONSUMED"?<p role="status">The one-time replacement has been reserved. Any contradictory original evidence holds the replacement.</p>:data.kind==="AUTHORIZED"?<p role="status">One replacement is authorized for the original owner through the detached sandbox flow. Fresh evidence is required when claimed.</p>:<>
      <p>Fresh terminal-unpaid evidence and independent readiness are available. A separate authorized reviewer must approve.</p>
      {data.canAuthorize&&<fieldset disabled={busy}>
        <label><input type="checkbox" checked={attested} onChange={e=>setAttested(e.target.checked)}/> I authorize one synthetic replacement while retaining all original evidence.</label>
        <button type="button" disabled={!attested} onClick={()=>onAction({action:"authorizeRetry",requestId:data.requestId,revision:data.revision,dispositionId:data.dispositionId,attestation:"ONE_SYNTHETIC_REPLACEMENT_ORIGINAL_RETAINED"})}>Authorize one sandbox replacement</button>
      </fieldset>}
    </>}
  </section>;
}
function RecoveryCase({requestId,busy,refresh,onAction}:{requestId:string;busy:boolean;refresh:number;onAction:(c:CommandDraft)=>void}){
  const [offset,setOffset]=useState(0),[retryOffset,setRetryOffset]=useState(0);
  const result=useWorkbenchData<WorkbenchRecoveryData>(new URLSearchParams({view:"recovery",requestId}).toString(),refresh);
  const history=useWorkbenchData<WorkbenchRecoveryHistoryData>(new URLSearchParams({view:"recoveryHistory",requestId,offset:String(offset)}).toString(),refresh);
  const retry=useWorkbenchData<WorkbenchRetryData>(new URLSearchParams({view:"retry",requestId}).toString(),refresh);
  const retryHistory=useWorkbenchData<WorkbenchRetryHistoryData>(new URLSearchParams({view:"retryHistory",requestId,offset:String(retryOffset)}).toString(),refresh);
  return <section>
    {result.error?<p role="alert">{result.error}</p>:!result.data?<p role="status">Loading recovery readiness…</p>:<RecoveryReadiness key={refresh} data={result.data} busy={busy} onAction={onAction}/>}
    {retry.error?<p role="alert">{retry.error}</p>:!retry.data?<p role="status">Loading replacement authorization…</p>:<RetryAuthorization key={refresh} data={retry.data} busy={busy} onAction={onAction}/>}
    <h3>Replacement authorization history</h3>
    {retryHistory.error?<p role="alert">{retryHistory.error}</p>:!retryHistory.data?<p role="status">Loading replacement history…</p>:<>
      {retryHistory.data.rows.length===0?<p>No replacement authorizations recorded.</p>:<div className="sandbox-workbench-table"><table><thead><tr><th scope="col">Recorded (UTC)</th><th scope="col">Authorizer</th><th scope="col">Replacement</th></tr></thead>
        <tbody>{retryHistory.data.rows.map(row=><tr key={row.id}><td>{utc(row.createdAt)}</td><td>{row.actorUserId}</td><td>{row.replacementRequestId?"Reserved — see payment queue":"Not consumed"}</td></tr>)}</tbody></table></div>}
      <Pager offset={retryOffset} hasMore={retryHistory.data.hasMore} disabled={busy} onChange={setRetryOffset}/>
    </>}
    <h3>Independent recovery history</h3>
    {history.error?<p role="alert">{history.error}</p>:!history.data?<p role="status">Loading recovery history…</p>:<>
      {history.data.rows.length===0?<p>No readiness decisions recorded.</p>:<div className="sandbox-workbench-table"><table><thead><tr><th scope="col">Recorded (UTC)</th><th scope="col">Reviewer</th><th scope="col">Decision</th></tr></thead>
        <tbody>{history.data.rows.map(row=><tr key={row.id}><td>{utc(row.createdAt)}</td><td>{row.reviewerUserId}</td><td>Readiness only — reservation retained</td></tr>)}</tbody></table></div>}
      <Pager offset={offset} hasMore={history.data.hasMore} disabled={busy} onChange={setOffset}/>
    </>}
  </section>;
}
export function SandboxPaymentWorkbench({initialInvoiceId,initialAutopay=false}:{initialInvoiceId?:string;initialAutopay?:boolean}={}){
  const [offset,setOffset]=useState(0),[selected,setSelected]=useState<string|null>(null),[refresh,setRefresh]=useState(0),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState("");
  const [recoverySelected,setRecoverySelected]=useState(false),[autopaySelected,setAutopaySelected]=useState(initialAutopay);
  const [caseSection,setCaseSection]=useState<CaseSection>("evidence"),[invoiceId,setInvoiceId]=useState(initialInvoiceId),[autopayBusy,setAutopayBusy]=useState(false);
  const locked=busy||autopayBusy;
  const inFlight=useRef(false);
  const issuance=useRef<{fingerprint:string;id:string}|null>(null);
  const listing=useWorkbenchData<WorkbenchPageData>(selected||autopaySelected?"":new URLSearchParams({view:"operations",offset:String(offset),...(invoiceId?{invoiceId}:{})}).toString(),refresh);
  const details=useWorkbenchData<WorkbenchDetailData>(selected&&!recoverySelected?new URLSearchParams({view:"detail",requestId:selected}).toString():"",refresh);
  function reload(){setRefresh(v=>v+1);}
  async function action(draft:CommandDraft){
    if(inFlight.current||draft.requestId!==selected)return;
    inFlight.current=true;setBusy(true);setNotice("");setError("");
    try{
      let command:WorkbenchCommand;
      if(draft.action==="issue"){
        const fingerprint=JSON.stringify(draft);
        if(issuance.current?.fingerprint!==fingerprint)issuance.current={fingerprint,id:crypto.randomUUID()};
        command={...draft,issuanceId:issuance.current.id};
      }else command=draft;
      const res=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(command),cache:"no-store"});
      const result=await res.json();
      if(!res.ok){
        setError(res.status===409?"The case changed or the action conflicts with existing evidence. Review refreshed history before retrying.":res.status===403?"Sandbox workbench access denied.":res.status===400?"The action was rejected. Check the details.":"Action outcome could not be confirmed. Review history before retrying.");
      }else{
        if(command.action==="issue")issuance.current=null;
        setNotice(label(result.data.outcome)+". No commercial payment or invoice change was made.");
      }
    }catch{setError("Action outcome could not be confirmed. Review refreshed history before retrying. An identical authorization retry uses its original request ID.");}
    finally{inFlight.current=false;setBusy(false);reload();}
  }
  function select(id:string|null,recovery=false,section:CaseSection="evidence"){
    if(inFlight.current)return;
    setSelected(id);setRecoverySelected(recovery);setCaseSection(section);setNotice("");setError("");reload();
  }
  const result=selected?details:listing;
  return <div className="client-billing-center sandbox-workbench">
    <div className="sandbox-workbench-heading"><div><h1>Sandbox payment workbench</h1><p className="sandbox-workbench-muted">Synthetic test-mode evidence only. Live payments and autopay are disabled.</p></div>
      {!autopaySelected&&<button type="button" onClick={reload} disabled={locked}>Refresh</button>}</div>
    {selected&&<button type="button" onClick={()=>select(null)} disabled={busy}>Back to payment queue</button>}
    {!selected&&<><nav aria-label="Sandbox billing workflows" className="sandbox-workbench-tabs">
      <button type="button" aria-pressed={!autopaySelected} disabled={locked} onClick={()=>setAutopaySelected(false)}>Payment operations</button>
      <button type="button" aria-pressed={autopaySelected} disabled={locked} onClick={()=>setAutopaySelected(true)}>Autopay rehearsal</button>
    </nav>{invoiceId&&<div className="sandbox-workbench-focus"><span>Showing selected invoice only</span><button type="button" disabled={locked} onClick={()=>{setInvoiceId(undefined);setOffset(0);}}>Show all invoices</button></div>}</>}
    {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
    {autopaySelected&&!selected?<SandboxAutopayWorkbench key={invoiceId??"all"} invoiceId={invoiceId} onBusyChange={setAutopayBusy}/>:selected&&recoverySelected?<RecoveryCase key={selected} requestId={selected} busy={busy} refresh={refresh} onAction={action}/>:result.error?<p role="alert">{result.error}</p>:!result.data?<p role="status">Loading sandbox workbench…</p>:selected&&details.data?
      <div key={selected}>
        {caseSection!=="evidence"&&<div className="sandbox-workbench-heading"><h2>Invoice <Link href={"/billing?invoice="+details.data.invoiceId}>{details.data.invoiceNumber}</Link></h2><Status value={details.data.status}/></div>}
        <nav aria-label="Case review sections" className="sandbox-workbench-tabs">{caseSections.map(section=><button key={section.id} type="button" disabled={busy} aria-pressed={caseSection===section.id} onClick={()=>setCaseSection(section.id)}>{section.label}</button>)}</nav>
        {caseSection==="evidence"&&<SandboxWorkbenchCase detail={details.data} busy={busy} onAction={action}/>}
        {caseSection==="settlement"&&<CaseSettlement detail={details.data} busy={busy} refresh={refresh} onAction={action}/>}
        {caseSection==="ledger"&&<CaseLedger detail={details.data} busy={busy} refresh={refresh} onAction={action}/>}
        {caseSection==="reconciliation"&&<CaseReconciliation detail={details.data} busy={busy} refresh={refresh} onAction={action}/>}
        {caseSection==="handoff"&&<CaseCommercialHandoff detail={details.data} refresh={refresh}/>}
        {caseSection==="history"&&<CaseHistory detail={details.data} busy={busy} refresh={refresh} onAction={action}/>}
      </div>
      :listing.data&&<><p><a href={endpoint+"?"+new URLSearchParams({view:"operationsExport",offset:String(offset),...(invoiceId?{invoiceId}:{})})}>Export current sandbox payment page CSV</a> (synthetic, recalculated at download)</p><SandboxWorkbenchList data={listing.data} busy={busy} onSelect={select} onPage={setOffset} operations/></>}
  </div>;
}
