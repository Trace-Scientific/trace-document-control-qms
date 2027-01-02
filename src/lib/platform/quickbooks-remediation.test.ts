import { describe,expect,it } from "vitest";
import { countHistoricalRemediation,matchRemediationRow,remediationMutation,validateRemediationDecision } from "./quickbooks-remediation";
import type { StatementRow } from "./quickbooks-statement-comparison";
const id="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222";
const original:StatementRow={ordinal:2,sourceLine:3,kind:"PAYMENT",referenceDigest:"a".repeat(64),sourceCurrency:"USD",sourceCents:1200,
  localCurrency:"USD",localCents:1500,localRecordId:id,invoiceId:id,invoiceNumber:"SYNTHETIC",localStatus:"ISSUED",flags:["AMOUNT_MISMATCH"]};
const clean:StatementRow={...original,ordinal:1,sourceCents:1500,flags:[]};
describe("local accounting remediation",()=>{
  it("matches exactly one clean active transaction instead of requiring the same ordinal",()=>{
    expect(matchRemediationRow(original,[clean])).toEqual(clean);
    expect(matchRemediationRow(original,[clean,clean])).toBeNull();
    expect(matchRemediationRow({...original,localRecordId:null,invoiceId:null},[clean])).toEqual(clean);
  });
  it("does not equate absence, different reference, allocation, kind, or local record with resolution",()=>{
    for(const patch of [{referenceDigest:"b".repeat(64)},{invoiceId:other},{localRecordId:other},{sourceLine:null},{localStatus:"REVERSED"},{flags:["AMOUNT_MISMATCH"]},
      {sourceCents:1499},{sourceCurrency:"EUR"},{localRecordId:null},{kind:"CREDIT" as const}]){
      expect(matchRemediationRow(original,[{...clean,...patch}])).toBeNull();
    }
    expect(matchRemediationRow(original,[])).toBeNull();
  });
  it("satisfies only exact currently verified historical observations, without double-counting repeated evidence",()=>{
    const work=[{comparisonId:id,ordinal:2},{comparisonId:id,ordinal:3},{comparisonId:other,ordinal:2}];
    expect(countHistoricalRemediation(work,[{sourceId:id,ordinal:2},{sourceId:id,ordinal:2}])).toEqual({historicalOutstanding:2,historicalRemediated:1});
    expect(countHistoricalRemediation(work,[])).toEqual({historicalOutstanding:3,historicalRemediated:0});
    expect(countHistoricalRemediation(work,[{sourceId:other,ordinal:3}])).toEqual({historicalOutstanding:3,historicalRemediated:0});
  });
  it("requires an independent reviewer and permits only the original identity and membership to withdraw",()=>{
    expect(()=>validateRemediationDecision("VERIFY_LOCAL_EVIDENCE",id,id,id,id)).toThrow();
    expect(()=>validateRemediationDecision("RETURN_FOR_FOLLOWUP",id,other,id,id)).toThrow();
    expect(()=>validateRemediationDecision("VERIFY_LOCAL_EVIDENCE",other,other,id,id)).not.toThrow();
    expect(()=>validateRemediationDecision("WITHDRAW",id,id,id,id)).not.toThrow();
    expect(()=>validateRemediationDecision("WITHDRAW",id,other,id,id)).toThrow();
    expect(()=>validateRemediationDecision("WITHDRAW",other,other,id,id)).toThrow();
  });
  it("requires explicit non-executing preparation confirmation and rejects extra execution instructions",()=>{
    const x={action:"PREPARE",connectionId:id,customerAccountId:id,sourceKind:"STATEMENT_EXCEPTION",sourceId:id,ordinal:2,
      method:"CORRECTION_HANDOFF",expectedSequence:0,evidenceDigest:"a".repeat(64),submissionKey:id,reason:"Synthetic recheck",confirmed:true};
    expect(remediationMutation.safeParse(x).success).toBe(true);
    expect(remediationMutation.safeParse({...x,action:"EXECUTE"}).success).toBe(false);
    expect(remediationMutation.safeParse({...x,confirmed:false}).success).toBe(false);
    expect(remediationMutation.safeParse({...x,providerVerified:true}).success).toBe(false);
  });
});
