import {describe,it,expect} from "vitest";
import {assessSettlement} from "./payment-reconciliation";
const expected={providerAccountId:"sandbox-account",providerPaymentId:"sandbox-payment",requestId:"123e4567-e89b-42d3-a456-426614174000",amountCents:1000,currency:"USD"};
const event={...expected,providerEventId:"event-1",status:"SETTLED"};
describe("settlement matching",()=>{
 it("matches without authorizing ledger posting",()=>{expect(assessSettlement(expected,event)).toBe("MATCHED_FOR_REVIEW");});
 it("quarantines mismatches",()=>{for(const patch of [{amountCents:999},{currency:"EUR"},{providerAccountId:"other"},{providerPaymentId:"other"},{requestId:"123e4567-e89b-42d3-a456-426614174001"}])expect(assessSettlement(expected,{...event,...patch})).toBe("REVIEW");});
 it("does not treat pending or reversed events as settlement",()=>{expect(assessSettlement(expected,{...event,status:"PENDING"})).toBe("WAIT");expect(assessSettlement(expected,{...event,status:"REVERSED"})).toBe("REVIEW");expect(assessSettlement(expected,{...event,status:"FAILED"})).toBe("REVIEW");});
 it("rejects malformed or unexpected fields",()=>{expect(assessSettlement(expected,{...event,amountCents:-1})).toBe("REVIEW");expect(assessSettlement(expected,{...event,verified:true})).toBe("REVIEW");});
});
