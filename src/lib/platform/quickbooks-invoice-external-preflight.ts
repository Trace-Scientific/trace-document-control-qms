import { z } from "zod";
import type { InvoiceExecutionSnapshot } from "./quickbooks-invoice-preflight";

const id=z.string().regex(/^[0-9]{1,200}$/);
const active=z.object({Id:id,Active:z.literal(true)});
export async function verifySandboxInvoiceReferences(snapshot:InvoiceExecutionSnapshot,accessToken:string){
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true"||process.env.QBO_SANDBOX_INVOICE_EXECUTION_ENABLED!=="true")throw new Error("Sandbox invoice execution disabled");
 const realm=snapshot.realmId;
 if(!/^[0-9]{1,200}$/.test(realm))throw new Error("Invalid company");
 z.string().min(1).max(16000).parse(accessToken);
 async function read(kind:"customer"|"item"|"taxcode",recordId:string){
  if(!/^[0-9]{1,200}$/.test(recordId))throw new Error("Invalid reference");
  const url=new URL("https://sandbox-quickbooks.api.intuit.com");
  url.pathname="/v3/company/"+encodeURIComponent(realm)+"/"+kind+"/"+encodeURIComponent(recordId);
  const response=await fetch(url,{headers:{Authorization:"Bearer "+accessToken,Accept:"application/json"},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error("External reference verification unavailable");
  return response.json() as Promise<unknown>;
 }
 const [customerResponse,itemResponse,taxResponse]=await Promise.all([read("customer",snapshot.customerId),read("item",snapshot.itemId),read("taxcode",snapshot.taxCodeId)]);
 const customer=z.object({Customer:active.extend({CurrencyRef:z.object({value:z.literal("USD")}).optional()})}).parse(customerResponse).Customer;
 const item=z.object({Item:active.extend({Type:z.literal("Service"),IncomeAccountRef:z.object({value:id})})}).parse(itemResponse).Item;
 const tax=z.object({TaxCode:active.extend({Name:z.string(),Taxable:z.literal(false)})}).parse(taxResponse).TaxCode;
 if(customer.Id!==snapshot.customerId||item.Id!==snapshot.itemId||tax.Id!==snapshot.taxCodeId||tax.Name!==snapshot.taxCodeName)throw new Error("External invoice references changed");
 return {verified:true as const};
}
