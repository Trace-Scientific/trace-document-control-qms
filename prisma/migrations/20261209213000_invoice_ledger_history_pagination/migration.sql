CREATE INDEX "CommercialPayment_invoice_received_history_idx"
  ON "CommercialPayment" ("invoiceId", "receivedAt" DESC, "id" DESC);

CREATE INDEX "CommercialInvoiceCredit_invoice_created_history_idx"
  ON "CommercialInvoiceCredit" ("invoiceId", "createdAt" DESC, "id" DESC);
