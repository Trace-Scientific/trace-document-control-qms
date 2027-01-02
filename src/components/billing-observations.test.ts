import {describe,expect,it} from "vitest";
import {statementObservationKey,verifyStatementObservation,verifyContractHistoryObservation} from "./billing-observations";
import { verifyBillingRequestObservation, verifyAmendmentObservation } from "./billing-observations";
import { verifyPlatformActivityObservation } from "./billing-observations";

const scope={start:"2026-01-01",end:"2026-01-31",currency:"USD",page:1};
const observed="2026-02-01T00:00:00.000Z";
const tx={id:"PAY:1",invoiceId:"invoice-1",invoiceNumber:"1",currency:"USD",effectiveAt:"2026-01-15T00:00:00.000Z",amountCents:"-10",runningBalanceCents:"90"};
const statement={...scope,pageSize:100,matchingTransactions:"1",hasMore:false,generatedAt:observed,transactions:[tx],currencyTotals:[{currency:"USD",openingCents:"100",closingCents:"90",periodChangeCents:"-10"}]};
describe("statement applied observation",()=>{
  it("binds the observation to endpoint, applied period, customer ledger revision and refresh",()=>{
    const key=statementObservationKey("/api/billing/statement",scope,1,1);
    for(const other of [
      statementObservationKey("/api/platform/customers/other/billing-statement",scope,1,1),
      statementObservationKey("/api/billing/statement",{...scope,currency:null},1,1),
      statementObservationKey("/api/billing/statement",{...scope,page:2},1,1),
      statementObservationKey("/api/billing/statement",scope,2,1),
      statementObservationKey("/api/billing/statement",scope,1,2),
    ])expect(other).not.toBe(key);
  });
  it("accepts exact totals, signed movements and an empty out-of-range page for recovery",()=>{
    expect(()=>verifyStatementObservation(statement,scope)).not.toThrow();
    expect(()=>verifyStatementObservation({...statement,page:2,transactions:[]},{...scope,page:2})).not.toThrow();
  });
  it.each([{start:"2026-01-02"},{currency:"EUR"},{page:2},{pageSize:50},{matchingTransactions:"NaN"},{matchingTransactions:"2"},{hasMore:true},
    {transactions:[{...tx,currency:"EUR"}]},{transactions:[{...tx,effectiveAt:"2026-02-01T00:00:00Z"}]},{transactions:[{...tx,amountCents:"1.5"}]}])("rejects mismatched or malformed statement data %j",override=>{
    expect(()=>verifyStatementObservation({...statement,...override},scope)).toThrow("does not match");
  });
});
describe("contract history applied observation",()=>{
  const filters={status:"ACTIVE",start:"2026-01-01",end:""};
  const row={id:"contract-1",status:"ACTIVE",startsAt:"2026-01-02T00:00:00Z"};
  const response={filters:{status:"ACTIVE",start:"2026-01-01",end:null},rows:[row],page:1,pageSize:25,total:1,hasMore:false,observedAt:observed};
  it("accepts the exact filter and a legitimate empty out-of-range page",()=>{
    expect(()=>verifyContractHistoryObservation(response,filters,1)).not.toThrow();
    expect(()=>verifyContractHistoryObservation({...response,page:2,rows:[]},filters,2)).not.toThrow();
  });
  it.each([{filters:{...response.filters,status:"ALL"}},{page:2},{pageSize:100},{total:2},{hasMore:true},{rows:[{...row,status:"CANCELLED"}]},
    {rows:[{...row,startsAt:"2025-12-31T23:59:59Z"}]}])("rejects mismatched contract history %j",override=>{
    expect(()=>verifyContractHistoryObservation({...response,...override},filters,1)).toThrow("does not match");
  });
});

const invoice={id:"invoice",number:"INV-100"};
const receipt={kind:"receipt" as const,id:"receipt"};
const requestFilter={status:"ACTIVE" as const,search:"question",page:1};
const requestRow={id:"request",subject:"Question",category:"BILLING",priority:"NORMAL",status:"OPEN",submittedAt:observed,
  acknowledgedAt:null,closedAt:null,customerResolution:null,billingInvoice:invoice,billingTransaction:receipt};
const requestResponse={filters:{status:"ACTIVE",search:"question"},page:1,pageSize:25,matched:1,
  counts:{total:1,open:1,acknowledged:0,closed:0},invoice,transaction:receipt,items:[requestRow]};
