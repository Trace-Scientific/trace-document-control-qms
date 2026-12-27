-- Independent, synthetic review checkpoints. Never a commercial posting or
-- permanent release decision. New evidence supersedes a checkpoint on read.
INSERT INTO "Permission" ("id","key","description") VALUES
 (gen_random_uuid(),'billing.sandbox.financial.reconcile','Independently close out a currently matched synthetic settlement revision')
 ON CONFLICT ("key") DO NOTHING;
CREATE TABLE "StripeSandboxReconciliationCloseout" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "requestId" uuid NOT NULL,
 "customerAccountId" uuid NOT NULL,
 "organizationId" uuid NOT NULL,
 "ownerUserId" uuid NOT NULL,
 "actorUserId" uuid NOT NULL,
 "postingId" uuid NOT NULL,
 "attemptId" uuid NOT NULL REFERENCES "StripeSandboxFinancialAttempt"("id") ON DELETE RESTRICT,
 "revisionSha256" text NOT NULL CHECK ("revisionSha256" ~ '^[0-9a-f]{64}$'),
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 "ordinal" bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 UNIQUE ("requestId","revisionSha256"),
 CHECK ("actorUserId"<>"ownerUserId"),
 FOREIGN KEY ("requestId","customerAccountId","organizationId","ownerUserId") REFERENCES "HostedSandboxCheckoutReservation"("id","customerAccountId","organizationId","userId") ON DELETE RESTRICT,
 FOREIGN KEY ("postingId","requestId") REFERENCES "StripeSandboxLedgerPosting"("id","requestId") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","actorUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT
);
CREATE INDEX "StripeSandboxReconciliationCloseout_history_idx" ON "StripeSandboxReconciliationCloseout"("requestId","ordinal" DESC);

-- Never let an owner, collector, proposer, confirmer, poster, or recovery
-- decision-maker approve their own chain, including the replaced root.
CREATE FUNCTION stripe_sandbox_reconciliation_independent(req uuid, actor uuid) RETURNS boolean LANGUAGE sql AS $$
 WITH chain AS (
   SELECT "id","userId" FROM "HostedSandboxCheckoutReservation"
   WHERE "id"=req OR "id"=(SELECT "retryOfRequestId" FROM "HostedSandboxCheckoutReservation" WHERE "id"=req)
 )
 SELECT EXISTS(SELECT 1 FROM chain)
 AND NOT EXISTS(SELECT 1 FROM chain WHERE "userId"=actor)
 AND NOT EXISTS(SELECT 1 FROM "StripeSandboxFinancialAttempt" a JOIN chain c ON c."id"=a."requestId" WHERE a."actorUserId"=actor)
 AND NOT EXISTS(SELECT 1 FROM "StripeSandboxSettlementProposal" p JOIN chain c ON c."id"=p."requestId" WHERE actor IN (p."collectorUserId",p."proposerUserId"))
 AND NOT EXISTS(SELECT 1 FROM "StripeSandboxSettlementConfirmation" j JOIN chain c ON c."id"=j."requestId" WHERE j."actorUserId"=actor)
 AND NOT EXISTS(SELECT 1 FROM "StripeSandboxLedgerPosting" p JOIN chain c ON c."id"=p."requestId" WHERE p."actorUserId"=actor)
 AND NOT EXISTS(SELECT 1 FROM "StripeSandboxRecoveryDisposition" d JOIN chain c ON c."id"=d."requestId" WHERE d."reviewerUserId"=actor)
 AND NOT EXISTS(SELECT 1 FROM "StripeSandboxRetryAuthorization" a JOIN chain c ON c."id"=a."requestId" WHERE a."actorUserId"=actor)
$$;

CREATE FUNCTION guard_stripe_sandbox_reconciliation_closeout() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r "HostedSandboxCheckoutReservation"; p "StripeSandboxLedgerPosting";
BEGIN
 SELECT * INTO r FROM "HostedSandboxCheckoutReservation" WHERE "id"=NEW."requestId" FOR UPDATE;
 IF NOT FOUND OR r."provider"<>'stripe' OR stripe_sandbox_retry_held(r."id") THEN RAISE EXCEPTION 'Current unfenced sandbox request required'; END IF;
 PERFORM 1 FROM "HostedSandboxEnrollment" e JOIN "CustomerAccount" ca ON ca."id"=e."customerAccountId" JOIN "Organization" o ON o."id"=ca."organizationId"
 WHERE e."provider"='stripe' AND e."providerAccountId"=r."providerAccountId" AND e."customerAccountId"=r."customerAccountId" AND ca."organizationId"=r."organizationId" AND ca."status"='ACTIVE' AND o."active" FOR UPDATE OF e,ca;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM "HostedSandboxEnrollmentRevocation" v WHERE v."provider"='stripe' AND v."providerAccountId"=r."providerAccountId" AND v."customerAccountId"=r."customerAccountId") THEN RAISE EXCEPTION 'Active sandbox enrollment required'; END IF;
 IF NOT stripe_sandbox_financial_has_grant(r."organizationId",NEW."actorUserId",'billing.sandbox.financial.reconcile')
 OR NOT stripe_sandbox_reconciliation_independent(r."id",NEW."actorUserId") THEN RAISE EXCEPTION 'Independent reconciliation operator required'; END IF;
 PERFORM 1 FROM "CommercialInvoice" i WHERE i."id"=r."invoiceId" AND i."customerAccountId"=r."customerAccountId" AND i."status"='ISSUED' AND i."currency"=r."currency" FOR UPDATE;
 IF NOT FOUND OR commercial_invoice_remaining(r."invoiceId") IS DISTINCT FROM r."amountCents"::bigint THEN RAISE EXCEPTION 'Unchanged commercial balance required'; END IF;
 SELECT * INTO p FROM "StripeSandboxLedgerPosting" WHERE "requestId"=r."id" ORDER BY "ordinal" DESC LIMIT 1;
 IF NOT FOUND OR p."id"<>NEW."postingId" OR p."invoiceRevision"<>r."revision" OR NOT EXISTS(
   SELECT 1 FROM "StripeSandboxSettlementConfirmation" j WHERE j."proposalId"=p."confirmationId" AND j."requestId"=r."id"
   AND NOT EXISTS(SELECT 1 FROM "StripeSandboxSettlementConfirmation" n WHERE n."requestId"=j."requestId" AND n."ordinal">j."ordinal")
 ) THEN RAISE EXCEPTION 'Latest confirmed posting required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "StripeSandboxFinancialAttempt" a JOIN "StripeSandboxFinancialObservation" o ON o."attemptId"=a."id"
 WHERE a."id"=NEW."attemptId" AND a."requestId"=r."id" AND o."kind"='OBSERVED' AND o."createdAt">clock_timestamp()-interval '15 minutes'
 AND NOT EXISTS(SELECT 1 FROM "StripeSandboxFinancialAttempt" n WHERE n."requestId"=a."requestId" AND n."ordinal">a."ordinal")) THEN RAISE EXCEPTION 'Current observed evidence required'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER stripe_sandbox_reconciliation_guard BEFORE INSERT ON "StripeSandboxReconciliationCloseout" FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_reconciliation_closeout();
CREATE TRIGGER hosted_sandbox_append_only BEFORE UPDATE OR DELETE ON "StripeSandboxReconciliationCloseout" FOR EACH ROW EXECUTE FUNCTION reject_hosted_sandbox_history_mutation();
CREATE TRIGGER hosted_sandbox_no_truncate BEFORE TRUNCATE ON "StripeSandboxReconciliationCloseout" FOR EACH STATEMENT EXECUTE FUNCTION reject_hosted_sandbox_history_mutation();
