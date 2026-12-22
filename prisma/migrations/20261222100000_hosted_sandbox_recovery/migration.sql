-- Additive sandbox-only recovery and encryption version metadata.
-- Old ciphertext remains immutable and readable with its explicitly supplied legacy key.
ALTER TABLE "HostedSandboxCheckoutSession" ADD COLUMN "keyVersion" text NOT NULL DEFAULT 'legacy-v1'
  CHECK ("keyVersion" ~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$');
INSERT INTO "Permission" ("id","key","description") VALUES
  (gen_random_uuid(),'billing.sandbox.recovery.review','Independently review sandbox checkout recovery only')
  ON CONFLICT ("key") DO NOTHING;
-- No role assignments, runtime route, provider connection or financial ledger changes.
ALTER TABLE "HostedSandboxCheckoutReservation" ADD UNIQUE ("id","customerAccountId","organizationId","userId");

CREATE TABLE "HostedSandboxRecoveryCase" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "requestId" uuid NOT NULL UNIQUE,
  "customerAccountId" uuid NOT NULL,
  "organizationId" uuid NOT NULL,
  "ownerUserId" uuid NOT NULL,
  "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 500),
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE ("id","organizationId","ownerUserId"),
  FOREIGN KEY ("requestId","customerAccountId","organizationId","ownerUserId")
    REFERENCES "HostedSandboxCheckoutReservation" ("id","customerAccountId","organizationId","userId") ON DELETE RESTRICT
);

-- A previously in-flight original call can return after the recovery fence.
-- Retain authenticated binding evidence without exposing the returned URL.
CREATE TABLE "HostedSandboxRecoveryOriginalResponse" (
  "caseId" uuid NOT NULL REFERENCES "HostedSandboxRecoveryCase"("id") ON DELETE RESTRICT,
  "responseSha256" text NOT NULL CHECK ("responseSha256" ~ '^[0-9a-f]{64}$'),
  "providerSessionId" text NOT NULL CHECK (length(btrim("providerSessionId")) BETWEEN 1 AND 200),
  "providerPaymentId" text NOT NULL CHECK (length(btrim("providerPaymentId")) BETWEEN 1 AND 200),
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY ("caseId","responseSha256")
);

CREATE TABLE "HostedSandboxRecoveryLookup" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "caseId" uuid NOT NULL REFERENCES "HostedSandboxRecoveryCase"("id") ON DELETE RESTRICT,
  "ordinal" bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE ("caseId","id")
);
CREATE INDEX "HostedSandboxRecoveryLookup_case_idx" ON "HostedSandboxRecoveryLookup" ("caseId","ordinal" DESC);

CREATE TABLE "HostedSandboxRecoveryObservation" (
  "lookupId" uuid PRIMARY KEY REFERENCES "HostedSandboxRecoveryLookup"("id") ON DELETE RESTRICT,
  "status" text NOT NULL CHECK ("status" IN ('OPEN','NOT_FOUND','EXPIRED','PENDING','SETTLED','FAILED','REVERSED','UNKNOWN','INVALID','UNAVAILABLE')),
  "evidenceSha256" text NOT NULL CHECK ("evidenceSha256" ~ '^[0-9a-f]{64}$'),
  "providerPaymentId" text CHECK (length(btrim("providerPaymentId")) BETWEEN 1 AND 200),
  "providerSessionId" text CHECK (length(btrim("providerSessionId")) BETWEEN 1 AND 200),
  "checkoutCiphertext" bytea CHECK (octet_length("checkoutCiphertext") BETWEEN 1 AND 16384),
  "checkoutNonce" bytea CHECK (octet_length("checkoutNonce")=12),
  "checkoutTag" bytea CHECK (octet_length("checkoutTag")=16),
  "keyVersion" text CHECK ("keyVersion" ~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$'),
  "expiresAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (("status"='OPEN' AND "providerPaymentId" IS NOT NULL AND "providerSessionId" IS NOT NULL
    AND "checkoutCiphertext" IS NOT NULL AND "checkoutNonce" IS NOT NULL AND "checkoutTag" IS NOT NULL AND "keyVersion" IS NOT NULL AND "expiresAt" IS NOT NULL)
    OR ("status"<>'OPEN' AND "providerSessionId" IS NULL AND "checkoutCiphertext" IS NULL AND "checkoutNonce" IS NULL AND "checkoutTag" IS NULL AND "keyVersion" IS NULL AND "expiresAt" IS NULL)),
  CHECK (("status" IN ('OPEN','EXPIRED','PENDING','SETTLED','FAILED','REVERSED')) = ("providerPaymentId" IS NOT NULL))
);

