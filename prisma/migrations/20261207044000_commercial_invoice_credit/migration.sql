CREATE TABLE "CommercialInvoiceCredit" (
 "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 "invoiceId" UUID NOT NULL REFERENCES "CommercialInvoice"("id") ON DELETE RESTRICT,
 "amountCents" integer NOT NULL CHECK ("amountCents" > 0),
 "reference" text NOT NULL CHECK (length(btrim("reference")) BETWEEN 1 AND 200),
 "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
 "createdByIdentityId" UUID NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE ("invoiceId","reference")
);
CREATE FUNCTION commercial_invoice_remaining(invoice_id uuid) RETURNS bigint LANGUAGE sql VOLATILE AS $$
 SELECT i."baseAmountCents"::bigint
 - COALESCE((SELECT SUM(p."amountCents") FROM "CommercialPayment" p WHERE p."invoiceId"=i."id" AND NOT EXISTS (SELECT 1 FROM "CommercialPaymentReversal" r WHERE r."paymentId"=p."id")),0)
 - COALESCE((SELECT SUM(c."amountCents") FROM "CommercialInvoiceCredit" c WHERE c."invoiceId"=i."id"),0)
 FROM "CommercialInvoice" i WHERE i."id"=invoice_id;
$$;
CREATE FUNCTION enforce_commercial_invoice_credit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Invoice credits are immutable'; END IF;
 PERFORM 1 FROM "CommercialInvoice" WHERE "id"=NEW."invoiceId" AND "status"='ISSUED' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Credit requires issued invoice'; END IF;
 IF NEW."amountCents" > commercial_invoice_remaining(NEW."invoiceId") THEN RAISE EXCEPTION 'Credit exceeds remaining balance'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "CommercialInvoiceCredit_guard" BEFORE INSERT OR UPDATE OR DELETE ON "CommercialInvoiceCredit"
FOR EACH ROW EXECUTE FUNCTION enforce_commercial_invoice_credit();
CREATE OR REPLACE FUNCTION enforce_commercial_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Payment ledger is append-only'; END IF;
 PERFORM 1 FROM "CommercialInvoice" WHERE "id"=NEW."invoiceId" AND "status"='ISSUED' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Payment requires issued invoice'; END IF;
 IF NEW."receivedAt" > CURRENT_TIMESTAMP THEN RAISE EXCEPTION 'Payment date cannot be in the future'; END IF;
 IF NEW."amountCents" > commercial_invoice_remaining(NEW."invoiceId") THEN RAISE EXCEPTION 'Payment exceeds invoice balance'; END IF;
 RETURN NEW;
END;
$$;
CREATE FUNCTION prevent_credited_invoice_void() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."status"='VOIDED' AND EXISTS (SELECT 1 FROM "CommercialInvoiceCredit" WHERE "invoiceId"=OLD."id") THEN RAISE EXCEPTION 'Invoice with credits cannot be voided'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "CommercialInvoice_credit_void_guard" BEFORE UPDATE ON "CommercialInvoice"
FOR EACH ROW EXECUTE FUNCTION prevent_credited_invoice_void();
