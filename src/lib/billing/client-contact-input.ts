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

function contactPurposeKey(contact: BillingContact) {
  return contact.email.trim().toLowerCase() + ":" + contact.purpose;
}

export function transferPrimaryBillingContact(contacts: BillingContact[], index: number) {
  const target = contacts[index];
  if (!target || target.purpose === "PRIMARY") return null;
  const previous = contacts.findIndex(contact => contact.purpose === "PRIMARY");
  const next = contacts.map((contact, position) => {
    if (position === index) return { ...contact, purpose: "PRIMARY" as const };
    if (position === previous) return { ...contact, purpose: target.purpose };
    return contact;
  });
  return new Set(next.map(contactPurposeKey)).size === next.length ? next : null;
}

export const billingContactsInput=z.object({
 contacts:z.array(billingContactInput).max(20),
 expectedVersion:z.number().int().nonnegative()
}).strict().superRefine((value,ctx)=>{
 if(value.contacts.filter(c=>c.purpose==="PRIMARY").length>1)
 ctx.addIssue({code:"custom",message:"Only one primary billing contact is allowed"});
 const keys = new Set<string>();
 value.contacts.forEach((contact, index) => {
   const key = contactPurposeKey(contact);
   if (keys.has(key)) ctx.addIssue({ code: "custom", path: ["contacts", index, "email"], message: "Duplicate billing contacts are not allowed" });
   keys.add(key);
 });
});
