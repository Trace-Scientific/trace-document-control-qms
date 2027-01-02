import { describe,expect,it } from "vitest";
import { accountingOwnerWorkload,matchesFinancialCase,caseTriage,correctionRegisterState,financialControlCurrencies,financialControlsRead,mergeFinancialCases,type RecordedSimulation } from "./quickbooks-financial-controls";
import type { ReconciliationRow } from "./quickbooks-local-reconciliation";
import type { CaseRegister } from "./quickbooks-exception-cases";
const id="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222";
const row:ReconciliationRow={id,customerAccountId:id,customerCode:"SYN",invoiceNumber:"1",status:"ISSUED",currency:"USD",amountCents:10000,
  customerMapped:true,invoiceMapped:true,invoiceJobStatus:null,customerJobStatus:null,paymentCents:"2000",mappedPaymentCents:"1500",
  creditCents:"1000",mappedCreditCents:"800",unmappedPaymentCents:"500",unmappedCreditCents:"200",balanceCents:"7000",
  unmappedPayments:1,unmappedCredits:1,reversedMappedPayments:0,reversedMappedCredits:0,flags:["LOCAL_PAYMENT_UNMAPPED","LOCAL_CREDIT_UNMAPPED"],
  snapshotHash:"a".repeat(64),reviewState:"NOT_REVIEWED",latestReview:null};
