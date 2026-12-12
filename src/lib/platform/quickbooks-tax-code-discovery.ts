import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { getQuickBooksSandboxAccessToken } from "./quickbooks-credentials";

const taxCode=z.object({Id:z.string().regex(/^[0-9]{1,200}$/),Name:z.string().min(1).max(500),Active:z.boolean(),Taxable:z.boolean().optional()});
export async function discoverQuickBooksTaxCodes(context:PlatformAuthorizationContext,connectionId:string){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 z.string().uuid().parse(connectionId);
 const rows=await db.$queryRaw<Array<{realmId:string}>>`
 SELECT "realmId" FROM "CommercialAccountingConnection" WHERE "id"=${connectionId}::uuid AND "environment"='SANDBOX' AND "provider"='QUICKBOOKS_ONLINE'
 `;
 const realm=rows[0]?.realmId;
 if(!realm||!/^[0-9]{1,200}$/.test(realm))throw new Error("Invalid QuickBooks company");
 const token=await getQuickBooksSandboxAccessToken(context,connectionId);
 const url=new URL("https://sandbox-quickbooks.api.intuit.com");
 url.pathname="/v3/company/"+encodeURIComponent(realm)+"/query";
 url.searchParams.set("query","SELECT * FROM TaxCode MAXRESULTS 501");
 const response=await fetch(url,{headers:{Authorization:"Bearer "+token,Accept:"application/json"},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw new Error("QuickBooks tax code discovery unavailable");
 const result=z.object({QueryResponse:z.object({TaxCode:z.array(taxCode).optional()})}).parse(await response.json());
 const codes=result.QueryResponse.TaxCode??[];
 return {data:codes.slice(0,500).filter(c=>c.Active).map(c=>({id:c.Id,name:c.Name,taxable:c.Taxable??null,nonTaxableCandidate:c.Taxable===false})),truncated:codes.length>500};
}
