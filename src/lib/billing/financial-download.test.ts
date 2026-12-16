import { describe,it,expect } from "vitest";
import { financialCsv,financialDownload } from "./financial-download";

describe("financial downloads",()=>{
 it("escapes quotes and preserves column boundaries",()=>{
 expect(financialCsv([["A, B",'A"B',null]])).toBe('"A, B","A""B",""\r\n');
 });
 it.each(["=1+1","+SUM(A1)","-1+2","@SUM(A1)","  =1","\ttext","\rtext"])("neutralizes spreadsheet formulas: %s",value=>{
 expect(financialCsv([[value]])).toBe('"\''+value+'"\r\n');
 });
 it("preserves UTC timestamps",()=>{
 expect(financialCsv([[new Date("2026-12-01T00:00:00Z")]])).toBe('"2026-12-01T00:00:00.000Z"\r\n');
 });
 it("returns private attachment headers",async()=>{
 const response=financialDownload("trace-qms-invoice.csv",[["Trace QMS"]]);
 expect(response.headers.get("cache-control")).toBe("private, no-store");
 expect(response.headers.get("content-disposition")).toBe('attachment; filename="trace-qms-invoice.csv"');
 expect(response.headers.get("x-content-type-options")).toBe("nosniff");
 expect(await response.text()).toBe('"Trace QMS"\r\n');
 });
});
