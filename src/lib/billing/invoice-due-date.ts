export const invoiceDueDatePresets = [7, 15, 30] as const;

export function invoiceDueDateAfter(days: number, now = new Date()): string {
  const date = new Date(now);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function invoiceDueTimestamp(day: string, now = new Date()): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < "0001-01-01") return null;

  const timestamp = day + "T23:59:59.999Z";
  const due = new Date(timestamp);
  if (!Number.isFinite(due.getTime()) || due.toISOString() !== timestamp || due <= now) return null;
  return timestamp;
}
