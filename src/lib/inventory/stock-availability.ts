import type { RegisterLot } from "./lot-register";

export function stockAvailabilityLabel(lot: Pick<RegisterLot, "status" | "expirationDate"> | undefined, quantity: string, today: string) {
  if (!lot || !Number.isFinite(Number(quantity))) return "Unknown";
  if (lot.status === "EXPIRED" || (lot.expirationDate && lot.expirationDate.slice(0, 10) < today)) return "Expired";
  if (lot.status !== "ACCEPTED" || Number(quantity) < 0) return "Restricted";
  return Number(quantity) === 0 ? "Empty" : "Available";
}
