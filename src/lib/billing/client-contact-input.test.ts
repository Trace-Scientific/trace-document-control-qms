import {describe,it,expect} from "vitest";
import {billingContactsInput} from "./client-contact-input";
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
