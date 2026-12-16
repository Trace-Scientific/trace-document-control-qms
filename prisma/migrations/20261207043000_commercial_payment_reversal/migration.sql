CREATE TABLE "CommercialPaymentReversal" (
 "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 "paymentId" UUID NOT NULL UNIQUE REFERENCES "CommercialPayment"("id") ON DELETE RESTRICT,
 "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
 "createdByIdentityId" UUID NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE FUNCTION enforce_commercial_payment_reversal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Payment reversal is immutable'; END IF;
 PERFORM 1 FROM "CommercialInvoice" i JOIN "CommercialPayment" p ON p."invoiceId" = i."id"
 WHERE p."id" = NEW."paymentId" AND i."status" = 'ISSUED' FOR UPDATE OF i;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reversal requires issued invoice'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "CommercialPaymentReversal_guard" BEFORE INSERT OR UPDATE OR DELETE ON "CommercialPaymentReversal"
FOR EACH ROW EXECUTE FUNCTION enforce_commercial_payment_reversal();

CREATE OR REPLACE FUNCTION enforce_commercial_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE invoice_amount integer;
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Payment ledger is append-only'; END IF;
 SELECT "baseAmountCents" INTO invoice_amount FROM "CommercialInvoice" WHERE "id" = NEW."invoiceId" AND "status" = 'ISSUED' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Payment requires issued invoice'; END IF;
 IF NEW."receivedAt" > CURRENT_TIMESTAMP THEN RAISE EXCEPTION 'Payment date cannot be in the future'; END IF;
 IF NEW."amountCents" + COALESCE((SELECT SUM(p."amountCents") FROM "CommercialPayment" p WHERE p."invoiceId" = NEW."invoiceId" AND NOT EXISTS (SELECT 1 FROM "CommercialPaymentReversal" r WHERE r."paymentId" = p."id")),0) > invoice_amount THEN
 RAISE EXCEPTION 'Payment exceeds invoice balance'; END IF;
 RETURN NEW;
END;
$$;
