import { describe, expect, it } from "vitest";
import { manualSubscriptionWindow } from "./manual-subscription-window";

const now = new Date("2026-12-17T18:23:45.678Z");

describe("manual subscription term", () => {
  it("defaults to the current instant with an open end", () => {
    expect(manualSubscriptionWindow("", "", now)).toEqual({ startsAt: now.toISOString() });
  });

  it("uses exclusive UTC midnight boundaries, including leap days", () => {
    expect(manualSubscriptionWindow("2028-02-29", "2028-03-01", now)).toEqual({
      startsAt: "2028-02-29T00:00:00.000Z",
      endsAt: "2028-03-01T00:00:00.000Z",
    });
  });

  it("allows either boundary to be omitted independently", () => {
    expect(manualSubscriptionWindow("2027-01-01", "", now)).toEqual({ startsAt: "2027-01-01T00:00:00.000Z" });
    expect(manualSubscriptionWindow("", "2026-12-18", now)).toEqual({
      startsAt: now.toISOString(),
      endsAt: "2026-12-18T00:00:00.000Z",
    });
  });

  it.each([
    ["2026-02-29", "", "Enter a valid contract start date."],
    ["2026-1-01", "", "Enter a valid contract start date."],
    ["", "2026-11-31", "Enter a valid contract end date."],
    ["2027-01-01", "2027-01-01", "The contract end must be after its start."],
    ["2027-01-01", "2026-12-31", "The contract end must be after its start."],
    ["", "2026-12-17", "The contract end must be after its start."],
  ])("rejects invalid boundaries (%s, %s)", (start, end, error) => {
    expect(manualSubscriptionWindow(start, end, now)).toEqual({ error });
  });
});
