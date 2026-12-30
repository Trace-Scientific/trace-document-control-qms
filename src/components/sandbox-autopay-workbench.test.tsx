import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {beforeEach,afterEach,expect,it,vi} from "vitest";
import {SandboxAutopayPanel} from "./sandbox-autopay-workbench";
import type {SandboxAutopayPage} from "@/lib/billing/stripe-sandbox-autopay-postgres";
const id="b11d8713-5f75-4d98-a510-01b0d0547974",actor="b11d8713-5f75-4d98-a510-01b0d0547975",at="2026-12-26T12:00:00.000Z";
const consent={id,previousId:null,actorUserId:actor,action:"ACCEPTED" as const,createdAt:at,mandateActorId:actor,mandateAt:at};
const row={notice:null,failure:null,invoiceId:id,invoiceNumber:"TS-100",dueAt:at,amountCents:1200,revision:"a".repeat(64),schedule:null,status:"AVAILABLE",canSchedule:true,canCancel:false,canRehearse:false};
const data:SandboxAutopayPage={mode:"SANDBOX",consent,mandateActive:true,permissions:{consent:true,mandate:false,schedule:true,rehearse:false,notice:false,followup:false},canApproveMandate:false,rows:[row],offset:0,hasMore:false,consentHistory:[consent],historyOffset:0,historyHasMore:false};
beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
function render(value:SandboxAutopayPage){return renderToStaticMarkup(<SandboxAutopayPanel data={value} busy={false} onAction={()=>{}} onConsent={()=>{}} onPage={()=>{}} onHistory={()=>{}}/>);}
it("displays server-derived amounts and requires attestation before scheduling or revoking",()=>{
  const html=render(data);
  expect(html).toContain("$12.00");expect(html).toContain("no scheduled charge is sent to Stripe");
  expect(html).toMatch(/<button[^>]*disabled[^>]*>Schedule rehearsal/);
  expect(html).toMatch(/<button[^>]*disabled[^>]*>Revoke synthetic consent/);
  expect(html).not.toContain("Pay now");
});
it("only exposes manual instructions for a failed historical outcome",()=>{
  const html=render({...data,rows:[{...row,status:"FAILED_MANUAL_FALLBACK",canSchedule:false}]});
  expect(html).toContain("Simulated failure — manual fallback");expect(html).toContain("Review invoice and manual payment instructions");
  expect(html).not.toContain("Schedule rehearsal");expect(html).not.toContain("Record simulated success");
});

it("distinguishes earlier acknowledgements from current failed-rehearsal evidence",()=>{
  const schedule={id,consentId:id,actorUserId:actor,invoiceId:id,invoiceRevision:"a".repeat(64),amountCents:1200,currency:"USD",dueAt:at,createdAt:at,outcome:"FAILED_MANUAL_FALLBACK" as const,outcomeActorId:actor,outcomeAt:at};
  const html=render({...data,rows:[{...row,schedule,status:"FAILED_MANUAL_FALLBACK",canSchedule:false,failure:{
    invoiceState:"INVOICE_CHANGED_OR_HELD",revision:"b".repeat(64),prior:null,independent:true,canReview:true,
    history:[{actorUserId:actor,invoiceState:"UNCHANGED_BALANCE",revisionSha256:"a".repeat(64),createdAt:at,version:"v1"}],historyTruncated:true,nextBefore:"v1:"+"a".repeat(64)
  }}]});
  expect(html).toContain("A new independent acknowledgement is required");
  expect(html).toContain("Historical (legacy)");
  expect(html).toContain("Older reviews");
  expect(html).not.toContain("Showing the latest ten records");
  expect(html).toMatch(/<button[^>]*disabled[^>]*>Acknowledge manual follow-up review/);
  expect(html).not.toContain("Pay now");
});
