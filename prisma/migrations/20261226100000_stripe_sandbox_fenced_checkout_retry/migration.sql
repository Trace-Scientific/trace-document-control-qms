-- A one-time, explicitly authorized replacement of an expired unpaid Stripe test
-- checkout. The original reservation and all evidence remain immutable.
INSERT INTO "Permission" ("id","key","description") VALUES
 (gen_random_uuid(),'billing.sandbox.recovery.retry','Independently authorize one fenced synthetic checkout replacement')
 ON CONFLICT ("key") DO NOTHING;

CREATE TABLE "StripeSandboxRetryAuthorization" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "requestId" uuid NOT NULL,
 "dispositionId" uuid NOT NULL UNIQUE REFERENCES "StripeSandboxRecoveryDisposition"("id") ON DELETE RESTRICT,
 "customerAccountId" uuid NOT NULL,
 "organizationId" uuid NOT NULL,
 "ownerUserId" uuid NOT NULL,
 "actorUserId" uuid NOT NULL,
 "retryIdempotencyKey" uuid NOT NULL,
 "revisionSha256" text NOT NULL CHECK ("revisionSha256" ~ '^[0-9a-f]{64}$'),
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 "ordinal" bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 CHECK ("ownerUserId"<>"actorUserId"),
 UNIQUE ("customerAccountId","retryIdempotencyKey"),
 UNIQUE ("id","requestId"),
 FOREIGN KEY ("requestId","customerAccountId","organizationId","ownerUserId") REFERENCES "HostedSandboxCheckoutReservation"("id","customerAccountId","organizationId","userId") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","actorUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT
);
CREATE INDEX "StripeSandboxRetryAuthorization_latest_idx" ON "StripeSandboxRetryAuthorization"("requestId","ordinal" DESC);
ALTER TABLE "HostedSandboxCheckoutReservation" ADD COLUMN "retryOfRequestId" uuid,
 ADD COLUMN "retryAuthorizationId" uuid,
 ADD CONSTRAINT "HostedSandboxCheckoutReservation_retry_pair" CHECK (("retryOfRequestId" IS NULL)=("retryAuthorizationId" IS NULL)),
 ADD CONSTRAINT "HostedSandboxCheckoutReservation_retry_of_key" UNIQUE ("retryOfRequestId"),
 ADD CONSTRAINT "HostedSandboxCheckoutReservation_retry_authorization_key" UNIQUE ("retryAuthorizationId"),
 ADD CONSTRAINT "HostedSandboxCheckoutReservation_retry_authorization_fk" FOREIGN KEY ("retryAuthorizationId","retryOfRequestId") REFERENCES "StripeSandboxRetryAuthorization"("id","requestId") ON DELETE RESTRICT;
-- Install the new unique root fence before removing the old singleton index.
CREATE UNIQUE INDEX "HostedSandboxCheckoutReservation_root_invoice_key" ON "HostedSandboxCheckoutReservation"("invoiceId") WHERE "retryOfRequestId" IS NULL;
ALTER TABLE "HostedSandboxCheckoutReservation" DROP CONSTRAINT "HostedSandboxCheckoutReservation_invoiceId_key";

-- Freshness gates the authorization/claim, not historical receipt availability.
-- Any later lookup supersedes the authorized evidence, even if it is incomplete.
CREATE FUNCTION stripe_sandbox_retry_evidence_current(req uuid, disposition uuid, fresh boolean) RETURNS boolean LANGUAGE sql AS $$
 SELECT EXISTS (
 SELECT 1 FROM "HostedSandboxCheckoutReservation" r JOIN "StripeSandboxRecoveryDisposition" d ON d."requestId"=r."id"
 JOIN "HostedSandboxRecoveryLookup" l ON l."id"=d."lookupId" AND l."caseId"=d."caseId"
 JOIN "HostedSandboxRecoveryObservation" o ON o."lookupId"=l."id"
 WHERE r."id"=req AND r."provider"='stripe' AND r."retryOfRequestId" IS NULL AND d."id"=disposition
 AND d."customerAccountId"=r."customerAccountId" AND d."organizationId"=r."organizationId" AND d."ownerUserId"=r."userId"
 AND o."terminalUnpaid" AND o."status"='EXPIRED' AND o."evidenceSha256"=d."evidenceSha256"
 AND l."createdAt"<=o."createdAt" AND o."createdAt"<=d."createdAt" AND d."createdAt"<=clock_timestamp()
 AND (NOT fresh OR l."createdAt">clock_timestamp()-interval '120 seconds')
 AND NOT EXISTS(SELECT 1 FROM "HostedSandboxRecoveryLookup" n WHERE n."caseId"=l."caseId" AND n."ordinal">l."ordinal")
 AND NOT stripe_sandbox_recovery_conflict(r."id",d."caseId",r."providerAccountId",o."providerPaymentId")
 )
