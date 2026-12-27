-- Readiness evidence only; the original UNIQUE invoice reservation remains permanent.
ALTER TABLE "HostedSandboxRecoveryObservation" ADD COLUMN "terminalUnpaid" boolean NOT NULL DEFAULT false
 CHECK (NOT "terminalUnpaid" OR ("status"='EXPIRED' AND "providerPaymentId" ~ '^cs_test_[A-Za-z0-9]{1,180}$'));
ALTER TABLE "HostedSandboxRecoveryCase" ADD UNIQUE ("id","requestId");
CREATE TABLE "StripeSandboxRecoveryDisposition" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "requestId" uuid NOT NULL,
 "caseId" uuid NOT NULL,
 "lookupId" uuid NOT NULL UNIQUE REFERENCES "HostedSandboxRecoveryObservation"("lookupId") ON DELETE RESTRICT,
 "customerAccountId" uuid NOT NULL,
 "organizationId" uuid NOT NULL,
 "ownerUserId" uuid NOT NULL,
 "reviewerUserId" uuid NOT NULL,
 "evidenceSha256" text NOT NULL CHECK ("evidenceSha256" ~ '^[0-9a-f]{64}$'),
 "revisionSha256" text NOT NULL CHECK ("revisionSha256" ~ '^[0-9a-f]{64}$'),
 "decision" text NOT NULL DEFAULT 'RELEASE_READINESS_ONLY' CHECK ("decision"='RELEASE_READINESS_ONLY'),
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 "ordinal" bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 CHECK ("ownerUserId"<>"reviewerUserId"),
 FOREIGN KEY ("requestId","customerAccountId","organizationId","ownerUserId") REFERENCES "HostedSandboxCheckoutReservation"("id","customerAccountId","organizationId","userId") ON DELETE RESTRICT,
 FOREIGN KEY ("caseId","requestId") REFERENCES "HostedSandboxRecoveryCase"("id","requestId") ON DELETE RESTRICT,
 FOREIGN KEY ("caseId","lookupId") REFERENCES "HostedSandboxRecoveryLookup"("caseId","id") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","reviewerUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT
);
CREATE INDEX "StripeSandboxRecoveryDisposition_history_idx" ON "StripeSandboxRecoveryDisposition"("requestId","ordinal" DESC);
CREATE FUNCTION stripe_sandbox_recovery_conflict(req uuid, recovery_case uuid, merchant text, payment text) RETURNS boolean LANGUAGE sql AS $$
 SELECT EXISTS(SELECT 1 FROM "HostedSandboxCheckoutSession" WHERE "requestId"=req)
 OR EXISTS(SELECT 1 FROM "HostedSandboxRecoveryReview" WHERE "caseId"=recovery_case AND "decision"='RESUME_EXISTING')
 OR EXISTS(SELECT 1 FROM "StripeSandboxFinancialAttempt" WHERE "requestId"=req)
 OR EXISTS(SELECT 1 FROM "HostedSandboxCheckoutEvidence" WHERE "requestId"=req AND "kind" IN ('STALE_RESPONSE','CONFLICT_RESPONSE'))
 OR EXISTS(SELECT 1 FROM "HostedSandboxWebhookReceipt" r WHERE r."provider"='stripe' AND r."providerAccountId"=merchant AND (r."requestId"=req OR r."providerPaymentId"=payment))
 OR EXISTS(SELECT 1 FROM "HostedSandboxWebhookConflict" c JOIN "HostedSandboxWebhookReceipt" r ON r."id"=c."receiptId"
   WHERE r."provider"='stripe' AND r."providerAccountId"=merchant AND (c."requestId"=req OR c."providerPaymentId"=payment))
 OR EXISTS(SELECT 1 FROM "HostedSandboxRecoveryLookup" l JOIN "HostedSandboxRecoveryObservation" o ON o."lookupId"=l."id"
   WHERE l."caseId"=recovery_case AND (o."status" IN ('PENDING','SETTLED','FAILED','REVERSED') OR (o."providerPaymentId" IS NOT NULL AND o."providerPaymentId"<>payment) OR (o."providerSessionId" IS NOT NULL AND o."providerSessionId"<>payment)))
 OR EXISTS(SELECT 1 FROM "HostedSandboxRecoveryOriginalResponse" o WHERE o."caseId"=recovery_case AND (o."providerPaymentId"<>payment OR o."providerSessionId"<>payment))
