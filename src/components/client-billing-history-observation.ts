import {z} from "zod";
import {clientAgingBuckets} from "@/lib/billing/client-aging-buckets";
import {canonicalHistoryScope,historyExportInput,historyExportLimit,historyExportScope,historyCsvFilename,historyPageSize,parseHistoryScope,type HistoryFormat} from "@/lib/billing/client-history-scope";

// A result belongs to exactly the scope that requested it. Pagination and
// explicit refresh are part of that scope, not just the visible filters.
export type HistoryObservation<T> = {key:string;data:T};
export function billingHistoryRequestKey(query:string,page:number,refresh:number) {
  return JSON.stringify([query,page,refresh]);
}
export function matchingHistoryObservation<T>(observation:HistoryObservation<T>|null,key:string):T|null {
  return observation?.key===key?observation.data:null;
}
const id=z.uuid(),currency=z.string().regex(/^[A-Z]{3}$/),count=z.string().regex(/^(0|[1-9][0-9]*)$/),money=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const timestamp=z.iso.datetime(),number=z.string().regex(/^[0-9]{1,19}$/);
const common=z.object({id,subscriptionId:id,invoiceNumber:number,currency});
const invoice=common.extend({status:z.enum(["ISSUED","VOIDED"]),baseAmountCents:money,issuedAt:timestamp,dueAt:timestamp,
 voidedAt:timestamp.nullable(),periodStartsAt:timestamp,periodEndsAt:timestamp,paidCents:count,creditCents:count,remainingCents:count,
 settlementStatus:z.enum(["VOIDED","OPEN","PARTIAL","PAID","CREDITED","SETTLED","NO_BALANCE"]),overdue:z.boolean()}).strict();
const settlement=common.extend({invoiceId:id,amountCents:money.positive(),netAmountCents:money,transactionAt:timestamp,method:z.string().min(1).nullable(),reversedAt:timestamp.nullable()}).strict();
const invoiceTotals=z.object({currency,issuedCount:count,voidedCount:count,issuedCents:count,paidCents:count,creditCents:count,outstandingCents:count,overdueCents:count}).strict();
const settlementTotals=z.object({currency,transactionCount:count,originalCents:count,reversedCents:count,netCents:count}).strict();
const observation=z.object({filters:historyExportInput,observedAt:timestamp,page:z.number().int().min(1).max(10000),pageSize:z.literal(historyPageSize),matchingRows:count,hasMore:z.boolean()});
const historyPage=z.discriminatedUnion("kind",[
 observation.extend({kind:z.literal("INVOICES"),rows:z.array(invoice).max(historyPageSize),invoiceTotals:z.array(invoiceTotals)}).strict(),
 observation.extend({kind:z.literal("PAYMENTS"),rows:z.array(settlement).max(historyPageSize),totals:z.array(settlementTotals)}).strict(),
 observation.extend({kind:z.literal("CREDITS"),rows:z.array(settlement).max(historyPageSize),totals:z.array(settlementTotals)}).strict()
]);
const utcDay=(date:string)=>new Date(date).toISOString().slice(0,10);
const within=(day:string,start?:string,end?:string)=>(!start||day>=start)&&(!end||day<=end);
const dayDifference=(today:string,due:string)=>(Date.parse(today)-Date.parse(utcDay(due)))/86400000;
function unique(values:readonly string[]){return new Set(values).size===values.length;}
function aggregatesMatch(visible:bigint[],aggregate:bigint[],complete:boolean){return visible.every((n,i)=>complete?n===aggregate[i]:n<=aggregate[i]);}
function totalsMatch<T extends {currency:string}>(totals:T[],filterCurrency?:string){
 return unique(totals.map(t=>t.currency))&&totals.every(t=>!filterCurrency||t.currency===filterCurrency);
}

