import { z } from "zod";

const historyQuery = z.object({
  invoiceId: z.string().uuid(),
  search: z.string().trim().max(200),
  before: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500),
});

export type InvoiceLedgerHistoryQuery = z.infer<typeof historyQuery>;

export function parseInvoiceLedgerHistory(params: URLSearchParams): InvoiceLedgerHistoryQuery {
  return historyQuery.parse({
    invoiceId: params.get("invoiceId"),
    search: params.get("search") ?? "",
    before: params.get("before") ?? undefined,
    limit: params.get("limit") ?? "500",
  });
}

export function invoiceLedgerHistoryPage<T extends { id: string }>(rows: T[], limit: number) {
  const data = rows.slice(0, limit);
  const truncated = rows.length > limit;
  return { data, truncated, nextCursor: truncated ? data.at(-1)?.id ?? null : null };
}
