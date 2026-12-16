CREATE INDEX "CommercialAccountingSyncJob_invoice_export_source_idx"
  ON "CommercialAccountingSyncJob" ("sourceKey")
  WHERE "operation" = 'INVOICE_EXPORT';

CREATE INDEX "CommercialAccountingInvoiceMap_invoice_idx"
  ON "CommercialAccountingInvoiceMap" ("invoiceId");

CREATE FUNCTION commercial_invoice_void_disposition(invoice_id uuid) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM "CommercialPayment" p WHERE p."invoiceId" = invoice_id)
      OR EXISTS (SELECT 1 FROM "CommercialInvoiceCredit" c WHERE c."invoiceId" = invoice_id)
      THEN 'PAYMENT_OR_CREDIT_HISTORY'
    WHEN EXISTS (SELECT 1 FROM "CommercialAccountingInvoiceMap" m WHERE m."invoiceId" = invoice_id)
      OR EXISTS (
        SELECT 1 FROM "CommercialAccountingSyncJob" j
        WHERE j."operation" = 'INVOICE_EXPORT' AND j."sourceKey" = invoice_id::text
          AND (j."attemptCount" <> 0 OR j."status" NOT IN ('PENDING', 'CANCELLED'))
      )
      THEN 'ACCOUNTING_REVIEW'
    WHEN EXISTS (
      SELECT 1 FROM "CommercialAccountingSyncJob" j
      WHERE j."operation" = 'INVOICE_EXPORT' AND j."sourceKey" = invoice_id::text
        AND j."attemptCount" = 0 AND j."status" = 'PENDING'
      )
      THEN 'CANCEL_UNATTEMPTED_EXPORT'
    ELSE 'AVAILABLE'
  END;
$$;

CREATE FUNCTION guard_invoice_void_accounting() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" = 'VOIDED' AND OLD."status" <> 'VOIDED'
    AND commercial_invoice_void_disposition(OLD."id") <> 'AVAILABLE'
  THEN
    RAISE EXCEPTION 'Invoice void requires payment, credit, and accounting review to be clear';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "CommercialInvoice_accounting_void_guard"
  BEFORE UPDATE ON "CommercialInvoice"
  FOR EACH ROW EXECUTE FUNCTION guard_invoice_void_accounting();
