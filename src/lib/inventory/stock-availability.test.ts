import { describe, expect, it } from "vitest";
import { stockAvailabilityLabel } from "./stock-availability";
describe("stock availability", () => {
  const today = "2026-11-30";
  it("distinguishes available, empty, and restricted stock", () => {
    expect(stockAvailabilityLabel({status:"ACCEPTED",expirationDate:null},"2.5",today)).toBe("Available");
    expect(stockAvailabilityLabel({status:"ACCEPTED",expirationDate:null},"0",today)).toBe("Empty");
    expect(stockAvailabilityLabel({status:"QUARANTINED",expirationDate:null},"2",today)).toBe("Restricted");
    expect(stockAvailabilityLabel({status:"RECALLED",expirationDate:null},"2",today)).toBe("Restricted");
  });
  it("does not treat expired or unknown lots as available", () => {
    expect(stockAvailabilityLabel({status:"ACCEPTED",expirationDate:"2026-11-29"},"2",today)).toBe("Expired");
    expect(stockAvailabilityLabel(undefined,"2",today)).toBe("Unknown");
  });
});
