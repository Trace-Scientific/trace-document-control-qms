export interface BillingScheduleInput {
  startsAt: string;
  endsAt: string | null;
  cadence: string | null;
  currency: string | null;
  baseAmountCents: number | null;
}

export function billingSchedule(input: BillingScheduleInput) {
  const start = new Date(input.startsAt);
  const end = input.endsAt ? new Date(input.endsAt) : null;
  const amount = input.baseAmountCents;
  if (!end || !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) ||
      end <= start || amount === null || !Number.isSafeInteger(amount) || amount < 0 ||
      !input.currency || !/^[A-Z]{3}$/.test(input.currency) ||
      (input.cadence !== "MONTHLY" && input.cadence !== "ANNUAL")) {
    return { periods: [], complete: false, reason: "Finite contract and supported pricing required" };
  }
  const step = input.cadence === "MONTHLY" ? 1 : 12;
  function boundary(index: number) {
    const date = new Date(start);
    date.setUTCDate(1);
    date.setUTCMonth(start.getUTCMonth() + index * step);
    const last = new Date(date);
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    date.setUTCDate(Math.min(start.getUTCDate(), last.getUTCDate()));
    return date;
  }
  const periods: Array<{ startsAt: string; endsAt: string; scheduledAt: string; baseAmountCents: number | null; currency: string }> = [];
  for (let i = 0; i < 120; i++) {
    const from = boundary(i);
    if (from >= end) return { periods, complete: true, reason: null };
    const next = boundary(i + 1);
    const partial = next > end;
    periods.push({ startsAt: from.toISOString(), endsAt: (partial ? end : next).toISOString(),
      scheduledAt: from.toISOString(), baseAmountCents: partial ? null : amount, currency: input.currency });
    if (partial) return { periods, complete: false, reason: "Partial final period requires approved billing terms" };
    if (next.getTime() === end.getTime()) return { periods, complete: true, reason: null };
  }
  return { periods, complete: false, reason: "Schedule exceeds 120 periods; review manually" };
}
