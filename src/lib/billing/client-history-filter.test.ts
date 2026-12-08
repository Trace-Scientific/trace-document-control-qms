import {describe,it,expect} from "vitest";
import {historyInput} from "./client-history";
describe("customer history filters",()=>{
 it("accepts exact invoice number and overdue filter",()=>expect(historyInput.parse({number:"1005",status:"OVERDUE"})).toEqual({number:"1005",status:"OVERDUE",kind:"INVOICES",page:1}));
 it.each([{status:"UNKNOWN"},{kind:"PAYMENTS",status:"PAID"},{number:"1 OR 1=1"},{customerAccountId:"other"}])("rejects invalid filters %o",input=>expect(historyInput.safeParse(input).success).toBe(false));
});
