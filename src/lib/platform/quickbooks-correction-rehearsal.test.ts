import { describe,expect,it } from "vitest";
import { projectCorrection,requireIndependentSimulation,rehearsalMutation } from "./quickbooks-correction-rehearsal";
import type { StatementRow } from "./quickbooks-statement-comparison";
const id="11111111-1111-4111-8111-111111111111";
const row:StatementRow={ordinal:2,sourceLine:3,kind:"PAYMENT",referenceDigest:"a".repeat(64),sourceCurrency:"USD",sourceCents:1200,
  localCurrency:"USD",localCents:1500,localRecordId:id,invoiceId:id,invoiceNumber:"SYNTHETIC",localStatus:"ISSUED",flags:["AMOUNT_MISMATCH"]};
const mapped={recordId:id,invoiceId:id,kind:"PAYMENT" as const,currency:"USD",amountCents:1500,status:"ISSUED",reversed:false};
const invoice={id,status:"ISSUED",currency:"USD",baseAmountCents:50000,balanceCents:"48500",ledgerDigest:"b".repeat(64)};
describe("sandbox correction simulations",()=>{
  it("projects a reversal and replacement without treating them as executable",()=>{
    expect(projectCorrection(row,mapped,invoice,"REHEARSE_REVERSAL",true)).toEqual({beforeCents:48500,afterCents:50000,deltaCents:1500,blockers:["PROVIDER_LINKED_ENTRY_REQUIRES_SEPARATE_CORRECTION"]});
    expect(projectCorrection(row,mapped,invoice,"REHEARSE_REPLACEMENT",true)).toMatchObject({beforeCents:48500,afterCents:48800,deltaCents:300});
    expect(projectCorrection({...row,kind:"CREDIT"},{...mapped,kind:"CREDIT"},invoice,"REHEARSE_REPLACEMENT",true).afterCents).toBe(48800);
  });
  it("never projects a replacement from currency, invoice-link or amount mismatches that cannot be safely modeled",()=>{
    for(const patch of [{sourceCurrency:"EUR"},{sourceCents:null},{sourceCents:0},{flags:["INVOICE_LINK_MISMATCH"]}]){
      expect(projectCorrection({...row,...patch},mapped,invoice,"REHEARSE_REPLACEMENT",true)).toMatchObject({afterCents:null,blockers:expect.arrayContaining(["VALID_SAME_CURRENCY_REPLACEMENT_REQUIRED"])});
    }
    expect(projectCorrection({...row,sourceCents:50001},mapped,invoice,"REHEARSE_REPLACEMENT",true)).toMatchObject({afterCents:null,blockers:expect.arrayContaining(["HYPOTHETICAL_BALANCE_OUT_OF_RANGE"])});
  });
  it("holds stale, missing, reversed or changed local evidence",()=>{
    expect(projectCorrection(row,mapped,invoice,"REHEARSE_REVERSAL",false)).toMatchObject({afterCents:null,blockers:expect.arrayContaining(["STATEMENT_MAPPING_EVIDENCE_STALE"])});
    for(const entry of [null,{...mapped,reversed:true},{...mapped,amountCents:1499},{...mapped,invoiceId:"other"}]){
      expect(projectCorrection(row,entry,invoice,"REHEARSE_REVERSAL",true)).toMatchObject({afterCents:null,blockers:expect.arrayContaining(["CURRENT_ACTIVE_MAPPED_PAYMENT_OR_CREDIT_REQUIRED"])});
    }
    expect(projectCorrection(row,mapped,null,"REVIEW_ONLY",true)).toMatchObject({beforeCents:null,afterCents:null});
    expect(projectCorrection(row,mapped,invoice,"REVIEW_ONLY",true)).toMatchObject({deltaCents:0,blockers:[]});
  });
  it("requires distinct reviewer and forbids execution requests at the schema boundary",()=>{
    expect(()=>requireIndependentSimulation(id,id)).toThrow();expect(()=>requireIndependentSimulation(id,"other")).not.toThrow();
    const request={action:"PREPARE",connectionId:id,customerAccountId:id,comparisonId:id,ordinal:2,strategy:"REHEARSE_REVERSAL",
      evidenceDigest:"a".repeat(64),submissionKey:id,confirmed:true,reason:"Preview only"};
    expect(rehearsalMutation.safeParse(request).success).toBe(true);
    expect(rehearsalMutation.safeParse({...request,action:"EXECUTE"}).success).toBe(false);
    expect(rehearsalMutation.safeParse({...request,confirmed:false}).success).toBe(false);
  });
});
