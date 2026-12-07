ALTER TABLE "CommercialAccountingInvoiceExportApproval"
 ADD COLUMN "externalTaxCodeId" text CHECK ("externalTaxCodeId" ~ '^[0-9]{1,200}$');

CREATE FUNCTION bind_invoice_approval_tax_code() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE mapped_code text;
BEGIN
 SELECT m."externalTaxCodeId" INTO mapped_code
 FROM "CommercialAccountingSyncJob" j
 JOIN "CommercialAccountingTaxCodeMap" m ON m."connectionId"=j."connectionId"
 WHERE j."id"=NEW."jobId";
 IF mapped_code IS NULL OR NEW."externalTaxCodeId" IS DISTINCT FROM mapped_code THEN
  RAISE EXCEPTION 'Approval requires matching verified tax code';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "CommercialAccountingInvoiceExportApproval_tax_code_guard"
 BEFORE INSERT ON "CommercialAccountingInvoiceExportApproval"
 FOR EACH ROW EXECUTE FUNCTION bind_invoice_approval_tax_code();
