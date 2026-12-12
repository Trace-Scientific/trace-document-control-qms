/** Server-only provider boundary. No live adapter is registered. */
export type HostedPaymentInput={customerAccountId:string;invoiceId:string;amountCents:number;currency:string;idempotencyKey:string};
export type HostedPaymentSession={providerSessionId:string;checkoutUrl:string;expiresAt:string};
export interface PaymentProvider {
 createHostedPayment(input:HostedPaymentInput):Promise<HostedPaymentSession>;
}
export class PaymentProviderDisabled extends Error {
 constructor(){super("Payment provider is not activated");this.name="PaymentProviderDisabled";}
}
export function getPaymentProvider():PaymentProvider{
 throw new PaymentProviderDisabled();
}