describe("exact billing-request observations",()=>{
  it("accepts exact invoice and transaction scope including an empty recovery page",()=>{
    expect(()=>verifyBillingRequestObservation(requestResponse,requestFilter,true,invoice.id,receipt)).not.toThrow();
    expect(()=>verifyBillingRequestObservation({...requestResponse,page:2,items:[]},{...requestFilter,page:2},true,invoice.id,receipt)).not.toThrow();
  });
  it.each([
    {filters:{status:"ALL",search:"question"}},{filters:{status:"ACTIVE",search:"wrong"}},{invoice:{id:"other",number:"INV-100"}},
    {transaction:{kind:"credit",id:"receipt"}},{transaction:null},{page:2},{pageSize:100},{matched:2},{counts:{total:2,open:1,acknowledged:0,closed:0}},
    {items:[{...requestRow,status:"CLOSED"}]},{items:[{...requestRow,billingInvoice:{id:"other",number:"INV-100"}}]},
    {items:[{...requestRow,billingTransaction:{kind:"credit",id:"receipt"}}]},{items:[{...requestRow,billingTransaction:undefined}]},
    {items:[{...requestRow,category:"GENERAL"}]},{items:[{...requestRow,submittedAt:"bad"}]},
  ])("rejects stale, inconsistent or wrong transaction response %j",override=>{
    expect(()=>verifyBillingRequestObservation({...requestResponse,...override},requestFilter,true,invoice.id,receipt)).toThrow("does not match");
  });
  it("requires the applied UTC date echo and in-range submission",()=>{
    const filter={...requestFilter,start:"2026-02-01",end:"2026-02-01"};
    const response={...requestResponse,filters:{...requestResponse.filters,start:filter.start,end:filter.end}};
    expect(()=>verifyBillingRequestObservation(response,filter,true,invoice.id,receipt)).not.toThrow();
    expect(()=>verifyBillingRequestObservation(requestResponse,filter,true,invoice.id,receipt)).toThrow("does not match");
    expect(()=>verifyBillingRequestObservation({...response,items:[{...requestRow,submittedAt:"2026-02-02T00:00:00Z"}]},filter,true,invoice.id,receipt)).toThrow("does not match");
  });
  it("rejects a financial reference without billing read and accepts redacted request history",()=>{
    const {billingInvoice:ignoreInvoice,billingTransaction:ignoreTransaction,...redacted}=requestRow;
    expect(ignoreInvoice).toEqual(invoice);expect(ignoreTransaction).toEqual(receipt);
    const account={...requestResponse,invoice:null,transaction:null};
    expect(()=>verifyBillingRequestObservation(account,requestFilter,false)).toThrow("does not match");
    expect(()=>verifyBillingRequestObservation({...account,items:[redacted]},requestFilter,false)).not.toThrow();
  });
});
describe("approved amendments applied observation",()=>{
  const filters={status:"ACTIVATED",subscriptionId:"contract",start:"2026-01-01",end:"2026-01-31"};
  const row={id:"amendment",subscriptionId:"contract",currency:"USD",cadence:"MONTHLY",currentAllowance:10,requestedAllowance:12,
    currentRecurringCents:100000,revisedRecurringCents:120000,effectiveAt:"2026-01-15T00:00:00Z",activatedAt:observed,cancelledAt:null};
  const response={filters,rows:[row],page:1,pageSize:50,total:1,summary:{total:2,pending:1,activated:1,cancelled:0},hasMore:false,observedAt:observed};
  it("accepts applied scope and out-of-range page",()=>{
    expect(()=>verifyAmendmentObservation(response,filters,1)).not.toThrow();
    expect(()=>verifyAmendmentObservation({...response,page:2,rows:[]},filters,2)).not.toThrow();
  });
  it.each([{filters:{...filters,subscriptionId:"other"}},{page:2},{pageSize:100},{total:2},{hasMore:true},
    {summary:{total:3,pending:1,activated:1,cancelled:0}},{rows:[{...row,subscriptionId:"other"}]},
    {rows:[{...row,effectiveAt:"2026-02-01T00:00:00Z"}]},{rows:[{...row,activatedAt:null}]},
    {rows:[{...row,cancelledAt:observed}]},{rows:[{...row,revisedRecurringCents:1.5}]}])("rejects mismatched approved amendment observation %j",override=>{
    expect(()=>verifyAmendmentObservation({...response,...override},filters,1)).toThrow("does not match");
  });
});

describe("staff activity applied account and filters",()=>{
  const query="kind=PAYMENTS&currency=USD&status=REVERSED&number=100&start=2026-01-01&end=2026-01-31";
  const filters={kind:"PAYMENTS",currency:"USD",status:"REVERSED",number:"100",start:"2026-01-01",end:"2026-01-31",reference:null};
  const row={id:"payment",invoiceId:"invoice",invoiceNumber:"100",currency:"USD",amountCents:1000,netAmountCents:0,
    transactionAt:"2026-01-20T00:00:00Z",reversedAt:observed,method:"ACH",reference:null};
  const response={customerAccountId:"account",filters,currencies:["USD"],data:{kind:"PAYMENTS",page:1,pageSize:50,matchingRows:"1",hasMore:false,rows:[row]},
    totals:[{currency:"USD",transactionCount:"1",originalCents:"1000",reversedCents:"1000",netCents:"0"}]};
  it("accepts the exact observation and empty recovery pages",()=>{
    expect(()=>verifyPlatformActivityObservation(response,"account",query,1)).not.toThrow();
    expect(()=>verifyPlatformActivityObservation({...response,data:{...response.data,page:2,rows:[]}},"account",query,2)).not.toThrow();
  });
  it.each([{customerAccountId:"foreign"},{filters:{...filters,currency:"EUR"}},{data:{...response.data,matchingRows:"2"}},
    {data:{...response.data,rows:[{...row,netAmountCents:1000}]}},{data:{...response.data,rows:[{...row,reversedAt:null}]}},
    {data:{...response.data,rows:[{...row,invoiceNumber:"200"}]}},{data:{...response.data,rows:[{...row,transactionAt:"2026-02-01T00:00:00Z"}]}},
    {totals:[{...response.totals[0],netCents:"1000"}]},{totals:[{...response.totals[0],transactionCount:"2"}]}])("rejects wrong account, stale filters and inconsistent activity %j",override=>{
    expect(()=>verifyPlatformActivityObservation({...response,...override},"account",query,1)).toThrow("does not match");
  });
});
