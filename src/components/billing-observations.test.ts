import {describe,expect,it} from "vitest";
import {statementObservationKey,verifyStatementObservation,verifyContractHistoryObservation} from "./billing-observations";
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
