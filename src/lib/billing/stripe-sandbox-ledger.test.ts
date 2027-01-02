import {describe,expect,it} from "vitest";
import {formatSandboxLedgerReceipt,planSandboxLedgerPosting} from "./stripe-sandbox-ledger";
import type {RehearsalEffect} from "./stripe-sandbox-settlement-rehearsal";
const capture:RehearsalEffect={key:"a".repeat(64),kind:"CAPTURE",amountCents:1200};
const refund:RehearsalEffect={key:"b".repeat(64),kind:"REFUND",amountCents:200};
const loss:RehearsalEffect={key:"c".repeat(64),kind:"DISPUTE_LOSS",amountCents:500};
const initial={capturedCents:1200,refundedCents:0,disputedLossCents:0,netCents:1200};
const adjusted={...initial,refundedCents:200,netCents:1000};
describe("isolated sandbox ledger",()=>{
  it("posts a capture and later only the incremental refund, then deduplicates exact replay",()=>{
    expect(planSandboxLedgerPosting(1200,[capture],initial)).toMatchObject({kind:"READY",balanceBeforeCents:1200,balanceAfterCents:0,delta:initial});
    expect(planSandboxLedgerPosting(1200,[refund,capture],adjusted,[capture],initial)).toMatchObject({kind:"READY",balanceBeforeCents:0,balanceAfterCents:200,delta:{capturedCents:0,refundedCents:200,netCents:-200}});
    expect(planSandboxLedgerPosting(1200,[capture,refund],adjusted,[refund,capture],adjusted)).toMatchObject({kind:"NO_CHANGE",balanceBeforeCents:200,balanceAfterCents:200,delta:{netCents:0}});
  });
  it("accounts for a terminal dispute loss without any real payment",()=>{
    expect(planSandboxLedgerPosting(1200,[capture,loss],{...initial,disputedLossCents:500,netCents:700})).toMatchObject({kind:"READY",balanceAfterCents:500});
  });
  it("rejects changed, removed, duplicate, excessive or overlapping effects",()=>{
    expect(planSandboxLedgerPosting(1200,[capture],initial,[capture,refund],adjusted)).toEqual({kind:"HELD",reason:"POSTED_EFFECT_CHANGED"});
    for(const [effects,totals] of [
      [[capture,capture],{...initial,capturedCents:2400,netCents:2400}],
      [[capture,refund],initial],
      [[capture,refund,loss],{...adjusted,disputedLossCents:500,netCents:500}],
      [[capture,{...refund,amountCents:1300}],{...initial,refundedCents:1300,netCents:-100}]
    ] as const)expect(planSandboxLedgerPosting(1200,effects,totals).kind).toBe("HELD");
  });
  it("creates a plainly marked synthetic receipt and sanitizes reference control characters",()=>{
    const receipt=formatSandboxLedgerReceipt({mode:"SANDBOX",currency:"USD",invoiceNumber:"TS\n100",receipt:{receiptNumber:"SBX-test",createdAt:"2026-12-22T12:00:00Z",originalCents:1200,deltaCapturedCents:0,deltaRefundedCents:200,deltaDisputedLossCents:0,balanceBeforeCents:0,balanceAfterCents:200,netCents:1000}});
    expect(receipt).toContain("NOT PROOF OF PAYMENT");expect(receipt).toContain("Invoice reference: TS 100");expect(receipt).toContain("Remaining shadow balance: $2.00");
  });
});
