import {createHash} from "node:crypto";
import {describe,it,expect} from "vitest";
import {financialDownload} from "./financial-download";
import {pdfFinancialDownload} from "./financial-pdf";
import {financialExportScope,financialExportPaths as paths,financialExportHeaders as h,expectedFinancialFilename,countFinancialCsvRecords,verifyFinancialExport} from "./client-financial-export-scope";
import {attachFinancialExportReceipt} from "./client-financial-export-receipt";

const id="10000000-0000-4000-8000-000000000001",other="10000000-0000-4000-8000-000000000002";
const observedAt="2027-01-02T15:30:00.000Z";
const rows=[["Trace QMS","Scope test"],["Customer",'Customer "Quoted"\r\nSecond line'],["Credit","=1+1"]];
const href=paths.document+"?kind=invoice&id="+id;
async function issued(url=href,invoiceNumber?:string){
 const expected=expectedFinancialFilename(url,invoiceNumber);
 const response=expected.format==="pdf"?pdfFinancialDownload(expected.filename.replace(/\.pdf$/,".csv"),rows):financialDownload(expected.filename,rows);
 const [path,raw]=url.split("?");
 const receipt=await attachFinancialExportReceipt(response,{path,query:new URLSearchParams(raw),format:expected.format,recordCount:rows.length,observedAt});
 return {response,receipt};
}
describe("shared client financial export receipt",()=>{
 it("normalizes query ordering and the default format but binds the exact path, query and format",()=>{
  expect(financialExportScope(paths.document,new URLSearchParams("kind=invoice&id="+id),"csv")).toBe(financialExportScope(paths.document,new URLSearchParams("format=csv&id="+id+"&kind=invoice"),"csv"));
  expect(financialExportScope(paths.activity(id),new URLSearchParams("format=csv"),"csv")).not.toBe(financialExportScope(paths.activity(other),new URLSearchParams("format=csv"),"csv"));
  expect(()=>financialExportScope(paths.document,new URLSearchParams("kind=invoice&kind=receipt"),"csv")).toThrow();
  expect(()=>expectedFinancialFilename("https://other.example/"+href)).toThrow();
  expect(()=>expectedFinancialFilename(href+"#extra")).toThrow();
  expect(()=>expectedFinancialFilename(paths.activity(id)+"?format=csv")).toThrow();
  expect(()=>financialExportScope(paths.contracts,new URLSearchParams("format=pdf"),"pdf")).toThrow();
 });
 it.each([
  [href,"trace-qms-invoice.csv",undefined],
  [paths.document+"?kind=receipt&id="+id,"trace-qms-receipt.csv",undefined],
  [paths.document+"?kind=credit&id="+id,"trace-qms-credit-memo.csv",undefined],
  [paths.document+"?kind=subscription","trace-qms-subscription-capacity.csv",undefined],
  [paths.document+"?kind=aging&currency=EUR","trace-qms-aging-EUR.csv",undefined],
  [paths.document+"?kind=statement&start=2026-12-01&end=2026-12-31&currency=USD&scope=period","trace-qms-statement-USD-2026-12-01-to-2026-12-31.csv",undefined],
  [paths.document+"?kind=statement&start=2026-12-01&end=2026-12-31&page=2","trace-qms-statement-page-2.csv",undefined],
  [paths.amendments+"?status=ALL&subscriptionId="+id+"&format=csv","trace-qms-approved-seat-amendments.csv",undefined],
  [paths.contracts+"?status=ACTIVE&format=csv","trace-qms-subscription-contract-history.csv",undefined],
  [paths.schedule(id)+"?window=ALL&format=csv","trace-qms-contract-billing-schedule.csv",undefined],
  [paths.activity(id)+"?format=csv","trace-qms-invoice-123-activity.csv","123"],
  [paths.reconciliation+"?format=csv&start=2026-12-01&end=2026-12-31&currency=USD","trace-qms-reconciliation-2026-12-01-to-2026-12-31-USD.csv",undefined],
  [href+"&format=pdf","trace-qms-invoice.pdf",undefined],
 ] as const)("verifies bytes and scope of %s",async(url,filename,number)=>{
  const {response,receipt}=await issued(url,number);
  const result=await verifyFinancialExport(response.clone(),url,number);
  expect(result.filename).toBe(filename);
  expect(result.recordCount).toBe(rows.length);
  expect(result.observedAt).toBe(observedAt);
  expect(receipt.sha256).toBe(createHash("sha256").update(new Uint8Array(await response.arrayBuffer())).digest("hex"));
  expect(receipt.scopeSha256).toBe(createHash("sha256").update(expectedFinancialFilename(url,number).scope).digest("hex"));
  expect(receipt.exportByteCount).toBe(result.blob.size);
 });
 it("rejects wrong record, contract, format, period, currency, page and filename",async()=>{
  for(const [source,target,number] of [
   [href,href.replace(id,other),undefined],
   [paths.schedule(id)+"?format=csv",paths.schedule(other)+"?format=csv",undefined],
   [paths.activity(id)+"?format=csv",paths.activity(other)+"?format=csv","123"],
   [href,href+"&format=pdf",undefined],
   [paths.amendments+"?status=ALL&format=csv",paths.amendments+"?status=ACTIVATED&format=csv",undefined],
   [paths.document+"?kind=aging&currency=EUR",paths.document+"?kind=aging&currency=USD",undefined],
   [paths.document+"?kind=statement&start=2026-12-01&end=2026-12-31&page=2",paths.document+"?kind=statement&start=2026-12-01&end=2026-12-31&page=3",undefined],
  ] as const){
   const {response}=await issued(source,number);
   await expect(verifyFinancialExport(response,target,number)).rejects.toThrow();
  }
  const {response}=await issued(href);response.headers.set("content-disposition",'attachment; filename="wrong.csv"');
  await expect(verifyFinancialExport(response,href)).rejects.toThrow();
 });
 it.each([h.scope,h.content,h.records,h.bytes,h.observedAt])("rejects a missing receipt header %s",async(header)=>{
  const {response}=await issued(href);response.headers.delete(header);await expect(verifyFinancialExport(response,href)).rejects.toThrow();
 });
 it("rejects bad byte/record counts, modified bytes, truncated body and an invalid calendar observation",async()=>{
  const {response}=await issued(href);
  const payload=await response.text(),headers=response.headers;
  for(const [key,value] of [[h.records,"4"],[h.bytes,"1"],[h.bytes,"999999999"],[h.content,"c".repeat(64)],[h.observedAt,"2027-99-99T15:30:00.000Z"]]){
   const altered=new Headers(headers);altered.set(key,value);
   await expect(verifyFinancialExport(new Response(payload,{headers:altered}),href)).rejects.toThrow();
  }
  await expect(verifyFinancialExport(new Response(payload.replace("Customer","Consumer"),{headers}),href)).rejects.toThrow();
  await expect(verifyFinancialExport(new Response(payload.slice(0,-1),{headers}),href)).rejects.toThrow();
  expect(countFinancialCsvRecords(payload)).toBe(3);
  expect(countFinancialCsvRecords('"x"\r\n\r\n')).toBe(2);
 });
 it.each(['"x"\n','"bad","unfinished','unquoted\r\n','"x","y"\r\n"','"x"\r\n\r'])("rejects malformed CSV: %s",csv=>expect(()=>countFinancialCsvRecords(csv)).toThrow());
 it("rejects a response with internally valid hashes of non-CSV or non-PDF bytes",async()=>{
  for(const format of ["csv","pdf"] as const){
   const url=href+"&format="+format,filename=expectedFinancialFilename(url).filename;
   const response=new Response("not a financial document",{headers:{"content-disposition":'attachment; filename="'+filename+'"',"content-type":format==="csv"?"text/csv":"application/pdf"}});
   await attachFinancialExportReceipt(response,{path:paths.document,query:new URLSearchParams(url.split("?")[1]),format,recordCount:1,observedAt});
   await expect(verifyFinancialExport(response,url)).rejects.toThrow();
  }
 });
});
