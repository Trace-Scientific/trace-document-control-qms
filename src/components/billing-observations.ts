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
