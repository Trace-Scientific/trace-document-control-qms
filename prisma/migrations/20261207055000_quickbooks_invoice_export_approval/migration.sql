CREATE TABLE "CommercialAccountingInvoiceExportApproval" (
 "jobId" uuid PRIMARY KEY REFERENCES "CommercialAccountingSyncJob"("id") ON DELETE RESTRICT,
 "invoiceId" uuid NOT NULL REFERENCES "CommercialInvoice"("id") ON DELETE RESTRICT,
 "externalCustomerId" text NOT NULL CHECK ("externalCustomerId" ~ '^[0-9]{1,200}$'),
 "externalItemId" text NOT NULL CHECK ("externalItemId" ~ '^[0-9]{1,200}$'),
 "invoiceNumber" bigint NOT NULL,
 "currency" text NOT NULL CHECK ("currency"='USD'),
 "amountCents" integer NOT NULL CHECK ("amountCents">0),
 "issuedAt" timestamptz NOT NULL,
 "dueAt" timestamptz NOT NULL CHECK ("dueAt">="issuedAt"),
 "taxTreatment" text NOT NULL CHECK ("taxTreatment"='NON_TAXABLE_CONFIRMED'),
 "taxVerificationReason" text NOT NULL CHECK (length(btrim("taxVerificationReason")) BETWEEN 1 AND 1000),
 "approvalReason" text NOT NULL CHECK (length(btrim("approvalReason")) BETWEEN 1 AND 1000),
 "approvedByIdentityId" uuid NOT NULL,
 "approvedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE FUNCTION enforce_accounting_invoice_export_approval() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP <> 'INSERT' THEN
  RAISE EXCEPTION 'Invoice export approval snapshots are immutable';
 END IF;
 PERFORM 1 FROM "CommercialInvoice" i WHERE i."id"=NEW."invoiceId" FOR UPDATE;
 IF NOT EXISTS (
 SELECT 1 FROM "CommercialAccountingSyncJob" j
 JOIN "CommercialAccountingConnection" a ON a."id"=j."connectionId"
 JOIN "CommercialInvoice" i ON i."id"=NEW."invoiceId"
 JOIN "CommercialAccountingCustomerMap" cm ON cm."connectionId"=a."id" AND cm."customerAccountId"=i."customerAccountId"
 JOIN "CommercialAccountingItemMap" im ON im."connectionId"=a."id" AND im."purpose"='SUBSCRIPTION_SERVICE'
 JOIN "CommercialAccountingInvoiceTaxConfiguration" t ON t."connectionId"=a."id"
 WHERE j."id"=NEW."jobId" AND j."operation"='INVOICE_EXPORT' AND j."status"='PENDING'
 AND j."sourceKey"=i."id"::text AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 AND i."status"='ISSUED' AND i."invoiceNumber"=NEW."invoiceNumber"
 AND i."currency"=NEW."currency" AND i."baseAmountCents"=NEW."amountCents"
 AND i."issuedAt"=NEW."issuedAt" AND i."dueAt"=NEW."dueAt"
 AND cm."externalCustomerId"=NEW."externalCustomerId" AND im."externalItemId"=NEW."externalItemId"
 AND t."treatment"=NEW."taxTreatment"
 AND NOT EXISTS (SELECT 1 FROM "CommercialAccountingInvoiceMap" m WHERE m."connectionId"=a."id" AND m."invoiceId"=i."id")
 AND NOT EXISTS (SELECT 1 FROM "CommercialPayment" p WHERE p."invoiceId"=i."id")
 AND NOT EXISTS (SELECT 1 FROM "CommercialInvoiceCredit" c WHERE c."invoiceId"=i."id")
 ) THEN RAISE EXCEPTION 'Invoice export approval does not match eligible source records'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "CommercialAccountingInvoiceExportApproval_guard"
 BEFORE INSERT OR UPDATE OR DELETE ON "CommercialAccountingInvoiceExportApproval"
 FOR EACH ROW EXECUTE FUNCTION enforce_accounting_invoice_export_approval();
