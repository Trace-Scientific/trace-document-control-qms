import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach,afterEach,expect,it,vi } from "vitest";
import { SandboxWorkbenchList,SandboxWorkbenchCase,SettlementRehearsal,ShadowLedger,RecoveryReadiness,RetryAuthorization,ReconciliationCloseout } from "./sandbox-payment-workbench";
import type { WorkbenchDetailData,WorkbenchPageData } from "@/lib/billing/stripe-sandbox-workbench";
const id="b11d8713-5f75-4d98-a510-01b0d0547974",actor="b11d8713-5f75-4d98-a510-01b0d0547975";
const detail:WorkbenchDetailData={requestId:id,invoiceId:id,invoiceNumber:"TS-100",amountCents:1200,currency:"USD",ownerUserId:id,actorUserId:actor,
  canAuthorize:false,canReadAuthorizations:false,canApprove:false,canAssign:false,people:[],peopleTruncated:false,status:"NO_ATTEMPT",current:null};
beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
it("displays reserved amounts and clearly distinguishes interrupted checkout from an inspectable case",()=>{
  const data:WorkbenchPageData={offset:0,hasMore:false,counts:{awaiting:2,matched:0,held:0,unassigned:0,overdue:0},rows:[
    {requestId:id,invoiceId:id,invoiceNumber:"TS-100",amountCents:1200,currency:"USD",ownerUserId:id,startedAt:"2026-12-22T21:00:00.000Z",hasSession:true,status:"NO_ATTEMPT",exception:null,reviewDecision:null,observedAt:null},
    {requestId:actor,invoiceId:actor,invoiceNumber:"TS-101",amountCents:1500,currency:"USD",ownerUserId:id,startedAt:"2026-12-22T21:00:00.000Z",hasSession:false,status:"RECOVERY_REQUIRED",exception:null,reviewDecision:null,observedAt:null},
  ]};
  const markup=renderToStaticMarkup(<SandboxWorkbenchList data={data} busy={false} onSelect={()=>{}} onPage={()=>{}}/>);
  expect(markup).toContain("TS-100");expect(markup).toContain("$12.00");expect(markup).toContain("Open recovery");
  expect(markup.match(/Open case/g)).toHaveLength(1);expect(markup).toContain("current page");
});
it("shows no ungranted review or authorization controls and never offers payment activation",()=>{
  const markup=renderToStaticMarkup(<SandboxWorkbenchCase detail={detail} busy={false} onAction={()=>{}}/>);
  expect(markup).toContain("No financial observation has been recorded");
  expect(markup).not.toContain("Record read-only authorization");expect(markup).not.toContain("Record independent review");
  expect(markup).not.toContain("Record assignment");expect(markup).not.toContain("Pay now");expect(markup).not.toContain("Search all eligible reviewers");
});
it("requires an affirmative synthetic-data attestation before enabling read-only issuance",()=>{
  const markup=renderToStaticMarkup(<SandboxWorkbenchCase detail={{...detail,canAuthorize:true,canReadAuthorizations:true,peopleTruncated:true,people:[{id,name:"Synthetic reviewer"},{id:actor,name:"Current issuer"}]}} busy={false} onAction={()=>{}}/>);
  expect(markup).toContain("independently verified");expect(markup).toContain("Synthetic reviewer");expect(markup).not.toContain("Current issuer");expect(markup).toContain("Search all eligible reviewers");expect(markup).not.toContain("Contact the sandbox administrator");
  expect(markup).toMatch(/<button[^>]*disabled[^>]*>Record read-only authorization/);
});

it("shows synthetic settlement totals and requires attestation before confirmation",()=>{
  const markup=renderToStaticMarkup(<SettlementRehearsal detail={detail} busy={false} onAction={()=>{}} data={{
    kind:"READY",prior:null,revision:"a".repeat(64),totals:{capturedCents:1200,refundedCents:200,disputedLossCents:0,netCents:1000},
    delta:{capturedCents:1200,refundedCents:200,disputedLossCents:0,netCents:1000},proposal:{id,proposerUserId:id,createdAt:"2026-12-22T12:00:00Z"},canPropose:false,canConfirm:true
  }}/>);
  expect(markup).toContain("$10.00");expect(markup).toContain("Simulated totals only");
  expect(markup).toMatch(/<button[^>]*disabled[^>]*>Confirm sandbox rehearsal/);
  expect(markup).not.toContain("Pay now");
});
it("does not render controls for a held rehearsal",()=>{
  const markup=renderToStaticMarkup(<SettlementRehearsal detail={detail} busy={false} onAction={()=>{}} data={{kind:"HELD",flags:["CHECKOUT_PROOF_MISSING"],prior:null}}/>);
  expect(markup).toContain("Checkout proof missing");expect(markup).not.toContain("Confirm sandbox rehearsal");expect(markup).not.toContain("Propose sandbox settlement");
});

