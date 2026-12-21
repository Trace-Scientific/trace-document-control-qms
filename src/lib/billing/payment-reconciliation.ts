import { z } from "zod";

// A future provider adapter must authenticate events before normalizing them.
export const settlementEvent = z.object({
  providerAccountId: z.string().min(1).max(200),
  providerPaymentId: z.string().min(1).max(200),
  providerEventId: z.string().min(1).max(200),
  requestId: z.string().uuid(),
  amountCents: z.number().int().positive().max(2147483647),
  currency: z.string().regex(/^[A-Z]{3}$/),
  status: z.enum(["PENDING", "SETTLED", "FAILED", "REVERSED"]),
}).strict();

export type SettlementEvent = z.infer<typeof settlementEvent>;
export type ExpectedSettlement = Pick<SettlementEvent,
  "providerAccountId" | "providerPaymentId" | "requestId" | "amountCents" | "currency"
>;

const bindingFields = [
  "providerAccountId", "providerPaymentId", "requestId", "amountCents", "currency",
] as const satisfies readonly (keyof ExpectedSettlement)[];

export function settlementMismatches(expected: ExpectedSettlement, event: ExpectedSettlement) {
  return bindingFields.filter(field => event[field] !== expected[field]);
}

const allowedTransitions: Record<SettlementEvent["status"], readonly SettlementEvent["status"][]> = {
  PENDING: ["SETTLED", "FAILED", "REVERSED"],
  SETTLED: ["REVERSED"],
  FAILED: [],
  REVERSED: [],
};

export function settlementTransition(previous: SettlementEvent["status"] | undefined, next: SettlementEvent["status"]) {
  if (!previous || allowedTransitions[previous].includes(next)) return "ADVANCE";
  if (previous === next) return "UNCHANGED";
  if (next === "PENDING" || (previous === "REVERSED" && next === "SETTLED")) return "OUT_OF_ORDER";
  return "CONFLICT";
}

export function assessSettlement(expected: ExpectedSettlement, event: unknown): "REVIEW" | "WAIT" | "MATCHED_FOR_REVIEW" {
  const parsed = settlementEvent.safeParse(event);
  if (!parsed.success || settlementMismatches(expected, parsed.data).length > 0) return "REVIEW";
  if (parsed.data.status === "PENDING") return "WAIT";
  return parsed.data.status === "SETTLED" ? "MATCHED_FOR_REVIEW" : "REVIEW";
}
