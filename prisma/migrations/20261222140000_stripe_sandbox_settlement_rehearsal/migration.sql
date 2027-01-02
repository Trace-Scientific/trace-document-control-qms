-- Synthetic settlement rehearsal only. No changes to commercial ledger or holds.
INSERT INTO "Permission" ("id","key","description") VALUES
 (gen_random_uuid(),'billing.sandbox.financial.rehearse','Independently confirm a synthetic settlement rehearsal; never post a real payment')
 ON CONFLICT ("key") DO NOTHING;

CREATE TABLE "StripeSandboxSettlementProposal" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "requestId" uuid NOT NULL,
 "attemptId" uuid NOT NULL REFERENCES "StripeSandboxFinancialAttempt"("id") ON DELETE RESTRICT,
 "customerAccountId" uuid NOT NULL,
 "organizationId" uuid NOT NULL,
 "ownerUserId" uuid NOT NULL,
 "collectorUserId" uuid NOT NULL,
 "proposerUserId" uuid NOT NULL,
 "revisionSha256" text NOT NULL CHECK ("revisionSha256" ~ '^[0-9a-f]{64}$'),
 "previousId" uuid,
 "effects" jsonb NOT NULL CHECK (jsonb_typeof("effects")='array' AND jsonb_array_length("effects") BETWEEN 1 AND 501),
 "capturedCents" integer NOT NULL CHECK ("capturedCents">0),
 "refundedCents" integer NOT NULL CHECK ("refundedCents">=0),
 "disputedLossCents" integer NOT NULL CHECK ("disputedLossCents">=0),
 "netCents" integer NOT NULL CHECK ("netCents">=0),
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE ("requestId","revisionSha256"),
 UNIQUE ("id","requestId"),
 CHECK ("netCents"::bigint="capturedCents"::bigint-"refundedCents"::bigint-"disputedLossCents"::bigint),
 CHECK ("refundedCents"=0 OR "disputedLossCents"=0),
 CHECK ("proposerUserId"<>"ownerUserId" AND "proposerUserId"<>"collectorUserId"),
 FOREIGN KEY ("requestId","customerAccountId","organizationId","ownerUserId") REFERENCES "HostedSandboxCheckoutReservation"("id","customerAccountId","organizationId","userId") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","proposerUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT
);
CREATE TABLE "StripeSandboxSettlementConfirmation" (
 "proposalId" uuid PRIMARY KEY,
 "requestId" uuid NOT NULL,
 "previousId" uuid UNIQUE,
 "organizationId" uuid NOT NULL,
 "actorUserId" uuid NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 "ordinal" bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 UNIQUE ("proposalId","requestId"),
 FOREIGN KEY ("proposalId","requestId") REFERENCES "StripeSandboxSettlementProposal"("id","requestId") ON DELETE RESTRICT,
 FOREIGN KEY ("previousId","requestId") REFERENCES "StripeSandboxSettlementConfirmation"("proposalId","requestId") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","actorUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT
);
CREATE UNIQUE INDEX "StripeSandboxSettlement_initial_idx" ON "StripeSandboxSettlementConfirmation"("requestId") WHERE "previousId" IS NULL;
CREATE INDEX "StripeSandboxSettlement_history_idx" ON "StripeSandboxSettlementConfirmation"("requestId","ordinal" DESC);
ALTER TABLE "StripeSandboxSettlementProposal" ADD FOREIGN KEY ("previousId","requestId") REFERENCES "StripeSandboxSettlementConfirmation"("proposalId","requestId") ON DELETE RESTRICT;
CREATE INDEX "HostedSandboxWebhookReceipt_payment_idx" ON "HostedSandboxWebhookReceipt"("provider","providerAccountId","providerPaymentId","id");

