import type { BillingReconciliation } from "@/lib/billing/client-reconciliation";
import type { StatementPeriodScope } from "./client-statement-panel";

const signed=(v:unknown):v is string=>typeof v==="string"&&/^-?\d+$/.test(v);
const count=(v:unknown):v is string=>typeof v==="string"&&/^\d+$/.test(v);
const currency=(v:unknown):v is string=>typeof v==="string"&&/^[A-Z]{3}$/.test(v);
const abs=(v:bigint)=>v<0n?-v:v;
const timestamp=(v:unknown)=>typeof v==="string"&&Number.isFinite(Date.parse(v));

/** The server calculates and authorizes the report. Refuse to enable source
 * links or export when the response does not describe the applied observation. */
export function verifyReconciliationObservation(body:unknown,period:StatementPeriodScope,page:number,customerAccountId?:string):BillingReconciliation{
  const envelope=body as {customerAccountId?:string;data?:BillingReconciliation}|null,v=envelope?.data;
  const fail=():never=>{throw Error("Reconciliation does not match the applied period or account.");};
  if(!v||(customerAccountId!==undefined&&envelope?.customerAccountId!==customerAccountId.toLowerCase())||
    v.start!==period.start||v.end!==period.end||v.currency!==period.currency||v.page!==page||v.scope!=="page"||
    v.basis!=="CURRENTLY_RECORDED_EFFECTIVE_UTC"||!timestamp(v.observedAt)||!Array.isArray(v.currencies)||!Array.isArray(v.exceptions)||
    new Set(v.currencies.map(r=>r?.currency)).size!==v.currencies.length)return fail();
  let total=0n;
  for(const r of v.currencies){
    if(!r||!currency(r.currency)||(period.currency!==null&&r.currency!==period.currency)||
      ![r.invoiceCount,r.exceptionCount,r.absoluteDifferenceCents,r.periodEventCount,r.lateRecordedCount].every(count)||
      ![r.openingCents,r.issuedCents,r.voidedCents,r.paymentCents,r.paymentReversalCents,r.creditCents,r.creditReversalCents,
        r.periodChangeCents,r.closingCents,r.laterChangeCents,r.eventBalanceCents,r.currentBalanceCents,r.differenceCents].every(signed))return fail();
    const [invoices,exceptions,absolute,events,late]=[r.invoiceCount,r.exceptionCount,r.absoluteDifferenceCents,r.periodEventCount,r.lateRecordedCount].map(BigInt);
    const [opening,issued,voided,payment,payReverse,credit,creditReverse,change,closing,later,all,current,difference]=[
      r.openingCents,r.issuedCents,r.voidedCents,r.paymentCents,r.paymentReversalCents,r.creditCents,r.creditReversalCents,
      r.periodChangeCents,r.closingCents,r.laterChangeCents,r.eventBalanceCents,r.currentBalanceCents,r.differenceCents].map(BigInt);
    if(invoices<1n||exceptions>invoices||late>events||absolute<abs(difference)||(exceptions===0n&&absolute!==0n)||
      (exceptions>0n&&absolute<exceptions)||issued<0n||voided>0n||payment>0n||payReverse<0n||credit>0n||creditReverse<0n||
      issued+voided+payment+payReverse+credit+creditReverse!==change||opening+change!==closing||closing+later!==all||all-current!==difference)return fail();
    total+=exceptions;
  }
  const offset=BigInt((page-1)*100),expected=total>offset?Number(total-offset>100n?100n:total-offset):0;
  if(v.exceptions.length!==expected||v.hasMore!==(offset+BigInt(expected)<total)||new Set(v.exceptions.map(r=>r?.invoiceId)).size!==v.exceptions.length)return fail();
  for(const row of v.exceptions){
    if(!row||typeof row.invoiceId!=="string"||!row.invoiceId||typeof row.invoiceNumber!=="string"||!row.invoiceNumber||
      !v.currencies.some(r=>r.currency===row.currency&&BigInt(r.exceptionCount)>0n)||
      !["ISSUED","VOIDED"].includes(row.status)||![row.eventBalanceCents,row.currentBalanceCents,row.differenceCents].every(signed)||
      BigInt(row.differenceCents)===0n||BigInt(row.eventBalanceCents)-BigInt(row.currentBalanceCents)!==BigInt(row.differenceCents))return fail();
  }
  for(const r of v.currencies){
    const rows=v.exceptions.filter(row=>row.currency===r.currency);
    const pageAbsolute=rows.reduce((sum,row)=>sum+abs(BigInt(row.differenceCents)),0n);
    if(BigInt(rows.length)>BigInt(r.exceptionCount)||pageAbsolute>BigInt(r.absoluteDifferenceCents))return fail();
    if(page===1&&!v.hasMore&&(BigInt(rows.length)!==BigInt(r.exceptionCount)||
      pageAbsolute!==BigInt(r.absoluteDifferenceCents)||rows.reduce((sum,row)=>sum+BigInt(row.differenceCents),0n)!==BigInt(r.differenceCents)))return fail();
  }
  return v;
}
