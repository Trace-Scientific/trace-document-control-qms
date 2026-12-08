CREATE TABLE "CommercialAccountingInvoiceRecoveryReview" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "jobId" uuid NOT NULL REFERENCES "CommercialAccountingInvoiceExportApproval"("jobId") ON DELETE RESTRICT,
 "connectionId" uuid NOT NULL REFERENCES "CommercialAccountingConnection"("id") ON DELETE RESTRICT,
 "externalInvoiceId" text NOT NULL CHECK ("externalInvoiceId" ~ '^[0-9]{1,200}$'),
 "externalVersion" text NOT NULL CHECK ("externalVersion" ~ '^[0-9]{1,100}$'),
 "reviewedByIdentityId" uuid NOT NULL,
 "reviewedByMembershipId" uuid NOT NULL,
 "reviewReason" text NOT NULL CHECK (length(btrim("reviewReason")) BETWEEN 1 AND 1000),
 "verifiedAt" timestamptz NOT NULL,
 "reviewedAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 "decision" text NOT NULL CHECK ("decision"='MATCH_RECORDED_NO_ADOPTION'),
 CHECK ("verifiedAt"<="reviewedAt")
);
CREATE INDEX "CommercialAccountingInvoiceRecoveryReview_job_idx" ON "CommercialAccountingInvoiceRecoveryReview"("jobId","reviewedAt");
CREATE FUNCTION guard_accounting_invoice_recovery_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Recovery reviews are immutable'; END IF;
 IF NEW."verifiedAt" NOT BETWEEN clock_timestamp()-interval '60 seconds' AND clock_timestamp() THEN RAISE EXCEPTION 'Recovery verification stale'; END IF;
 PERFORM 1 FROM "CommercialAccountingSyncJob" WHERE "id"=NEW."jobId" FOR UPDATE;
 IF NOT EXISTS (
 SELECT 1 FROM "CommercialAccountingSyncJob" j JOIN "CommercialAccountingConnection" a ON a."id"=j."connectionId"
 WHERE j."id"=NEW."jobId" AND j."connectionId"=NEW."connectionId" AND j."operation"='INVOICE_EXPORT' AND j."status"='REVIEW_REQUIRED'
 AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 ) THEN RAISE EXCEPTION 'Recovery review unavailable'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER accounting_invoice_recovery_review_guard BEFORE INSERT OR UPDATE OR DELETE ON "CommercialAccountingInvoiceRecoveryReview" FOR EACH ROW EXECUTE FUNCTION guard_accounting_invoice_recovery_review();
-- Evidence only; no mapping, retry, ledger posting or completion authorization.