CREATE FUNCTION stripe_sandbox_rehearsal_current(p "StripeSandboxSettlementProposal") RETURNS boolean LANGUAGE sql AS $$
 SELECT EXISTS (
 SELECT 1 FROM "StripeSandboxFinancialAttempt" a JOIN "StripeSandboxFinancialObservation" b ON b."attemptId"=a."id"
 JOIN "HostedSandboxCheckoutReservation" r ON r."id"=a."requestId"
 JOIN "HostedSandboxEnrollment" e ON e."provider"=r."provider" AND e."providerAccountId"=r."providerAccountId" AND e."customerAccountId"=r."customerAccountId"
 JOIN "CustomerAccount" ca ON ca."id"=r."customerAccountId" AND ca."organizationId"=r."organizationId"
 JOIN "Organization" org ON org."id"=r."organizationId"
 WHERE a."id"=p."attemptId" AND a."requestId"=p."requestId" AND a."customerAccountId"=p."customerAccountId" AND a."organizationId"=p."organizationId"
 AND a."actorUserId"=p."collectorUserId" AND a."ownerUserId"=p."ownerUserId" AND r."amountCents"=p."capturedCents" AND r."provider"='stripe'
 AND ca."status"='ACTIVE' AND org."active" AND b."kind"='OBSERVED' AND b."createdAt">clock_timestamp()-interval '15 minutes'
 AND NOT EXISTS (SELECT 1 FROM "HostedSandboxEnrollmentRevocation" v WHERE v."provider"=e."provider" AND v."providerAccountId"=e."providerAccountId" AND v."customerAccountId"=e."customerAccountId")
 AND NOT EXISTS (SELECT 1 FROM "StripeSandboxFinancialAttempt" n WHERE n."requestId"=a."requestId" AND n."ordinal">a."ordinal")
 AND stripe_sandbox_financial_has_grant(p."organizationId",p."proposerUserId",'billing.sandbox.financial.approve')
 AND p."previousId" IS NOT DISTINCT FROM (SELECT j."proposalId" FROM "StripeSandboxSettlementConfirmation" j WHERE j."requestId"=p."requestId" ORDER BY j."ordinal" DESC LIMIT 1)
 )
$$;
CREATE FUNCTION guard_stripe_sandbox_settlement_rehearsal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p "StripeSandboxSettlementProposal";
BEGIN
 IF TG_TABLE_NAME='StripeSandboxSettlementProposal' THEN
   p:=NEW;
   IF NOT stripe_sandbox_rehearsal_current(p) THEN RAISE EXCEPTION 'Current scoped sandbox proposal required'; END IF;
 ELSE
   SELECT * INTO p FROM "StripeSandboxSettlementProposal" WHERE "id"=NEW."proposalId" FOR SHARE;
   IF NOT FOUND OR NOT stripe_sandbox_rehearsal_current(p) OR p."requestId"<>NEW."requestId" OR p."organizationId"<>NEW."organizationId"
     OR p."previousId" IS DISTINCT FROM NEW."previousId" OR NEW."actorUserId" IN (p."ownerUserId",p."collectorUserId",p."proposerUserId")
     OR NOT stripe_sandbox_financial_has_grant(NEW."organizationId",NEW."actorUserId",'billing.sandbox.financial.rehearse')
   THEN RAISE EXCEPTION 'Independent current sandbox confirmation required'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER stripe_sandbox_settlement_proposal_guard BEFORE INSERT ON "StripeSandboxSettlementProposal" FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_settlement_rehearsal();
CREATE TRIGGER stripe_sandbox_settlement_confirmation_guard BEFORE INSERT ON "StripeSandboxSettlementConfirmation" FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_settlement_rehearsal();
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['StripeSandboxSettlementProposal','StripeSandboxSettlementConfirmation'] LOOP
 EXECUTE format('CREATE TRIGGER hosted_sandbox_append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION reject_hosted_sandbox_history_mutation()',t);
 EXECUTE format('CREATE TRIGGER hosted_sandbox_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION reject_hosted_sandbox_history_mutation()',t);
 END LOOP;
END $$;
ALTER TABLE "HostedSandboxWebhookReceipt" ALTER COLUMN "createdAt" SET DEFAULT clock_timestamp();
