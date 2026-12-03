import { z } from "zod";

export const stockTransactionLabels = {
  RECEIPT: "Receipt",
  CONSUMPTION: "Consumption",
  ADJUSTMENT_IN: "Stock increase",
  ADJUSTMENT_OUT: "Stock decrease",
  TRANSFER_IN: "Transfer in",
  TRANSFER_OUT: "Transfer out",
};

export type StockTransactionType = keyof typeof stockTransactionLabels;
const transactionTypes = Object.keys(stockTransactionLabels) as StockTransactionType[];
const utcDate = z.iso.date().refine(value => !value.startsWith("0000"), "Enter a valid UTC date.");

export const stockHistoryFiltersSchema = z.object({
  type: z.enum(transactionTypes).optional(),
  from: utcDate.optional(),
  through: utcDate.optional(),
}).refine(({ from, through }) => !from || !through || from <= through, {
  message: "Enter a through date on or after the from date.",
  path: ["through"],
});

export type StockHistoryFilters = z.infer<typeof stockHistoryFiltersSchema>;