/** Reject wrong-scope, inconsistent or incomplete metadata before enabling actions. */
export function assertBillingHistoryPage(response:unknown,query:string,page:number){
 const fail=()=>{throw Error("Billing history response does not match the applied request. Refresh and retry.");};
 const parsed=historyPage.safeParse(response);
 if(!parsed.success)return fail();
 const v=parsed.data,filters=parseHistoryScope(query);
 if(v.kind!==filters.kind||v.page!==page||canonicalHistoryScope(v.filters)!==canonicalHistoryScope(filters))return fail();
 const offset=BigInt((page-1)*historyPageSize),total=BigInt(v.matchingRows),expected=total>offset?Number(total-offset>50n?50n:total-offset):0;
 if(v.rows.length!==expected||v.hasMore!==(offset+BigInt(expected)<total)||!unique(v.rows.map(r=>r.id)))return fail();
 const matchingRow=(row:z.infer<typeof common>)=>(!filters.subscriptionId||row.subscriptionId===filters.subscriptionId)&&(!filters.currency||row.currency===filters.currency)&&(!filters.number||row.invoiceNumber===filters.number);
 const today=utcDay(v.observedAt);
 if(v.kind==="INVOICES"){
  if(!totalsMatch(v.invoiceTotals,filters.currency)||v.invoiceTotals.reduce((n,t)=>n+BigInt(t.issuedCount)+BigInt(t.voidedCount),0n)!==total||
  v.invoiceTotals.some(t=>BigInt(t.issuedCount)+BigInt(t.voidedCount)===0n||
   BigInt(t.issuedCents)!==BigInt(t.paidCents)+BigInt(t.creditCents)+BigInt(t.outstandingCents)||BigInt(t.overdueCents)>BigInt(t.outstandingCents)))return fail();
  const bucket=clientAgingBuckets.find(b=>b.key===filters.agingBucket);
  for(const row of v.rows){
   const days=dayDifference(today,row.dueAt),remaining=BigInt(row.remainingCents),paid=BigInt(row.paidCents),credits=BigInt(row.creditCents);
   const isVoid=row.status==="VOIDED",base=BigInt(row.baseAmountCents);
   const state=isVoid?"VOIDED":remaining===0n&&credits>0n&&paid===0n?"CREDITED":remaining===0n&&credits>0n?"SETTLED":remaining===0n&&base===0n?"NO_BALANCE":remaining===0n?"PAID":paid+credits>0n?"PARTIAL":"OPEN";
   const rowOverdue=!isVoid&&remaining>0n&&days>0;
   if(!matchingRow(row)||filters.invoiceId&&row.id!==filters.invoiceId||!v.invoiceTotals.some(t=>t.currency===row.currency)||
    !within(utcDay(row.issuedAt),filters.start,filters.end)||!within(utcDay(row.dueAt),filters.dueStart,filters.dueEnd)||
    Date.parse(row.periodEndsAt)<=Date.parse(row.periodStartsAt)||Boolean(row.voidedAt)!==isVoid||
    remaining!==(isVoid?0n:base-paid-credits)||row.settlementStatus!==state||row.overdue!==rowOverdue||
    (filters.status==="OUTSTANDING"&&(isVoid||remaining===0n))||(filters.status==="OVERDUE"&&!rowOverdue)||
    (filters.status&&filters.status!=="OUTSTANDING"&&filters.status!=="OVERDUE"&&filters.status!==state)||
    (bucket&&(isVoid||remaining===0n||bucket.min!==null&&days<bucket.min||bucket.max!==null&&days>bucket.max)))return fail();
  }
  for(const t of v.invoiceTotals){
   const rows=v.rows.filter(r=>r.currency===t.currency),issued=rows.filter(r=>r.status==="ISSUED");
   const sums=[BigInt(issued.length),BigInt(rows.length-issued.length),issued.reduce((n,r)=>n+BigInt(r.baseAmountCents),0n),issued.reduce((n,r)=>n+BigInt(r.paidCents),0n),
    issued.reduce((n,r)=>n+BigInt(r.creditCents),0n),issued.reduce((n,r)=>n+BigInt(r.remainingCents),0n),issued.filter(r=>r.overdue).reduce((n,r)=>n+BigInt(r.remainingCents),0n)];
   if(!aggregatesMatch(sums,[t.issuedCount,t.voidedCount,t.issuedCents,t.paidCents,t.creditCents,t.outstandingCents,t.overdueCents].map(BigInt),BigInt(v.rows.length)===total))return fail();
  }
  for(let i=1;i<v.rows.length;i++){
   const previous=v.rows[i-1],current=v.rows[i],dueOrder=Date.parse(current.dueAt)-Date.parse(previous.dueAt);
   if(filters.sort==="DUE_ASC"&&dueOrder<0||(!filters.sort||dueOrder===0)&&Date.parse(current.issuedAt)>Date.parse(previous.issuedAt))return fail();
  }
 }else{
  if(!totalsMatch(v.totals,filters.currency)||v.totals.reduce((n,t)=>n+BigInt(t.transactionCount),0n)!==total||
   v.totals.some(t=>BigInt(t.transactionCount)===0n||BigInt(t.originalCents)!==BigInt(t.reversedCents)+BigInt(t.netCents)||
    filters.status==="RECORDED"&&BigInt(t.reversedCents)!==0n||filters.status==="REVERSED"&&BigInt(t.netCents)!==0n))return fail();
  for(const [index,row] of v.rows.entries()){
   if(!matchingRow(row)||filters.invoiceId&&row.invoiceId!==filters.invoiceId||!v.totals.some(t=>t.currency===row.currency)||
    !within(utcDay(row.transactionAt),filters.start,filters.end)||row.netAmountCents!==(row.reversedAt?0:row.amountCents)||
    (v.kind==="PAYMENTS"?row.method===null:row.method!==null)||
    (filters.status==="RECORDED"&&row.reversedAt!==null)||(filters.status==="REVERSED"&&row.reversedAt===null)||
    index>0&&Date.parse(row.transactionAt)>Date.parse(v.rows[index-1].transactionAt))return fail();
  }
  for(const t of v.totals){
   const rows=v.rows.filter(r=>r.currency===t.currency);
   const sums=[BigInt(rows.length),rows.reduce((n,r)=>n+BigInt(r.amountCents),0n),rows.filter(r=>!!r.reversedAt).reduce((n,r)=>n+BigInt(r.amountCents),0n),rows.reduce((n,r)=>n+BigInt(r.netAmountCents),0n)];
   if(!aggregatesMatch(sums,[t.transactionCount,t.originalCents,t.reversedCents,t.netCents].map(BigInt),BigInt(v.rows.length)===total))return fail();
  }

 }
 return v;
}

