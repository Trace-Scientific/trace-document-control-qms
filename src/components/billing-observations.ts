import { billingRequestMatchCount, billingRequestPageSize, type BillingRequestFilter, type BillingRequestCounts } from "@/lib/billing/client-support-requests";
import type { BillingTransactionReference } from "@/lib/platform/help-support-request";

/** Match billing responses to explicit applied requests before enabling links or
 * exports. The API remains the authorization and financial calculation boundary. */
export type StatementScope={start:string;end:string;currency:string|null;page:number};
export type ContractScope={status:string;start:string;end:string};
const cents=(value:unknown)=>typeof value==="string"&&/^-?\d+$/.test(value);
const count=(value:unknown)=>typeof value==="string"&&/^\d+$/.test(value);
const timestamp=(value:unknown)=>typeof value==="string"&&Number.isFinite(Date.parse(value));
const currency=(value:unknown)=>typeof value==="string"&&/^[A-Z]{3}$/.test(value);

export function statementObservationKey(endpoint:string,scope:StatementScope,revision:number,refresh:number){
  return JSON.stringify([endpoint,scope.start,scope.end,scope.currency,scope.page,revision,refresh]);
}
export function verifyStatementObservation(data:unknown,scope:StatementScope):void {
  const v=data as {start:string;end:string;currency:string|null;page:number;pageSize:number;matchingTransactions:string;hasMore:boolean;
    generatedAt:string;currencyTotals:{currency:string;openingCents:string;closingCents:string;periodChangeCents:string}[];
    transactions:{id:string;invoiceId:string;invoiceNumber:string;currency:string;effectiveAt:string;amountCents:string;runningBalanceCents:string}[]}|null;
  if(!v||v.start!==scope.start||v.end!==scope.end||v.currency!==scope.currency||v.page!==scope.page||
    v.pageSize!==100||!count(v.matchingTransactions)||!Array.isArray(v.transactions)||!Array.isArray(v.currencyTotals)||
    !timestamp(v.generatedAt))throw Error("Statement response does not match the applied request.");
  const offset=BigInt((scope.page-1)*v.pageSize),total=BigInt(v.matchingTransactions);
  const expected=total>offset?Number(total-offset>BigInt(v.pageSize)?BigInt(v.pageSize):total-offset):0;
  if(v.transactions.length!==expected||v.hasMore!==(offset+BigInt(expected)<total)||
    new Set(v.transactions.map(t=>t?.id)).size!==v.transactions.length||
    new Set(v.currencyTotals.map(t=>t?.currency)).size!==v.currencyTotals.length||
    v.currencyTotals.some(t=>!t||!currency(t.currency)||(scope.currency!==null&&t.currency!==scope.currency)||
      !cents(t.openingCents)||!cents(t.closingCents)||!cents(t.periodChangeCents))||
    v.transactions.some(t=>!t||!t.id||!t.invoiceId||!t.invoiceNumber||!currency(t.currency)||
      (scope.currency!==null&&t.currency!==scope.currency)||!timestamp(t.effectiveAt)||
      t.effectiveAt.slice(0,10)<scope.start||t.effectiveAt.slice(0,10)>scope.end||
      !cents(t.amountCents)||!cents(t.runningBalanceCents)))throw Error("Statement response does not match the applied request.");
}

export function verifyContractHistoryObservation(data:unknown,scope:ContractScope,page:number):void {
  const v=data as {filters:{status:string;start:string|null;end:string|null};page:number;pageSize:number;total:number;hasMore:boolean;observedAt:string;
    rows:{id:string;status:string;startsAt:string}[]}|null;
  if(!v||!v.filters||v.filters.status!==scope.status||v.filters.start!==(scope.start||null)||v.filters.end!==(scope.end||null)||
    v.page!==page||v.pageSize!==25||!Number.isSafeInteger(v.total)||v.total<0||!Array.isArray(v.rows)||!timestamp(v.observedAt))
    throw Error("Contract history response does not match the applied request.");
  const offset=(page-1)*v.pageSize,expected=Math.max(0,Math.min(v.pageSize,v.total-offset));
  if(v.rows.length!==expected||v.hasMore!==(offset+expected<v.total)||new Set(v.rows.map(row=>row?.id)).size!==v.rows.length||
    v.rows.some(row=>!row||!row.id||!["ACTIVE","SUSPENDED","EXPIRED","CANCELLED"].includes(row.status)||
      (scope.status!=="ALL"&&row.status!==scope.status)||!timestamp(row.startsAt)||
      (scope.start&&row.startsAt.slice(0,10)<scope.start)||(scope.end&&row.startsAt.slice(0,10)>scope.end)))
    throw Error("Contract history response does not match the applied request.");
}


const safeCount=(value:unknown):value is number=>typeof value==="number"&&Number.isSafeInteger(value)&&value>=0;
const positiveText=(value:unknown):value is string=>typeof value==="string"&&value.length>0;
const nullableTimestamp=(value:unknown)=>value===null||timestamp(value);

