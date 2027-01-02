import { describe, expect, it } from "vitest";
import { invoiceDueDateAfter, invoiceDueTimestamp } from "./invoice-due-date";

describe("invoice issuance due dates", () => {
  it("uses the end of the selected UTC date, including for a same-day deadline", () => {
    const now = new Date("2026-12-17T23:00:00Z");
    expect(invoiceDueTimestamp("2026-12-17", now)).toBe("2026-12-17T23:59:59.999Z");
    expect(invoiceDueTimestamp("2026-12-18", now)).toBe("2026-12-18T23:59:59.999Z");
  });

  it("rejects expired dates and accepts the same calendar day before the deadline", () => {
    const now = new Date("2026-12-17T23:59:59.998Z");
    expect(invoiceDueTimestamp("2026-12-16", now)).toBeNull();
    expect(invoiceDueTimestamp("2026-12-17", now)).toBe("2026-12-17T23:59:59.999Z");
    expect(invoiceDueTimestamp("2026-12-17", new Date("2026-12-17T23:59:59.999Z"))).toBeNull();
  });

  it.each(["", "2027-02-29", "2027-04-31", "2027-13-01", "2027-04-1", "2027-04-01T10:00"])(
    "rejects an invalid or noncanonical date (%s)",
    (day) => expect(invoiceDueTimestamp(day, new Date("2026-12-17T00:00:00Z"))).toBeNull(),
  );

  it("accepts February 29 in a leap year", () => {
    expect(invoiceDueTimestamp("2028-02-29", new Date("2028-02-28T23:00:00Z"))).toBe("2028-02-29T23:59:59.999Z");
  });

  it("adds calendar days from the UTC date across time zones and year boundaries", () => {
    const now = new Date("2026-12-31T20:00:00-08:00");
    expect(invoiceDueDateAfter(0, now)).toBe("2027-01-01");
    expect(invoiceDueDateAfter(7, now)).toBe("2027-01-08");
    expect(invoiceDueDateAfter(15, now)).toBe("2027-01-16");
    expect(invoiceDueDateAfter(30, now)).toBe("2027-01-31");
  });
});
