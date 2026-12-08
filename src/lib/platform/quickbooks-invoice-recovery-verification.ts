import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization,type PlatformAuthorizationContext } from "./authorization";
import { getQuickBooksSandboxAccessToken } from "./quickbooks-credentials";
const externalId=z.string().regex(/^[0-9]{1,200}$/);
export const invoiceRecoveryVerificationInput=z.object({connectionId:z.string().uuid(),jobId:z.string().uuid(),externalInvoiceId:externalId}).strict();
const invoiceSchema=z.object({Invoice:z.object({Id:externalId,SyncToken:z.string().regex(/^[0-9]{1,100}$/),DocNumber:z.string(),CustomerRef:z.object({value:externalId}),CurrencyRef:z.object({value:z.string()}).optional(),TxnDate:z.string(),DueDate:z.string(),TotalAmt:z.number().finite(),Balance:z.number().finite().optional(),TxnTaxDetail:z.object({TotalTax:z.number().finite()}).optional(),Line:z.array(z.object({Amount:z.number().finite().optional(),DetailType:z.string(),SalesItemLineDetail:z.object({ItemRef:z.object({value:externalId}),TaxCodeRef:z.object({value:z.string()}).optional()}).optional()})).max(500)})});
export async function verifyInvoiceRecoveryCandidate(context:PlatformAuthorizationContext,input:z.infer<typeof invoiceRecoveryVerificationInput>){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true")throw new Error("Sandbox inspection disabled");
 const v=invoiceRecoveryVerificationInput.parse(input);
 const rows=await db.$queryRaw<Array<{realmId:string;invoiceNumber:string;externalCustomerId:string;externalItemId:string;externalTaxCodeId:string|null;amountCents:number;issuedDate:string;dueDate:string;localEligible:boolean;mappingConflict:boolean}>>`
 SELECT a."realmId",p."invoiceNumber"::text,p."externalCustomerId",p."externalItemId",p."externalTaxCodeId",p."amountCents",
 (p."issuedAt" AT TIME ZONE 'UTC')::date::text AS "issuedDate",(p."dueAt" AT TIME ZONE 'UTC')::date::text AS "dueDate",
 (i."status"='ISSUED' AND i."currency"='USD' AND i."baseAmountCents"=p."amountCents" AND i."invoiceNumber"=p."invoiceNumber" AND i."issuedAt"=p."issuedAt" AND i."dueAt"=p."dueAt"
 AND NOT EXISTS(SELECT 1 FROM "CommercialPayment" x WHERE x."invoiceId"=i."id")
 AND NOT EXISTS(SELECT 1 FROM "CommercialInvoiceCredit" x WHERE x."invoiceId"=i."id")) AS "localEligible",
 EXISTS(SELECT 1 FROM "CommercialAccountingInvoiceMap" m WHERE m."invoiceId"=i."id" OR (m."connectionId"=j."connectionId" AND m."externalInvoiceId"=${v.externalInvoiceId})) AS "mappingConflict"
 FROM "CommercialAccountingSyncJob" j JOIN "CommercialAccountingConnection" a ON a."id"=j."connectionId"
 JOIN "CommercialAccountingInvoiceExportApproval" p ON p."jobId"=j."id"
 JOIN "CommercialInvoice" i ON i."id"=p."invoiceId"
 WHERE j."id"=${v.jobId}::uuid AND j."connectionId"=${v.connectionId}::uuid AND j."status"='REVIEW_REQUIRED' AND j."operation"='INVOICE_EXPORT'
 AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 `;
 const source=rows[0];if(!source)throw new Error("Invoice recovery candidate unavailable");
 const realm=source.realmId,recordId=v.externalInvoiceId;
 if(!/^[0-9]{1,200}$/.test(realm)||!/^[0-9]{1,200}$/.test(recordId))throw new Error("Invalid identifier");
 const token=await getQuickBooksSandboxAccessToken(context,v.connectionId);
 const url=new URL("https://sandbox-quickbooks.api.intuit.com");
 url.pathname="/v3/company/"+encodeURIComponent(realm)+"/invoice/"+encodeURIComponent(recordId);
 const response=await fetch(url,{headers:{Authorization:"Bearer "+token,Accept:"application/json"},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw new Error("External invoice verification unavailable");
 const {Invoice:i}=invoiceSchema.parse(await response.json());
 const blockers:string[]=[];
 const check=(ok:boolean,code:string)=>{if(!ok)blockers.push(code);};
 const exact=(n:number|undefined)=>n!==undefined&&Math.abs(n*100-source.amountCents)<0.000001;
 check(i.Id===recordId,"EXTERNAL_ID_MISMATCH");
 check(i.DocNumber==="TQ-"+source.invoiceNumber,"DOCUMENT_NUMBER_MISMATCH");
 check(i.CustomerRef.value===source.externalCustomerId,"CUSTOMER_MISMATCH");
 check(i.CurrencyRef?.value==="USD","CURRENCY_MISMATCH");
 check(i.TxnDate===source.issuedDate&&i.DueDate===source.dueDate,"DATE_MISMATCH");
 check(exact(i.TotalAmt),"AMOUNT_MISMATCH");
 check(exact(i.Balance),"EXTERNAL_SETTLEMENT_REVIEW_REQUIRED");
 check(i.TxnTaxDetail?.TotalTax===0,"TAX_NOT_VERIFIED");
 const lines=i.Line.filter(l=>l.DetailType==="SalesItemLineDetail");
 check(lines.length===1&&exact(lines[0]?.Amount)&&lines[0]?.SalesItemLineDetail?.ItemRef.value===source.externalItemId&&source.externalTaxCodeId!==null&&lines[0]?.SalesItemLineDetail?.TaxCodeRef?.value===source.externalTaxCodeId&&i.Line.every(l=>l.DetailType==="SalesItemLineDetail"||l.DetailType==="SubTotalLineDetail"),"LINE_MISMATCH");
 check(source.localEligible===true,"LOCAL_SOURCE_CHANGED");
 check(!source.mappingConflict,"MAPPING_CONFLICT");
 return {id:v.jobId,externalInvoiceId:i.Id,externalVersion:i.SyncToken,documentNumber:i.DocNumber,amount:i.TotalAmt,balance:i.Balance??null,blockers,fieldsMatch:blockers.length===0,verifiedAt:new Date().toISOString(),outcomeProven:false,adoptionEnabled:false,retryEnabled:false};
}
