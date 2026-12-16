import {describe,it,expect} from "vitest";
import {capacityWarning,renewalWarning} from "./capacity-warning";
describe("capacity warnings",()=>{
 it("distinguishes missing and zero allowances",()=>{expect(capacityWarning(1,null)).toBe("UNKNOWN");expect(capacityWarning(0,0)).toBe("AT_LIMIT");expect(capacityWarning(1,0)).toBe("OVER");});
 it("distinguishes near, at and over allowance",()=>{expect(capacityWarning(7,10)).toBe("WITHIN");expect(capacityWarning(8,10)).toBe("NEAR");expect(capacityWarning(10,10)).toBe("AT_LIMIT");expect(capacityWarning(11,10)).toBe("OVER");});
 it("rejects invalid measurements",()=>{expect(capacityWarning(NaN,10)).toBe("UNKNOWN");expect(capacityWarning(-1,10)).toBe("UNKNOWN");});
 it("uses calendar dates for renewal",()=>{expect(renewalWarning(null,"2026-12-08")).toBe("UNKNOWN");expect(renewalWarning("2026-12-07","2026-12-08")).toBe("PAST");expect(renewalWarning("2027-01-07","2026-12-08")).toBe("DUE_SOON");expect(renewalWarning("2027-01-08","2026-12-08")).toBe("FUTURE");});
});
