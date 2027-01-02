import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {InvoiceActivityReport} from "./client-invoice-activity";
import {activitySettlementTarget,verifyInvoiceActivity,type InvoiceActivityView} from "./client-invoice-activity-observation";
beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
const id="10000000-0000-4000-8000-000000000001",doc="10000000-0000-4000-8000-000000000002",date="2026-12-31T00:00:00.000Z";
const target={id,invoiceNumber:"100",currency:"USD"};
const base={invoiceId:id,invoiceNumber:"100",currency:"USD",effectiveAt:date,recordedAt:date};
const data:InvoiceActivityView={invoice:{...target,status:"ISSUED",currentBalanceCents:"1000"},observedAt:date,page:1,pageSize:50,scope:"page",
  matchingEvents:"3",hasMore:false,eventBalanceCents:"1000",differenceCents:"0",events:[
    {...base,id:"ISSUE:"+id,kind:"INVOICE_ISSUED",documentId:null,amountCents:"1000",runningBalanceCents:"1000"},
    {...base,id:"PAY:"+doc,kind:"PAYMENT",documentId:doc,amountCents:"-400",runningBalanceCents:"600"},
    {...base,id:"PAY_REV:1",kind:"PAYMENT_REVERSAL",documentId:doc,amountCents:"400",runningBalanceCents:"1000"},
  ]};
describe("invoice activity observations",()=>{
  it("validates exact invoice, order and signed running amounts without replacing reversals",()=>{
    expect(verifyInvoiceActivity(data,target,1)).toBe(data);
    expect(activitySettlementTarget(data.events[0])).toBeNull();
    expect(activitySettlementTarget(data.events[2])).toEqual({kind:"receipt",id:doc,invoiceId:id,invoiceNumber:"100"});
    expect(activitySettlementTarget({...data.events[1],kind:"CREDIT"})).toMatchObject({kind:"credit",id:doc});
  });
  it.each([
    {...data,invoice:{...data.invoice,id:doc}},
    {...data,invoice:{...data.invoice,currency:"EUR"}},
    {...data,invoice:{...data.invoice,invoiceNumber:"200"}},
    {...data,matchingEvents:"4"},
    {...data,page:2},
    {...data,scope:"all"},
    {...data,eventBalanceCents:"900"},
    {...data,differenceCents:"100"},
    {...data,events:[...data.events.slice(0,2),{...data.events[2],documentId:null}]},
    {...data,events:[...data.events.slice(0,2),{...data.events[2],amountCents:"-400"}]},
    {...data,events:[...data.events.slice(0,2),{...data.events[2],runningBalanceCents:"999"}]},
    {...data,events:[...data.events.slice(0,2),{...data.events[2],invoiceId:doc}]},
    {...data,events:[...data.events.slice(0,2),data.events[1]]},
    {...data,events:[...data.events.slice(0,2),{...data.events[2],effectiveAt:"2026-12-30T00:00:00Z"}]},
  ])("refuses mismatched or inconsistent response %#",value=>expect(()=>verifyInvoiceActivity(value,target,1)).toThrow());
  it("renders exact signed values and original receipt link for reversals",()=>{
    const html=renderToStaticMarkup(<InvoiceActivityReport data={data} onOpen={()=>{}}/>);
    expect(html).toContain("Payment reversed");expect(html).toContain("USD -4.00");expect(html).toContain("USD 10.00");
    expect(html.match(/Open payment receipt/g)).toHaveLength(2);
    expect(html).toContain("not confirmation of bank or processor settlement");
    const difference=renderToStaticMarkup(<InvoiceActivityReport data={{...data,differenceCents:"10"}} onOpen={()=>{}}/>);
    expect(difference).toContain("event balance differs");
  });
});
