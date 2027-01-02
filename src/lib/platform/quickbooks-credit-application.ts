import { z } from "zod";
import { db } from "../db";
import { sha256Json } from "../reporting/report-integrity";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { getQuickBooksSandboxAccessToken } from "./quickbooks-credentials";
import { verifyQuickBooksCreditMemo } from "./quickbooks-credit-discovery";

const id=z.string().regex(/^[0-9]{1,200}$/);
const payment=z.object({Id:id,SyncToken:z.string().regex(/^[0-9]{1,100}$/),CustomerRef:z.object({value:id}),CurrencyRef:z.object({value:z.string()}).optional(),TotalAmt:z.number().finite().nonnegative(),UnappliedAmt:z.number().finite().nonnegative().optional(),Line:z.array(z.object({Amount:z.number().finite().nonnegative(),LinkedTxn:z.array(z.object({TxnId:id,TxnType:z.string()})).max(100).optional()})).max(500)});
export async function inspectCreditApplicationEvidence(context:PlatformAuthorizationContext,connectionId:string,externalCreditMemoId:string,externalPaymentId:string){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(!/^[0-9]{1,200}$/.test(externalPaymentId))throw new Error("Invalid application transaction identifier");
 const memo=await verifyQuickBooksCreditMemo(context,connectionId,externalCreditMemoId);
 const rows=await db.$queryRaw<Array<{realmId:string}>>`
 SELECT "realmId" FROM "CommercialAccountingConnection" WHERE "id"=${connectionId}::uuid AND "environment"='SANDBOX' AND "provider"='QUICKBOOKS_ONLINE'
 `;
 const realm=rows[0]?.realmId;
 if(!realm||!/^[0-9]{1,200}$/.test(realm))throw new Error("Sandbox connection unavailable");
 const token=await getQuickBooksSandboxAccessToken(context,connectionId);
 const url=new URL("https://sandbox-quickbooks.api.intuit.com");
 url.pathname="/v3/company/"+encodeURIComponent(realm)+"/payment/"+encodeURIComponent(externalPaymentId);
 const response=await fetch(url,{headers:{Authorization:"Bearer "+token,Accept:"application/json"},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw new Error("Credit application evidence unavailable");
 const p=z.object({Payment:payment}).parse(await response.json()).Payment;
 if(p.Id!==externalPaymentId)throw new Error("Application transaction identifier mismatch");
 const blockers:string[]=[];
 if(p.CustomerRef.value!==memo.externalCustomerId)blockers.push("CUSTOMER_MISMATCH");
 if(p.CurrencyRef?.value!=="USD"||memo.currency!=="USD")blockers.push("CURRENCY_UNVERIFIED");
 if(p.TotalAmt!==0||p.UnappliedAmt!==0)blockers.push("MIXED_OR_UNVERIFIED_PAYMENT");
 const links=p.Line.flatMap(l=>(l.LinkedTxn??[]).map(t=>({type:t.TxnType,id:t.TxnId,amount:l.Amount})));
 const credits=links.filter(l=>l.type==="CreditMemo");
 const invoices=links.filter(l=>l.type==="Invoice");
 if(credits.length!==1||credits[0]?.id!==memo.externalCreditMemoId||invoices.length!==1||links.length!==2||p.Line.length!==2||p.Line.some(l=>l.LinkedTxn?.length!==1))blockers.push("AMBIGUOUS_APPLICATION");
 if(credits[0]?.amount!==memo.totalAmount||invoices[0]?.amount!==memo.totalAmount||memo.remainingCredit!==0)blockers.push("APPLICATION_AMOUNT_UNVERIFIED");
 if(memo.totalAmount<=0||Math.abs(memo.totalAmount*100-Math.round(memo.totalAmount*100))>0.000001)blockers.push("INVALID_CREDIT_AMOUNT");
 // Provider-specific application semantics must be validated in sandbox before enabling approval.
 return {memo,application:{externalPaymentId:p.Id,externalVersion:p.SyncToken,externalCustomerId:p.CustomerRef.value,currency:p.CurrencyRef?.value??null,totalAmount:p.TotalAmt,unappliedAmount:p.UnappliedAmt??null,lineCount:p.Line.length,links,sourceDigest:sha256Json(p)},candidateInvoiceId:invoices.length===1?invoices[0].id:null,blockers,providerValidationRequired:true,preparationEligible:false,executionEnabled:false,verifiedAt:new Date().toISOString()};
}
