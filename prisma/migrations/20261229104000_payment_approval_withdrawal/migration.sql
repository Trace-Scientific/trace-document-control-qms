-- Preserve original approval snapshots while permitting a single new,
-- freshly verified approval after an unposted approval is withdrawn.
ALTER TABLE "CommercialAccountingPaymentApproval"
 ADD COLUMN "withdrawn" boolean NOT NULL DEFAULT false,
 ADD COLUMN "revision" integer NOT NULL DEFAULT 1 CHECK ("revision">0),
 ADD COLUMN "previousApprovalId" uuid REFERENCES "CommercialAccountingPaymentApproval"("id") ON DELETE RESTRICT,
 ADD CONSTRAINT "payment_approval_revision_lineage" CHECK (("revision"=1)=("previousApprovalId" IS NULL));
DO $$
DECLARE constraint_name text;
BEGIN
 SELECT conname INTO STRICT constraint_name FROM pg_constraint
 WHERE conrelid='"CommercialAccountingPaymentApproval"'::regclass AND contype='u';
 EXECUTE format('ALTER TABLE "CommercialAccountingPaymentApproval" DROP CONSTRAINT %I', constraint_name);
END $$;
CREATE UNIQUE INDEX "accounting_payment_one_current_approval" ON "CommercialAccountingPaymentApproval" ("connectionId","externalPaymentId") WHERE NOT "withdrawn";
CREATE UNIQUE INDEX "accounting_payment_approval_revision" ON "CommercialAccountingPaymentApproval" ("connectionId","externalPaymentId","revision");
CREATE UNIQUE INDEX "accounting_payment_approval_successor" ON "CommercialAccountingPaymentApproval" ("previousApprovalId") WHERE "previousApprovalId" IS NOT NULL;

CREATE INDEX "CommercialPayment_reference_lookup" ON "CommercialPayment" ("reference");

CREATE TABLE "CommercialAccountingPaymentApprovalWithdrawal" (
 "approvalId" uuid PRIMARY KEY REFERENCES "CommercialAccountingPaymentApproval"("id") ON DELETE RESTRICT,
 "actorIdentityId" uuid NOT NULL,
 "actorMembershipId" uuid NOT NULL,
 "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION guard_payment_approval_withdrawal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p "CommercialAccountingPaymentApproval"%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Payment approval withdrawal history is immutable'; END IF;
 SELECT a.* INTO p FROM "CommercialAccountingPaymentApproval" a JOIN "CommercialAccountingConnection" c ON c."id"=a."connectionId"
 WHERE a."id"=NEW."approvalId" AND c."environment"='SANDBOX' AND c."provider"='QUICKBOOKS_ONLINE' FOR UPDATE OF a;
 IF NOT FOUND OR p."withdrawn" THEN RAISE EXCEPTION 'Current sandbox approval required'; END IF;
 IF EXISTS (SELECT 1 FROM "CommercialAccountingPaymentMap" m WHERE m."connectionId"=p."connectionId" AND m."externalPaymentId"=p."externalPaymentId")
 OR EXISTS (SELECT 1 FROM "CommercialPayment" l WHERE l."reference"='QBO:'||p."id"::text)
 THEN RAISE EXCEPTION 'Posted or uncertain payment evidence requires reconciliation'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "PaymentApprovalWithdrawal_guard" BEFORE INSERT OR UPDATE OR DELETE ON "CommercialAccountingPaymentApprovalWithdrawal"
 FOR EACH ROW EXECUTE FUNCTION guard_payment_approval_withdrawal();
CREATE FUNCTION apply_payment_approval_withdrawal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE "CommercialAccountingPaymentApproval" SET "withdrawn"=true WHERE "id"=NEW."approvalId";
 RETURN NEW;
END;
$$;
CREATE TRIGGER "PaymentApprovalWithdrawal_apply" AFTER INSERT ON "CommercialAccountingPaymentApprovalWithdrawal"
 FOR EACH ROW EXECUTE FUNCTION apply_payment_approval_withdrawal();

-- A local import referencing a known approval must serialize with withdrawal,
-- even if another SQL writer attempts the insert without the service lock.
CREATE FUNCTION guard_withdrawn_accounting_payment_posting() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE was_withdrawn boolean;
BEGIN
 IF NEW."reference" ~ '^QBO:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
  SELECT "withdrawn" INTO was_withdrawn FROM "CommercialAccountingPaymentApproval"
  WHERE "id"=substring(NEW."reference" FROM 5)::uuid FOR UPDATE;
  IF was_withdrawn THEN RAISE EXCEPTION 'Withdrawn payment approval cannot be posted'; END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "CommercialPayment_approval_withdrawal_guard" BEFORE INSERT ON "CommercialPayment"
 FOR EACH ROW EXECUTE FUNCTION guard_withdrawn_accounting_payment_posting();

-- Mapping creation also serializes on an active approval where one exists.
CREATE FUNCTION guard_accounting_payment_mapping_withdrawal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM "CommercialAccountingPaymentApproval" p WHERE p."connectionId"=NEW."connectionId"
  AND p."externalPaymentId"=NEW."externalPaymentId" AND NOT p."withdrawn" FOR UPDATE;
 IF EXISTS (SELECT 1 FROM "CommercialPayment" l JOIN "CommercialAccountingPaymentApproval" p
   ON l."reference"='QBO:'||p."id"::text WHERE l."id"=NEW."paymentId" AND p."withdrawn") THEN
  RAISE EXCEPTION 'Withdrawn approval cannot acquire a payment mapping';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "CommercialAccountingPaymentMap_approval_withdrawal_guard" BEFORE INSERT OR UPDATE ON "CommercialAccountingPaymentMap"
 FOR EACH ROW EXECUTE FUNCTION guard_accounting_payment_mapping_withdrawal();

CREATE OR REPLACE FUNCTION guard_accounting_payment_approval() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE allocation jsonb; total bigint := 0; seen text[] := ARRAY[]::text[]; prior "CommercialAccountingPaymentApproval"%ROWTYPE;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF NOT OLD."withdrawn" AND NEW."withdrawn" AND (to_jsonb(NEW)-'withdrawn')=(to_jsonb(OLD)-'withdrawn')
    AND EXISTS(SELECT 1 FROM "CommercialAccountingPaymentApprovalWithdrawal" WHERE "approvalId"=OLD."id") THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Payment approvals are immutable';
 ELSIF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Payment approvals are immutable'; END IF;
 IF NEW."withdrawn" THEN RAISE EXCEPTION 'New approval cannot start withdrawn'; END IF;
 SELECT * INTO prior FROM "CommercialAccountingPaymentApproval" WHERE "connectionId"=NEW."connectionId"
  AND "externalPaymentId"=NEW."externalPaymentId" ORDER BY "revision" DESC LIMIT 1 FOR UPDATE;
 IF FOUND THEN
  IF NOT prior."withdrawn" OR NEW."previousApprovalId" IS DISTINCT FROM prior."id" OR NEW."revision"<>prior."revision"+1 THEN
   RAISE EXCEPTION 'Fresh approval must replace the latest withdrawn snapshot';
  END IF;
 ELSIF NEW."revision"<>1 OR NEW."previousApprovalId" IS NOT NULL THEN RAISE EXCEPTION 'Invalid initial approval'; END IF;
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
