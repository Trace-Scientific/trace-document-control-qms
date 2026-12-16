import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { getQuickBooksSandboxAccessToken } from "./quickbooks-credentials";

const id=z.string().regex(/^[0-9]{1,200}$/);
const amount=z.number().finite().nonnegative().max(21474836.47);
const memo=z.object({Id:id,SyncToken:z.string().regex(/^[0-9]{1,100}$/),TxnDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),TotalAmt:amount,Balance:amount.optional(),RemainingCredit:amount.optional(),CustomerRef:z.object({value:id}),CurrencyRef:z.object({value:z.string().regex(/^[A-Z]{3}$/)}).optional(),LinkedTxn:z.array(z.object({TxnId:id,TxnType:z.string()})).max(500).optional(),Line:z.array(z.object({Amount:amount.optional(),DetailType:z.string().optional(),LinkedTxn:z.array(z.object({TxnId:id,TxnType:z.string()})).max(100).optional()})).max(500).optional()});
function normalize(m:z.infer<typeof memo>){
 return {externalCreditMemoId:m.Id,externalVersion:m.SyncToken,transactionDate:m.TxnDate,externalCustomerId:m.CustomerRef.value,currency:m.CurrencyRef?.value??null,totalAmount:m.TotalAmt,balance:m.Balance??null,remainingCredit:m.RemainingCredit??null,links:(m.LinkedTxn??[]).map(t=>({externalTransactionId:t.TxnId,transactionType:t.TxnType})),lines:(m.Line??[]).map(l=>({amount:l.Amount??null,detailType:l.DetailType??null,links:(l.LinkedTxn??[]).map(t=>({externalTransactionId:t.TxnId,transactionType:t.TxnType}))})),executionEnabled:false};
}
async function connection(context:PlatformAuthorizationContext,connectionId:string){
 requirePlatformAuthorization(context,{permission:"platform.subscription.manage"});
 if(process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED!=="true")throw new Error("Sandbox authorization disabled");
 z.string().uuid().parse(connectionId);
 const rows=await db.$queryRaw<Array<{realmId:string}>>`
 SELECT "realmId" FROM "CommercialAccountingConnection" WHERE "id"=${connectionId}::uuid AND "environment"='SANDBOX' AND "provider"='QUICKBOOKS_ONLINE'
 `;
 const realm=rows[0]?.realmId;
 if(!realm||!/^[0-9]{1,200}$/.test(realm))throw new Error("Sandbox connection unavailable");
 return {realm,token:await getQuickBooksSandboxAccessToken(context,connectionId)};
}
async function read(url:URL,token:string){
 const response=await fetch(url,{headers:{Authorization:"Bearer "+token,Accept:"application/json"},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw new Error("Credit memo retrieval unavailable");
 return response.json();
}
export async function discoverQuickBooksCreditMemos(context:PlatformAuthorizationContext,connectionId:string,startPosition=1){
 z.number().int().min(1).max(1000000).parse(startPosition);
 const {realm,token}=await connection(context,connectionId);
 if(!/^[0-9]{1,200}$/.test(realm))throw new Error("Invalid realm");
 const url=new URL("https://sandbox-quickbooks.api.intuit.com");
 url.pathname="/v3/company/"+encodeURIComponent(realm)+"/query";
 url.searchParams.set("query","SELECT * FROM CreditMemo ORDERBY Id STARTPOSITION "+startPosition+" MAXRESULTS 101");
 const result=z.object({QueryResponse:z.object({CreditMemo:z.array(memo).max(101).optional()})}).parse(await read(url,token));
 const rows=result.QueryResponse.CreditMemo??[];
 return {data:rows.slice(0,100).map(normalize),nextPosition:rows.length>100&&startPosition<=999900?startPosition+100:null};
}
export async function verifyQuickBooksCreditMemo(context:PlatformAuthorizationContext,connectionId:string,externalCreditMemoId:string){
 if(!/^[0-9]{1,200}$/.test(externalCreditMemoId))throw new Error("Invalid credit memo identifier");
 const {realm,token}=await connection(context,connectionId);
 if(!/^[0-9]{1,200}$/.test(realm))throw new Error("Invalid realm");
 const url=new URL("https://sandbox-quickbooks.api.intuit.com");
 url.pathname="/v3/company/"+encodeURIComponent(realm)+"/creditmemo/"+encodeURIComponent(externalCreditMemoId);
 const result=z.object({CreditMemo:memo}).parse(await read(url,token));
 if(result.CreditMemo.Id!==externalCreditMemoId)throw new Error("Credit memo identifier mismatch");
 return {...normalize(result.CreditMemo),connectionId,verifiedAt:new Date().toISOString()};
}
