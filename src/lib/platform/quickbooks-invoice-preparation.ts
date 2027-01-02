import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";

export async function inspectQuickBooksInvoiceExport(context:PlatformAuthorizationContext,connectionId:string,invoiceId:string){
 requirePlatformAuthorization(context,{permission:"platform.subscription.read"});
 z.string().uuid().parse(connectionId);z.string().uuid().parse(invoiceId);
 const rows=await db.$queryRaw<Array<{id:string;invoiceNumber:string;customerAccountId:string;status:string;currency:string;baseAmountCents:number;issuedAt:Date|null;dueAt:Date|null;externalCustomerId:string|null;externalItemId:string|null;externalInvoiceId:string|null;credentialAvailable:boolean;hasPayments:boolean;hasCredits:boolean;jobStatus:string|null;taxTreatment:string|null;externalTaxCodeId:string|null;taxConfigurationRevision:number|null}>>`
 SELECT i."id",i."invoiceNumber"::text,i."customerAccountId",i."status",i."currency",i."baseAmountCents",i."issuedAt",i."dueAt",
 cm."externalCustomerId",im."externalItemId",iv."externalInvoiceId",
 COALESCE(c."refreshExpiresAt">CURRENT_TIMESTAMP,false) AS "credentialAvailable",
 EXISTS (SELECT 1 FROM "CommercialPayment" p WHERE p."invoiceId"=i."id") AS "hasPayments",
 EXISTS (SELECT 1 FROM "CommercialInvoiceCredit" cr WHERE cr."invoiceId"=i."id") AS "hasCredits",
 j."status" AS "jobStatus", tax."treatment" AS "taxTreatment",tax."externalTaxCodeId",tax."revision" AS "taxConfigurationRevision"
 FROM "CommercialInvoice" i CROSS JOIN "CommercialAccountingConnection" a
 LEFT JOIN "CommercialAccountingCredential" c ON c."connectionId"=a."id"
 LEFT JOIN "CommercialAccountingCustomerMap" cm ON cm."connectionId"=a."id" AND cm."customerAccountId"=i."customerAccountId"
 LEFT JOIN "CommercialAccountingItemMap" im ON im."connectionId"=a."id" AND im."purpose"='SUBSCRIPTION_SERVICE'
 LEFT JOIN "CommercialAccountingInvoiceMap" iv ON iv."connectionId"=a."id" AND iv."invoiceId"=i."id"
 LEFT JOIN "CommercialAccountingEffectiveTaxConfiguration" tax ON tax."connectionId"=a."id"
 LEFT JOIN "CommercialAccountingSyncJob" j ON j."connectionId"=a."id" AND j."operation"='INVOICE_EXPORT' AND j."sourceKey"=i."id"::text
 WHERE i."id"=${invoiceId}::uuid AND a."id"=${connectionId}::uuid AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 `;
 const invoice=rows[0];
 if(!invoice)throw new Error("Invoice or sandbox connection unavailable");
 const blockers:string[]=[];
 if(invoice.status!=="ISSUED"||!invoice.issuedAt||!invoice.dueAt)blockers.push("ISSUED_INVOICE_REQUIRED");
 if(invoice.currency!=="USD")blockers.push("UNSUPPORTED_CURRENCY");
 if(invoice.baseAmountCents<=0)blockers.push("POSITIVE_AMOUNT_REQUIRED");
 if(!invoice.externalCustomerId)blockers.push("CUSTOMER_MAPPING_REQUIRED");
 if(!invoice.externalItemId)blockers.push("SERVICE_ITEM_MAPPING_REQUIRED");
 if(!invoice.credentialAvailable)blockers.push("CONNECTION_AUTHORIZATION_REQUIRED");
 if(invoice.externalInvoiceId)blockers.push("ALREADY_MAPPED");
 if(invoice.jobStatus)blockers.push("EXPORT_REQUEST_EXISTS");
 if(invoice.hasPayments||invoice.hasCredits)blockers.push("HISTORICAL_SETTLEMENT_REVIEW_REQUIRED");
 if(!invoice.taxTreatment)blockers.push("TAX_TREATMENT_NOT_CONFIGURED");
 else if(invoice.taxTreatment!=="NON_TAXABLE_CONFIRMED")blockers.push("TAX_REVIEW_REQUIRED");
 if(!invoice.externalTaxCodeId)blockers.push("TAX_CODE_MAPPING_REQUIRED");
 return {id:invoice.id,invoice,preparationEligible:blockers.length===0,blockers,executionEnabled:false,executionBlockers:["INVOICE_LEVEL_TAX_VERIFICATION_REQUIRED","EXTERNAL_EXPORT_NOT_ENABLED"]};
}
