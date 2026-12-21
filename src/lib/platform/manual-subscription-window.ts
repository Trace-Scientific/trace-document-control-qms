function utcMidnight(day: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < "0001-01-01") return null;
  const timestamp = `${day}T00:00:00.000Z`;
  const date = new Date(timestamp);
  return Number.isFinite(date.getTime()) && date.toISOString() === timestamp ? timestamp : null;
}

export function manualSubscriptionWindow(startDay: string, endDay: string, now = new Date()):
  | { startsAt: string; endsAt?: string; error?: never }
  | { error: string } {
  const startsAt = startDay ? utcMidnight(startDay) : now.toISOString();
  if (!startsAt) return { error: "Enter a valid contract start date." };
  if (!endDay) return { startsAt };
  const endsAt = utcMidnight(endDay);
  if (!endsAt) return { error: "Enter a valid contract end date." };
  if (endsAt <= startsAt) return { error: "The contract end must be after its start." };
  return { startsAt, endsAt };
}
