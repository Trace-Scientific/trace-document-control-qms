import {describe,it,expect} from "vitest";
import {getPaymentProvider,PaymentProviderDisabled} from "./payment-provider";
describe("payment provider boundary",()=>{
 it("cannot create a live provider before explicit implementation",()=>{expect(()=>getPaymentProvider()).toThrow(PaymentProviderDisabled);});
});
