import {describe,it,expect} from "vitest";
import {financialPdf,pdfFinancialDownload,UnsupportedPdfText} from "./financial-pdf";
const decode=(rows:unknown[][])=>new TextDecoder().decode(financialPdf(rows));
describe("native financial PDF",()=>{
 it("produces correct cross-reference offsets",()=>{
 const pdf=decode([["Trace QMS","Invoice"],["Customer","Example (Lab) \\ Inc"]]);
 expect(pdf.startsWith("%PDF-1.4\n")).toBe(true);
 expect(pdf).toContain("Example \\(Lab\\) \\\\ Inc");
 const start=Number(pdf.match(/startxref\n(\d+)/)?.[1]);
 expect(pdf.slice(start,start+4)).toBe("xref");
 const entries=pdf.slice(start).split("\n").slice(3).filter(line=>/^\d{10} 00000 n /.test(line));
 expect(entries.length).toBeGreaterThan(0);
 entries.forEach((line,i)=>expect(pdf.slice(Number(line.slice(0,10))).startsWith((i+1)+" 0 obj")).toBe(true));
 });
 it("paginates without dropping rows",()=>{
 const pdf=decode([["Trace QMS","Statement"],...Array.from({length:100},(_,i)=>["Transaction "+i])]);
 expect(pdf).toContain("/Count 5");
 expect(pdf).toContain("Transaction 99");
 expect(pdf).toContain("Page 5 of 5");
 });
 it("encodes accented names, punctuation, and currency symbols using WinAnsi", () => {
 const pdf = decode([["Trace QMS", "Invoice"], ["Customer", "Jose\u0301 — Laboratório (€)"]]);
 expect(pdf).toContain("/Encoding /WinAnsiEncoding");
 expect(pdf).toContain(String.raw`Jos\351 \227 Laborat\363rio \(\200\)`);
 const xref = Number(pdf.match(/startxref\n(\d+)/)?.[1]);
 expect(pdf.slice(xref, xref + 4)).toBe("xref");
 });
 it.each(["東京", "Invalid\u0000text"])("keeps the printable fallback for unsupported input", name => {
 expect(() => decode([["Trace QMS", "Invoice"], ["Customer", name]])).toThrow(UnsupportedPdfText);
 });
 it("sets private attachment headers",()=>{
 const r=pdfFinancialDownload("invoice.csv",[["Trace QMS","Invoice"]]);
 expect(r.headers.get("Content-Type")).toBe("application/pdf");
 expect(r.headers.get("Content-Disposition")).toBe("attachment; filename=invoice.pdf");
 expect(r.headers.get("Cache-Control")).toBe("private, no-store");
 });
});
