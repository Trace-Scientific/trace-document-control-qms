import {describe,expect,it} from "vitest";
import {billingRequestDetailQuery,verifyBillingRequestDetail,type BillingRequestDetailTarget} from "./client-support-request-detail";
const id="a8d2e60f-cc0c-4f88-9ceb-b81ac678d120",invoice={id:"4b6d356a-6c93-4d72-9f52-39e2b72bce53",number:"INV-100"},
  transaction={kind:"receipt" as const,id:"42afbc27-e119-4060-a549-66af19f894d2"};
const target:BillingRequestDetailTarget={id,invoice,transaction};
const row={id,category:"BILLING",subject:"Receipt question",description:"Original synthetic receipt question.",priority:"NORMAL",status:"OPEN",submittedAt:"2027-01-01T12:00:00.000Z",
  acknowledgedAt:null,closedAt:null,customerResolution:null,billingInvoice:invoice,billingTransaction:transaction};
describe("exact billing request observation",()=>{
  it("constructs only exact server scope without list filters and verifies matching detail",()=>{
    expect(Object.fromEntries(new URLSearchParams(billingRequestDetailQuery(target)))).toEqual({requestId:id,invoiceId:invoice.id,transactionKind:"receipt",transactionId:transaction.id});
    expect(verifyBillingRequestDetail(row,target)).toEqual(row);
    expect(()=>billingRequestDetailQuery({id,transaction})).toThrow();
  });
  it("rejects wrong request, category, invoice, transaction and financial scope",()=>{
    for(const value of [{...row,id:invoice.id},{...row,category:"GENERAL"},{...row,billingInvoice:{...invoice,number:"OTHER"}},
      {...row,billingInvoice:undefined},{...row,billingTransaction:{...transaction,kind:"credit"}},{...row,billingTransaction:{...transaction,id:invoice.id}}])
      expect(()=>verifyBillingRequestDetail(value,target)).toThrow();
    expect(()=>verifyBillingRequestDetail(row,{id})).toThrow();
    expect(verifyBillingRequestDetail({...row,billingInvoice:undefined,billingTransaction:undefined},{id}).description).toBe(row.description);
  });
  it("rejects unexpected internal fields and malformed original or response content",()=>{
    for(const value of [{...row,internalNote:"private"},{...row,description:undefined},{...row,submittedAt:"yesterday"},{...row,status:"UNKNOWN"},{...row,customerResolution:42}])
      expect(()=>verifyBillingRequestDetail(value,target)).toThrow();
  });
  it("accepts refreshed status and response without pinning to stale list status",()=>{
    const updated={...row,status:"CLOSED",closedAt:"2027-01-01T13:00:00.000Z",customerResolution:"Published response."};
    expect(verifyBillingRequestDetail(updated,target)).toEqual(updated);
  });
});
