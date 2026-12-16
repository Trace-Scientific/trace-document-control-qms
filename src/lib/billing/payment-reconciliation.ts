import {z} from "zod";
// Normalized events are accepted only after a future provider adapter verifies signatures.
export const settlementEvent=z.object({providerAccountId:z.string().min(1).max(200),providerPaymentId:z.string().min(1).max(200),providerEventId:z.string().min(1).max(200),requestId:z.string().uuid(),amountCents:z.number().int().positive().max(2147483647),currency:z.string().regex(/^[A-Z]{3}$/),status:z.enum(["PENDING","SETTLED","FAILED","REVERSED"])}).strict();
export type SettlementEvent=z.infer<typeof settlementEvent>;
export type ExpectedSettlement={providerAccountId:string;providerPaymentId:string;requestId:string;amountCents:number;currency:string};
export function assessSettlement(expected:ExpectedSettlement,event:unknown):"REVIEW"|"WAIT"|"MATCHED_FOR_REVIEW"{
 const parsed=settlementEvent.safeParse(event);if(!parsed.success)return "REVIEW";
 const e=parsed.data;
 if(e.providerAccountId!==expected.providerAccountId||e.providerPaymentId!==expected.providerPaymentId||e.requestId!==expected.requestId||e.amountCents!==expected.amountCents||e.currency!==expected.currency)return "REVIEW";
 if(e.status==="PENDING")return "WAIT";
 return e.status==="SETTLED"?"MATCHED_FOR_REVIEW":"REVIEW";
}
