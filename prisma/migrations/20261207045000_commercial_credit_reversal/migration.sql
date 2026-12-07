CREATE TABLE "CommercialCreditReversal" (
 "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 "creditId" UUID NOT NULL UNIQUE REFERENCES "CommercialInvoiceCredit"("id") ON DELETE RESTRICT,
 "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
 "createdByIdentityId" UUID NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE FUNCTION enforce_commercial_credit_reversal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Credit reversal is immutable'; END IF;
 PERFORM 1 FROM "CommercialInvoice" i JOIN "CommercialInvoiceCredit" c ON c."invoiceId"=i."id"
 WHERE c."id"=NEW."creditId" AND i."status"='ISSUED' FOR UPDATE OF i;
 IF NOT FOUND THEN RAISE EXCEPTION 'Credit reversal requires issued invoice'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "CommercialCreditReversal_guard" BEFORE INSERT OR UPDATE OR DELETE ON "CommercialCreditReversal"
FOR EACH ROW EXECUTE FUNCTION enforce_commercial_credit_reversal();
CREATE OR REPLACE FUNCTION commercial_invoice_remaining(invoice_id uuid) RETURNS bigint LANGUAGE sql VOLATILE AS $$
 SELECT i."baseAmountCents"::bigint
 - COALESCE((SELECT SUM(p."amountCents") FROM "CommercialPayment" p WHERE p."invoiceId"=i."id" AND NOT EXISTS (SELECT 1 FROM "CommercialPaymentReversal" r WHERE r."paymentId"=p."id")),0)
 - COALESCE((SELECT SUM(c."amountCents") FROM "CommercialInvoiceCredit" c WHERE c."invoiceId"=i."id" AND NOT EXISTS (SELECT 1 FROM "CommercialCreditReversal" r WHERE r."creditId"=c."id")),0)
 FROM "CommercialInvoice" i WHERE i."id"=invoice_id;
$$;