$$;

-- A consumed authorization remains historical. New contradictory evidence or an
-- original response recorded after authorization holds the replacement forever.
CREATE FUNCTION stripe_sandbox_retry_authorization_current(auth uuid, fresh boolean) RETURNS boolean LANGUAGE sql AS $$
 SELECT EXISTS (
 SELECT 1 FROM "StripeSandboxRetryAuthorization" a JOIN "StripeSandboxRecoveryDisposition" d ON d."id"=a."dispositionId"
 WHERE a."id"=auth AND stripe_sandbox_retry_evidence_current(a."requestId",a."dispositionId",fresh)
 AND NOT EXISTS(SELECT 1 FROM "HostedSandboxRecoveryOriginalResponse" o WHERE o."caseId"=d."caseId" AND o."createdAt">=a."createdAt")
 AND (NOT fresh OR (
   NOT EXISTS(SELECT 1 FROM "StripeSandboxRetryAuthorization" n WHERE n."requestId"=a."requestId" AND n."ordinal">a."ordinal")
   AND stripe_sandbox_financial_has_grant(a."organizationId",a."actorUserId",'billing.sandbox.recovery.retry')
   AND stripe_sandbox_financial_has_grant(a."organizationId",d."reviewerUserId",'billing.sandbox.recovery.disposition')
 ))
 )
$$;
CREATE FUNCTION stripe_sandbox_retry_held(req uuid) RETURNS boolean LANGUAGE sql AS $$
 SELECT EXISTS (
 SELECT 1 FROM "HostedSandboxCheckoutReservation" r
 WHERE r."id"=req AND (
 EXISTS(SELECT 1 FROM "HostedSandboxCheckoutReservation" child WHERE child."retryOfRequestId"=r."id")
 OR (r."retryAuthorizationId" IS NOT NULL AND NOT stripe_sandbox_retry_authorization_current(r."retryAuthorizationId",false))
 ))
$$;

CREATE FUNCTION guard_stripe_sandbox_retry_authorization() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r "HostedSandboxCheckoutReservation"; d "StripeSandboxRecoveryDisposition";
BEGIN
 SELECT * INTO r FROM "HostedSandboxCheckoutReservation" WHERE "id"=NEW."requestId" FOR UPDATE;
 IF NOT FOUND OR r."provider"<>'stripe' OR r."retryOfRequestId" IS NOT NULL OR EXISTS(SELECT 1 FROM "HostedSandboxCheckoutReservation" c WHERE c."retryOfRequestId"=r."id") THEN RAISE EXCEPTION 'One replacement of a root reservation only'; END IF;
 SELECT * INTO d FROM "StripeSandboxRecoveryDisposition" WHERE "id"=NEW."dispositionId" AND "requestId"=r."id";
 IF NOT FOUND OR NEW."actorUserId" IN (r."userId",d."reviewerUserId") OR NOT stripe_sandbox_financial_has_grant(r."organizationId",NEW."actorUserId",'billing.sandbox.recovery.retry')
 OR NOT stripe_sandbox_financial_has_grant(r."organizationId",d."reviewerUserId",'billing.sandbox.recovery.disposition')
 OR NOT stripe_sandbox_retry_evidence_current(r."id",d."id",true) THEN RAISE EXCEPTION 'Fresh independent terminal readiness required'; END IF;
 PERFORM 1 FROM "HostedSandboxEnrollment" e JOIN "CustomerAccount" ca ON ca."id"=e."customerAccountId" JOIN "Organization" o ON o."id"=ca."organizationId"
 WHERE e."provider"='stripe' AND e."providerAccountId"=r."providerAccountId" AND e."customerAccountId"=r."customerAccountId" AND ca."organizationId"=r."organizationId" AND ca."status"='ACTIVE' AND o."active" FOR UPDATE OF e,ca;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM "HostedSandboxEnrollmentRevocation" v WHERE v."provider"='stripe' AND v."providerAccountId"=r."providerAccountId" AND v."customerAccountId"=r."customerAccountId") THEN RAISE EXCEPTION 'Active sandbox enrollment required'; END IF;
 PERFORM 1 FROM "CommercialInvoice" i WHERE i."id"=r."invoiceId" AND i."customerAccountId"=r."customerAccountId" AND i."status"='ISSUED' AND i."currency"=r."currency" FOR UPDATE;
 IF NOT FOUND OR commercial_invoice_remaining(r."invoiceId") IS DISTINCT FROM r."amountCents"::bigint THEN RAISE EXCEPTION 'Unchanged invoice required'; END IF;
 IF EXISTS(SELECT 1 FROM "HostedSandboxCheckoutReservation" x WHERE x."customerAccountId"=r."customerAccountId" AND x."idempotencyKey"=NEW."retryIdempotencyKey") THEN RAISE EXCEPTION 'Fresh checkout key required'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER stripe_sandbox_retry_authorization_guard BEFORE INSERT ON "StripeSandboxRetryAuthorization" FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_retry_authorization();
