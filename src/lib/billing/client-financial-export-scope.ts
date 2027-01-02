/** Shared, browser-safe receipt protocol for client financial document routes.
 * Scope binds the precise validated request, including path identity and format.
 * It is not authentication or a signed assertion of bank settlement. */
export const financialExportPaths={
  document:"/api/billing/download",
  amendments:"/api/billing/subscription/amendments",
  contracts:"/api/billing/subscription/contracts",
  reconciliation:"/api/billing/reconciliation",
  activity:(id:string)=>"/api/billing/invoices/"+id+"/activity",
  schedule:(id:string)=>"/api/billing/subscription/contracts/"+id+"/schedule",
} as const;
export type FinancialExportFormat="csv"|"pdf"|"print";
const uuid="[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
function permittedPath(path:string){
 return [financialExportPaths.document,financialExportPaths.amendments,financialExportPaths.contracts,financialExportPaths.reconciliation].some(p=>p===path)||
  new RegExp("^/api/billing/(?:invoices/"+uuid+"/activity|subscription/contracts/"+uuid+"/schedule)$").test(path);
}
export function financialExportScope(path:string,query:URLSearchParams,format:FinancialExportFormat){
 if(!permittedPath(path)||new Set(query.keys()).size!==query.size||query.has("format")&&query.get("format")!==format)
   throw Error("Invalid financial document scope.");
 if(path!==financialExportPaths.document&&format!=="csv")throw Error("Invalid financial document format.");
 const params=new URLSearchParams(query);params.set("format",format);params.sort();
 return path+"?"+params.toString();
}
export const financialExportMaxBytes=64*1024*1024;
// Includes heading, metadata and currency-summary records in addition to up to 10,000 business rows.
export const financialExportMaxRecords=50_000;
export const financialExportHeaders={
 content:"X-Content-SHA256",
 scope:"X-Billing-Download-Scope-SHA256",
 records:"X-Billing-Download-Record-Count",
 observedAt:"X-Billing-Download-Observed-At",
 bytes:"X-Billing-Download-Byte-Count",
} as const;
export function expectedFinancialFilename(href:string,invoiceNumber?:string):{scope:string;format:"csv"|"pdf";filename:string}{
 const [path,query,...rest]=href.split("?");
 if(rest.length||!query||href.includes("#")||!permittedPath(path))throw Error("Invalid financial document link.");
 const params=new URLSearchParams(query),format=params.get("format")??"csv";
 if(format!=="csv"&&format!=="pdf")throw Error("Invalid download format.");
 const scope=financialExportScope(path,params,format),currency=params.get("currency"),currencySuffix=currency?"-"+currency:"";
 let filename:string;
 if(path===financialExportPaths.document){
  switch(params.get("kind")){
   case "invoice":filename="trace-qms-invoice.csv";break;
   case "receipt":filename="trace-qms-receipt.csv";break;
   case "credit":filename="trace-qms-credit-memo.csv";break;
   case "subscription":filename="trace-qms-subscription-capacity.csv";break;
   case "aging":filename="trace-qms-aging"+currencySuffix+".csv";break;
   case "statement":filename="trace-qms-statement"+currencySuffix+(params.get("scope")==="period"?
    "-"+params.get("start")+"-to-"+params.get("end"):"-page-"+(params.get("page")??"1"))+".csv";break;
   default:throw Error("Invalid financial document kind.");
  }
 }else if(path===financialExportPaths.amendments)filename="trace-qms-approved-seat-amendments.csv";
 else if(path===financialExportPaths.contracts)filename="trace-qms-subscription-contract-history.csv";
 else if(path===financialExportPaths.reconciliation)filename="trace-qms-reconciliation-"+params.get("start")+"-to-"+params.get("end")+currencySuffix+".csv";
 else if(path.endsWith("/schedule"))filename="trace-qms-contract-billing-schedule.csv";
 else{
  if(!invoiceNumber||!/^\d{1,19}$/.test(invoiceNumber))throw Error("Exact invoice number required.");
  filename="trace-qms-invoice-"+invoiceNumber+"-activity.csv";
 }
 if(!/^trace-qms-[a-zA-Z0-9-]+\.csv$/.test(filename))throw Error("Invalid financial document name.");
 return {scope,format,filename:format==="pdf"?filename.replace(/\.csv$/,".pdf"):filename};
}

