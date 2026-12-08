CREATE TABLE "CommercialAccountingInvoiceAdoptionAuthorization" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "reviewId" uuid NOT NULL UNIQUE REFERENCES "CommercialAccountingInvoiceRecoveryReview"("id") ON DELETE RESTRICT,
 "authorizedByIdentityId" uuid NOT NULL,
 "authorizedByMembershipId" uuid NOT NULL,
 "authorizationReason" text NOT NULL CHECK (length(btrim("authorizationReason")) BETWEEN 1 AND 1000),
 "verifiedAt" timestamptz NOT NULL,
 "authorizedAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 "decision" text NOT NULL CHECK ("decision"='ADOPTION_INTENT_EXECUTION_DISABLED'),
 CHECK ("verifiedAt"<="authorizedAt")
);
CREATE FUNCTION guard_accounting_invoice_adoption_authorization() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Adoption authorizations are immutable'; END IF;
 IF NEW."verifiedAt" NOT BETWEEN clock_timestamp()-interval '60 seconds' AND clock_timestamp() THEN RAISE EXCEPTION 'Adoption verification stale'; END IF;
 PERFORM 1 FROM "CommercialAccountingSyncJob" j JOIN "CommercialAccountingInvoiceRecoveryReview" r ON r."jobId"=j."id" WHERE r."id"=NEW."reviewId" FOR UPDATE OF j;
 IF NOT EXISTS (
 SELECT 1 FROM "CommercialAccountingInvoiceRecoveryReview" r
 JOIN "CommercialAccountingSyncJob" j ON j."id"=r."jobId" AND j."connectionId"=r."connectionId"
 JOIN "CommercialAccountingConnection" a ON a."id"=j."connectionId"
 WHERE r."id"=NEW."reviewId" AND r."decision"='MATCH_RECORDED_NO_ADOPTION'
 AND j."operation"='INVOICE_EXPORT' AND j."status"='REVIEW_REQUIRED'
 AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 AND NEW."verifiedAt">=r."reviewedAt"
 ) THEN RAISE EXCEPTION 'Adoption authorization unavailable'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER accounting_invoice_adoption_authorization_guard BEFORE INSERT OR UPDATE OR DELETE ON "CommercialAccountingInvoiceAdoptionAuthorization" FOR EACH ROW EXECUTE FUNCTION guard_accounting_invoice_adoption_authorization();
-- Intent foundation only. No execution endpoint or permission to mutate mappings.
