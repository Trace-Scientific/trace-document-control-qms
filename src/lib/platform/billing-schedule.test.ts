import { describe, expect, it } from "vitest";
import { billingSchedule } from "./billing-schedule";

const input = { startsAt: "2027-01-31T00:00:00Z", endsAt: "2028-01-31T00:00:00Z", cadence: "MONTHLY", currency: "USD", baseAmountCents: 29900 };
describe("billing schedule", () => {
  it("anchors monthly periods to the original contract day", () => {
    const result = billingSchedule(input);
    expect(result.complete).toBe(true);
    expect(result.periods).toHaveLength(12);
    expect(result.periods[0].endsAt).toBe("2027-02-28T00:00:00.000Z");
    expect(result.periods[1].endsAt).toBe("2027-03-31T00:00:00.000Z");
  });
  it("uses one annual base amount for an annual contract", () => {
    const result = billingSchedule({...input, cadence: "ANNUAL", baseAmountCents: 358800});
    expect(result.complete).toBe(true);
    expect(result.periods).toHaveLength(1);
    expect(result.periods[0].baseAmountCents).toBe(358800);
  });
  it("does not invent a partial-period charge", () => {
    const result = billingSchedule({...input, endsAt: "2027-03-15T00:00:00Z"});
    expect(result.complete).toBe(false);
    expect(result.periods[1].baseAmountCents).toBeNull();
  });
  it("rejects unsupported or indefinite terms", () => {
    expect(billingSchedule({...input, endsAt:null}).periods).toEqual([]);
    expect(billingSchedule({...input, cadence:"CUSTOM"}).complete).toBe(false);
    expect(billingSchedule({...input, baseAmountCents:-1}).complete).toBe(false);
  });
});
