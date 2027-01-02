import {createHash} from "node:crypto";
import {financialExportHeaders,financialExportMaxBytes,financialExportMaxRecords,financialExportScope,type FinancialExportFormat} from "./client-financial-export-scope";

/** Attach delivery evidence before the transaction records its audit event.
 * The record count includes formatted header and summary records, not just ledger rows.
 */
export async function attachFinancialExportReceipt(response:Response,input:{
 path:string;query:URLSearchParams;format:FinancialExportFormat;recordCount:number;observedAt:string;
}){
 const bytes=new Uint8Array(await response.clone().arrayBuffer());
 if(bytes.byteLength<1||bytes.byteLength>financialExportMaxBytes||!Number.isInteger(input.recordCount)||
    input.recordCount<1||input.recordCount>financialExportMaxRecords)throw Error("Financial export exceeds delivery limits.");
 const sha256=createHash("sha256").update(bytes).digest("hex");
 const scopeSha256=createHash("sha256").update(financialExportScope(input.path,input.query,input.format)).digest("hex");
 const exportObservedAt=new Date(input.observedAt).toISOString();
 response.headers.set("Vary","Cookie");
 response.headers.set(financialExportHeaders.content,sha256);
 response.headers.set(financialExportHeaders.scope,scopeSha256);
 response.headers.set(financialExportHeaders.records,String(input.recordCount));
 response.headers.set(financialExportHeaders.bytes,String(bytes.byteLength));
 response.headers.set(financialExportHeaders.observedAt,exportObservedAt);
 return {sha256,scopeSha256,exportRecordCount:input.recordCount,exportByteCount:bytes.byteLength,exportObservedAt};
}
