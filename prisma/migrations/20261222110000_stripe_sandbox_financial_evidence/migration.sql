-- Detached Stripe test-mode evidence: no payment, refund, dispute submission, or ledger writes.
INSERT INTO "Permission" ("id","key","description") VALUES
  (gen_random_uuid(),'billing.sandbox.financial.review','Read and collect Stripe sandbox financial evidence only')
  ON CONFLICT ("key") DO NOTHING;

CREATE TABLE "StripeSandboxFinancialAttempt" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "ordinal" bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  "requestId" uuid NOT NULL REFERENCES "HostedSandboxCheckoutSession"("requestId") ON DELETE RESTRICT,
  "customerAccountId" uuid NOT NULL,
  "organizationId" uuid NOT NULL,
  "ownerUserId" uuid NOT NULL,
  "actorUserId" uuid NOT NULL,
  "approvalId" uuid NOT NULL UNIQUE,
  "approvedUntil" timestamptz NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY ("requestId","customerAccountId","organizationId","ownerUserId")
    REFERENCES "HostedSandboxCheckoutReservation" ("id","customerAccountId","organizationId","userId") ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId","actorUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT,
  CHECK ("approvedUntil">="createdAt" AND "approvedUntil"<="createdAt"+interval '15 minutes')
);
CREATE INDEX "StripeSandboxFinancialAttempt_request_idx" ON "StripeSandboxFinancialAttempt"("requestId","ordinal" DESC);

CREATE TABLE "StripeSandboxFinancialObservation" (
  "attemptId" uuid PRIMARY KEY REFERENCES "StripeSandboxFinancialAttempt"("id") ON DELETE RESTRICT,
  "kind" text NOT NULL CHECK ("kind" IN ('OBSERVED','HELD')),
  "holdReason" text CHECK ("holdReason" IN ('NOT_SETTLED','BINDING_MISMATCH','INCOMPLETE','CHANGED','UNAVAILABLE','INVALID','STALE')),
  "evidence" jsonb,
  "evidenceSha256" text NOT NULL CHECK ("evidenceSha256" ~ '^[0-9a-f]{64}$'),
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (("kind"='OBSERVED' AND "evidence" IS NOT NULL AND "holdReason" IS NULL
    AND jsonb_typeof("evidence")='object' AND octet_length("evidence"::text)<=131072)
    OR ("kind"='HELD' AND "evidence" IS NULL AND "holdReason" IS NOT NULL))
);

-- New reviewer grant is intentionally unassigned. Enforce provider/scope/grants
-- also at insertion, even if a future server composition uses raw SQL.
CREATE FUNCTION guard_stripe_sandbox_financial_attempt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "HostedSandboxCheckoutReservation" r
    JOIN "HostedSandboxCheckoutSession" s ON s."requestId"=r."id"
    JOIN "HostedSandboxEnrollment" e ON e."provider"=r."provider" AND e."providerAccountId"=r."providerAccountId" AND e."customerAccountId"=r."customerAccountId"
    JOIN "CustomerAccount" ca ON ca."id"=r."customerAccountId" AND ca."organizationId"=r."organizationId"
    JOIN "Organization" o ON o."id"=r."organizationId"
    WHERE r."id"=NEW."requestId" AND r."customerAccountId"=NEW."customerAccountId" AND r."organizationId"=NEW."organizationId"
      AND r."provider"='stripe' AND r."providerAccountId" ~ '^acct_[A-Za-z0-9]{1,100}$'
      AND r."currency"='USD' AND s."providerSessionId" ~ '^cs_test_[A-Za-z0-9]{1,180}$' AND s."providerPaymentId"=s."providerSessionId"
      AND ca."status"='ACTIVE' AND o."active"=true
      AND NOT EXISTS (SELECT 1 FROM "HostedSandboxEnrollmentRevocation" v
        WHERE v."provider"=e."provider" AND v."providerAccountId"=e."providerAccountId" AND v."customerAccountId"=e."customerAccountId")
  ) OR (SELECT count(DISTINCT p."key") FROM "UserRole" ur
    JOIN "RolePermission" rp ON rp."roleId"=ur."roleId" JOIN "Permission" p ON p."id"=rp."permissionId"
    JOIN "User" u ON u."id"=ur."userId" AND u."organizationId"=ur."organizationId"
    WHERE ur."organizationId"=NEW."organizationId" AND ur."userId"=NEW."actorUserId" AND u."status"='ACTIVE'
      AND ur."scopeType"='ORGANIZATION' AND ur."scopeId" IS NULL
      AND p."key" IN ('billing.read','billing.payment.manage','billing.sandbox.financial.review'))<>3 THEN
    RAISE EXCEPTION 'Scoped Stripe sandbox financial reviewer required';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER stripe_sandbox_financial_attempt_guard BEFORE INSERT ON "StripeSandboxFinancialAttempt"
  FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_financial_attempt();

DO $$ DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['StripeSandboxFinancialAttempt','StripeSandboxFinancialObservation'] LOOP
    EXECUTE format('CREATE TRIGGER hosted_sandbox_append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION reject_hosted_sandbox_history_mutation()', table_name);
    EXECUTE format('CREATE TRIGGER hosted_sandbox_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION reject_hosted_sandbox_history_mutation()', table_name);
  END LOOP;
END $$;
