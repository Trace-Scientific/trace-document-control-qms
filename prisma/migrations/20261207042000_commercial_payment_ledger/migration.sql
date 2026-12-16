CREATE TABLE "CommercialPayment" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "invoiceId" UUID NOT NULL REFERENCES "CommercialInvoice"("id") ON DELETE RESTRICT,
  "amountCents" integer NOT NULL CHECK ("amountCents" > 0),
  "receivedAt" timestamptz NOT NULL,
  "method" text NOT NULL CHECK ("method" IN ('ACH','CHECK','WIRE','CARD','OTHER')),
  "reference" text NOT NULL CHECK (length(btrim("reference")) BETWEEN 1 AND 200),
  "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
  "createdByIdentityId" UUID NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("invoiceId","reference")
);

CREATE FUNCTION enforce_commercial_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE invoice_amount integer;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Payment ledger is append-only'; END IF;
  SELECT "baseAmountCents" INTO invoice_amount FROM "CommercialInvoice"
    WHERE "id" = NEW."invoiceId" AND "status" = 'ISSUED' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment requires issued invoice'; END IF;
  IF NEW."receivedAt" > CURRENT_TIMESTAMP THEN RAISE EXCEPTION 'Payment date cannot be in the future'; END IF;
  IF NEW."amountCents" + COALESCE((SELECT SUM("amountCents") FROM "CommercialPayment" WHERE "invoiceId" = NEW."invoiceId"),0) > invoice_amount THEN
    RAISE EXCEPTION 'Payment exceeds invoice balance';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "CommercialPayment_guard" BEFORE INSERT OR UPDATE OR DELETE ON "CommercialPayment"
FOR EACH ROW EXECUTE FUNCTION enforce_commercial_payment();

CREATE FUNCTION prevent_paid_invoice_void() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" = 'VOIDED' AND EXISTS (SELECT 1 FROM "CommercialPayment" WHERE "invoiceId" = OLD."id") THEN
    RAISE EXCEPTION 'Invoice with recorded payments cannot be voided';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "CommercialInvoice_payment_void_guard" BEFORE UPDATE ON "CommercialInvoice"
FOR EACH ROW EXECUTE FUNCTION prevent_paid_invoice_void();
