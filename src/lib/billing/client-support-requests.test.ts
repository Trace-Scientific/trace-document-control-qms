import {describe,expect,it} from "vitest";
import {billingRequestMatchCount,billingRequestPageCount,billingRequestQuery} from "./client-support-requests";
describe("billing request status and pagination",()=>{
  it("uses exact non-overlapping status counts and a distinct active subtotal",()=>{
    const counts={open:30,acknowledged:2,closed:17,total:49};
    expect(billingRequestMatchCount(counts,"ALL")).toBe(49);expect(billingRequestMatchCount(counts,"ACTIVE")).toBe(32);
    expect(billingRequestMatchCount(counts,"OPEN")).toBe(30);expect(billingRequestMatchCount(counts,"ACKNOWLEDGED")).toBe(2);expect(billingRequestMatchCount(counts,"CLOSED")).toBe(17);
  });
  it("recovers to bounded valid page counts and encodes literal filters",()=>{
    expect([0,1,25,26,250000,250001].map(billingRequestPageCount)).toEqual([1,1,1,2,10000,10000]);
    const query=new URLSearchParams(billingRequestQuery({status:"OPEN",search:"A & %",page:2},"invoice"));
    expect(Object.fromEntries(query)).toEqual({status:"OPEN",search:"A & %",page:"2",invoiceId:"invoice"});
    expect(Object.fromEntries(new URLSearchParams(billingRequestQuery({status:"ACTIVE",search:"",page:1},"invoice",{kind:"credit",id:"credit-id"})))).toEqual({status:"ACTIVE",search:"",page:"1",invoiceId:"invoice",transactionKind:"credit",transactionId:"credit-id"});
  });
});
