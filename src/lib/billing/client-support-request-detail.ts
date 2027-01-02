import {z} from "zod";
import type {BillingTransactionReference,HelpSupportBillingInvoice} from "../platform/help-support-request";

export type BillingRequestDetailTarget={
  id:string;invoice?:HelpSupportBillingInvoice;transaction?:BillingTransactionReference;
};
const uuid=z.uuid();
const timestamp=z.iso.datetime({offset:true});
const detailSchema=z.object({
  id:uuid,category:z.literal("BILLING"),subject:z.string().min(3).max(200),
  description:z.string().min(10).max(4000),priority:z.enum(["LOW","NORMAL","HIGH"]),
  status:z.enum(["OPEN","ACKNOWLEDGED","CLOSED"]),submittedAt:timestamp,
  acknowledgedAt:timestamp.nullable(),closedAt:timestamp.nullable(),
  customerResolution:z.string().max(1500).nullable(),
  billingInvoice:z.object({id:uuid,number:z.string().min(1)}).strict().optional(),
  billingTransaction:z.object({kind:z.enum(["receipt","credit"]),id:uuid}).strict().optional(),
}).strict();
export type BillingRequestDetail=z.infer<typeof detailSchema>;

export function billingRequestDetailQuery(target:BillingRequestDetailTarget){
  if(target.transaction&&!target.invoice)throw Error("Billing request transaction requires an invoice.");
  return new URLSearchParams({requestId:target.id,...(target.invoice?{invoiceId:target.invoice.id}:{}),
    ...(target.transaction?{transactionKind:target.transaction.kind,transactionId:target.transaction.id}:{})}).toString();
}

/** Fail closed on mismatched or unexpected fields before rendering a response. */
export function verifyBillingRequestDetail(value:unknown,target:BillingRequestDetailTarget):BillingRequestDetail{
  const result=detailSchema.safeParse(value),fail=()=>{throw Error("Billing request detail does not match the selected request. Refresh your billing history.");};
  if(!result.success)return fail();
  const row=result.data;
  if(row.id!==target.id||row.billingInvoice?.id!==target.invoice?.id||row.billingInvoice?.number!==target.invoice?.number||
    row.billingTransaction?.id!==target.transaction?.id||row.billingTransaction?.kind!==target.transaction?.kind||
    (row.billingTransaction&&!row.billingInvoice))return fail();
  // Only the customer-facing published response can appear; timestamps/status
  // come freshly from the shared authoritative request (not the selected row).
  return row;
}
