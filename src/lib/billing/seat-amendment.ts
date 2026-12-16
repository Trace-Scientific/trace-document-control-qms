export interface SeatAmendmentInput {
  currentAllowance: number;
  requestedAllowance: number;
  additionalUserRateCents: number | null;
  currency: string;
  cadence: "MONTHLY" | "ANNUAL";
  currentRecurringCents: number;
}

// The rate is an explicitly agreed amount per seat per billing period.
// Never infer it from list pricing or apply a charge from this calculation.
export function quoteSeatAmendment(input: SeatAmendmentInput) {
  const {currentAllowance, requestedAllowance, additionalUserRateCents, currency, cadence, currentRecurringCents} = input;
  if (![currentAllowance, requestedAllowance, currentRecurringCents].every(v => Number.isSafeInteger(v) && v >= 0) ||
      requestedAllowance <= currentAllowance || !/^[A-Z]{3}$/.test(currency) ||
      !["MONTHLY", "ANNUAL"].includes(cadence)) throw new RangeError("Invalid seat amendment");
  const additionalSeats = requestedAllowance - currentAllowance;
  if (additionalUserRateCents === null) return {additionalSeats, currency, cadence, recurringIncreaseCents:null, revisedRecurringCents:null, status:"RATE_REQUIRED" as const};
  if (!Number.isSafeInteger(additionalUserRateCents) || additionalUserRateCents < 0) throw new RangeError("Invalid contracted rate");
  const recurringIncreaseCents = additionalSeats * additionalUserRateCents;
  const revisedRecurringCents = currentRecurringCents + recurringIncreaseCents;
  if (!Number.isSafeInteger(revisedRecurringCents) || revisedRecurringCents > 2147483647) throw new RangeError("Contract amount exceeds supported range");
  return {additionalSeats, currency, cadence, recurringIncreaseCents, revisedRecurringCents, status:"QUOTATION_ONLY" as const};
}
