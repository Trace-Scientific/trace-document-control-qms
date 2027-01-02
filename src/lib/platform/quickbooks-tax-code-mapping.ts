import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { discoverQuickBooksTaxCodes } from "./quickbooks-tax-code-discovery";

export const taxCodeMappingInput=z.object({connectionId:z.string().uuid(),externalTaxCodeId:z.string().regex(/^[0-9]{1,200}$/),expectedName:z.string().min(1).max(500),reason:z.string().trim().min(1).max(1000)}).strict();
export async function listQuickBooksTaxCodeMappings(context:PlatformAuthorizationContext,connectionId:string){
 requirePlatformAuthorization(context,{permission:"platform.subscription.read"});
 z.string().uuid().parse(connectionId);
 return db.$queryRaw<Array<{externalTaxCodeId:string;externalTaxCodeName:string;reason:string;createdAt:Date}>>`
 SELECT m."externalTaxCodeId",m."externalTaxCodeName",m."mappingReason" AS "reason",m."mappedAt" AS "createdAt" FROM "CommercialAccountingEffectiveTaxConfiguration" m JOIN "CommercialAccountingConnection" a ON a."id"=m."connectionId"
 WHERE m."externalTaxCodeId" IS NOT NULL AND m."connectionId"=${connectionId}::uuid AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 `;
}
export async function saveQuickBooksTaxCodeMapping(context:PlatformAuthorizationContext,input:z.infer<typeof taxCodeMappingInput>){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true")throw new Error("Sandbox configuration disabled");
 const v=taxCodeMappingInput.parse(input);
 const codes=await discoverQuickBooksTaxCodes(context,v.connectionId);
 const selected=codes.data.find(c=>c.id===v.externalTaxCodeId&&c.name===v.expectedName&&c.taxable===false);
 if(!selected)throw new Error("Non-taxable code unavailable or changed");
 return db.$transaction(async tx=>{
 const rows=await tx.$queryRaw<Array<{id:string}>>`
 SELECT a."id" FROM "CommercialAccountingConnection" a JOIN "CommercialAccountingCredential" c ON c."connectionId"=a."id"
 JOIN "CommercialAccountingInvoiceTaxConfiguration" t ON t."connectionId"=a."id"
 WHERE a."id"=${v.connectionId}::uuid AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE' AND c."refreshExpiresAt">CURRENT_TIMESTAMP AND t."treatment"='NON_TAXABLE_CONFIRMED' FOR UPDATE OF c
 `;
 if(!rows.length)throw new Error("Authorized sandbox and confirmed tax configuration required");
 const count=await tx.$executeRaw`
 INSERT INTO "CommercialAccountingTaxCodeMap" ("connectionId","externalTaxCodeId","externalTaxCodeName","reason","createdByIdentityId")
 VALUES (${v.connectionId}::uuid,${selected.id},${selected.name},${v.reason},${context.platformIdentityId}::uuid) ON CONFLICT DO NOTHING
 `;
 if(count!==1)throw new Error("Existing tax code mapping requires governed replacement");
 await tx.$executeRaw`
 INSERT INTO "PlatformAuditEvent" ("id","actorIdentityId","actorMembershipId","action","entityType","entityId","reason","metadata")
 VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,'accounting.tax.code.mapped','CommercialAccountingConnection',${v.connectionId}::uuid,${v.reason},${JSON.stringify({externalTaxCodeId:selected.id,externalTaxCodeName:selected.name,environment:"SANDBOX"})}::jsonb)
 `;
 return {id:v.connectionId};
 });
}
