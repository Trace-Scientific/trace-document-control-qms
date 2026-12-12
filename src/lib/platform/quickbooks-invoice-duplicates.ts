import { z } from "zod";

const inputSchema=z.object({realmId:z.string().regex(/^[0-9]{1,200}$/),accessToken:z.string().min(1).max(16000),invoiceNumber:z.string().regex(/^[0-9]{1,19}$/)}).strict();
export async function inspectSandboxQuickBooksInvoiceDuplicates(input:z.infer<typeof inputSchema>){
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true")throw new Error("Sandbox authorization disabled");
 const v=inputSchema.parse(input);
 const realm=v.realmId;
 if(!/^[0-9]{1,200}$/.test(realm))throw new Error("Invalid company");
 const invoiceNumber=v.invoiceNumber;
 if(!/^[0-9]{1,19}$/.test(invoiceNumber))throw new Error("Invalid invoice number");
 const docNumber="TQ-"+invoiceNumber;
 if(docNumber.length>21)throw new Error("Invoice number exceeds supported length");
 const url=new URL("https://sandbox-quickbooks.api.intuit.com");
 url.pathname="/v3/company/"+encodeURIComponent(realm)+"/query";
 url.searchParams.set("query","SELECT * FROM Invoice WHERE DocNumber = '"+docNumber+"' MAXRESULTS 2");
 const response=await fetch(url,{headers:{Authorization:"Bearer "+v.accessToken,Accept:"application/json"},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw new Error("Duplicate inspection unavailable");
 const parsed=z.object({QueryResponse:z.object({Invoice:z.array(z.object({Id:z.string().regex(/^[0-9]{1,200}$/),DocNumber:z.string()})).optional(),totalCount:z.number().int().nonnegative().optional()})}).parse(await response.json()).QueryResponse;
 const matches=parsed.Invoice??[];
 if(matches.some(i=>i.DocNumber!==docNumber)||((parsed.totalCount??0)>0&&matches.length===0))throw new Error("Duplicate inspection response inconsistent");
 const resultsMayBeIncomplete = matches.length >= 2 || (parsed.totalCount ?? 0) > matches.length;
 return {docNumber,duplicateDetected:matches.length>0,externalInvoiceIds:matches.map(i=>i.Id),resultsMayBeIncomplete};
}
