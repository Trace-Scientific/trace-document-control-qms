CREATE TABLE "CommercialAccountingInvoiceTaxConfiguration" (
 "connectionId" uuid PRIMARY KEY REFERENCES "CommercialAccountingConnection"("id") ON DELETE RESTRICT,
 "treatment" text NOT NULL CHECK ("treatment" IN ('NON_TAXABLE_CONFIRMED','TAX_REVIEW_REQUIRED')),
 "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
 "createdByIdentityId" uuid NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE FUNCTION enforce_accounting_invoice_tax_configuration() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP <> 'INSERT' THEN
  RAISE EXCEPTION 'Tax configuration is immutable pending governed replacement';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM "CommercialAccountingConnection" WHERE "id"=NEW."connectionId" AND "provider"='QUICKBOOKS_ONLINE' AND "environment"='SANDBOX') THEN
  RAISE EXCEPTION 'Sandbox QuickBooks connection required';
 END IF;
 RETURN NEW;
END;
$$;

CREATE TRIGGER "CommercialAccountingInvoiceTaxConfiguration_guard"
 BEFORE INSERT OR UPDATE OR DELETE ON "CommercialAccountingInvoiceTaxConfiguration"
 FOR EACH ROW EXECUTE FUNCTION enforce_accounting_invoice_tax_configuration();