it("requires synthetic posting and recovery attestations and retains the reservation",()=>{
  const totals={capturedCents:1200,refundedCents:0,disputedLossCents:0,netCents:1200};
  const shadow=renderToStaticMarkup(<ShadowLedger data={{kind:"READY",prior:null,revision:"a".repeat(64),confirmationId:id,totals,delta:totals,balanceBeforeCents:1200,balanceAfterCents:0,canPost:true}} detail={detail} busy={false} onAction={()=>{}}/>);
  expect(shadow).toMatch(/<button[^>]*disabled[^>]*>Record synthetic posting/);expect(shadow).toContain("Simulation only");
  const recovery=renderToStaticMarkup(<RecoveryReadiness data={{kind:"READY",prior:null,requestId:id,invoiceNumber:"TS-100",currency:"USD",amountCents:1200,reservationRetained:true,status:"EXPIRED",revision:"a".repeat(64),lookupId:id,evidenceSha256:"b".repeat(64),canRecord:true}} busy={false} onAction={()=>{}}/>);
  expect(recovery).toMatch(/<button[^>]*disabled[^>]*>Record recovery readiness/);expect(recovery).toContain("reservation remains held");expect(recovery).not.toContain("Pay now");
});

it("renders one-time sandbox approval only for a separately authorized reviewer",()=>{
  const data={kind:"READY" as const,requestId:id,originalRetained:true as const,authorization:null,revision:"a".repeat(64),dispositionId:id,canAuthorize:true};
  const ready=renderToStaticMarkup(<RetryAuthorization data={data} busy={false} onAction={()=>{}}/>);
  expect(ready).toMatch(/<button[^>]*disabled[^>]*>Authorize one sandbox replacement/);
  expect(ready).toContain("permanently retained");expect(ready).not.toContain("Pay now");
  const held=renderToStaticMarkup(<RetryAuthorization data={{kind:"HELD",requestId:id,originalRetained:true,authorization:null,reason:"RETRY_CONTRADICTORY_EVIDENCE"}} busy={false} onAction={()=>{}}/>);
  expect(held).not.toContain("Authorize one sandbox replacement");
});

it("distinguishes a current closeout from its held historical record and requires attestation",()=>{
  const common={mode:"SANDBOX" as const,requestId:id,rootRequestId:id,currency:"USD",ledger:null,historical:null};
  const data={...common,kind:"READY" as const,revision:"a".repeat(64),postingId:id,attemptId:id,commercialBalanceCents:1200,shadowBalanceCents:0,canClose:true};
  const ready=renderToStaticMarkup(<ReconciliationCloseout data={data} detail={detail} busy={false} onAction={()=>{}}/>);
  expect(ready).toContain("$12.00");expect(ready).toContain("$0.00");
  expect(ready).toMatch(/<button[^>]*disabled[^>]*>Record independent closeout/);
  const historical={id,postingId:id,attemptId:id,revisionSha256:"a".repeat(64),actorUserId:actor,createdAt:"2026-12-26T12:00:00Z"};
  const held=renderToStaticMarkup(<ReconciliationCloseout data={{...common,kind:"HELD",historical,reason:"EVIDENCE_HELD"}} detail={detail} busy={false} onAction={()=>{}}/>);
  expect(held).toContain("Historical only");expect(held).not.toContain("Record independent closeout");
});

it("shows actionable current and reopened reconciliation stages without implying settlement",()=>{
  const base={requestId:id,invoiceId:id,invoiceNumber:"TS-100",amountCents:1200,currency:"USD",ownerUserId:id,startedAt:"2026-12-22T21:00:00.000Z",hasSession:true,status:"MATCHED" as const,exception:{status:"NOT_REQUIRED" as const,assignment:null},reviewDecision:null,observedAt:null};
  const data:WorkbenchPageData={offset:0,hasMore:false,counts:{awaiting:0,matched:2,held:0,unassigned:0,overdue:0},rows:[
    {...base,reconciliation:{kind:"READY",reason:null,reopened:false,canClose:true}},
    {...base,requestId:actor,reconciliation:{kind:"HELD",reason:"INVOICE_CHANGED",reopened:true,canClose:false}}
  ]};
  const markup=renderToStaticMarkup(<SandboxWorkbenchList data={data} busy={false} onSelect={()=>{}} onPage={()=>{}} operations/>);
  expect(markup).toContain("Review &amp; close reconciliation");
  expect(markup).toContain("Prior closeout reopened");expect(markup).toContain("Review changed invoice");
  expect(markup).not.toContain("Pay now");
});
