-- Local sandbox observations only. No provider execution, ledger mutation, or resolution.
CREATE TABLE "CommercialAccountingReconciliationReview" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "connectionId" uuid NOT NULL REFERENCES "CommercialAccountingConnection"("id") ON DELETE RESTRICT,
  "invoiceId" uuid NOT NULL REFERENCES "CommercialInvoice"("id") ON DELETE RESTRICT,
  "sequence" integer NOT NULL CHECK ("sequence">0),
  "snapshotHash" text NOT NULL CHECK ("snapshotHash" ~ '^[a-f0-9]{64}$'),
  "submissionKey" uuid NOT NULL UNIQUE,
  "disposition" text NOT NULL CHECK ("disposition" IN ('OBSERVED','FOLLOW_UP')),
  "followUpAt" timestamptz,
  "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
  "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
  "actorMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
  "recordedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("connectionId","invoiceId","sequence"),
  CHECK (("disposition"='FOLLOW_UP')=("followUpAt" IS NOT NULL)),
  CHECK ("followUpAt" IS NULL OR "followUpAt">"recordedAt")
);
CREATE FUNCTION enforce_accounting_reconciliation_review() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior_seq integer;
BEGIN
  PERFORM 1 FROM "CommercialInvoice" WHERE "id"=NEW."invoiceId" FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM "CommercialAccountingConnection" WHERE "id"=NEW."connectionId"
      AND "provider"='QUICKBOOKS_ONLINE' AND "environment"='SANDBOX')
  THEN RAISE EXCEPTION 'Sandbox accounting review required'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "CommercialInvoice" i WHERE i."id"=NEW."invoiceId" AND (
      (i."issuedAt" IS NOT NULL AND (
        EXISTS (SELECT 1 FROM "CommercialAccountingCustomerMap" m WHERE m."connectionId"=NEW."connectionId" AND m."customerAccountId"=i."customerAccountId")
        OR EXISTS (SELECT 1 FROM "CommercialAccountingSyncJob" j WHERE j."connectionId"=NEW."connectionId" AND j."operation"='CUSTOMER_EXPORT' AND j."sourceKey"=i."customerAccountId"::text)))
      OR EXISTS (SELECT 1 FROM "CommercialAccountingInvoiceMap" m WHERE m."connectionId"=NEW."connectionId" AND m."invoiceId"=i."id")
      OR EXISTS (SELECT 1 FROM "CommercialAccountingSyncJob" j WHERE j."connectionId"=NEW."connectionId" AND j."operation"='INVOICE_EXPORT' AND j."sourceKey"=i."id"::text)
      OR EXISTS (SELECT 1 FROM "CommercialInvoiceCredit" c JOIN "CommercialAccountingCreditMap" m ON m."creditId"=c."id"
        WHERE c."invoiceId"=i."id" AND m."connectionId"=NEW."connectionId")
    )) THEN RAISE EXCEPTION 'Invoice not in sandbox accounting scope'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "PlatformIdentity" pi JOIN "PlatformMembership" pm ON pm."identityId"=pi."id"
    WHERE pi."id"=NEW."actorIdentityId" AND pm."id"=NEW."actorMembershipId"
      AND pi."status"='ACTIVE' AND pm."status"='ACTIVE'
      AND 2=(SELECT count(DISTINCT pp."key") FROM "PlatformMembershipRole" pmr
        JOIN "PlatformRolePermission" prp ON prp."roleId"=pmr."roleId"
        JOIN "PlatformPermission" pp ON pp."id"=prp."permissionId"
        WHERE pmr."membershipId"=pm."id" AND pp."key" IN ('platform.subscription.read','platform.subscription.manage'))
  ) THEN RAISE EXCEPTION 'Active accounting reviewer grants required'; END IF;
  SELECT COALESCE(max("sequence"),0) INTO prior_seq FROM "CommercialAccountingReconciliationReview"
    WHERE "connectionId"=NEW."connectionId" AND "invoiceId"=NEW."invoiceId";
  IF NEW."sequence"<>prior_seq+1 THEN RAISE EXCEPTION 'Current accounting review sequence required'; END IF;
  NEW."recordedAt" := CURRENT_TIMESTAMP;
  RETURN NEW;
END $$;
CREATE TRIGGER "CommercialAccountingReconciliationReview_guard" BEFORE INSERT ON "CommercialAccountingReconciliationReview"
  FOR EACH ROW EXECUTE FUNCTION enforce_accounting_reconciliation_review();
CREATE FUNCTION reject_accounting_reconciliation_review_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Accounting review history is append-only'; END $$;
CREATE TRIGGER "CommercialAccountingReconciliationReview_immutable" BEFORE UPDATE OR DELETE ON "CommercialAccountingReconciliationReview"
  FOR EACH ROW EXECUTE FUNCTION reject_accounting_reconciliation_review_mutation();
