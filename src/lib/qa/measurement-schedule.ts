const DAY = 86_400_000;

export type QaFrequency = "WEEKLY" | "MONTHLY" | "QUARTERLY" | "ANNUAL";
export type ScheduleWindow = { start: string; end: string };
export type MeasurementWindow = ScheduleWindow & {
  status: "UPCOMING" | "DUE" | "OVERDUE" | "RECORDED" | "UNRECORDED";
  missingDays: number;
  hasNoData: boolean;
  firstGap: ScheduleWindow | null;
};
export type QaMeasurementSchedule = { year: number; asOf: string; windows: MeasurementWindow[] };

const dayNumber = (value: string) => Date.parse(value) / DAY;
const dateText = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);

export function qaScheduleYear(period: ScheduleWindow, today: string) {
  return Number((today < period.start ? period.start : today > period.end ? period.end : today).slice(0, 4));
}

function calendarWindow(day: number, frequency: QaFrequency) {
  const date = new Date(day * DAY);
  if (frequency === "WEEKLY") {
    const start = day - (date.getUTCDay() + 6) % 7;
    return { start, next: start + 7 };
  }
  const months = { MONTHLY: 1, QUARTERLY: 3, ANNUAL: 12 }[frequency];
  const month = Math.floor(date.getUTCMonth() / months) * months;
  date.setUTCMonth(month, 1);
  const start = date.getTime() / DAY;
  date.setUTCMonth(month + months, 1);
  return { start, next: date.getTime() / DAY };
}

export function expectedQaWindows(period: ScheduleWindow, frequency: QaFrequency, year: number): ScheduleWindow[] {
  const yearText = String(year).padStart(4, "0");
  const planStart = dayNumber(period.start);
  const planEnd = dayNumber(period.end);
  const yearStart = dayNumber(yearText + "-01-01");
  const yearEnd = dayNumber(yearText + "-12-31");
  const windows: ScheduleWindow[] = [];
  for (let cursor = Math.max(planStart, yearStart); cursor <= Math.min(planEnd, yearEnd);) {
    const calendar = calendarWindow(cursor, frequency);
    const end = Math.min(planEnd, calendar.next - 1);
    if (end <= yearEnd) windows.push({ start: dateText(Math.max(planStart, calendar.start)), end: dateText(end) });
    cursor = calendar.next;
  }
  return windows;
}

export function reviewQaMeasurementWindows(
  windows: ScheduleWindow[],
  measurements: readonly (ScheduleWindow & { classification: string })[],
  today: string,
  closed: boolean,
): MeasurementWindow[] {
  const ranges = measurements.map(m => ({
    start: dayNumber(m.start), end: dayNumber(m.end), hasNoData: m.classification === "NO_DATA",
  })).sort((a, b) => a.start - b.start);

  return windows.map(window => {
    const start = dayNumber(window.start);
    const end = dayNumber(window.end);
    let cursor = start;
    let missingDays = 0;
    let firstGap: ScheduleWindow | null = null;
    let hasNoData = false;
    function countGap(low: number, high: number) {
      missingDays += high - low + 1;
      firstGap ??= { start: dateText(low), end: dateText(high) };
    }
    for (const measurement of ranges) {
      if (measurement.end < start) continue;
      if (measurement.start > end) break;
      hasNoData ||= measurement.hasNoData;
      if (measurement.start > cursor) countGap(cursor, measurement.start - 1);
      cursor = Math.max(cursor, measurement.end + 1);
    }
    if (cursor <= end) countGap(cursor, end);
    const status = missingDays === 0 ? "RECORDED"
      : closed ? "UNRECORDED"
      : window.end < today ? "OVERDUE"
      : window.end === today ? "DUE" : "UPCOMING";
    return { ...window, status, missingDays, firstGap, hasNoData };
  });
}
