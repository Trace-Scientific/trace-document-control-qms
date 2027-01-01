// A result belongs to exactly the scope that requested it. Pagination and
// explicit refresh are part of that scope, not just the visible filters.
export type HistoryObservation<T> = {key:string;data:T};
export function billingHistoryRequestKey(query:string,page:number,refresh:number) {
  return JSON.stringify([query,page,refresh]);
}
export function matchingHistoryObservation<T>(observation:HistoryObservation<T>|null,key:string):T|null {
  return observation?.key===key?observation.data:null;
}
export function assertBillingHistoryPage(response:{
  kind:unknown;page:unknown;pageSize:unknown;matchingRows:unknown;rows:unknown;hasMore:unknown
},kind:string,page:number) {
  if(response.kind!==kind||response.page!==page||!Array.isArray(response.rows)||
    typeof response.pageSize!=="number"||!Number.isSafeInteger(response.pageSize)||response.pageSize<=0||
    typeof response.matchingRows!=="string"||!/^[0-9]+$/.test(response.matchingRows)||
    typeof response.hasMore!=="boolean")throw new Error("Billing history response does not match the applied request");
}
