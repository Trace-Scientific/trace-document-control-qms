import {describe,it,expect} from "vitest";
import {amendmentPeriodPrice,type AmendmentPrice} from "./amendment-pricing";
const period={startsAt:"2027-01-01T00:00:00Z",endsAt:"2027-02-01T00:00:00Z",currency:"USD",baseAmountCents:60000};
const a:AmendmentPrice={effectiveAt:new Date(period.startsAt),currentRecurringCents:50000,revisedRecurringCents:54000,currency:"USD",cadence:"MONTHLY",activated:true};
const price=(rows:AmendmentPrice[])=>amendmentPeriodPrice(period,"MONTHLY",rows);
describe("amendment period pricing",()=>{
 it("preserves unamended contract pricing",()=>expect(price([])).toBe(60000));
 it("uses original price before activation boundary",()=>expect(price([{...a,effectiveAt:new Date(period.endsAt)}])).toBe(50000));
 it("uses revised price at boundary",()=>expect(price([a])).toBe(54000));
 it("blocks pending approved changes affecting period",()=>expect(()=>price([{...a,activated:false}])).toThrow());
 it("allows pending changes after period",()=>expect(price([{...a,activated:false,effectiveAt:new Date(period.endsAt)}])).toBe(60000));
 it("rejects mid-period activation",()=>expect(()=>price([{...a,effectiveAt:new Date("2027-01-15")}])).toThrow());
 it("rejects currency and cadence mismatches",()=>{expect(()=>price([{...a,currency:"EUR"}])).toThrow();expect(()=>price([{...a,cadence:"ANNUAL"}])).toThrow();});
 it("resolves successive amendments in date order",()=>expect(price([a,{...a,effectiveAt:new Date("2026-12-01"),currentRecurringCents:45000,revisedRecurringCents:50000}])).toBe(54000));
 it("rejects inconsistent or duplicate amendment chains",()=>{expect(()=>price([a,a])).toThrow();expect(()=>price([a,{...a,effectiveAt:new Date("2026-12-01"),revisedRecurringCents:49000}])).toThrow();});
});
