export const statementPeriodOptions = [
  ["this-month", "This month"],
  ["last-month", "Last month"],
  ["year-to-date", "Year to date"],
  ["custom", "Custom dates"],
] as const;

export type StatementPeriod = typeof statementPeriodOptions[number][0];

export function getStatementPeriodDates(period: Exclude<StatementPeriod, "custom">, now: Date) {
  const start = new Date(now);
  start.setUTCDate(1);
  const end = new Date(now);

  if (period === "last-month") {
    start.setUTCMonth(start.getUTCMonth() - 1);
    end.setUTCDate(0);
  } else if (period === "year-to-date") {
    start.setUTCMonth(0);
  }

  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}
