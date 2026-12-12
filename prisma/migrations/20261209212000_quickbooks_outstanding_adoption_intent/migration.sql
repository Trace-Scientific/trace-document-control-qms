BEGIN;

-- Prevent writes to either history while initializing the per-job count.
LOCK TABLE "CommercialAccountingInvoiceAdoptionAuthorization", "CommercialAccountingInvoiceAdoptionWithdrawal"
  IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE "CommercialAccountingInvoiceAdoptionIntentCount" (
  "jobId" uuid PRIMARY KEY REFERENCES "CommercialAccountingSyncJob"("id") ON DELETE RESTRICT,
  "outstandingCount" bigint NOT NULL CHECK ("outstandingCount" >= 0)
);

-- An older job may already have competing intents. Preserve all evidence and
-- require every outstanding intent to be withdrawn before recording another.
INSERT INTO "CommercialAccountingInvoiceAdoptionIntentCount" ("jobId", "outstandingCount")
SELECT r."jobId", count(*)
FROM "CommercialAccountingInvoiceAdoptionAuthorization" a
JOIN "CommercialAccountingInvoiceRecoveryReview" r ON r."id" = a."reviewId"
LEFT JOIN "CommercialAccountingInvoiceAdoptionWithdrawal" w ON w."authorizationId" = a."id"
WHERE w."authorizationId" IS NULL
GROUP BY r."jobId";

CREATE FUNCTION claim_quickbooks_adoption_intent_slot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "CommercialAccountingInvoiceAdoptionIntentCount" ("jobId", "outstandingCount")
  SELECT r."jobId", 1
  FROM "CommercialAccountingInvoiceRecoveryReview" r WHERE r."id" = NEW."reviewId"
  ON CONFLICT ("jobId") DO UPDATE SET "outstandingCount" = 1
  WHERE "CommercialAccountingInvoiceAdoptionIntentCount"."outstandingCount" = 0;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'An outstanding adoption intent already exists for this export job';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION release_quickbooks_adoption_intent_slot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "CommercialAccountingInvoiceAdoptionIntentCount" slots
  SET "outstandingCount" = slots."outstandingCount" - 1
  FROM "CommercialAccountingInvoiceAdoptionAuthorization" a
  JOIN "CommercialAccountingInvoiceRecoveryReview" r ON r."id" = a."reviewId"
  WHERE a."id" = NEW."authorizationId" AND slots."jobId" = r."jobId"
    AND slots."outstandingCount" > 0;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Outstanding adoption intent history is inconsistent for this export job';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER accounting_invoice_adoption_intent_claim
AFTER INSERT ON "CommercialAccountingInvoiceAdoptionAuthorization"
FOR EACH ROW EXECUTE FUNCTION claim_quickbooks_adoption_intent_slot();

CREATE TRIGGER accounting_invoice_adoption_intent_release
AFTER INSERT ON "CommercialAccountingInvoiceAdoptionWithdrawal"
FOR EACH ROW EXECUTE FUNCTION release_quickbooks_adoption_intent_slot();

COMMIT;
