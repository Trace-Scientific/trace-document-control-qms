import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { getQuickBooksSandboxAccessToken } from "./quickbooks-credentials";
import { matchQuickBooksPayment } from "./quickbooks-payment-matching";

const id=z.string().regex(/^[0-9]{1,200}$/);
const amount=z.number().finite().nonnegative().max(21474836.47);
const paymentSchema=z.object({Id:id,SyncToken:z.string().regex(/^[0-9]{1,100}$/),TxnDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),TotalAmt:amount,UnappliedAmt:amount.optional(),CustomerRef:z.object({value:id}),CurrencyRef:z.object({value:z.string().regex(/^[A-Z]{3}$/)}).optional(),Line:z.array(z.object({Amount:amount,LinkedTxn:z.array(z.object({TxnId:id,TxnType:z.string()})).max(100).optional()})).max(500).optional()});
export async function verifyQuickBooksPayment(context:PlatformAuthorizationContext,connectionId:string,externalPaymentId:string){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true")throw new Error("Sandbox authorization disabled");
 z.string().uuid().parse(connectionId);
 if(!/^[0-9]{1,200}$/.test(externalPaymentId))throw new Error("Invalid payment identifier");
 const rows=await db.$queryRaw<Array<{realmId:string}>>`
 SELECT "realmId" FROM "CommercialAccountingConnection" WHERE "id"=${connectionId}::uuid AND "environment"='SANDBOX' AND "provider"='QUICKBOOKS_ONLINE'
 `;
 const realm=rows[0]?.realmId;
 if(!realm||!/^[0-9]{1,200}$/.test(realm))throw new Error("Sandbox connection unavailable");
 const token=await getQuickBooksSandboxAccessToken(context,connectionId);
 const url=new URL("https://sandbox-quickbooks.api.intuit.com");
 url.pathname="/v3/company/"+encodeURIComponent(realm)+"/payment/"+encodeURIComponent(externalPaymentId);
 const response=await fetch(url,{headers:{Authorization:"Bearer "+token,Accept:"application/json"},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw new Error("Payment verification unavailable");
 const p=z.object({Payment:paymentSchema}).parse(await response.json()).Payment;
 if(p.Id!==externalPaymentId)throw new Error("Payment identifier mismatch");
 const payment={externalPaymentId:p.Id,transactionDate:p.TxnDate,externalCustomerId:p.CustomerRef.value,currency:p.CurrencyRef?.value??null,totalAmount:p.TotalAmt,unappliedAmount:p.UnappliedAmt??null,lines:(p.Line??[]).map(l=>({amount:l.Amount,links:(l.LinkedTxn??[]).map(t=>({externalTransactionId:t.TxnId,transactionType:t.TxnType}))}))};
 const matching=await matchQuickBooksPayment(context,connectionId,payment);
 const [latestApproval]=await db.$queryRaw<{id:string;revision:number;withdrawn:boolean}[]>`
 SELECT "id","revision","withdrawn" FROM "CommercialAccountingPaymentApproval" WHERE "connectionId"=${connectionId}::uuid AND "externalPaymentId"=${externalPaymentId} ORDER BY "revision" DESC LIMIT 1
 `;
 return {connectionId,payment,latestApproval:latestApproval??null,externalVersion:p.SyncToken,verifiedAt:new Date().toISOString(),matching};
}