describe("financial control overview",()=>{
  it("counts flagged invoice balance once even with multiple flags, separates currencies and excludes voids from financial totals",()=>{
    const rows=[row,{...row,id:other,flags:[]},{...row,currency:"EUR",amountCents:10000},{...row,status:"VOIDED",amountCents:50000}];
    expect(financialControlCurrencies(rows)).toEqual([
      expect.objectContaining({currency:"EUR",invoices:1,invoiceCents:"10000",balanceCents:"7000",flaggedInvoices:1,flaggedBalanceCents:"7000"}),
      expect.objectContaining({currency:"USD",invoices:2,invoiceCents:"20000",balanceCents:"14000",unmappedPaymentCents:"1000",unmappedCreditCents:"400",flaggedInvoices:1,flaggedBalanceCents:"7000"})
    ]);
  });
  it("merges case status only by exact source kind, ID and ordinal",()=>{
    const base:CaseRegister["rows"][number]={customerAccountId:id,customerCode:"SYN",sourceKind:"STATEMENT_EXCEPTION",sourceId:id,ordinal:2,eventId:id,
      sequence:1,state:"OPEN",ownerIdentityId:id,ownerMembershipId:id,ownerName:"Test",ownerEligible:true,priority:"NORMAL",dueAt:null,overdue:false,recordedAt:new Date()};
    const job={...base,sourceKind:"CUSTOMER_EXPORT" as const,ordinal:0};
    const r={id,customerAccountId:id,sourceKind:"STATEMENT_EXCEPTION" as const,sourceId:id,ordinal:2,sequence:1,method:"STATEMENT_RECHECK" as const,
      decision:"VERIFY_LOCAL_EVIDENCE",recordedAt:new Date(),decisionAt:new Date()};
    const mapped=mergeFinancialCases([base,{...base,ordinal:3},job],[r],[{sourceId:id,ordinal:2,pendingCount:1}]);
    expect(mapped.map(x=>[x.ordinal,x.remediation?.decision??null,x.pendingSimulations])).toEqual([[2,"VERIFY_LOCAL_EVIDENCE",1],[3,null,0],[0,null,0]]);
  });
  it("distinguishes recorded correction tracking from current case and packet revisions",()=>{
    const c:CaseRegister["rows"][number]={customerAccountId:id,customerCode:"SYN",sourceKind:"STATEMENT_EXCEPTION",sourceId:id,ordinal:2,eventId:id,
      sequence:1,state:"OPEN",ownerIdentityId:id,ownerMembershipId:id,ownerName:"Test",ownerEligible:true,priority:"NORMAL",dueAt:null,overdue:false,recordedAt:new Date()};
    const sim:RecordedSimulation={id:other,sourceId:id,ordinal:2,caseEventId:id,strategy:"REHEARSE_REPLACEMENT",decision:"ACKNOWLEDGE_SIMULATION",
      evidenceDigest:"a".repeat(64),currency:"USD",beforeCents:"800",afterCents:"950",deltaCents:"150",recordedAt:new Date(),decisionAt:new Date()};
    const packet={id,customerAccountId:id,sourceKind:"STATEMENT_EXCEPTION" as const,sourceId:id,ordinal:2,sequence:1,method:"CORRECTION_HANDOFF" as const,
      decision:"VERIFY_LOCAL_EVIDENCE",recordedAt:new Date(),decisionAt:new Date(),caseEventId:id,rehearsalId:other};
    expect(correctionRegisterState(c,null,null)).toBe("NO_SIMULATION");
    expect(correctionRegisterState(c,{...sim,decision:null},null)).toBe("SIMULATION_REVIEW_PENDING");
    expect(correctionRegisterState(c,{...sim,decision:"RETURN_FOR_FOLLOWUP"},null)).toBe("SIMULATION_RETURNED");
    expect(correctionRegisterState(c,sim,{...packet,rehearsalId:id})).toBe("HANDOFF_REVIEW_NEEDED");
    expect(correctionRegisterState(c,sim,{...packet,decision:null})).toBe("HANDOFF_REVIEW_PENDING");
    expect(correctionRegisterState(c,sim,packet)).toBe("HANDOFF_VERIFICATION_RECORDED");
    expect(correctionRegisterState({...c,eventId:other},sim,packet)).toBe("HISTORICAL_CASE_REVISION");
    expect(mergeFinancialCases([c,{...c,ordinal:3}],[],[],[sim]).map(x=>x.correctionState)).toEqual(["HANDOFF_REVIEW_NEEDED","NO_SIMULATION"]);
  });
  it("prioritizes inactive owners before overdue deadlines, separates recovery and escalations, and never reopens historical cases",()=>{
    const c:CaseRegister["rows"][number]={customerAccountId:id,customerCode:"SYN",sourceKind:"STATEMENT_EXCEPTION",sourceId:id,ordinal:2,eventId:id,
      sequence:1,state:"OPEN",ownerIdentityId:id,ownerMembershipId:id,ownerName:"Test",ownerEligible:true,priority:"NORMAL",dueAt:null,overdue:false,recordedAt:new Date()};
    const sim:RecordedSimulation={id:other,sourceId:id,ordinal:2,caseEventId:other,strategy:"REHEARSE_REPLACEMENT",decision:null,evidenceDigest:"a".repeat(64),
      currency:"USD",beforeCents:"800",afterCents:"950",deltaCents:"150",recordedAt:new Date(),decisionAt:null};
    expect(caseTriage({...c,ownerEligible:false,overdue:true},sim,null,1)).toMatchObject({rank:0,intent:"REASSIGN",escalation:true,recovery:true,
      flags:expect.arrayContaining(["OWNER_REASSIGNMENT_REQUIRED","CASE_OVERDUE","HISTORICAL_SIMULATION","SIMULATION_REVIEW_PENDING"])});
    expect(caseTriage({...c,overdue:true},null,null,0)).toMatchObject({rank:1,intent:"ESCALATE",escalation:true,recovery:false});
    expect(caseTriage(c,sim,null,1)).toMatchObject({escalation:false,recovery:true,intent:null});
    expect(caseTriage({...c,state:"ACKNOWLEDGED",overdue:true,ownerEligible:false},sim,null,1)).toMatchObject({flags:[],recovery:false,escalation:false});
    expect(caseTriage({...c,priority:"URGENT"},null,null,0)).toMatchObject({escalation:true,recovery:false,intent:null});
  });
  it("groups open workload by exact membership and prioritizes reassignment before deadlines",()=>{
    const c:CaseRegister["rows"][number]={customerAccountId:id,customerCode:"SYN",sourceKind:"STATEMENT_EXCEPTION",sourceId:id,ordinal:2,eventId:id,
      sequence:1,state:"OPEN",ownerIdentityId:id,ownerMembershipId:id,ownerName:"Same Name",ownerEligible:true,priority:"NORMAL",dueAt:null,overdue:false,recordedAt:new Date()};
    const earliest=new Date("2026-11-01"),later=new Date("2026-11-02");
    const rows=mergeFinancialCases([c,{...c,ordinal:3,priority:"URGENT",overdue:true,dueAt:earliest},
      {...c,ordinal:4,dueAt:later},{...c,ordinal:5,ownerIdentityId:other,ownerMembershipId:other,ownerEligible:false},
      {...c,ordinal:6,state:"ACKNOWLEDGED",ownerEligible:false}],[],[{sourceId:id,ordinal:3,pendingCount:5}]);
    expect(accountingOwnerWorkload(rows)).toEqual([
      expect.objectContaining({ownerMembershipId:other,open:1,reassignmentRequired:1}),
      expect.objectContaining({ownerMembershipId:id,open:3,overdue:1,urgent:1,pendingReviewCases:1,recovery:1,reassignmentRequired:0,nextDueAt:earliest})
    ]);
  });
  it("retains personal, acknowledged and high-priority queues without confusing membership or tracking with source resolution",()=>{
    const base:CaseRegister["rows"][number]={customerAccountId:id,customerCode:"SYN",sourceKind:"STATEMENT_EXCEPTION",sourceId:id,ordinal:2,eventId:id,
      sequence:1,state:"OPEN",ownerIdentityId:id,ownerMembershipId:id,ownerName:"Test",ownerEligible:true,priority:"HIGH",dueAt:null,overdue:false,recordedAt:new Date()};
    const [mine,otherMembership,acknowledged]=mergeFinancialCases([base,{...base,ownerMembershipId:other},{...base,state:"ACKNOWLEDGED"}],[],[]);
    expect(matchesFinancialCase(mine,"mine",{identityId:id,membershipId:id})).toBe(true);
    expect(matchesFinancialCase(otherMembership,"mine",{identityId:id,membershipId:id})).toBe(false);
    expect(matchesFinancialCase(acknowledged,"mine",{identityId:id,membershipId:id})).toBe(false);
    expect(matchesFinancialCase(acknowledged,"acknowledged")).toBe(true);
    expect(matchesFinancialCase(mine,"escalated")).toBe(true);
    expect(matchesFinancialCase(acknowledged,"escalated")).toBe(false);
  });
  it("rejects out-of-bounds report queries",()=>{
    expect(financialControlsRead.safeParse({connectionId:id,view:"verified",page:"2"}).success).toBe(true);
    for(const view of ["handoff","recovery","escalation"])expect(financialControlsRead.safeParse({connectionId:id,view}).success).toBe(true);
    expect(financialControlsRead.safeParse({connectionId:id,ownerMembershipId:other}).success).toBe(true);
    expect(financialControlsRead.safeParse({connectionId:id,ownerMembershipId:"name"}).success).toBe(false);
    expect(financialControlsRead.safeParse({connectionId:id,page:201}).success).toBe(false);
    expect(financialControlsRead.safeParse({connectionId:id,providerVerified:true}).success).toBe(false);
  });
});
