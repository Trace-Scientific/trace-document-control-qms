import {z} from "zod";
// Future provider handoff contract: amounts and currency must be derived on the server.
export const paymentIntentInput=z.object({invoiceId:z.string().uuid(),idempotencyKey:z.string().uuid()}).strict();
export const autopayConsentInput=z.object({expectedVersion:z.number().int().nonnegative(),consentVersion:z.string().trim().min(1).max(100)}).strict();
export const paymentActivation={onlinePaymentsAvailable:false,autopayAvailable:false} as const;
