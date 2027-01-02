import type { BillingTransactionReference } from "../platform/help-support-request";

export const billingRequestStatuses=["ALL","ACTIVE","OPEN","ACKNOWLEDGED","CLOSED"] as const;
export type BillingRequestStatus=typeof billingRequestStatuses[number];
export type BillingRequestScopeFilter={status:BillingRequestStatus;search:string;start?:string;end?:string};
export type BillingRequestFilter=BillingRequestScopeFilter&{page:number};
export type BillingRequestCounts={open:number;acknowledged:number;closed:number;total:number};
export const billingRequestPageSize=25;
export const billingRequestExportLimit=10000;
export const billingRequestMaximumPage=10000;
export function billingRequestMatchCount(counts:BillingRequestCounts,status:BillingRequestStatus){
  switch(status){
    case "ALL":return counts.total;
    case "ACTIVE":return counts.open+counts.acknowledged;
    case "OPEN":return counts.open;
    case "ACKNOWLEDGED":return counts.acknowledged;
    case "CLOSED":return counts.closed;
  }
}
export function billingRequestPageCount(matched:number){
  return Math.min(billingRequestMaximumPage,Math.max(1,Math.ceil(matched/billingRequestPageSize)));
}
export function billingRequestQuery(filter:BillingRequestFilter,invoiceId?:string,transaction?:BillingTransactionReference){
  return new URLSearchParams({status:filter.status,search:filter.search,page:String(filter.page),...(filter.start?{start:filter.start}:{}),...(filter.end?{end:filter.end}:{}),...(invoiceId?{invoiceId}:{}),
    ...(transaction?{transactionKind:transaction.kind,transactionId:transaction.id}:{})}).toString();
}
