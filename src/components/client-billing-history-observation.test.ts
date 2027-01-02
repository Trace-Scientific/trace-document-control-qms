import {describe,expect,it} from "vitest";
import {createHash} from "node:crypto";
import {assertBillingHistoryPage,billingHistoryRequestKey,matchingHistoryObservation,verifyBillingHistoryCsv,verifyBillingOverview} from "./client-billing-history-observation";
import {historyExportScope,historyCsvFilename,parseHistoryScope} from "@/lib/billing/client-history-scope";

const invoiceId="11111111-1111-4111-8111-111111111111",subscriptionId="22222222-2222-4222-8222-222222222222",foreign="33333333-3333-4333-8333-333333333333";
const observedAt="2027-01-02T18:00:00.000Z";
const stamp=(d:string)=>d+"T00:00:00.000Z";
const query=`kind=INVOICES&subscriptionId=${subscriptionId}&invoiceId=${invoiceId}&currency=USD&status=OVERDUE&agingBucket=DAYS_1_30&start=2026-12-01&end=2026-12-31&dueStart=2026-12-31&dueEnd=2026-12-31&sort=DUE_ASC`;
const filters=parseHistoryScope(query);
const row={id:invoiceId,subscriptionId,invoiceNumber:"1234",currency:"USD",status:"ISSUED",baseAmountCents:1000,issuedAt:stamp("2026-12-01"),dueAt:stamp("2026-12-31"),voidedAt:null,periodStartsAt:stamp("2026-12-01"),periodEndsAt:stamp("2027-01-01"),paidCents:"100",creditCents:"200",remainingCents:"700",settlementStatus:"PARTIAL",overdue:true};
const totals={currency:"USD",issuedCount:"1",voidedCount:"0",issuedCents:"1000",paidCents:"100",creditCents:"200",outstandingCents:"700",overdueCents:"700"};
const valid={kind:"INVOICES",filters,observedAt,page:1,pageSize:50,matchingRows:"1",rows:[row],invoiceTotals:[totals],hasMore:false};
const paymentQuery=`kind=PAYMENTS&invoiceId=${invoiceId}&subscriptionId=${subscriptionId}&status=REVERSED&currency=USD&start=2026-12-31&end=2026-12-31`;
const payment={id:foreign,invoiceId,subscriptionId,invoiceNumber:"1234",currency:"USD",amountCents:100,netAmountCents:0,transactionAt:"2026-12-31T23:59:59.999Z",method:"ACH",reversedAt:observedAt};
const paymentTotals={currency:"USD",transactionCount:"1",originalCents:"100",reversedCents:"100",netCents:"0"};
const payments={kind:"PAYMENTS",filters:parseHistoryScope(paymentQuery),observedAt,page:1,pageSize:50,matchingRows:"1",rows:[payment],totals:[paymentTotals],hasMore:false};
describe("financial history observation scope",()=>{
 it("shows only exact filter, page and refresh with no stale errors",()=>{
  const key=billingHistoryRequestKey(query,1,0),rows={key,data:valid},error={key,data:"Previous request failed"};
  expect(matchingHistoryObservation(rows,key)).toEqual(valid);
  for(const other of [billingHistoryRequestKey("kind=PAYMENTS",1,0),billingHistoryRequestKey(query,2,0),billingHistoryRequestKey(query,1,1)]){
   expect(matchingHistoryObservation(rows,other)).toBeNull();expect(matchingHistoryObservation(error,other)).toBeNull();
  }
 });
 it("validates applied invoice/contract identity, UTC date and aging boundaries, ledger state, currency and totals",()=>{
  expect(assertBillingHistoryPage(valid,query,1)).toEqual(valid);
  for(const patch of [{kind:"PAYMENTS"},{page:2},{pageSize:25},{matchingRows:"2"},{hasMore:true},{filters:{...filters,subscriptionId:foreign}},{observedAt:"invalid"},{rows:null},{invoiceTotals:[]},{invoiceTotals:[{...totals,issuedCents:"2000"}]},{invoiceTotals:[{...totals,issuedCents:"1100",outstandingCents:"800"}]}])expect(()=>assertBillingHistoryPage({...valid,...patch},query,1)).toThrow();
  for(const patch of [{id:foreign},{subscriptionId:foreign},{currency:"EUR"},{issuedAt:stamp("2027-01-01")},{dueAt:stamp("2026-12-30")},{remainingCents:"800"},{overdue:false},{settlementStatus:"PAID"},{voidedAt:observedAt}])expect(()=>assertBillingHistoryPage({...valid,rows:[{...row,...patch}]},query,1)).toThrow();
 });
 it("supports out-of-range pages without reusing old rows, but still checks total and scope",()=>{
  expect(assertBillingHistoryPage({...valid,page:2,rows:[]},query,2).rows).toEqual([]);
  expect(()=>assertBillingHistoryPage({...valid,page:2},query,2)).toThrow();
 });
 it("validates payment/credit reversal, dates, exact invoice and contract, currency and totals",()=>{
  expect(assertBillingHistoryPage(payments,paymentQuery,1)).toEqual(payments);
  for(const patch of [{invoiceId:foreign},{subscriptionId:foreign},{netAmountCents:100},{reversedAt:null},{transactionAt:observedAt},{method:null},{currency:"EUR"}])expect(()=>assertBillingHistoryPage({...payments,rows:[{...payment,...patch}]},paymentQuery,1)).toThrow();
  for(const patch of [{transactionCount:"2"},{netCents:"100"},{originalCents:"200",reversedCents:"200"}])expect(()=>assertBillingHistoryPage({...payments,totals:[{...paymentTotals,...patch}]},paymentQuery,1)).toThrow();
  const creditQuery=paymentQuery.replace("PAYMENTS","CREDITS");
  expect(assertBillingHistoryPage({...payments,kind:"CREDITS",filters:parseHistoryScope(creditQuery),rows:[{...payment,method:null}]},creditQuery,1).kind).toBe("CREDITS");
 });
 it("verifies CSV bytes, scope, format, filename, count and UTC receipt",async()=>{
  const csv='"Invoice","Currency"\r\n"1234","USD"\r\n',digest=(s:string)=>createHash("sha256").update(s).digest("hex");
  const headers={"content-type":"text/csv; charset=utf-8","content-disposition":`attachment; filename="${historyCsvFilename("INVOICES","details")}"`,"x-content-sha256":digest(csv),"x-billing-history-scope-sha256":digest(historyExportScope(filters,"details")),"x-billing-history-row-count":"1","x-billing-history-observed-at":observedAt};
  const response=()=>new Response(csv,{headers});
  expect(await (await verifyBillingHistoryCsv(response(),query,"details")).blob.text()).toBe(csv);
  await expect(verifyBillingHistoryCsv(response(),query.replace("USD","EUR"),"details")).rejects.toThrow("scope");
  await expect(verifyBillingHistoryCsv(response(),query,"totals")).rejects.toThrow("scope");
  await expect(verifyBillingHistoryCsv(new Response(csv+"tampered",{headers}),query,"details")).rejects.toThrow("integrity");
  await expect(verifyBillingHistoryCsv(new Response(csv,{headers:{...headers,"x-billing-history-row-count":"2"}}),query,"details")).rejects.toThrow("row count");
 });
 it("checks overview currency uniqueness, UTC basis and aging/receipt arithmetic before enabling shortcuts",()=>{
  const balance={currency:"USD",invoiceCount:"2",outstandingCents:"700",currentCents:"300",overdueCents:"400",dueSoonCents:"100",netPaidCents:"170",netCreditCents:"30",ytdNetPaidCents:"70",days1to30Cents:"300",days31to60Cents:"100",days61to90Cents:"0",days91to120Cents:"0",over120Cents:"0"};
  const snapshot={balances:[balance],historyCurrencies:["USD","EUR"],observedAt,agingBasis:"UTC_CALENDAR_DAY",paymentBasis:"UNREVERSED_PAYMENTS_BY_RECEIPT_DATE"};
  expect(verifyBillingOverview(snapshot)).toEqual(snapshot);
  for(const bad of [{...snapshot,historyCurrencies:["EUR"]},{...snapshot,balances:[balance,balance]},{...snapshot,observedAt:"invalid"},...([{overdueCents:"300"},{outstandingCents:"600"},{dueSoonCents:"400"},{ytdNetPaidCents:"171"},{invoiceCount:"0"}].map(patch=>({...snapshot,balances:[{...balance,...patch}]})))])expect(()=>verifyBillingOverview(bad)).toThrow();
 });
});
