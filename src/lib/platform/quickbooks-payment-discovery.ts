import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { getQuickBooksSandboxAccessToken } from "./quickbooks-credentials";

const id=z.string().regex(/^[0-9]{1,200}$/);
const amount=z.number().finite().nonnegative().max(21474836.47);
const payment=z.object({Id:id,TxnDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),TotalAmt:amount,UnappliedAmt:amount.optional(),CustomerRef:z.object({value:id}),CurrencyRef:z.object({value:z.string().regex(/^[A-Z]{3}$/)}).optional(),Line:z.array(z.object({Amount:amount,LinkedTxn:z.array(z.object({TxnId:id,TxnType:z.string()})).optional()})).optional()});
export async function discoverQuickBooksPayments(context:PlatformAuthorizationContext,connectionId:string,startPosition=1){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true")throw new Error("Sandbox authorization disabled");
 z.string().uuid().parse(connectionId);
 z.number().int().min(1).max(1000000).parse(startPosition);
 const connections=await db.$queryRaw<Array<{realmId:string}>>`
 SELECT "realmId" FROM "CommercialAccountingConnection" WHERE "id"=${connectionId}::uuid AND "environment"='SANDBOX' AND "provider"='QUICKBOOKS_ONLINE'
 `;
 const realm=connections[0]?.realmId;
 if(!realm||!/^[0-9]{1,200}$/.test(realm))throw new Error("Sandbox connection unavailable");
 const token=await getQuickBooksSandboxAccessToken(context,connectionId);
 const url=new URL("https://sandbox-quickbooks.api.intuit.com");
 url.pathname="/v3/company/"+encodeURIComponent(realm)+"/query";
 url.searchParams.set("query","SELECT * FROM Payment ORDERBY Id STARTPOSITION "+startPosition+" MAXRESULTS 101");
 const response=await fetch(url,{headers:{Authorization:"Bearer "+token,Accept:"application/json"},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw new Error("Payment discovery unavailable");
 const rows=z.object({QueryResponse:z.object({Payment:z.array(payment).optional()})}).parse(await response.json()).QueryResponse.Payment??[];
 return {data:rows.slice(0,100).map(p=>({externalPaymentId:p.Id,transactionDate:p.TxnDate,externalCustomerId:p.CustomerRef.value,currency:p.CurrencyRef?.value??null,totalAmount:p.TotalAmt,unappliedAmount:p.UnappliedAmt??null,lines:(p.Line??[]).map(l=>({amount:l.Amount,links:(l.LinkedTxn??[]).map(t=>({externalTransactionId:t.TxnId,transactionType:t.TxnType}))}))})),nextPosition:rows.length>100?startPosition+100:null};
}
