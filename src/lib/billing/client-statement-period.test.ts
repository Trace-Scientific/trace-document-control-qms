import { describe, expect, it } from "vitest";
import { getStatementPeriodDates, type StatementPeriod } from "./client-statement-period";

describe("statement period presets", () => {
  it.each<[Exclude<StatementPeriod, "custom">, string, string, string]>([
    ["this-month", "2026-12-10T00:05:00Z", "2026-12-01", "2026-12-10"],
    ["last-month", "2026-01-31T23:59:59Z", "2025-12-01", "2025-12-31"],
    ["last-month", "2024-03-31T12:00:00Z", "2024-02-01", "2024-02-29"],
    ["last-30-days", "2027-01-01T00:05:00Z", "2026-12-03", "2027-01-01"],
    ["last-quarter", "2027-01-31T23:59:59Z", "2026-10-01", "2026-12-31"],
    ["last-quarter", "2024-04-30T00:00:00Z", "2024-01-01", "2024-03-31"],
    ["last-quarter", "2026-10-01T00:00:00Z", "2026-07-01", "2026-09-30"],
    ["year-to-date", "2024-12-31T23:59:59Z", "2024-01-01", "2024-12-31"],
  ])("resolves %s as UTC calendar dates at %s", (period, now, start, end) => {
    expect(getStatementPeriodDates(period, new Date(now))).toEqual({ start, end });
  });
});
