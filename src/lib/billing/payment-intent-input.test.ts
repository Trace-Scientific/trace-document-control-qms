import {describe,it,expect} from "vitest";
import {paymentIntentInput,autopayConsentInput,paymentActivation} from "./payment-intent-input";
const id="123e4567-e89b-42d3-a456-426614174000";
describe("disabled payment handoff",()=>{
 it("accepts only invoice and idempotency identifiers",()=>{expect(paymentIntentInput.safeParse({invoiceId:id,idempotencyKey:id}).success).toBe(true);});
 it("rejects client supplied amounts, currency and customer identifiers",()=>{for(const extra of [{amountCents:100},{currency:"USD"},{customerAccountId:id},{cardNumber:"test"}])expect(paymentIntentInput.safeParse({invoiceId:id,idempotencyKey:id,...extra}).success).toBe(false);});
 it("requires a versioned consent reference",()=>{expect(autopayConsentInput.safeParse({expectedVersion:0,consentVersion:"v1"}).success).toBe(true);expect(autopayConsentInput.safeParse({expectedVersion:-1,consentVersion:""}).success).toBe(false);});
 it("keeps both payment features disabled",()=>{expect(paymentActivation).toEqual({onlinePaymentsAvailable:false,autopayAvailable:false});});
});
