import {describe,it,expect} from "vitest";
import {historyExportInput,historyInput} from "./client-history";
import {canonicalHistoryScope,historyExportScope,parseHistoryScope} from "./client-history-scope";
describe("customer history filters",()=>{
 it("accepts exact invoice number and overdue filter",()=>expect(historyInput.parse({number:"1005",status:"OVERDUE"})).toEqual({number:"1005",status:"OVERDUE",kind:"INVOICES",page:1}));
 it("shares history filters while rejecting pagination for an export", () => {
   expect(historyExportInput.parse({ kind: "PAYMENTS", currency: "USD", number: "1005", start: "2026-12-01" }))
     .toEqual({ kind: "PAYMENTS", currency: "USD", number: "1005", start: "2026-12-01" });
   expect(historyExportInput.safeParse({ page: 2 }).success).toBe(false);
   expect(historyExportInput.safeParse({ kind: "CREDITS", status: "PAID" }).success).toBe(false);
 });
 it.each([
   { kind: "INVOICES", start: "2024-02-29", end: "2024-02-29" },
   { kind: "PAYMENTS", start: "2026-01-01" },
   { kind: "CREDITS", end: "2026-02-01" },
 ])("accepts dates for %o", input => expect(historyInput.parse(input)).toMatchObject(input));
 it.each([
   { start: "2026-02-29" }, { end: "0000-01-01" }, { start: "2026-02-01T00:00:00Z" },
   { start: "2026-02-01", end: "2026-01-31" },
 ])("rejects invalid dates %o", input => expect(historyInput.safeParse(input).success).toBe(false));
 it.each(["PAYMENTS", "CREDITS"])("accepts recorded and reversed status for %s", kind => {
   expect(historyInput.parse({ kind, status: "RECORDED" })).toMatchObject({ kind, status: "RECORDED" });
   expect(historyExportInput.parse({ kind, status: "REVERSED", currency: "USD" }))
     .toEqual({ kind, status: "REVERSED", currency: "USD" });
 });
 it.each(["PAYMENTS", "CREDITS"])("scopes %s pages and CSV to the same invoice ID", kind => {
   const filters = { kind, invoiceId: "b11d8713-5f75-4d98-a510-01b0d0547974", status: "REVERSED" };
   expect(historyInput.parse({ ...filters, page: 2 })).toEqual({ ...filters, page: 2 });
   expect(historyExportInput.parse(filters)).toEqual(filters);
   expect(historyInput.safeParse({ ...filters, invoiceId: "invalid" }).success).toBe(false);
 });
 it.each(["INVOICES","PAYMENTS","CREDITS"])("preserves an exact contract scope for %s pages and both exports",kind=>{
   const scope={kind,subscriptionId:"b11d8713-5f75-4d98-a510-01b0d0547974",currency:"USD"};
   expect(historyInput.parse({...scope,page:2})).toEqual({...scope,page:2});
   expect(historyExportInput.parse(scope)).toEqual(scope);
   expect(historyInput.safeParse({...scope,subscriptionId:"invalid"}).success).toBe(false);
 });
 it("uses the same due-date range for history and CSV", () => {
   const filters = { kind: "INVOICES", status: "OUTSTANDING", dueStart: "2026-12-31", dueEnd: "2027-01-01" };
   expect(historyInput.parse(filters)).toEqual({ ...filters, page: 1 });
   expect(historyExportInput.parse(filters)).toEqual(filters);
 });
 it.each([
   { kind: "PAYMENTS", dueStart: "2026-12-01" },
   { kind: "CREDITS", dueEnd: "2026-12-01" },
   { dueStart: "2026-12-31", dueEnd: "2026-12-30" },
   { dueEnd: "2026-02-29" },
 ])("rejects invalid due-date filters %o", filters => {
   expect(historyInput.safeParse(filters).success).toBe(false);
   expect(historyExportInput.safeParse(filters).success).toBe(false);
 });
 it("allows due-date sorting only for invoices", () => {
   expect(historyExportInput.parse({ sort: "DUE_ASC" })).toEqual({ kind: "INVOICES", sort: "DUE_ASC" });
   expect(historyInput.safeParse({ kind: "CREDITS", sort: "DUE_ASC" }).success).toBe(false);
   expect(historyExportInput.safeParse({ kind: "PAYMENTS", sort: "DUE_ASC" }).success).toBe(false);
   expect(historyInput.safeParse({ sort: "UNKNOWN" }).success).toBe(false);
 });
 it("rejects a reversal filter on invoice history", () =>
   expect(historyInput.safeParse({ kind: "INVOICES", status: "REVERSED" }).success).toBe(false));
 it("accepts a currency and a supported invoice aging range", () =>
   expect(historyInput.parse({ currency: "EUR", agingBucket: "DAYS_31_60" }))
     .toEqual({ currency: "EUR", agingBucket: "DAYS_31_60", kind: "INVOICES", page: 1 }));
 it("keeps the aging filter when no currency is selected, including for CSV exports", () => {
   const filter = { kind: "INVOICES", agingBucket: "DAYS_31_60", sort: "DUE_ASC" };
   expect(historyInput.parse(filter)).toEqual({ ...filter, page: 1 });
   expect(historyExportInput.parse(filter)).toEqual(filter);
 });
 it.each([
   { currency: "usd", agingBucket: "CURRENT" },
   { currency: "USD", agingBucket: "invalid" }, { kind: "CREDITS", currency: "USD", agingBucket: "CURRENT" },
 ])("rejects an invalid aging filter %o", input => expect(historyInput.safeParse(input).success).toBe(false));
 it.each([{status:"UNKNOWN"},{kind:"PAYMENTS",status:"PAID"},{number:"1 OR 1=1"},{customerAccountId:"other"}])("rejects invalid filters %o",input=>expect(historyInput.safeParse(input).success).toBe(false));
 it("normalizes equivalent filter order and UUID casing and separates export formats",()=>{
  const id="b11d8713-5f75-4d98-a510-01b0d0547974";
  const a=parseHistoryScope("currency=USD&invoiceId="+id.toUpperCase()+"&kind=INVOICES"),b=parseHistoryScope("kind=INVOICES&invoiceId="+id+"&currency=USD");
  expect(canonicalHistoryScope(a)).toBe(canonicalHistoryScope(b));
  expect(historyExportScope(a,"details")).not.toBe(historyExportScope(b,"totals"));
  expect(()=>parseHistoryScope("kind=INVOICES&kind=PAYMENTS")).toThrow();
  for(const page of ["0","01","1e2","1.5","10001",""])expect(historyInput.safeParse({page}).success).toBe(false);
 });
});
