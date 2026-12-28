import { describe, expect, it } from "vitest";
import { financialCsv } from "@/lib/billing/financial-download";
import { compareStatementRows, type LocalStatementRow, parseStatementCsv, statementMutation, statementReviewState, statementTemplate, statementTotals, validateStatementDecision } from "./quickbooks-statement-comparison";

const c="00000000-0000-4000-8000-000000000001", a="00000000-0000-4000-8000-000000000002";
const person="00000000-0000-4000-8000-000000000003", peer="00000000-0000-4000-8000-000000000004";
const asOf=new Date("2026-12-27T00:00:00Z");
const csv=(...rows:string[])=>[statementTemplate,...rows].join("\n");
const local=(overrides:Partial<LocalStatementRow>={}):LocalStatementRow=>({kind:"INVOICE",externalReference:"PRIVATE-I1",invoiceReference:null,recordId:person,invoiceId:person,invoiceNumber:"50",
  currency:"USD",amountCents:10000,status:"ISSUED",reversed:false,...overrides});

describe("manual accounting sandbox statement comparison",()=>{
  it("parses only the normalized template, accepts BOM, quotes and CRLF, and preserves separate payment allocations",()=>{
    const result=parseStatementCsv('\uFEFF"kind","external_reference","invoice_reference","currency","amount_cents"\r\n"INVOICE","PRIVATE-I1","","USD","10000"\r\nPAYMENT,P1,I1,USD,500\r\nPAYMENT,P1,I2,USD,300\r\n');
    expect(result).toMatchObject([{line:2,kind:"INVOICE",invoiceReference:null,amountCents:10000},{line:3,kind:"PAYMENT",invoiceReference:"I1",amountCents:500},{line:4,kind:"PAYMENT",invoiceReference:"I2",amountCents:300}]);
  });
  it("rejects duplicate invoice, credit or payment allocation keys and malformed amounts/references",()=>{
    for(const value of [
      csv("INVOICE,I1,,USD,5","INVOICE,I1,,USD,6"),csv("CREDIT,C1,I1,USD,5","CREDIT,C1,I2,USD,5"),
      csv("PAYMENT,P1,I1,USD,5","PAYMENT,P1,I1,USD,6"), csv("PAYMENT,P1,,USD,5"),csv("CREDIT,C1,I1,USD,0"),
      csv("INVOICE,I1,I2,USD,5"),csv("INVOICE,I1,,USD,1.5"),csv("INVOICE,I1,,USD,-1"),csv("INVOICE,I1,,USD,2147483648"),
      csv("INVOICE,=HYPERLINK,,USD,8"),csv("INVOICE,I1,,usd,8"),csv("INVOICE,I1,,USD,8,extra"),
      csv("INVOICE,I1,,USD,8","", "INVOICE,I2,,USD,9"), "arbitrary,provider,csv\n1,2,3"
    ])expect(()=>parseStatementCsv(value)).toThrow();
    expect(()=>parseStatementCsv(csv(...Array.from({length:2001},(_,n)=>"INVOICE,I"+n+",,USD,1")))).toThrow();
  });
  it("matches payment allocations precisely and identifies amount, currency, linkage and reversal exceptions",()=>{
    const source=parseStatementCsv(csv("INVOICE,PRIVATE-I1,,USD,10000","PAYMENT,PRIVATE-P1,PRIVATE-I1,USD,100","PAYMENT,PRIVATE-P1,UNMAPPED,USD,100","CREDIT,PRIVATE-C1,WRONG,EUR,200"));
    const mapped=[local(),local({kind:"PAYMENT",externalReference:"PRIVATE-P1",invoiceReference:"PRIVATE-I1",amountCents:100,reversed:true}),
      local({kind:"CREDIT",externalReference:"PRIVATE-C1",invoiceReference:"PRIVATE-I1",amountCents:250})];
    const comparison=compareStatementRows(source,mapped,"PROVIDED_ROWS",c,a);
    expect(comparison.map(r=>r.flags)).toEqual([[],["LOCAL_ENTRY_REVERSED"],["PAYMENT_ALLOCATION_NOT_MAPPED_IN_SCOPE"],["CURRENCY_MISMATCH","AMOUNT_MISMATCH","INVOICE_LINK_MISMATCH"]]);
    expect(comparison[2]).toMatchObject({localRecordId:null,invoiceId:null});
    expect(JSON.stringify(comparison)).not.toContain("PRIVATE-");
    expect(comparison[0].referenceDigest).not.toBe(compareStatementRows(source,mapped,"PROVIDED_ROWS",a,c)[0].referenceDigest);
    expect(financialCsv(comparison.map(r=>[r.sourceLine,r.flags.join(";"),r.referenceDigest]))).not.toContain("PRIVATE-");
  });
  it("allows an explicitly complete empty inventory and reports all absent active mappings",()=>{
    expect(()=>parseStatementCsv(statementTemplate)).toThrow();
    expect(parseStatementCsv(statementTemplate,true)).toEqual([]);
    const rows=compareStatementRows([], [local()], "COMPLETE_MAPPED_CUSTOMER",c,a);
    expect(rows).toMatchObject([{sourceLine:null,flags:["ACTIVE_MAPPED_RECORD_ABSENT_FROM_PROVIDED_SNAPSHOT"]}]);
    expect(compareStatementRows([],[],"COMPLETE_MAPPED_CUSTOMER",c,a)).toEqual([]);
  });
  it("flags missing active mapped records only on an explicitly complete comparison, never missing inactive records",()=>{
    const rows=parseStatementCsv(csv("INVOICE,PRIVATE-I1,,USD,10000"));
    const mapped=[local(),local({externalReference:"PRIVATE-I2"}),local({externalReference:"PRIVATE-I3",status:"VOIDED"}),
      local({kind:"PAYMENT",externalReference:"PRIVATE-P1",invoiceReference:"PRIVATE-I1",reversed:true})];
    expect(compareStatementRows(rows,mapped,"PROVIDED_ROWS",c,a)).toHaveLength(1);
    const complete=compareStatementRows(rows,mapped,"COMPLETE_MAPPED_CUSTOMER",c,a);
    expect(complete).toHaveLength(2);
    expect(complete[1]).toMatchObject({ordinal:2,sourceLine:null,sourceCents:null,flags:["ACTIVE_MAPPED_RECORD_ABSENT_FROM_PROVIDED_SNAPSHOT"]});
  });
  it("keeps totals by currency and kind and excludes reversed or non-issued local values",()=>{
    const source=parseStatementCsv(csv("INVOICE,PRIVATE-I1,,USD,10000","PAYMENT,PRIVATE-P1,PRIVATE-I1,EUR,500","CREDIT,PRIVATE-C1,PRIVATE-I1,USD,400"));
    const mapped=[local(),local({kind:"PAYMENT",externalReference:"PRIVATE-P1",invoiceReference:"PRIVATE-I1",amountCents:500,reversed:true}),
      local({kind:"CREDIT",externalReference:"PRIVATE-C1",invoiceReference:"PRIVATE-I1",amountCents:300})];
    expect(statementTotals(compareStatementRows(source,mapped,"PROVIDED_ROWS",c,a))).toEqual([
      {currency:"EUR",kind:"PAYMENT",sourceCents:"500",localMappedCents:"0",sourceCount:1,localCount:0},
      {currency:"USD",kind:"CREDIT",sourceCents:"400",localMappedCents:"300",sourceCount:1,localCount:1},
      {currency:"USD",kind:"INVOICE",sourceCents:"10000",localMappedCents:"10000",sourceCount:1,localCount:1},
    ]);
  });
  it("requires sandbox attestation and denies extra fields or invalid scopes",()=>{
    const input={action:"PREVIEW",connectionId:c,customerAccountId:a,coverage:"PROVIDED_ROWS",csv:csv("INVOICE,I1,,USD,5"),sandboxConfirmed:true};
    expect(statementMutation.safeParse(input).success).toBe(true);
    for(const extra of [{sandboxConfirmed:false},{provider:"PRODUCTION"},{connectionId:"not-id"},{coverage:"PERIOD_COMPLETE"}])
      expect(statementMutation.safeParse({...input,...extra}).success).toBe(false);
  });
  it("enforces exact review sequence, separate reviewer and future due date; plan approval does not resolve evidence",()=>{
    const due="2026-12-28T00:00:00Z";
    const proposed:Parameters<typeof validateStatementDecision>[0]={id:a,sequence:1,action:"PROPOSE_PLAN",dueAt:new Date(due),actorIdentityId:person,
      actorMembershipId:person,recordedAt:asOf,reason:"Synthetic plan"};
    expect(()=>validateStatementDecision(null,{decision:"APPROVE_PLAN",expectedSequence:0,dueAt:due},peer,asOf)).toThrow();
    expect(()=>validateStatementDecision(null,{decision:"PROPOSE_PLAN",expectedSequence:0,dueAt:due},person,asOf)).not.toThrow();
    expect(()=>validateStatementDecision(proposed,{decision:"APPROVE_PLAN",expectedSequence:1,dueAt:due},person,asOf)).toThrow();
    expect(()=>validateStatementDecision(proposed,{decision:"APPROVE_PLAN",expectedSequence:0,dueAt:due},peer,asOf)).toThrow();
    expect(()=>validateStatementDecision(proposed,{decision:"APPROVE_PLAN",expectedSequence:1,dueAt:due},peer,asOf)).not.toThrow();
    expect(()=>validateStatementDecision(proposed,{decision:"WITHDRAW_PLAN",expectedSequence:1,dueAt:null},peer,asOf)).toThrow();
    expect(()=>validateStatementDecision(proposed,{decision:"WITHDRAW_PLAN",expectedSequence:1,dueAt:null},person,asOf)).not.toThrow();
    expect(()=>validateStatementDecision(proposed,{decision:"OBSERVE",expectedSequence:1,dueAt:null},person,asOf)).toThrow();
    expect(()=>validateStatementDecision(null,{decision:"FOLLOW_UP",expectedSequence:0,dueAt:"2026-12-25T00:00:00Z"},peer,asOf)).toThrow();
    expect(statementReviewState(proposed,asOf)).toEqual({state:"PLAN_PROPOSED",overdue:false});
    expect(statementReviewState({...proposed,action:"APPROVE_PLAN"},new Date("2026-12-29"))).toEqual({state:"PLAN_APPROVED",overdue:true});
  });
});
