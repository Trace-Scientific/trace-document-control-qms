CREATE TABLE "CommercialAccountingTaxCodeMap" (
 "connectionId" uuid PRIMARY KEY REFERENCES "CommercialAccountingInvoiceTaxConfiguration"("connectionId") ON DELETE RESTRICT,
 "externalTaxCodeId" text NOT NULL CHECK ("externalTaxCodeId" ~ '^[0-9]{1,200}$'),
 "externalTaxCodeName" text NOT NULL CHECK (length(btrim("externalTaxCodeName")) BETWEEN 1 AND 500),
 "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
 "createdByIdentityId" uuid NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE FUNCTION enforce_accounting_tax_code_mapping() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP <> 'INSERT' THEN
  RAISE EXCEPTION 'Tax code mapping is immutable pending governed replacement';
 END IF;
 IF NOT EXISTS (
 SELECT 1 FROM "CommercialAccountingInvoiceTaxConfiguration" t
 JOIN "CommercialAccountingConnection" a ON a."id"=t."connectionId"
 WHERE t."connectionId"=NEW."connectionId" AND t."treatment"='NON_TAXABLE_CONFIRMED'
 AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 ) THEN RAISE EXCEPTION 'Confirmed sandbox tax configuration required'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "CommercialAccountingTaxCodeMap_guard"
 BEFORE INSERT OR UPDATE OR DELETE ON "CommercialAccountingTaxCodeMap"
 FOR EACH ROW EXECUTE FUNCTION enforce_accounting_tax_code_mapping();
