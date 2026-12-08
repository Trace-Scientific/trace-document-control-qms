import type { NextRequest } from "next/server";
import { withClientBillingScope } from "./client-authorization";
export async function getClientPaymentAvailability(request:NextRequest){
 return withClientBillingScope(request,"billing.payment.manage",async(tx,scope)=>{
 const rows=await tx.$queryRaw<Array<{autopayEnabled:boolean;version:number}>>`
 SELECT "autopayEnabled","version" FROM "ClientPaymentPreference"
 WHERE "customerAccountId"=${scope.customerAccountId}::uuid
 `;
 return {onlinePaymentsAvailable:false,autopayAvailable:false,autopayEnabled:false,
 preferenceVersion:rows[0]?.version??0,paymentMethods:[],reason:"PAYMENT_PROVIDER_NOT_ACTIVATED"} as const;
 });
}