/** Count quoted CSV records, not physical lines; customer/module text can contain CR/LF and escaped quotes. */
export function countFinancialCsvRecords(csv:string){
 let i=0,records=0;
 while(i<csv.length){
  // Existing subscription format uses intentional empty records as section dividers.
  if(csv[i]==="\r"&&csv[i+1]==="\n"){
   i+=2;records++;
   if(records>financialExportMaxRecords)throw Error("Financial CSV exceeds the maximum record count.");
   continue;
  }
  while(true){
   if(csv[i++]!=='"')throw Error("Invalid financial CSV record.");
   let closed=false;
   while(i<csv.length){
    if(csv[i++]!=='"')continue;
    if(csv[i]==='"'){i++;continue;}
    closed=true;break;
   }
   if(!closed)throw Error("Incomplete financial CSV record.");
   if(csv[i]===","){i++;continue;}
   if(csv[i]!=="\r"||csv[i+1]!=="\n")throw Error("Invalid financial CSV separator.");
   i+=2;records++;
   if(records>financialExportMaxRecords)throw Error("Financial CSV exceeds the maximum record count.");
   break;
  }
 }
 return records;
}
const digest=async(data:Uint8Array<ArrayBuffer>|ArrayBuffer)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",data)),v=>v.toString(16).padStart(2,"0")).join("");
const integer=(v:string|null)=>v!==null&&/^(0|[1-9]\d*)$/.test(v)&&Number.isSafeInteger(Number(v))?Number(v):NaN;
export async function verifyFinancialExport(response:Response,href:string,invoiceNumber?:string){
 const {scope,filename,format}=expectedFinancialFilename(href,invoiceNumber);
 const h=response.headers,hash=h.get(financialExportHeaders.content)??"",observedAt=h.get(financialExportHeaders.observedAt)??"";
 const records=integer(h.get(financialExportHeaders.records)),byteCount=integer(h.get(financialExportHeaders.bytes));
 const disposition=h.get("content-disposition"),mediaType=h.get("content-type")?.split(";")[0].trim().toLowerCase();
 if(!response.ok||mediaType!==(format==="csv"?"text/csv":"application/pdf")||
   ![`attachment; filename="${filename}"`,`attachment; filename=${filename}`].includes(disposition??"")||
   !/^[a-f0-9]{64}$/.test(hash)||!Number.isInteger(records)||records<1||records>financialExportMaxRecords||
   !Number.isInteger(byteCount)||byteCount<1||byteCount>financialExportMaxBytes||
   !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(observedAt)||!Number.isFinite(Date.parse(observedAt))||new Date(observedAt).toISOString().slice(0,19)!==observedAt.slice(0,19)||
   h.get(financialExportHeaders.scope)!==await digest(new TextEncoder().encode(scope)))throw Error("Financial download scope or receipt could not be verified.");
 // Read at most the declared and capped byte count, even for a broken or
 // unexpectedly large response; never construct a download from partial data.
 const reader=response.body?.getReader();
 if(!reader)throw Error("Financial download body unavailable.");
 const received=new Uint8Array(byteCount);let offset=0;
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   if(offset+value.byteLength>byteCount){await reader.cancel();throw Error("Financial download byte count mismatch.");}
   received.set(value,offset);offset+=value.byteLength;
  }
 }finally{reader.releaseLock();}
 if(offset!==byteCount||await digest(received)!==hash)throw Error("Financial download integrity check failed.");
 const blob=new Blob([received],{type:mediaType});
 if(format==="csv"){
  if(countFinancialCsvRecords(await blob.text())!==records)throw Error("Financial CSV record count could not be verified.");
 }else{
  if(await blob.slice(0,8).text()!=="%PDF-1.4"||!(await blob.slice(-32).text()).trimEnd().endsWith("%%EOF"))throw Error("Invalid financial PDF.");
 }
 return {blob,filename,observedAt,recordCount:records};
}
