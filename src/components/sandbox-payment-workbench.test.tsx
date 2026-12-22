import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach,afterEach,expect,it,vi } from "vitest";
import { SandboxWorkbenchList,SandboxWorkbenchCase } from "./sandbox-payment-workbench";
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
  expect(markup).toContain("TS-100");expect(markup).toContain("$12.00");expect(markup).toContain("Requires checkout recovery");
  expect(markup.match(/Open case/g)).toHaveLength(1);expect(markup).toContain("current page");
});
it("shows no ungranted review or authorization controls and never offers payment activation",()=>{
  const markup=renderToStaticMarkup(<SandboxWorkbenchCase detail={detail} busy={false} onAction={()=>{}}/>);
  expect(markup).toContain("No financial observation has been recorded");
  expect(markup).not.toContain("Record read-only authorization");expect(markup).not.toContain("Record independent review");
  expect(markup).not.toContain("Record assignment");expect(markup).not.toContain("Pay now");
});
it("requires an affirmative synthetic-data attestation before enabling read-only issuance",()=>{
  const markup=renderToStaticMarkup(<SandboxWorkbenchCase detail={{...detail,canAuthorize:true,canReadAuthorizations:true,people:[{id,name:"Synthetic reviewer"},{id:actor,name:"Current issuer"}]}} busy={false} onAction={()=>{}}/>);
  expect(markup).toContain("independently verified");expect(markup).toContain("Synthetic reviewer");expect(markup).not.toContain("Current issuer");
  expect(markup).toMatch(/<button[^>]*disabled[^>]*>Record read-only authorization/);
});
