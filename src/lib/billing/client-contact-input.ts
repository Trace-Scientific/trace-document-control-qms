import { z } from "zod";
export const billingContactInput=z.object({
 name:z.string().trim().min(1).max(200),
 email:z.string().trim().email().max(254),
 phone:z.string().trim().max(60).nullable(),
 purpose:z.enum(["PRIMARY","ACCOUNTS_PAYABLE","INVOICE_COPY"])
}).strict();
export type BillingContact = z.infer<typeof billingContactInput>;

export const billingContactPurposeLabels: Record<BillingContact["purpose"], string> = {
  PRIMARY: "Primary",
  ACCOUNTS_PAYABLE: "Accounts payable",
  INVOICE_COPY: "Invoice copy",
};

export const billingContactsInput=z.object({
 contacts:z.array(billingContactInput).max(20),
 expectedVersion:z.number().int().nonnegative()
}).strict().superRefine((value,ctx)=>{
 if(value.contacts.filter(c=>c.purpose==="PRIMARY").length>1)
 ctx.addIssue({code:"custom",message:"Only one primary billing contact is allowed"});
 const keys=value.contacts.map(c=>c.email.toLowerCase()+":"+c.purpose);
 if(new Set(keys).size!==keys.length)
 ctx.addIssue({code:"custom",message:"Duplicate billing contacts are not allowed"});
});
