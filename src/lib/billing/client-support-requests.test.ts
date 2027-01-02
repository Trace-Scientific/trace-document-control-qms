import {describe,expect,it} from "vitest";
import {billingRequestMatchCount,billingRequestPageCount,billingRequestQuery} from "./client-support-requests";
import {billingSupportRequestCsv} from "../platform/help-support-request";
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

it("encodes UTC dates and exports formula-safe metadata without response narratives",()=>{
  const query=new URLSearchParams(billingRequestQuery({status:"ALL",search:"",page:1,start:"2026-12-01",end:"2026-12-31"}));
  expect(query.get("start")).toBe("2026-12-01");expect(query.get("end")).toBe("2026-12-31");
  const row={id:"request",subject:"=1+1",category:"BILLING" as const,priority:"NORMAL" as const,status:"CLOSED" as const,submittedAt:new Date("2026-12-01T12:00Z"),acknowledgedAt:null,closedAt:null,customerResolution:"Private narrative",billingInvoice:{id:"invoice",number:"100"},billingTransaction:{kind:"receipt" as const,id:"receipt"}};
  const csv=billingSupportRequestCsv([row,{...row,billingInvoice:undefined,billingTransaction:undefined,customerResolution:null}]);
  expect(csv).toContain('"\'=1+1"');expect(csv).toContain('"2026-12-01T12:00:00.000Z"');
  expect(csv).toContain('"Yes","100","invoice","receipt","receipt"');expect(csv).toContain('"No","","","",""');
  expect(csv).not.toContain("Private narrative");
});
