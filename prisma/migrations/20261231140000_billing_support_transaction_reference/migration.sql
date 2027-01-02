-- Preserve exact optional transaction context in the existing support request.
-- The composite foreign keys prevent linking a transaction to the wrong invoice.
ALTER TABLE "CommercialPayment" ADD CONSTRAINT "CommercialPayment_id_invoice_key" UNIQUE ("id","invoiceId");
ALTER TABLE "CommercialInvoiceCredit" ADD CONSTRAINT "CommercialInvoiceCredit_id_invoice_key" UNIQUE ("id","invoiceId");
ALTER TABLE "HelpSupportRequest"
  ADD COLUMN "billingPaymentId" UUID,
  ADD COLUMN "billingCreditId" UUID,
  ADD CONSTRAINT "HelpSupportRequest_billing_transaction_check" CHECK (
    ("billingPaymentId" IS NULL AND "billingCreditId" IS NULL)
    OR ("category"='BILLING' AND "billingInvoiceId" IS NOT NULL
      AND (("billingPaymentId" IS NOT NULL) <> ("billingCreditId" IS NOT NULL)))
  ),
  ADD CONSTRAINT "HelpSupportRequest_billing_payment_fkey" FOREIGN KEY ("billingPaymentId","billingInvoiceId")
    REFERENCES "CommercialPayment"("id","invoiceId") ON DELETE RESTRICT,
  ADD CONSTRAINT "HelpSupportRequest_billing_credit_fkey" FOREIGN KEY ("billingCreditId","billingInvoiceId")
    REFERENCES "CommercialInvoiceCredit"("id","invoiceId") ON DELETE RESTRICT;
CREATE INDEX "HelpSupportRequest_billingPaymentId_idx" ON "HelpSupportRequest"("billingPaymentId") WHERE "billingPaymentId" IS NOT NULL;
CREATE INDEX "HelpSupportRequest_billingCreditId_idx" ON "HelpSupportRequest"("billingCreditId") WHERE "billingCreditId" IS NOT NULL;

CREATE FUNCTION enforce_billing_support_transaction_reference() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW."billingPaymentId" IS DISTINCT FROM OLD."billingPaymentId"
      OR NEW."billingCreditId" IS DISTINCT FROM OLD."billingCreditId"
      OR ((OLD."billingPaymentId" IS NOT NULL OR OLD."billingCreditId" IS NOT NULL) AND (
        NEW."billingInvoiceId" IS DISTINCT FROM OLD."billingInvoiceId"
        OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
        OR NEW."submittedByUserId" IS DISTINCT FROM OLD."submittedByUserId")) THEN
      RAISE EXCEPTION 'Billing support transaction reference is immutable';
    END IF;
  ELSIF NEW."billingPaymentId" IS NOT NULL OR NEW."billingCreditId" IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM "CommercialInvoice" i JOIN "CustomerAccount" a ON a."id"=i."customerAccountId"
      WHERE i."id"=NEW."billingInvoiceId" AND a."organizationId"=NEW."organizationId"
        AND i."issuedAt" IS NOT NULL AND i."status" IN ('ISSUED','VOIDED')
    ) THEN RAISE EXCEPTION 'Billing support transaction requires an issued invoice in the requester organization';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "HelpSupportRequest_transaction_reference_guard" BEFORE INSERT OR UPDATE ON "HelpSupportRequest"
  FOR EACH ROW EXECUTE FUNCTION enforce_billing_support_transaction_reference();
