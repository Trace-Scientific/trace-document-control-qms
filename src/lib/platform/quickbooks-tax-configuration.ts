import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";

const configuration=z.object({connectionId:z.string().uuid(),treatment:z.enum(["NON_TAXABLE_CONFIRMED","TAX_REVIEW_REQUIRED"]),reason:z.string().trim().min(1).max(1000)}).strict();
export async function listQuickBooksTaxConfiguration(context:PlatformAuthorizationContext,connectionId:string){
 requirePlatformAuthorization(context,{permission:"platform.subscription.read"});
 z.string().uuid().parse(connectionId);
 return db.$queryRaw<Array<{treatment:string;reason:string;createdAt:Date}>>`
 SELECT t."treatment",t."reason",t."createdAt" FROM "CommercialAccountingInvoiceTaxConfiguration" t JOIN "CommercialAccountingConnection" a ON a."id"=t."connectionId"
 WHERE t."connectionId"=${connectionId}::uuid AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 `;
}
export async function saveQuickBooksTaxConfiguration(context:PlatformAuthorizationContext,input:z.infer<typeof configuration>){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true")throw new Error("Sandbox configuration disabled");
 const value=configuration.parse(input);
 return db.$transaction(async tx=>{
 const rows=await tx.$queryRaw<Array<{id:string}>>`
 SELECT a."id" FROM "CommercialAccountingConnection" a JOIN "CommercialAccountingCredential" c ON c."connectionId"=a."id"
 WHERE a."id"=${value.connectionId}::uuid AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE' AND c."refreshExpiresAt">CURRENT_TIMESTAMP FOR UPDATE OF c
 `;
 if(!rows.length)throw new Error("Authorized sandbox connection required");
 const count=await tx.$executeRaw`
 INSERT INTO "CommercialAccountingInvoiceTaxConfiguration" ("connectionId","treatment","reason","createdByIdentityId")
 VALUES (${value.connectionId}::uuid,${value.treatment},${value.reason},${context.platformIdentityId}::uuid) ON CONFLICT DO NOTHING
 `;
 if(count!==1)throw new Error("Existing tax configuration requires governed replacement");
 await tx.$executeRaw`
 INSERT INTO "PlatformAuditEvent" ("id","platformIdentityId","platformMembershipId","action","entityType","entityId","reason","metadata")
 VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,'accounting.tax.configured','CommercialAccountingConnection',${value.connectionId}::uuid,${value.reason},${JSON.stringify({treatment:value.treatment,environment:"SANDBOX"})}::jsonb)
 `;
 return {id:value.connectionId};
 });
}
