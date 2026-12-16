export const invoiceVoidBlockers = {
  PAYMENT_OR_CREDIT_HISTORY: "This invoice has payment or credit history, including reversals. Review the ledger to correct it.",
  ACCOUNTING_REVIEW: "This invoice has an accounting link or prior export activity. Route the correction through accounting review.",
} as const;

export type InvoiceVoidDisposition = keyof typeof invoiceVoidBlockers | "AVAILABLE" | "CANCEL_UNATTEMPTED_EXPORT";
