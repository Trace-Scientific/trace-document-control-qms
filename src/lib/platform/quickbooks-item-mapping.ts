import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { getQuickBooksSandboxAccessToken } from "./quickbooks-credentials";

const item=z.object({Id:z.string().regex(/^[0-9]{1,200}$/),Name:z.string().min(1).max(500),Active:z.boolean(),Type:z.string(),IncomeAccountRef:z.object({value:z.string().min(1)}).optional()});
export async function discoverQuickBooksServiceItems(context:PlatformAuthorizationContext,connectionId:string){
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
 url.searchParams.set("query","SELECT * FROM Item WHERE Active = true AND Type = 'Service' MAXRESULTS 501");
 const response=await fetch(url,{headers:{Authorization:"Bearer "+token,Accept:"application/json"},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw new Error("QuickBooks item discovery unavailable");
 const result=z.object({QueryResponse:z.object({Item:z.array(item).optional()})}).parse(await response.json());
 const items=result.QueryResponse.Item??[];
 return {data:items.slice(0,500).filter(i=>i.Active&&i.Type==="Service"&&i.IncomeAccountRef).map(i=>({id:i.Id,name:i.Name,incomeAccountId:i.IncomeAccountRef?.value})),truncated:items.length>500};
}
export async function mapQuickBooksServiceItem(context:PlatformAuthorizationContext,input:{connectionId:string;externalItemId:string;expectedName:string;reason:string}){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 const reason=z.string().trim().min(1).max(1000).parse(input.reason);
 const items=await discoverQuickBooksServiceItems(context,input.connectionId);
 const selected=items.data.find(i=>i.id===input.externalItemId&&i.name===input.expectedName);
 if(!selected)throw new Error("Service item unavailable or changed");
 return db.$transaction(async tx=>{
 const rows=await tx.$queryRaw<Array<{id:string}>>`
 SELECT a."id" FROM "CommercialAccountingConnection" a JOIN "CommercialAccountingCredential" c ON c."connectionId"=a."id"
 WHERE a."id"=${input.connectionId}::uuid AND a."environment"='SANDBOX' FOR UPDATE OF c
 `;
 if(!rows.length)throw new Error("Connection unavailable");
 const count=await tx.$executeRaw`
 INSERT INTO "CommercialAccountingItemMap" ("connectionId","purpose","externalItemId","externalItemName","createdByIdentityId")
 VALUES (${input.connectionId}::uuid,'SUBSCRIPTION_SERVICE',${selected.id},${selected.name},${context.platformIdentityId}::uuid)
 ON CONFLICT DO NOTHING
 `;
 if(count!==1)throw new Error("Service item already mapped; review existing configuration");
 await tx.$executeRaw`
 INSERT INTO "PlatformAuditEvent" ("id","platformIdentityId","platformMembershipId","action","entityType","entityId","reason","metadata")
 VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,'accounting.item.mapped','CommercialAccountingConnection',${input.connectionId}::uuid,${reason},${JSON.stringify({purpose:"SUBSCRIPTION_SERVICE",externalItemId:selected.id,incomeAccountId:selected.incomeAccountId})}::jsonb)
 `;
 return {id:input.connectionId};
 });
}