$$;
CREATE FUNCTION guard_stripe_sandbox_recovery_disposition() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r "HostedSandboxCheckoutReservation"; observed "HostedSandboxRecoveryObservation";
BEGIN
 SELECT * INTO r FROM "HostedSandboxCheckoutReservation" WHERE "id"=NEW."requestId" FOR UPDATE;
 IF NOT FOUND OR r."provider"<>'stripe' OR NOT stripe_sandbox_financial_has_grant(r."organizationId",NEW."reviewerUserId",'billing.sandbox.recovery.disposition') THEN RAISE EXCEPTION 'Independent scoped reviewer required'; END IF;
 PERFORM 1 FROM "HostedSandboxEnrollment" e JOIN "CustomerAccount" ca ON ca."id"=e."customerAccountId" JOIN "Organization" o ON o."id"=ca."organizationId"
 WHERE e."provider"='stripe' AND e."providerAccountId"=r."providerAccountId" AND e."customerAccountId"=r."customerAccountId" AND ca."organizationId"=r."organizationId" AND ca."status"='ACTIVE' AND o."active" FOR UPDATE OF e,ca;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM "HostedSandboxEnrollmentRevocation" v WHERE v."provider"='stripe' AND v."providerAccountId"=r."providerAccountId" AND v."customerAccountId"=r."customerAccountId") THEN RAISE EXCEPTION 'Active sandbox enrollment required'; END IF;
 SELECT o.* INTO observed FROM "HostedSandboxRecoveryLookup" l JOIN "HostedSandboxRecoveryObservation" o ON o."lookupId"=l."id"
 WHERE l."caseId"=NEW."caseId" AND l."id"=NEW."lookupId" AND l."createdAt">clock_timestamp()-interval '120 seconds' AND l."createdAt"<=o."createdAt" AND o."createdAt"<=clock_timestamp()
 AND o."terminalUnpaid" AND o."evidenceSha256"=NEW."evidenceSha256"
 AND NOT EXISTS(SELECT 1 FROM "HostedSandboxRecoveryLookup" n WHERE n."caseId"=l."caseId" AND n."ordinal">l."ordinal");
 IF NOT FOUND OR stripe_sandbox_recovery_conflict(r."id",NEW."caseId",r."providerAccountId",observed."providerPaymentId") THEN RAISE EXCEPTION 'Current terminal unpaid evidence without conflict required'; END IF;
 PERFORM 1 FROM "CommercialInvoice" i WHERE i."id"=r."invoiceId" AND i."customerAccountId"=r."customerAccountId" AND i."status"='ISSUED' AND i."currency"=r."currency" FOR UPDATE;
 IF NOT FOUND OR commercial_invoice_remaining(r."invoiceId") IS DISTINCT FROM r."amountCents"::bigint THEN RAISE EXCEPTION 'Unchanged invoice required'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER stripe_sandbox_recovery_disposition_guard BEFORE INSERT ON "StripeSandboxRecoveryDisposition" FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_recovery_disposition();
CREATE TRIGGER hosted_sandbox_append_only BEFORE UPDATE OR DELETE ON "StripeSandboxRecoveryDisposition" FOR EACH ROW EXECUTE FUNCTION reject_hosted_sandbox_history_mutation();
CREATE TRIGGER hosted_sandbox_no_truncate BEFORE TRUNCATE ON "StripeSandboxRecoveryDisposition" FOR EACH STATEMENT EXECUTE FUNCTION reject_hosted_sandbox_history_mutation();