export function verifyBillingRequestObservation(data:unknown,filter:BillingRequestFilter,canRead:boolean,invoiceId?:string,transaction?:BillingTransactionReference):void {
  const v=data as {filters:{status:string;search:string;start?:string;end?:string};page:number;pageSize:number;matched:number;counts:BillingRequestCounts;
    invoice:{id:string;number:string}|null;transaction:BillingTransactionReference|null;
    items:{id:string;subject:string;category:string;priority:string;status:string;submittedAt:string;acknowledgedAt:string|null;closedAt:string|null;
      customerResolution:string|null;billingInvoice?:{id:string;number:string};billingTransaction?:BillingTransactionReference}[]}|null;
  const fail=()=>{throw Error("Billing request response does not match the applied request.");};
  if(!v||v.filters?.status!==filter.status||v.filters?.search!==filter.search||v.filters?.start!==filter.start||v.filters?.end!==filter.end||v.page!==filter.page||
    v.pageSize!==billingRequestPageSize||!safeCount(v.matched)||!v.counts||
    ![v.counts.open,v.counts.acknowledged,v.counts.closed,v.counts.total].every(safeCount)||
    v.counts.open+v.counts.acknowledged+v.counts.closed!==v.counts.total||
    billingRequestMatchCount(v.counts,filter.status)!==v.matched||!Array.isArray(v.items))return fail();
  if((invoiceId?(!canRead||v.invoice?.id!==invoiceId||!positiveText(v.invoice.number)):v.invoice!==null)||
    (transaction?(!invoiceId||v.transaction?.id!==transaction.id||v.transaction?.kind!==transaction.kind):v.transaction!==null))return fail();
  const offset=(filter.page-1)*billingRequestPageSize;
  if(v.items.length!==Math.max(0,Math.min(billingRequestPageSize,v.matched-offset))||
    new Set(v.items.map(item=>item?.id)).size!==v.items.length||v.items.some(item=>!item||!positiveText(item.id)||!positiveText(item.subject)||
      item.category!=="BILLING"||!["LOW","NORMAL","HIGH"].includes(item.priority)||!["OPEN","ACKNOWLEDGED","CLOSED"].includes(item.status)||
      (filter.status==="ACTIVE"?item.status==="CLOSED":filter.status!=="ALL"&&item.status!==filter.status)||
      !timestamp(item.submittedAt)||(filter.start&&new Date(item.submittedAt).toISOString().slice(0,10)<filter.start)||(filter.end&&new Date(item.submittedAt).toISOString().slice(0,10)>filter.end)||!nullableTimestamp(item.acknowledgedAt)||!nullableTimestamp(item.closedAt)||
      (item.customerResolution!==null&&typeof item.customerResolution!=="string")||
      (!canRead&&(item.billingInvoice!==undefined||item.billingTransaction!==undefined))||
      (item.billingInvoice!==undefined&&(!positiveText(item.billingInvoice?.id)||!positiveText(item.billingInvoice?.number)))||
      (item.billingTransaction!==undefined&&(!item.billingInvoice||!positiveText(item.billingTransaction?.id)||!["receipt","credit"].includes(item.billingTransaction?.kind)))||
      (invoiceId&&item.billingInvoice?.id!==invoiceId)||
      (transaction&&(item.billingTransaction?.id!==transaction.id||item.billingTransaction?.kind!==transaction.kind))))return fail();
}

