import { describe, expect, it } from "vitest";
import { expectedQaWindows, qaScheduleYear, reviewQaMeasurementWindows } from "./measurement-schedule";

describe("QA measurement schedules", () => {
  it("clips calendar windows to the plan including leap days and quarter boundaries", () => {
    const period = { start: "2024-02-15", end: "2024-04-02" };
    expect(expectedQaWindows(period, "MONTHLY", 2024)).toEqual([
      { start: "2024-02-15", end: "2024-02-29" },
      { start: "2024-03-01", end: "2024-03-31" },
      { start: "2024-04-01", end: "2024-04-02" },
    ]);
    expect(expectedQaWindows(period, "QUARTERLY", 2024)).toEqual([
      { start: "2024-02-15", end: "2024-03-31" },
      { start: "2024-04-01", end: "2024-04-02" },
    ]);
    expect(expectedQaWindows(period, "ANNUAL", 2024)).toEqual([period]);
    expect(qaScheduleYear(period, "2023-12-31")).toBe(2024);
    expect(qaScheduleYear(period, "2025-01-01")).toBe(2024);
  });

  it("assigns a Monday–Sunday week crossing New Year to the year of its end", () => {
    const period = { start: "2024-12-27", end: "2025-01-08" };
    expect(expectedQaWindows(period, "WEEKLY", 2024)).toEqual([
      { start: "2024-12-27", end: "2024-12-29" },
    ]);
    expect(expectedQaWindows(period, "WEEKLY", 2025)).toEqual([
      { start: "2024-12-30", end: "2025-01-05" },
      { start: "2025-01-06", end: "2025-01-08" },
    ]);
  });

  it("finds gaps in split historical entries and distinguishes intentional no-data records", () => {
    const windows = [{ start: "2026-01-01", end: "2026-01-07" }, { start: "2026-01-08", end: "2026-01-09" }];
    const records = [
      { start: "2026-01-06", end: "2026-01-09", classification: "NO_DATA" },
      { start: "2026-01-02", end: "2026-01-03", classification: "MEETS_TARGET" },
    ];
    expect(reviewQaMeasurementWindows(windows, records, "2026-01-10", false)).toMatchObject([
      { status: "OVERDUE", missingDays: 3, firstGap: { start: "2026-01-01", end: "2026-01-01" }, hasNoData: true },
      { status: "RECORDED", missingDays: 0, firstGap: null, hasNoData: true },
    ]);
    expect(reviewQaMeasurementWindows(windows, [...records, {
      start: "2026-01-01", end: "2026-01-01", classification: "WARNING",
    }], "2026-01-10", false)[0].firstGap).toEqual({ start: "2026-01-04", end: "2026-01-05" });
  });

  it("uses the UTC window end for due status and keeps closed gaps inactive", () => {
    const windows = [{ start: "2026-02-01", end: "2026-02-28" }];
    expect(reviewQaMeasurementWindows(windows, [], "2026-02-27", false)[0].status).toBe("UPCOMING");
    expect(reviewQaMeasurementWindows(windows, [], "2026-02-28", false)[0].status).toBe("DUE");
    expect(reviewQaMeasurementWindows(windows, [], "2026-03-01", false)[0].status).toBe("OVERDUE");
    expect(reviewQaMeasurementWindows(windows, [], "2026-03-01", true)[0].status).toBe("UNRECORDED");
  });
});
