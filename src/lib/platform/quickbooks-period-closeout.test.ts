import { describe,expect,it } from "vitest";
import { closeoutMutation,closeoutPeriod,closeoutRead,closeoutState,closeoutOversightState,oversightCurrencyTotals,evaluateCloseoutControls,validateCloseoutDecision,validateCloseoutPreparation,type CloseoutSnapshot } from "./quickbooks-period-closeout";
const c="00000000-0000-4000-8000-000000000001",a="00000000-0000-4000-8000-000000000002";
const person="00000000-0000-4000-8000-000000000003",peer="00000000-0000-4000-8000-000000000004",id="00000000-0000-4000-8000-000000000005";
const now=new Date("2026-12-27T00:00:00Z"), digest="a".repeat(64),changed="b".repeat(64);
const clean=():Parameters<typeof evaluateCloseoutControls>[0]=>({
  customerMapped:true,ledgerExceptionCount:0,mappingExceptionCount:0,localFollowUpCount:0,unsettledJobs:0,historicalOutstanding:0,openAccountingCases:0,
  statement:{id,coverage:"COMPLETE_MAPPED_CUSTOMER",recordedAt:new Date("2026-12-02"),comparisonDigest:changed,mappingDigest:digest,exceptionCount:0,sourceCount:1},
  mappingDigest:digest,periodEndExclusive:new Date("2026-12-01"),lateRecordedCount:0,periodEventCount:1,
});
const snapshot=(readiness:"READY"|"HELD"="READY",evidenceDigest=digest):CloseoutSnapshot=>({
  connectionId:c,customerAccountId:a,customerCode:"SYNTHETIC",month:"2026-11",start:"2026-11-01",end:"2026-11-30",asOf:now.toISOString(),
  currencies:[],ledgerExceptions:[],evidenceDigest,ledgerDigest:digest,mappingDigest:digest,reviewDigest:digest,jobDigest:digest,ledgerEventCount:1,
  mappingExceptionCount:0,localFollowUpCount:0,unsettledJobs:0,historicalOutstanding:0,openAccountingCases:0,statement:clean().statement,customerMapped:true,
  blockers:readiness==="HELD"?[{code:"TEST",count:1}]:[],warnings:[],readiness,providerVerified:false,periodLocked:false,
});
const proposal=(readiness:"READY"|"HELD"="READY"):Parameters<typeof validateCloseoutDecision>[0]=>({
  id,connectionId:c,customerAccountId:a,periodStart:"2026-11-01",sequence:1,evidenceDigest:digest,readiness,
  blockerCount:readiness==="HELD"?1:0,reason:"Synthetic preparation",actorIdentityId:person,actorMembershipId:person,recordedAt:now,decision:null,
});