CREATE TABLE "HostedSandboxRecoveryReview" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "caseId" uuid NOT NULL,
  "lookupId" uuid NOT NULL UNIQUE REFERENCES "HostedSandboxRecoveryObservation"("lookupId") ON DELETE RESTRICT,
  "organizationId" uuid NOT NULL,
  "ownerUserId" uuid NOT NULL,
  "reviewerUserId" uuid NOT NULL,
  "decision" text NOT NULL CHECK ("decision" IN ('KEEP_HELD','RESUME_EXISTING')),
  "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 500),
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ("ownerUserId"<>"reviewerUserId"),
  FOREIGN KEY ("caseId","lookupId") REFERENCES "HostedSandboxRecoveryLookup"("caseId","id") ON DELETE RESTRICT,
  FOREIGN KEY ("caseId","organizationId","ownerUserId") REFERENCES "HostedSandboxRecoveryCase"("id","organizationId","ownerUserId") ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId","reviewerUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT
);
CREATE UNIQUE INDEX "HostedSandboxRecoveryReview_one_resume_idx" ON "HostedSandboxRecoveryReview"("caseId") WHERE "decision"='RESUME_EXISTING';

DO $$ DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['HostedSandboxRecoveryCase','HostedSandboxRecoveryOriginalResponse','HostedSandboxRecoveryLookup','HostedSandboxRecoveryObservation','HostedSandboxRecoveryReview'] LOOP
    EXECUTE format('CREATE TRIGGER hosted_sandbox_append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION reject_hosted_sandbox_history_mutation()', table_name);
    EXECUTE format('CREATE TRIGGER hosted_sandbox_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION reject_hosted_sandbox_history_mutation()', table_name);
  END LOOP;
END $$;

-- The application uses the reservation row as its serialization point for lookup,
-- review, original completion and webhooks. Also reject direct stale/self review.
CREATE FUNCTION guard_hosted_sandbox_recovery_review() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE request_id uuid;
BEGIN
  SELECT c."requestId" INTO request_id FROM "HostedSandboxRecoveryCase" c
    JOIN "HostedSandboxCheckoutReservation" r ON r."id"=c."requestId"
    WHERE c."id"=NEW."caseId" AND c."organizationId"=NEW."organizationId" AND c."ownerUserId"=NEW."ownerUserId" FOR UPDATE OF r;
  IF NOT FOUND THEN RAISE EXCEPTION 'Recovery case not found'; END IF;
  IF NEW."ownerUserId"=NEW."reviewerUserId" OR (SELECT count(DISTINCT p."key")
    FROM "UserRole" ur JOIN "RolePermission" rp ON rp."roleId"=ur."roleId"
    JOIN "Permission" p ON p."id"=rp."permissionId" JOIN "User" u ON u."id"=ur."userId" AND u."organizationId"=ur."organizationId"
    JOIN "Organization" o ON o."id"=u."organizationId"
    WHERE ur."organizationId"=NEW."organizationId" AND ur."userId"=NEW."reviewerUserId" AND ur."scopeType"='ORGANIZATION' AND ur."scopeId" IS NULL
      AND u."status"='ACTIVE' AND o."active"=true AND p."key" IN ('billing.read','billing.payment.manage','billing.sandbox.recovery.review')) <> 3 THEN
    RAISE EXCEPTION 'Independent sandbox recovery reviewer required';
  END IF;
  IF (SELECT l."id" FROM "HostedSandboxRecoveryLookup" l WHERE l."caseId"=NEW."caseId" ORDER BY l."ordinal" DESC LIMIT 1) IS DISTINCT FROM NEW."lookupId" THEN
    RAISE EXCEPTION 'Latest recovery lookup required';
  END IF;
  IF EXISTS(SELECT 1 FROM "HostedSandboxRecoveryReview" r WHERE r."caseId"=NEW."caseId" AND r."decision"='RESUME_EXISTING') THEN
    RAISE EXCEPTION 'Recovery already resumed';
  END IF;
  IF NEW."decision"='RESUME_EXISTING' AND NOT EXISTS (
    SELECT 1 FROM "HostedSandboxRecoveryObservation" o JOIN "HostedSandboxRecoveryLookup" l ON l."id"=o."lookupId" JOIN "HostedSandboxCheckoutSession" s ON s."requestId"=request_id
    WHERE o."lookupId"=NEW."lookupId" AND o."status"='OPEN'
      AND l."createdAt">=clock_timestamp()-interval '120 seconds' AND o."expiresAt">clock_timestamp()
      AND s."providerSessionId"=o."providerSessionId" AND s."providerPaymentId"=o."providerPaymentId" AND s."expiresAt"=o."expiresAt"
  ) THEN RAISE EXCEPTION 'Fresh matching recovered session required'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER hosted_sandbox_recovery_review_guard BEFORE INSERT ON "HostedSandboxRecoveryReview" FOR EACH ROW EXECUTE FUNCTION guard_hosted_sandbox_recovery_review();
