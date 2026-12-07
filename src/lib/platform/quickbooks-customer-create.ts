import { z } from "zod";

export async function createSandboxQuickBooksCustomer(input:{realmId:string;accessToken:string;requestId:string;displayName:string}){
 const realm=z.string().regex(/^[0-9]{1,200}$/).parse(input.realmId);
 const requestId=z.string().uuid().parse(input.requestId);
 const displayName=z.string().trim().min(1).max(100).parse(input.displayName);
 const url=new URL("https://sandbox-quickbooks.api.intuit.com/v3/company/"+realm+"/customer");
 url.searchParams.set("requestid",requestId);
 const response=await fetch(url,{
 method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000),
 headers:{Authorization:"Bearer "+input.accessToken,Accept:"application/json","Content-Type":"application/json"},
 body:JSON.stringify({DisplayName:displayName})
 });
 if(!response.ok)throw new Error("QuickBooks customer creation not confirmed");
 const {Customer}=z.object({Customer:z.object({Id:z.string().regex(/^[0-9]{1,200}$/),DisplayName:z.string(),Active:z.literal(true)})}).parse(await response.json());
 if(Customer.DisplayName!==displayName)throw new Error("QuickBooks customer identity requires review");
 return {id:Customer.Id,displayName:Customer.DisplayName};
}