export type AmendmentScope=ContractScope&{subscriptionId:string|null};
export function verifyAmendmentObservation(data:unknown,scope:AmendmentScope,page:number):void {
  const v=data as {filters:{status:string;subscriptionId:string|null;start:string|null;end:string|null};page:number;pageSize:number;total:number;
    summary:{total:number;pending:number;activated:number;cancelled:number};hasMore:boolean;observedAt:string;
    rows:{id:string;subscriptionId:string;currency:string;cadence:string;currentAllowance:number;requestedAllowance:number;
      currentRecurringCents:number;revisedRecurringCents:number;effectiveAt:string;activatedAt:string|null;cancelledAt:string|null}[]}|null;
  const fail=()=>{throw Error("Amendment response does not match the applied request.");};
  if(!v||!v.filters||v.filters.status!==scope.status||v.filters.subscriptionId!==scope.subscriptionId||
    v.filters.start!==(scope.start||null)||v.filters.end!==(scope.end||null)||v.page!==page||v.pageSize!==50||
    !timestamp(v.observedAt)||!safeCount(v.total)||!v.summary||
    ![v.summary.total,v.summary.pending,v.summary.activated,v.summary.cancelled].every(safeCount)||
    v.summary.pending+v.summary.activated+v.summary.cancelled!==v.summary.total||!Array.isArray(v.rows))return fail();
  const totals={ALL:v.summary.total,PENDING:v.summary.pending,ACTIVATED:v.summary.activated,CANCELLED:v.summary.cancelled};
  if(!Object.hasOwn(totals,scope.status)||totals[scope.status as keyof typeof totals]!==v.total)return fail();
  const offset=(page-1)*v.pageSize,expected=Math.max(0,Math.min(v.pageSize,v.total-offset));
  if(v.rows.length!==expected||v.hasMore!==(offset+expected<v.total)||new Set(v.rows.map(row=>row?.id)).size!==v.rows.length||
    v.rows.some(row=>!row||!positiveText(row.id)||!positiveText(row.subscriptionId)||
      (scope.subscriptionId!==null&&row.subscriptionId!==scope.subscriptionId)||!currency(row.currency)||
      !["MONTHLY","ANNUAL"].includes(row.cadence)||![row.currentAllowance,row.requestedAllowance,row.currentRecurringCents,row.revisedRecurringCents].every(safeCount)||
      !timestamp(row.effectiveAt)||!nullableTimestamp(row.activatedAt)||!nullableTimestamp(row.cancelledAt)||
      (scope.start&&row.effectiveAt.slice(0,10)<scope.start)||(scope.end&&row.effectiveAt.slice(0,10)>scope.end)||
      (scope.status!=="ALL"&&scope.status!==(row.cancelledAt?"CANCELLED":row.activatedAt?"ACTIVATED":"PENDING"))))return fail();
}

/** Staff activity contains account-specific references; never render a response
 * under a different account or applied filter, or derive an export from it. */
export function verifyPlatformActivityObservation(data:unknown,accountId:string,query:string,page:number):void {
  const params=new URLSearchParams(query);
  const v=data as {customerAccountId:string;filters:Record<string,string|null>;currencies:string[];
    data:{kind:string;page:number;pageSize:number;matchingRows:string;hasMore:boolean;
      rows:{id:string;invoiceId:string;invoiceNumber:string;currency:string;amountCents:number;netAmountCents:number;
        transactionAt:string;reversedAt:string|null;method:string|null;reference:string|null}[]};
    totals:{currency:string;transactionCount:string;originalCents:string;reversedCents:string;netCents:string}[]}|null;
  const fail=()=>{throw Error("Billing activity response does not match the applied request.");};
  const keys=["kind","currency","status","number","start","end","reference"];
  if(!v||v.customerAccountId!==accountId.toLowerCase()||!v.filters||keys.some(key=>v.filters[key]!==params.get(key))||
    !Array.isArray(v.currencies)||new Set(v.currencies).size!==v.currencies.length||v.currencies.some(c=>!currency(c))||
    !Array.isArray(v.totals)||!v.data||v.data.kind!==params.get("kind")||v.data.page!==page||v.data.pageSize!==50||
    !count(v.data.matchingRows)||!Array.isArray(v.data.rows))return fail();
  const total=BigInt(v.data.matchingRows),offset=BigInt((page-1)*50);
  const expected=total>offset?Number(total-offset>50n?50n:total-offset):0;
  if(v.data.rows.length!==expected||v.data.hasMore!==(offset+BigInt(expected)<total)||
    new Set(v.totals.map(t=>t?.currency)).size!==v.totals.length||
    v.totals.some(t=>!t||!currency(t.currency)||!v.currencies.includes(t.currency)||
      (params.has("currency")&&t.currency!==params.get("currency"))||![t.transactionCount,t.originalCents,t.reversedCents,t.netCents].every(count)||
      BigInt(t.transactionCount)===0n||BigInt(t.originalCents)!==BigInt(t.reversedCents)+BigInt(t.netCents))||
    v.totals.reduce((n,t)=>n+BigInt(t.transactionCount),0n)!==total)return fail();
  if(new Set(v.data.rows.map(row=>row?.id)).size!==v.data.rows.length||
    v.data.rows.some(row=>!row||!positiveText(row.id)||!positiveText(row.invoiceId)||!positiveText(row.invoiceNumber)||
      !currency(row.currency)||!v.totals.some(t=>t.currency===row.currency)||
      (params.has("currency")&&row.currency!==params.get("currency"))||(params.has("number")&&row.invoiceNumber!==params.get("number"))||
      !safeCount(row.amountCents)||!safeCount(row.netAmountCents)||row.netAmountCents!==(row.reversedAt?0:row.amountCents)||
      !timestamp(row.transactionAt)||!nullableTimestamp(row.reversedAt)||
      (params.get("status")==="RECORDED"&&row.reversedAt!==null)||(params.get("status")==="REVERSED"&&row.reversedAt===null)||
      (params.has("start")&&row.transactionAt.slice(0,10)<params.get("start")!)||(params.has("end")&&row.transactionAt.slice(0,10)>params.get("end")!)||
      (row.reference!==null&&typeof row.reference!=="string")))return fail();
}
