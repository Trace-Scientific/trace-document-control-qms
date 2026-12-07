import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { getQuickBooksSandboxAccessToken } from "./quickbooks-credentials";

const externalId=z.string().regex(/^[0-9]{1,200}$/);
const uuid=z.string().uuid();
const customerSchema=z.object({Customer:z.object({Id:z.string(),DisplayName:z.string(),Active:z.boolean()})});

export async function inspectQuickBooksCustomer(context:PlatformAuthorizationContext,connectionId:string,customerId:string){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 uuid.parse(connectionId);externalId.parse(customerId);
 const rows=await db.$queryRaw<Array<{realmId:string}>>`
 SELECT "realmId" FROM "CommercialAccountingConnection" WHERE "id"=${connectionId}::uuid AND "environment"='SANDBOX' AND "provider"='QUICKBOOKS_ONLINE'
 `;
 const realm=externalId.parse(rows[0]?.realmId);
 const token=await getQuickBooksSandboxAccessToken(context,connectionId);
 if(!/^[0-9]{1,200}$/.test(realm)||!/^[0-9]{1,200}$/.test(customerId))throw new Error("Invalid QuickBooks identifier");
 const url=new URL("https://sandbox-quickbooks.api.intuit.com");
 url.pathname="/v3/company/"+encodeURIComponent(realm)+"/customer/"+encodeURIComponent(customerId);
 const response=await fetch(url,{
 headers:{Authorization:"Bearer "+token,Accept:"application/json"},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000)
 });
 if(!response.ok)throw new Error("QuickBooks customer lookup unavailable");
 const {Customer:customer}=customerSchema.parse(await response.json());
 if(customer.Id!==customerId||!customer.Active)throw new Error("QuickBooks customer unavailable or inactive");
 return {id:customer.Id,displayName:customer.DisplayName};
}

export async function mapQuickBooksCustomer(context:PlatformAuthorizationContext,input:{connectionId:string;customerAccountId:string;externalCustomerId:string;expectedDisplayName:string;reason:string}){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 uuid.parse(input.customerAccountId);
 const reason=z.string().trim().min(1).max(1000).parse(input.reason);
 const customer=await inspectQuickBooksCustomer(context,input.connectionId,input.externalCustomerId);
 if(customer.displayName!==input.expectedDisplayName)throw new Error("QuickBooks customer changed; review again");
 return db.$transaction(async tx=>{
 const eligible=await tx.$queryRaw<Array<{id:string}>>`
 SELECT a."id" FROM "CommercialAccountingConnection" a JOIN "CommercialAccountingCredential" c ON c."connectionId"=a."id"
 WHERE a."id"=${input.connectionId}::uuid AND a."environment"='SANDBOX' FOR UPDATE OF c
 `;
 if(!eligible.length)throw new Error("QuickBooks connection unavailable");
 const count=await tx.$executeRaw`
 INSERT INTO "CommercialAccountingCustomerMap" ("connectionId","customerAccountId","externalCustomerId")
 SELECT ${input.connectionId}::uuid,ca."id",${customer.id} FROM "CustomerAccount" ca WHERE ca."id"=${input.customerAccountId}::uuid
 ON CONFLICT DO NOTHING
 `;
 if(count!==1)throw new Error("Customer missing or already mapped; review existing mappings");
 await tx.$executeRaw`
 INSERT INTO "PlatformAuditEvent" ("id","platformIdentityId","platformMembershipId","action","entityType","entityId","reason","metadata")
 VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,'accounting.customer.mapped','CustomerAccount',${input.customerAccountId}::uuid,${reason},${JSON.stringify({connectionId:input.connectionId,externalCustomerId:customer.id})}::jsonb)
 `;
 return {id:input.customerAccountId};
 });
}

export async function searchQuickBooksCustomers(context:PlatformAuthorizationContext,connectionId:string,search:string){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 uuid.parse(connectionId);
 const term=z.string().trim().min(2).max(100).regex(/^[\p{L}\p{N} .,&-]+$/u).parse(search);
 const rows=await db.$queryRaw<Array<{realmId:string}>>`
 SELECT "realmId" FROM "CommercialAccountingConnection" WHERE "id"=${connectionId}::uuid AND "environment"='SANDBOX' AND "provider"='QUICKBOOKS_ONLINE'
 `;
 const realm=externalId.parse(rows[0]?.realmId);
 const token=await getQuickBooksSandboxAccessToken(context,connectionId);
 if(!/^[0-9]{1,200}$/.test(realm))throw new Error("Invalid QuickBooks company identifier");
 const url=new URL("https://sandbox-quickbooks.api.intuit.com");
 url.pathname="/v3/company/"+encodeURIComponent(realm)+"/query";
 url.searchParams.set("query","SELECT * FROM Customer WHERE Active = true AND DisplayName LIKE '%"+term+"%' MAXRESULTS 51");
 const response=await fetch(url,{headers:{Authorization:"Bearer "+token,Accept:"application/json"},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw new Error("QuickBooks customer search unavailable");
 const result=z.object({QueryResponse:z.object({Customer:z.array(z.object({Id:externalId,DisplayName:z.string(),Active:z.boolean()})).optional()})}).parse(await response.json());
 const customers=result.QueryResponse.Customer??[];
 return {data:customers.slice(0,50).filter(c=>c.Active).map(c=>({id:c.Id,displayName:c.DisplayName})),truncated:customers.length>50};
}
export async function listQuickBooksCustomerMappings(context:PlatformAuthorizationContext,connectionId:string){
 requirePlatformAuthorization(context,{permission:"platform.subscription.read"});
 uuid.parse(connectionId);
 return db.$queryRaw<Array<{customerAccountId:string;externalCustomerId:string;createdAt:Date}>>`
 SELECT "customerAccountId","externalCustomerId","createdAt" FROM "CommercialAccountingCustomerMap"
 WHERE "connectionId"=${connectionId}::uuid ORDER BY "createdAt" DESC,"customerAccountId" LIMIT 501
 `;
}
