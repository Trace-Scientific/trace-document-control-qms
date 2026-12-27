import { expect,it } from "vitest";
import { reconciliationInput,formatBillingReconciliation,type BillingReconciliation } from "./client-reconciliation";
import { financialCsv } from "./financial-download";
const base={start:"2026-01-01",end:"2026-01-31"};
it("requires valid bounded UTC periods and exports without pagination",()=>{
  expect(reconciliationInput.safeParse({...base,format:"csv",currency:"USD"}).success).toBe(true);
  for(const input of [{...base,customerAccountId:"other"},{...base,format:"pdf"},{...base,currency:"usd"},{...base,page:"101"},{...base,page:"01"},{...base,page:"1",format:"csv"},{...base,start:"2026-02-30"},{...base,end:"2027-02-01"}])
    expect(reconciliationInput.safeParse(input).success).toBe(false);
});
it("exports signed amounts, headers and invoice differences without spreadsheet execution",()=>{
  const report:BillingReconciliation={...base,currency:"USD",observedAt:"2026-02-01T12:00:00Z",basis:"CURRENTLY_RECORDED_EFFECTIVE_UTC",scope:"all",page:1,hasMore:false,currencies:[],exceptions:[
    {invoiceId:"hidden-invoice-identifier",invoiceNumber:"=malicious()",currency:"USD",status:"ISSUED",eventBalanceCents:"-10",currentBalanceCents:"0",differenceCents:"-10"}
  ]};
  const {rows,filename,metadata}=formatBillingReconciliation(report);
  expect(filename).toBe("trace-qms-reconciliation-2026-01-01-to-2026-01-31-USD.csv");
  expect(financialCsv(rows)).toContain('"\'=malicious()","USD","ISSUED","-10","0","-10"');
  expect(financialCsv(rows)).not.toContain("hidden-invoice-identifier");
  expect(metadata).toMatchObject({exceptionCount:1,scope:"all"});
  expect(()=>formatBillingReconciliation({...report,scope:"page"})).toThrow();
  expect(()=>formatBillingReconciliation({...report,hasMore:true})).toThrow();
});
