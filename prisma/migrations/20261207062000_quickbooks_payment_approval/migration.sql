CREATE TABLE "CommercialAccountingPaymentApproval" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "connectionId" uuid NOT NULL REFERENCES "CommercialAccountingConnection"("id") ON DELETE RESTRICT,
 "externalPaymentId" text NOT NULL CHECK ("externalPaymentId" ~ '^[0-9]{1,200}$'),
 "externalVersion" text NOT NULL CHECK ("externalVersion" ~ '^[0-9]{1,100}$'),
 "externalCustomerId" text NOT NULL CHECK ("externalCustomerId" ~ '^[0-9]{1,200}$'),
 "currency" text NOT NULL CHECK ("currency" = 'USD'),
 "amountCents" integer NOT NULL CHECK ("amountCents" > 0),
 "transactionDate" date NOT NULL,
 "allocations" jsonb NOT NULL CHECK (jsonb_typeof("allocations") = 'array'),
 "approvedByIdentityId" uuid NOT NULL,
 "approvalReason" text NOT NULL CHECK (length(btrim("approvalReason")) BETWEEN 1 AND 1000),
 "verifiedAt" timestamptz NOT NULL,
 "approvedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE ("connectionId","externalPaymentId"),
 CHECK ("verifiedAt" <= "approvedAt")
);

CREATE FUNCTION guard_accounting_payment_approval() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE allocation jsonb; total bigint := 0; seen text[] := ARRAY[]::text[];
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Payment approvals are immutable'; END IF;
 IF NOT EXISTS (SELECT 1 FROM "CommercialAccountingConnection" WHERE "id"=NEW."connectionId" AND "environment"='SANDBOX' AND "provider"='QUICKBOOKS_ONLINE') THEN
 RAISE EXCEPTION 'Sandbox connection required'; END IF;
 IF NEW."transactionDate" > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date OR NEW."verifiedAt" < clock_timestamp()-interval '5 minutes' THEN RAISE EXCEPTION 'Payment verification stale or invalid'; END IF;
 IF jsonb_array_length(NEW."allocations") NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Invalid allocation count'; END IF;
 FOR allocation IN SELECT value FROM jsonb_array_elements(NEW."allocations") LOOP
 IF jsonb_typeof(allocation) <> 'object' OR coalesce(allocation->>'externalInvoiceId','') !~ '^[0-9]{1,200}$' OR coalesce(allocation->>'amountCents','') !~ '^[1-9][0-9]{0,9}$' OR coalesce(allocation->>'invoiceId','') !~ '^[0-9a-fA-F-]{36}$' THEN RAISE EXCEPTION 'Invalid allocation'; END IF;
 IF allocation->>'externalInvoiceId'=ANY(seen) THEN RAISE EXCEPTION 'Duplicate allocation'; END IF;
 seen := array_append(seen,allocation->>'externalInvoiceId');
 total := total+(allocation->>'amountCents')::bigint;
 IF NOT EXISTS (
 SELECT 1 FROM "CommercialAccountingInvoiceMap" m JOIN "CommercialInvoice" i ON i."id"=m."invoiceId"
 JOIN "CommercialAccountingCustomerMap" c ON c."connectionId"=m."connectionId" AND c."customerAccountId"=i."customerAccountId"
 WHERE m."connectionId"=NEW."connectionId" AND m."externalInvoiceId"=allocation->>'externalInvoiceId'
 AND i."id"=(allocation->>'invoiceId')::uuid AND i."status"='ISSUED' AND i."currency"=NEW."currency"
 AND c."externalCustomerId"=NEW."externalCustomerId"
 AND commercial_invoice_remaining(i."id") >= (allocation->>'amountCents')::bigint
 AND NOT EXISTS (SELECT 1 FROM "CommercialPayment" p WHERE p."invoiceId"=i."id")
 ) THEN RAISE EXCEPTION 'Allocation not eligible'; END IF;
 END LOOP;
 IF total<>NEW."amountCents" THEN RAISE EXCEPTION 'Allocation total mismatch'; END IF;
 IF EXISTS (SELECT 1 FROM "CommercialAccountingPaymentMap" WHERE "connectionId"=NEW."connectionId" AND "externalPaymentId"=NEW."externalPaymentId") THEN RAISE EXCEPTION 'Payment already mapped'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER commercial_accounting_payment_approval_guard BEFORE INSERT OR UPDATE OR DELETE ON "CommercialAccountingPaymentApproval" FOR EACH ROW EXECUTE FUNCTION guard_accounting_payment_approval();
