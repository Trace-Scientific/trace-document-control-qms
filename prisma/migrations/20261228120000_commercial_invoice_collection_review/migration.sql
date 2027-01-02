-- Internal collection planning only; no messaging, payment processing or access changes.
CREATE TABLE "CommercialInvoiceCollectionReview" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "invoiceId" uuid NOT NULL REFERENCES "CommercialInvoice"("id") ON DELETE RESTRICT,
  "sequence" integer NOT NULL CHECK ("sequence">0),
  "snapshotHash" text NOT NULL CHECK ("snapshotHash" ~ '^[a-f0-9]{64}$'),
  "submissionKey" uuid NOT NULL UNIQUE,
  "disposition" text NOT NULL CHECK ("disposition" IN ('CONTACT_PLANNED','AWAITING_CUSTOMER','DISPUTE_REVIEW','INTERNAL_REVIEW')),
  "followUpAt" timestamptz NOT NULL,
  "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
  "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
  "actorMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
  "recordedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("invoiceId","sequence"),
  CHECK ("followUpAt">"recordedAt")
);
CREATE FUNCTION enforce_invoice_collection_review() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior_seq integer;
BEGIN
  PERFORM 1 FROM "CommercialInvoice" WHERE "id"=NEW."invoiceId" AND "status"='ISSUED' FOR UPDATE;
  IF NOT FOUND OR COALESCE(commercial_invoice_remaining(NEW."invoiceId"),0)<=0
  THEN RAISE EXCEPTION 'Outstanding issued invoice required'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "PlatformIdentity" pi JOIN "PlatformMembership" pm ON pm."identityId"=pi."id"
    WHERE pi."id"=NEW."actorIdentityId" AND pm."id"=NEW."actorMembershipId"
      AND pi."status"='ACTIVE' AND pm."status"='ACTIVE'
      AND 2=(SELECT count(DISTINCT pp."key") FROM "PlatformMembershipRole" pmr
        JOIN "PlatformRolePermission" prp ON prp."roleId"=pmr."roleId"
        JOIN "PlatformPermission" pp ON pp."id"=prp."permissionId"
        WHERE pmr."membershipId"=pm."id" AND pp."key" IN ('platform.subscription.read','platform.subscription.manage'))
  ) THEN RAISE EXCEPTION 'Active collection reviewer grants required'; END IF;
  SELECT COALESCE(max("sequence"),0) INTO prior_seq FROM "CommercialInvoiceCollectionReview" WHERE "invoiceId"=NEW."invoiceId";
  IF NEW."sequence"<>prior_seq+1 THEN RAISE EXCEPTION 'Current collection review sequence required'; END IF;
  NEW."recordedAt" := CURRENT_TIMESTAMP;
  RETURN NEW;
END $$;
CREATE TRIGGER "CommercialInvoiceCollectionReview_guard" BEFORE INSERT ON "CommercialInvoiceCollectionReview"
  FOR EACH ROW EXECUTE FUNCTION enforce_invoice_collection_review();
CREATE FUNCTION reject_invoice_collection_review_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Collection review history is append-only'; END $$;
CREATE TRIGGER "CommercialInvoiceCollectionReview_immutable" BEFORE UPDATE OR DELETE ON "CommercialInvoiceCollectionReview"
  FOR EACH ROW EXECUTE FUNCTION reject_invoice_collection_review_mutation();
