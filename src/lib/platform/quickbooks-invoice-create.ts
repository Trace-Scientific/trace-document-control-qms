import { z } from "zod";

const externalId=z.string().regex(/^[0-9]{1,200}$/);
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>{const d=new Date(v+"T00:00:00Z");return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v;});
const inputSchema=z.object({realmId:externalId,accessToken:z.string().min(1).max(16000),requestId:z.string().uuid(),customerId:externalId,itemId:externalId,invoiceNumber:z.string().regex(/^[0-9]{1,19}$/),amountCents:z.number().int().positive().max(2147483647),issuedDate:date,dueDate:date,nonTaxableCodeId:externalId}).strict();
export async function createSandboxQuickBooksInvoice(input:z.infer<typeof inputSchema>){
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true"||process.env.QBO_SANDBOX_INVOICE_EXECUTION_ENABLED!=="true")throw new Error("Sandbox invoice execution disabled");
 const v=inputSchema.parse(input);
 if(v.dueDate<v.issuedDate)throw new Error("Invalid invoice dates");
 const realm=v.realmId;
 if(!/^[0-9]{1,200}$/.test(realm))throw new Error("Invalid company");
 const url=new URL("https://sandbox-quickbooks.api.intuit.com");
 url.pathname="/v3/company/"+encodeURIComponent(realm)+"/invoice";
 url.searchParams.set("requestid",v.requestId);
 const amount=v.amountCents/100;
 const docNumber="TQ-"+v.invoiceNumber;
 if(docNumber.length>21)throw new Error("Invoice number exceeds supported length");
 const response=await fetch(url,{method:"POST",headers:{Authorization:"Bearer "+v.accessToken,Accept:"application/json","Content-Type":"application/json"},body:JSON.stringify({DocNumber:docNumber,CustomerRef:{value:v.customerId},CurrencyRef:{value:"USD"},TxnDate:v.issuedDate,DueDate:v.dueDate,Line:[{Amount:amount,DetailType:"SalesItemLineDetail",SalesItemLineDetail:{ItemRef:{value:v.itemId},Qty:1,UnitPrice:amount,TaxCodeRef:{value:v.nonTaxableCodeId}}}]}),cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw new Error("External invoice outcome requires review");
 const parsed=z.object({Invoice:z.object({Id:externalId,DocNumber:z.string(),CustomerRef:z.object({value:externalId}),CurrencyRef:z.object({value:z.string()}),TxnDate:date,DueDate:date,TotalAmt:z.number(),TxnTaxDetail:z.object({TotalTax:z.number()}).optional(),Line:z.array(z.object({Amount:z.number().optional(),DetailType:z.string(),SalesItemLineDetail:z.object({ItemRef:z.object({value:externalId}),TaxCodeRef:z.object({value:z.string()})}).optional()}))})}).parse(await response.json()).Invoice;
 const lines=parsed.Line.filter(l=>l.DetailType==="SalesItemLineDetail");
 if(parsed.DocNumber!==docNumber||parsed.CustomerRef.value!==v.customerId||parsed.CurrencyRef.value!=="USD"||parsed.TxnDate!==v.issuedDate||parsed.DueDate!==v.dueDate||Math.round(parsed.TotalAmt*100)!==v.amountCents||(parsed.TxnTaxDetail?.TotalTax??0)!==0||lines.length!==1||Math.round((lines[0].Amount??-1)*100)!==v.amountCents||lines[0].SalesItemLineDetail?.ItemRef.value!==v.itemId||lines[0].SalesItemLineDetail?.TaxCodeRef.value!==v.nonTaxableCodeId)throw new Error("External invoice verification requires review");
 return {id:parsed.Id,docNumber:parsed.DocNumber};
}
