ALTER TABLE "HelpSupportRequest"
  ADD COLUMN "billingInvoiceId" UUID REFERENCES "CommercialInvoice"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "HelpSupportRequest_billing_invoice_category_check"
    CHECK ("billingInvoiceId" IS NULL OR "category" = 'BILLING');

CREATE INDEX "HelpSupportRequest_billingInvoiceId_idx"
  ON "HelpSupportRequest"("billingInvoiceId") WHERE "billingInvoiceId" IS NOT NULL;