CREATE TRIGGER hosted_sandbox_append_only BEFORE UPDATE OR DELETE ON "StripeSandboxRetryAuthorization" FOR EACH ROW EXECUTE FUNCTION reject_hosted_sandbox_history_mutation();
CREATE TRIGGER hosted_sandbox_no_truncate BEFORE TRUNCATE ON "StripeSandboxRetryAuthorization" FOR EACH STATEMENT EXECUTE FUNCTION reject_hosted_sandbox_history_mutation();

CREATE FUNCTION guard_hosted_sandbox_retry_reservation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r "HostedSandboxCheckoutReservation"; a "StripeSandboxRetryAuthorization";
BEGIN
 IF NEW."retryOfRequestId" IS NULL THEN RETURN NEW; END IF;
 SELECT * INTO r FROM "HostedSandboxCheckoutReservation" WHERE "id"=NEW."retryOfRequestId" FOR UPDATE;
 IF NOT FOUND OR r."retryOfRequestId" IS NOT NULL OR r."provider"<>'stripe'
 OR NEW."provider"<>r."provider" OR NEW."providerAccountId"<>r."providerAccountId" OR NEW."customerAccountId"<>r."customerAccountId"
 OR NEW."organizationId"<>r."organizationId" OR NEW."userId"<>r."userId" OR NEW."invoiceId"<>r."invoiceId"
 OR NEW."amountCents"<>r."amountCents" OR NEW."currency"<>r."currency" OR NEW."revision"<>r."revision"
 OR NEW."idempotencyKey"=r."idempotencyKey" OR NEW."providerIdempotencyKey"=r."providerIdempotencyKey" THEN RAISE EXCEPTION 'Exact root reservation and original invoice revision required'; END IF;
 SELECT * INTO a FROM "StripeSandboxRetryAuthorization" WHERE "id"=NEW."retryAuthorizationId" AND "requestId"=r."id";
 IF NOT FOUND OR a."retryIdempotencyKey"<>NEW."idempotencyKey" OR NOT stripe_sandbox_retry_authorization_current(a."id",true) THEN RAISE EXCEPTION 'Fresh bound retry authorization required'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hosted_sandbox_retry_reservation_guard BEFORE INSERT ON "HostedSandboxCheckoutReservation" FOR EACH ROW EXECUTE FUNCTION guard_hosted_sandbox_retry_reservation();

-- Defense in depth: irreversible simulated financial records cannot be newly
-- inserted against a replacement whose original evidence became contradictory.
CREATE FUNCTION guard_stripe_sandbox_retry_financial_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF stripe_sandbox_retry_held(NEW."requestId") THEN RAISE EXCEPTION 'Checkout retry chain held for contradictory evidence'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER stripe_sandbox_retry_financial_guard BEFORE INSERT ON "StripeSandboxSettlementProposal" FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_retry_financial_history();
CREATE TRIGGER stripe_sandbox_retry_financial_guard BEFORE INSERT ON "StripeSandboxSettlementConfirmation" FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_retry_financial_history();
CREATE TRIGGER stripe_sandbox_retry_financial_guard BEFORE INSERT ON "StripeSandboxLedgerPosting" FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_retry_financial_history();
