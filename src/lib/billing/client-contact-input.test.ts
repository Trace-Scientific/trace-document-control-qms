import {describe,it,expect} from "vitest";
import {billingContactsInput, transferPrimaryBillingContact, type BillingContact} from "./client-contact-input";
const contact={name:"Demo Accounts",email:"accounts@example.test",phone:null,purpose:"PRIMARY"};
describe("billing contact input",()=>{
 it("accepts a versioned replacement",()=>expect(billingContactsInput.safeParse({contacts:[contact],expectedVersion:0}).success).toBe(true));
 it("allows clearing contacts",()=>expect(billingContactsInput.safeParse({contacts:[],expectedVersion:2}).success).toBe(true));
 it.each([
 {contacts:[contact,{...contact,email:"other@example.test"}],expectedVersion:0},
 {contacts:[{...contact,purpose:"INVOICE_COPY"},{...contact,email:"ACCOUNTS@example.test",purpose:"INVOICE_COPY"}],expectedVersion:0},
 {contacts:[contact],expectedVersion:-1},
 {contacts:[contact],expectedVersion:0,customerAccountId:"other"},
 {contacts:[{...contact,email:"invalid"}],expectedVersion:0}
 ])("rejects invalid replacements %o",input=>expect(billingContactsInput.safeParse(input).success).toBe(false));
});

describe("primary billing contact transfer", () => {
 const primary: BillingContact = { ...contact, purpose: "PRIMARY" };
 const accountsPayable: BillingContact = { ...primary, email: "payable@example.test", purpose: "ACCOUNTS_PAYABLE" };

 it("swaps purposes without dropping recipients or modifying their details", () => {
   const original = [primary, accountsPayable];
   expect(transferPrimaryBillingContact(original, 1)).toEqual([
     { ...primary, purpose: "ACCOUNTS_PAYABLE" },
     { ...accountsPayable, purpose: "PRIMARY" },
   ]);
   expect(original[0].purpose).toBe("PRIMARY");
 });

 it("rejects a transfer if the previous primary would duplicate an existing recipient and purpose", () => {
   const duplicate = { ...accountsPayable, email: " ACCOUNTS@example.test " };
   expect(transferPrimaryBillingContact([primary, accountsPayable, duplicate], 1)).toBeNull();
 });

 it("points duplicate validation to the matching email field", () => {
   const input = billingContactsInput.safeParse({ expectedVersion: 1, contacts: [accountsPayable, accountsPayable] });
   expect(input.error?.issues[0].path).toEqual(["contacts", 1, "email"]);
 });
});