async function digest(data:ArrayBuffer|Uint8Array<ArrayBuffer>){
 return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",data)),n=>n.toString(16).padStart(2,"0")).join("");
}

/** The server recalculates each export; match exact filters and format, validate its receipt and actual bytes. */
export async function verifyBillingHistoryCsv(response:Response,query:string,format:HistoryFormat){
 const filters=parseHistoryScope(query),fileName=historyCsvFilename(filters.kind,format);
 const expected=response.headers.get("x-content-sha256")??"",rows=response.headers.get("x-billing-history-row-count")??"",observedAt=response.headers.get("x-billing-history-observed-at")??"";
 if(!response.ok||!response.headers.get("content-type")?.startsWith("text/csv")||
 response.headers.get("content-disposition")!==`attachment; filename="${fileName}"`||
 !/^[a-f0-9]{64}$/.test(expected)||!count.safeParse(rows).success||!timestamp.safeParse(observedAt).success||
 BigInt(rows)>BigInt(format==="details"?historyExportLimit:26**3)||
 response.headers.get("x-billing-history-scope-sha256")!==await digest(new TextEncoder().encode(historyExportScope(filters,format))))throw Error("Billing history export scope could not be verified.");
 const blob=await response.blob();
 if(await digest(await blob.arrayBuffer())!==expected)throw Error("Billing history export integrity check failed.");
 // Current history exports contain only fixed financial fields, UTC dates and
 // payment method labels, never free-form descriptions or embedded line breaks.
 const csv=await blob.text();
 if(!csv.endsWith("\r\n")||csv.split("\r\n").length-2!==Number(rows))throw Error("Billing history export row count could not be verified.");
 return {blob,fileName,rowCount:Number(rows),observedAt};
}

const balance=z.object({currency,invoiceCount:count,outstandingCents:count,overdueCents:count,dueSoonCents:count,netPaidCents:count,ytdNetPaidCents:count,netCreditCents:count,currentCents:count,days1to30Cents:count,days31to60Cents:count,days61to90Cents:count,days91to120Cents:count,over120Cents:count}).strict();
const overview=z.object({balances:z.array(balance),historyCurrencies:z.array(currency),agingBasis:z.literal("UTC_CALENDAR_DAY"),paymentBasis:z.literal("UNREVERSED_PAYMENTS_BY_RECEIPT_DATE"),observedAt:timestamp}).strict();
export type BillingOverview=z.infer<typeof overview>;
export function verifyBillingOverview(value:unknown):BillingOverview{
 const v=overview.safeParse(value);
 const fail=()=>{throw Error("Billing overview response is inconsistent. Refresh balances and retry.");};
 if(!v.success)return fail();
 const data=v.data;
 if(!unique(data.historyCurrencies)||!unique(data.balances.map(b=>b.currency))||data.balances.some(b=>
  !data.historyCurrencies.includes(b.currency)||BigInt(b.invoiceCount)===0n||
  BigInt(b.overdueCents)!==[b.days1to30Cents,b.days31to60Cents,b.days61to90Cents,b.days91to120Cents,b.over120Cents].reduce((n,c)=>n+BigInt(c),0n)||
  BigInt(b.outstandingCents)!==BigInt(b.currentCents)+BigInt(b.overdueCents)||BigInt(b.dueSoonCents)>BigInt(b.currentCents)||BigInt(b.ytdNetPaidCents)>BigInt(b.netPaidCents)))return fail();
 return data;
}
