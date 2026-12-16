import {describe,it,expect} from "vitest";
import {quoteSeatAmendment,type SeatAmendmentInput} from "./seat-amendment";
const base:SeatAmendmentInput={currentAllowance:25,requestedAllowance:30,additionalUserRateCents:800,currency:"USD",cadence:"MONTHLY",currentRecurringCents:50000};
describe("seat amendment quotations",()=>{
 it("calculates recurring increase in integer cents",()=>expect(quoteSeatAmendment(base)).toMatchObject({additionalSeats:5,recurringIncreaseCents:4000,revisedRecurringCents:54000,status:"QUOTATION_ONLY"}));
 it("requires an agreed rate",()=>expect(quoteSeatAmendment({...base,additionalUserRateCents:null})).toMatchObject({status:"RATE_REQUIRED",recurringIncreaseCents:null,revisedRecurringCents:null}));
 it("supports explicitly agreed zero rates",()=>expect(quoteSeatAmendment({...base,additionalUserRateCents:0}).recurringIncreaseCents).toBe(0));
 it("preserves annual period rates without multiplying twice",()=>expect(quoteSeatAmendment({...base,cadence:"ANNUAL",additionalUserRateCents:8640}).recurringIncreaseCents).toBe(43200));
 it("rejects reductions and fractional seats",()=>{for(const requestedAllowance of [24,25,30.5])expect(()=>quoteSeatAmendment({...base,requestedAllowance})).toThrow();});
 it("rejects invalid rates and overflow",()=>{for(const additionalUserRateCents of [-1,0.5,2147483647])expect(()=>quoteSeatAmendment({...base,additionalUserRateCents})).toThrow();});
});
