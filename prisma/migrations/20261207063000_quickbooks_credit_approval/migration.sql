CREATE TABLE "CommercialAccountingCreditApproval" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "connectionId" uuid NOT NULL REFERENCES "CommercialAccountingConnection"("id") ON DELETE RESTRICT,
 "invoiceId" uuid NOT NULL REFERENCES "CommercialInvoice"("id") ON DELETE RESTRICT,
 "externalCreditMemoId" text NOT NULL CHECK ("externalCreditMemoId" ~ '^[0-9]{1,200}$'),
 "externalCreditVersion" text NOT NULL CHECK ("externalCreditVersion" ~ '^[0-9]{1,100}$'),
 "externalApplicationId" text NOT NULL CHECK ("externalApplicationId" ~ '^[0-9]{1,200}$'),
 "externalApplicationVersion" text NOT NULL CHECK ("externalApplicationVersion" ~ '^[0-9]{1,100}$'),
 "externalInvoiceId" text NOT NULL CHECK ("externalInvoiceId" ~ '^[0-9]{1,200}$'),
 "externalCustomerId" text NOT NULL CHECK ("externalCustomerId" ~ '^[0-9]{1,200}$'),
 "currency" text NOT NULL CHECK ("currency"='USD'),
 "amountCents" integer NOT NULL CHECK ("amountCents">0),
 "transactionDate" date NOT NULL,
 "approvedByIdentityId" uuid NOT NULL,
 "approvalReason" text NOT NULL CHECK (length(btrim("approvalReason")) BETWEEN 1 AND 1000),
 "verifiedAt" timestamptz NOT NULL,
 "approvedAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE ("connectionId","externalCreditMemoId"),
 UNIQUE ("connectionId","externalApplicationId"),
 FOREIGN KEY ("connectionId","externalInvoiceId") REFERENCES "CommercialAccountingInvoiceMap"("connectionId","externalInvoiceId") ON DELETE RESTRICT,
 CHECK ("verifiedAt"<="approvedAt")
);
CREATE FUNCTION guard_accounting_credit_approval() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Credit approvals are immutable'; END IF;
 IF NEW."verifiedAt" NOT BETWEEN clock_timestamp()-interval '5 minutes' AND clock_timestamp() OR NEW."transactionDate">(clock_timestamp() AT TIME ZONE 'UTC')::date THEN RAISE EXCEPTION 'Credit verification stale or invalid'; END IF;
 IF NOT EXISTS (SELECT 1 FROM "CommercialAccountingConnection" WHERE "id"=NEW."connectionId" AND "environment"='SANDBOX' AND "provider"='QUICKBOOKS_ONLINE') THEN RAISE EXCEPTION 'Sandbox connection required'; END IF;
 PERFORM 1 FROM "CommercialInvoice" WHERE "id"=NEW."invoiceId" FOR UPDATE;
 IF NOT EXISTS (
 SELECT 1 FROM "CommercialInvoice" i JOIN "CommercialAccountingInvoiceMap" m ON m."invoiceId"=i."id"
 JOIN "CommercialAccountingCustomerMap" c ON c."connectionId"=m."connectionId" AND c."customerAccountId"=i."customerAccountId"
 WHERE i."id"=NEW."invoiceId" AND i."status"='ISSUED' AND i."currency"=NEW."currency"
 AND m."connectionId"=NEW."connectionId" AND m."externalInvoiceId"=NEW."externalInvoiceId" AND c."externalCustomerId"=NEW."externalCustomerId"
 AND commercial_invoice_remaining(i."id")>=NEW."amountCents"
 AND NOT EXISTS (SELECT 1 FROM "CommercialInvoiceCredit" x WHERE x."invoiceId"=i."id")
 ) THEN RAISE EXCEPTION 'Credit invoice not eligible'; END IF;
 IF EXISTS (SELECT 1 FROM "CommercialAccountingCreditMap" WHERE "connectionId"=NEW."connectionId" AND "externalCreditMemoId"=NEW."externalCreditMemoId") THEN RAISE EXCEPTION 'Credit already mapped'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER commercial_accounting_credit_approval_guard BEFORE INSERT OR UPDATE OR DELETE ON "CommercialAccountingCreditApproval" FOR EACH ROW EXECUTE FUNCTION guard_accounting_credit_approval();
-- Foundation only: no approval endpoint, posting worker, or external mutation enabled.