describe("monthly internal sandbox closeout",()=>{
  it("does not count historical decisions as current after evidence or readiness changes",()=>{
    const accepted={...proposal(),decision:{id,decision:"ACCEPT_LOCAL_READY" as const,evidenceDigest:digest,reason:"Independent review",actorIdentityId:peer,actorMembershipId:peer,recordedAt:now}};
    expect(closeoutOversightState(accepted,snapshot())).toBe("CURRENT_ACCEPTED_LOCAL");
    expect(closeoutOversightState(accepted,snapshot("HELD",changed))).toBe("EVIDENCE_CHANGED_REPREPARE");
    expect(closeoutOversightState(accepted,snapshot("READY",changed))).toBe("EVIDENCE_CHANGED_REPREPARE");
    expect(closeoutOversightState({...accepted,decision:{...accepted.decision,evidenceDigest:changed}},snapshot())).toBe("EVIDENCE_CHANGED_REPREPARE");
    expect(closeoutOversightState(proposal(),snapshot("READY",changed))).toBe("EVIDENCE_CHANGED_AWAITING_DECISION");
    expect(closeoutOversightState(proposal(),snapshot())).toBe("READY_AWAITING_REVIEW");
    expect(closeoutOversightState(proposal("HELD"),snapshot("HELD"))).toBe("HELD_AWAITING_REVIEW");
    expect(closeoutOversightState(null,snapshot())).toBe("READY_NOT_PREPARED");
    expect(closeoutOversightState(null,snapshot("HELD"))).toBe("HELD_NOT_PREPARED");
    expect(closeoutOversightState({...proposal("HELD"),decision:{...accepted.decision,decision:"ACKNOWLEDGE_HELD"}},snapshot("HELD"))).toBe("HELD_ACKNOWLEDGED");
    expect(closeoutOversightState({...accepted,decision:{...accepted.decision,decision:"RETURN_FOR_FOLLOWUP"}},snapshot())).toBe("REPREPARE_REQUIRED");
  });
  it("sums only checked current packets by currency using exact integer arithmetic and uncancelled variance counts",()=>{
    const row:CloseoutSnapshot["currencies"][number]={currency:"USD",invoiceCount:"1",openingCents:"9007199254740993",issuedCents:"0",voidedCents:"0",
      paymentCents:"-10",paymentReversalCents:"0",creditCents:"0",creditReversalCents:"0",periodChangeCents:"-10",closingCents:"9007199254740983",
      laterChangeCents:"0",eventBalanceCents:"9007199254740983",currentBalanceCents:"9007199254740982",differenceCents:"1",exceptionCount:"1",
      absoluteDifferenceCents:"1",periodEventCount:"1",lateRecordedCount:"0"};
    const totals=oversightCurrencyTotals([{currencies:[row,{...row,currency:"EUR"}]},{currencies:[{...row,differenceCents:"-1"}]},{currencies:[]}]);
    expect(totals).toEqual([expect.objectContaining({currency:"EUR",accounts:1,openingCents:row.openingCents}),
      expect.objectContaining({currency:"USD",accounts:2,openingCents:"18014398509481986",paymentCents:"-20",differenceCents:"0",exceptionCount:"2",absoluteDifferenceCents:"2"})]);
  });
  it("bounds current oversight pages separately from recorded history",()=>{
    const scope={connectionId:c,month:"2026-11"};
    expect(closeoutRead.safeParse({...scope,mode:"oversight",page:2000,format:"csv"}).success).toBe(true);
    expect(closeoutRead.safeParse({...scope,mode:"oversight",page:2001}).success).toBe(false);
    expect(closeoutRead.safeParse({...scope,mode:"portfolio",page:201}).success).toBe(false);
  });
  it("uses complete UTC calendar months, including leap February, and rejects current/future or invalid months",()=>{
    expect(closeoutPeriod("2024-02",new Date("2024-03-01T00:00:00Z"))).toMatchObject({start:"2024-02-01",end:"2024-02-29",endExclusive:new Date("2024-03-01")});
    expect(closeoutPeriod("2026-11",now).end).toBe("2026-11-30");
    for(const value of ["2026-12","2027-01","26-11","2026-13","2026-1"])expect(()=>closeoutPeriod(value,now)).toThrow();
  });
  it("holds any ledger, mapping, outstanding review or unsettled job issues and does not treat late events as missing",()=>{
    expect(evaluateCloseoutControls(clean())).toEqual({readiness:"READY",blockers:[],warnings:[]});
    const result=evaluateCloseoutControls({...clean(),customerMapped:false,ledgerExceptionCount:1,mappingExceptionCount:2,localFollowUpCount:3,unsettledJobs:4,
      historicalOutstanding:5,openAccountingCases:2,statement:null,lateRecordedCount:6,periodEventCount:0});
    expect(result.readiness).toBe("HELD");
    expect(result.blockers.map(r=>r.code)).toEqual(["CUSTOMER_MAPPING_MISSING","LOCAL_LEDGER_VARIANCE","LOCAL_ACCOUNTING_MAPPING_FLAGS",
      "LOCAL_RECONCILIATION_FOLLOWUP_OUTSTANDING","CUSTOMER_OR_INVOICE_EXPORT_UNSETTLED","STATEMENT_REVIEW_FOLLOWUP_OUTSTANDING","ACCOUNTING_CASE_FOLLOWUP_OUTSTANDING","COMPLETE_STATEMENT_REQUIRED"]);
    expect(result.warnings).toEqual([{code:"LATE_RECORDED_PERIOD_EVENTS_INCLUDED",count:6},{code:"NO_PERIOD_MOVEMENT",count:1}]);
  });
  it("holds partial, stale, pre-month-end, legacy and discrepant statement evidence",()=>{
    const x=clean();
    expect(evaluateCloseoutControls({...x,statement:{...x.statement!,coverage:"PROVIDED_ROWS",recordedAt:new Date("2026-11-30"),mappingDigest:null,exceptionCount:2}}).blockers.map(r=>r.code))
      .toEqual(["LATEST_STATEMENT_NOT_COMPLETE","STATEMENT_PREDATES_PERIOD_END","STATEMENT_FRESHNESS_UNAVAILABLE","LATEST_STATEMENT_EXCEPTIONS"]);
    expect(evaluateCloseoutControls({...x,statement:{...x.statement!,mappingDigest:changed}}).blockers).toEqual([{code:"STATEMENT_MAPPING_EVIDENCE_STALE",count:1}]);
    expect(evaluateCloseoutControls({...x,statement:{...x.statement!,sourceCount:0},periodEventCount:0})).toMatchObject({readiness:"READY",warnings:[{code:"NO_PERIOD_MOVEMENT",count:1}]});
  });
  it("requires current evidence and sequence, and prevents superseding an undecided proposal",()=>{
    expect(()=>validateCloseoutPreparation(null,{expectedSequence:0,evidenceDigest:digest},snapshot())).not.toThrow();
    expect(()=>validateCloseoutPreparation(null,{expectedSequence:1,evidenceDigest:digest},snapshot())).toThrow();
    expect(()=>validateCloseoutPreparation(null,{expectedSequence:0,evidenceDigest:changed},snapshot())).toThrow();
    expect(()=>validateCloseoutPreparation(proposal(),{expectedSequence:1,evidenceDigest:digest},snapshot())).toThrow();
    const approved={...proposal(),decision:{id,decision:"ACCEPT_LOCAL_READY" as const,evidenceDigest:digest,reason:"Independent review",actorIdentityId:peer,actorMembershipId:peer,recordedAt:now}};
    expect(()=>validateCloseoutPreparation(approved,{expectedSequence:1,evidenceDigest:digest},snapshot())).toThrow();
    expect(()=>validateCloseoutPreparation(approved,{expectedSequence:1,evidenceDigest:changed},snapshot("HELD",changed))).not.toThrow();
    expect(closeoutState(approved,snapshot("HELD",changed))).toBe("EVIDENCE_CHANGED");
  });
  it("requires an independent reviewer for acceptance and acknowledgment; only preparer can withdraw",()=>{
    const ready=proposal(),held=proposal("HELD");
    expect(()=>validateCloseoutDecision(ready,{decision:"ACCEPT_LOCAL_READY",evidenceDigest:digest},peer,snapshot())).not.toThrow();
    expect(()=>validateCloseoutDecision(ready,{decision:"ACCEPT_LOCAL_READY",evidenceDigest:digest},person,snapshot())).toThrow();
    expect(()=>validateCloseoutDecision(ready,{decision:"ACCEPT_LOCAL_READY",evidenceDigest:digest},peer,snapshot("READY",changed))).toThrow();
    expect(()=>validateCloseoutDecision(held,{decision:"ACCEPT_LOCAL_READY",evidenceDigest:digest},peer,snapshot("HELD"))).toThrow();
    expect(()=>validateCloseoutDecision(held,{decision:"ACKNOWLEDGE_HELD",evidenceDigest:digest},peer,snapshot("HELD"))).not.toThrow();
    expect(()=>validateCloseoutDecision(held,{decision:"ACKNOWLEDGE_HELD",evidenceDigest:digest},peer,snapshot("READY"))).toThrow();
    expect(()=>validateCloseoutDecision(ready,{decision:"WITHDRAW",evidenceDigest:digest},person)).not.toThrow();
    expect(()=>validateCloseoutDecision(ready,{decision:"WITHDRAW",evidenceDigest:digest},peer)).toThrow();
    expect(()=>validateCloseoutDecision(ready,{decision:"RETURN_FOR_FOLLOWUP",evidenceDigest:digest},peer)).not.toThrow();
  });
  it("requires explicit sandbox evidence confirmation and strict inputs, not period-lock commands",()=>{
    const input={action:"PREPARE",connectionId:c,customerAccountId:a,month:"2026-11",expectedSequence:0,evidenceDigest:digest,submissionKey:id,reason:"Synthetic",confirmed:true};
    expect(closeoutMutation.safeParse(input).success).toBe(true);
    for(const extra of [{confirmed:false},{action:"LOCK_PERIOD"},{production:true},{month:"2026-00"},{evidenceDigest:"invalid"},{expectedSequence:-1}])
      expect(closeoutMutation.safeParse({...input,...extra}).success).toBe(false);
  });
});
