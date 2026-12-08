-- Preserve every historical review. Serialize new reviews through the existing job lock.
CREATE FUNCTION prevent_duplicate_invoice_recovery_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM "CommercialAccountingSyncJob" WHERE "id"=NEW."jobId" FOR UPDATE;
 IF EXISTS (SELECT 1 FROM "CommercialAccountingInvoiceRecoveryReview" r
 WHERE r."jobId"=NEW."jobId" AND r."externalInvoiceId"=NEW."externalInvoiceId"
 AND r."externalVersion"=NEW."externalVersion" AND r."reviewedByIdentityId"=NEW."reviewedByIdentityId"
 AND r."reviewReason"=NEW."reviewReason") THEN
 RAISE EXCEPTION 'Matching recovery review already recorded';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER accounting_invoice_recovery_review_dedup BEFORE INSERT ON "CommercialAccountingInvoiceRecoveryReview" FOR EACH ROW EXECUTE FUNCTION prevent_duplicate_invoice_recovery_review();
