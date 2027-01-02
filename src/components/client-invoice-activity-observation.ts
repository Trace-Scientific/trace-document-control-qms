import type { InvoiceActivity } from "@/lib/billing/client-invoice-activity";
import type { SettlementTarget } from "./client-settlement-detail";

export type InvoiceActivityView=Omit<InvoiceActivity,"events">&{events:(Omit<InvoiceActivity["events"][number],"effectiveAt"|"recordedAt">&{effectiveAt:string;recordedAt:string})[]};
type Event=InvoiceActivityView["events"][number];
const signed=(v:unknown):v is string=>typeof v==="string"&&/^-?\d+$/.test(v);
const count=(v:unknown):v is string=>typeof v==="string"&&/^\d+$/.test(v);
const stamp=(v:unknown):v is string=>typeof v==="string"&&Number.isFinite(Date.parse(v));
const identity=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const invoiceActivityLabels:Record<Event["kind"],string>={
  INVOICE_ISSUED:"Invoice issued",INVOICE_VOIDED:"Invoice voided",PAYMENT:"Payment received",PAYMENT_REVERSAL:"Payment reversed",
  CREDIT:"Credit applied",CREDIT_REVERSAL:"Credit reversed",
};
const eventSigns:Record<Event["kind"],number>={INVOICE_ISSUED:1,INVOICE_VOIDED:-1,PAYMENT:-1,PAYMENT_REVERSAL:1,CREDIT:-1,CREDIT_REVERSAL:1};
export function activitySettlementTarget(row:Event):SettlementTarget|null{
  if(!row.documentId)return null;
  const kind=row.kind==="PAYMENT"||row.kind==="PAYMENT_REVERSAL"?"receipt":row.kind==="CREDIT"||row.kind==="CREDIT_REVERSAL"?"credit":null;
  return kind?{kind,id:row.documentId,invoiceId:row.invoiceId,invoiceNumber:row.invoiceNumber}:null;
}
export function verifyInvoiceActivity(value:unknown,target:{id:string;invoiceNumber:string;currency:string},page:number):InvoiceActivityView{
  const v=value as InvoiceActivityView|null;
  const fail=():never=>{throw Error("Invoice activity does not match the requested invoice or page.");};
  if(!v||v.invoice?.id!==target.id.toLowerCase()||v.invoice.invoiceNumber!==target.invoiceNumber||v.invoice.currency!==target.currency||
    !["ISSUED","VOIDED"].includes(v.invoice.status)||!signed(v.invoice.currentBalanceCents)||BigInt(v.invoice.currentBalanceCents)<0n||
    (v.invoice.status==="VOIDED"&&BigInt(v.invoice.currentBalanceCents)!==0n)||!stamp(v.observedAt)||v.scope!=="page"||
    v.page!==page||v.pageSize!==50||!count(v.matchingEvents)||BigInt(v.matchingEvents)<1n||!signed(v.eventBalanceCents)||!signed(v.differenceCents)||
    BigInt(v.eventBalanceCents)-BigInt(v.invoice.currentBalanceCents)!==BigInt(v.differenceCents)||!Array.isArray(v.events))return fail();
  const total=BigInt(v.matchingEvents),offset=BigInt((page-1)*50),expected=total>offset?Number(total-offset>50n?50n:total-offset):0;
  if(v.events.length!==expected||v.hasMore!==(offset+BigInt(expected)<total)||new Set(v.events.map(e=>e?.id)).size!==v.events.length)return fail();
  let previous:Event|undefined;
  for(const row of v.events){
    if(!row||typeof row.id!=="string"||!row.id||row.invoiceId!==v.invoice.id||row.invoiceNumber!==v.invoice.invoiceNumber||row.currency!==v.invoice.currency||
      !Object.hasOwn(eventSigns,row.kind)||!stamp(row.effectiveAt)||!stamp(row.recordedAt)||!signed(row.amountCents)||!signed(row.runningBalanceCents)||
      BigInt(row.amountCents)*BigInt(eventSigns[row.kind])<0n||
      (row.kind==="INVOICE_ISSUED"||row.kind==="INVOICE_VOIDED"?row.documentId!==null:!identity(row.documentId)))return fail();
    if(previous&&(row.effectiveAt<previous.effectiveAt||(row.effectiveAt===previous.effectiveAt&&row.recordedAt<previous.recordedAt)||
      BigInt(previous.runningBalanceCents)+BigInt(row.amountCents)!==BigInt(row.runningBalanceCents)))return fail();
    previous=row;
  }
  if(page===1&&v.events.length&&v.events[0].runningBalanceCents!==v.events[0].amountCents)return fail();
  if(!v.hasMore&&previous&&BigInt(previous.runningBalanceCents)!==BigInt(v.eventBalanceCents))return fail();
  return v;
}
