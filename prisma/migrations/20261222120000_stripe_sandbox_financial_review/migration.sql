-- Merchant-level Stripe test-mode receipts and immutable independent review.
-- Neither receipt intake nor review changes provider objects, posting or invoice holds.
INSERT INTO "Permission" ("id","key","description") VALUES
  (gen_random_uuid(),'billing.sandbox.financial.approve','Independently acknowledge matched sandbox financial evidence only')
  ON CONFLICT ("key") DO NOTHING;

CREATE TABLE "StripeSandboxFinancialEventReceipt" (
  "id" bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  "providerAccountId" text NOT NULL CHECK ("providerAccountId" ~ '^acct_[A-Za-z0-9]{1,100}$'),
  "eventId" text NOT NULL CHECK ("eventId" ~ '^evt_[A-Za-z0-9]{1,180}$'),
  "kind" text NOT NULL CHECK ("kind" IN ('REFUND','DISPUTE')),
  "eventType" text NOT NULL,
  "objectId" text NOT NULL,
  "chargeId" text NOT NULL CHECK ("chargeId" ~ '^ch_[A-Za-z0-9]{1,180}$'),
  "paymentIntentId" text NOT NULL CHECK ("paymentIntentId" ~ '^pi_[A-Za-z0-9]{1,180}$'),
  "amountCents" integer NOT NULL CHECK ("amountCents">0),
  "currency" text NOT NULL CHECK ("currency"='USD'),
  "status" text NOT NULL,
  "objectCreated" bigint NOT NULL CHECK ("objectCreated" BETWEEN 1 AND 4102444800),
  "eventCreated" bigint NOT NULL CHECK ("eventCreated" BETWEEN 1 AND 4102444800),
  "eventFingerprint" text NOT NULL CHECK ("eventFingerprint" ~ '^[0-9a-f]{64}$'),
  "rawBodySha256" text NOT NULL CHECK ("rawBodySha256" ~ '^[0-9a-f]{64}$'),
  "signedAt" timestamptz NOT NULL,
  "receivedAt" timestamptz NOT NULL,
  "isConflict" boolean NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE ("providerAccountId","eventId","eventFingerprint","rawBodySha256"),
  CHECK ("objectCreated"<="eventCreated"+30),
  CHECK (("kind"='REFUND' AND "eventType" IN ('refund.created','refund.updated','refund.failed')
    AND "objectId" ~ '^re_[A-Za-z0-9]{1,180}$' AND "status" IN ('succeeded','pending','requires_action','failed','canceled')
    AND ("eventType"<>'refund.failed' OR "status"='failed'))
    OR ("kind"='DISPUTE' AND "eventType" IN ('charge.dispute.created','charge.dispute.updated','charge.dispute.closed','charge.dispute.funds_withdrawn','charge.dispute.funds_reinstated')
      AND "objectId" ~ '^du_[A-Za-z0-9]{1,180}$' AND "status" IN ('warning_needs_response','warning_under_review','warning_closed','needs_response','under_review','won','lost')
      AND ("eventType"<>'charge.dispute.closed' OR "status" IN ('won','lost','warning_closed'))))
);
CREATE UNIQUE INDEX "StripeSandboxFinancialEvent_canonical_idx" ON "StripeSandboxFinancialEventReceipt"("providerAccountId","eventId") WHERE NOT "isConflict";
CREATE INDEX "StripeSandboxFinancialEvent_charge_idx" ON "StripeSandboxFinancialEventReceipt"("providerAccountId","chargeId","id");
CREATE INDEX "StripeSandboxFinancialEvent_intent_idx" ON "StripeSandboxFinancialEventReceipt"("providerAccountId","paymentIntentId","id");
CREATE INDEX "StripeSandboxFinancialEvent_object_idx" ON "StripeSandboxFinancialEventReceipt"("providerAccountId","objectId","id");
CREATE INDEX "StripeSandboxFinancialObservation_charge_idx" ON "StripeSandboxFinancialObservation" (("evidence"->>'chargeId')) WHERE "kind"='OBSERVED';
CREATE INDEX "StripeSandboxFinancialObservation_intent_idx" ON "StripeSandboxFinancialObservation" (("evidence"->>'paymentIntentId')) WHERE "kind"='OBSERVED';

-- The first event within a merchant is canonical; later distinct bytes can
-- only append conflict evidence. A historically enrolled but revoked merchant
-- can still retain late authenticated observations.
CREATE FUNCTION guard_stripe_sandbox_financial_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "HostedSandboxEnrollment" e WHERE e."provider"='stripe' AND e."providerAccountId"=NEW."providerAccountId")
    OR (NEW."isConflict" AND NOT EXISTS (SELECT 1 FROM "StripeSandboxFinancialEventReceipt" r
      WHERE r."providerAccountId"=NEW."providerAccountId" AND r."eventId"=NEW."eventId" AND NOT r."isConflict")) THEN
    RAISE EXCEPTION 'Historical Stripe sandbox enrollment and canonical receipt required';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER stripe_sandbox_financial_receipt_guard BEFORE INSERT ON "StripeSandboxFinancialEventReceipt"
  FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_financial_receipt();

CREATE TABLE "StripeSandboxFinancialReview" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "attemptId" uuid NOT NULL REFERENCES "StripeSandboxFinancialAttempt"("id") ON DELETE RESTRICT,
  "requestId" uuid NOT NULL,
  "customerAccountId" uuid NOT NULL,
  "organizationId" uuid NOT NULL,
  "ownerUserId" uuid NOT NULL,
  "collectorUserId" uuid NOT NULL,
  "reviewerUserId" uuid NOT NULL,
  "revisionSha256" text NOT NULL CHECK ("revisionSha256" ~ '^[0-9a-f]{64}$'),
  "decision" text NOT NULL CHECK ("decision" IN ('KEEP_HELD','ACKNOWLEDGE_MATCHED')),
  "reason" text NOT NULL CHECK ("reason" IN ('MATCHED_EVIDENCE','NEEDS_FRESH_LOOKUP','PROVIDER_EVIDENCE_CONFLICT','AWAITING_PROVIDER','FURTHER_REVIEW_REQUIRED')),
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE ("requestId","revisionSha256"),
  CHECK ("reviewerUserId"<>"collectorUserId" AND "reviewerUserId"<>"ownerUserId"),
  CHECK (("decision"='ACKNOWLEDGE_MATCHED')=("reason"='MATCHED_EVIDENCE')),
  FOREIGN KEY ("requestId","customerAccountId","organizationId","ownerUserId")
    REFERENCES "HostedSandboxCheckoutReservation"("id","customerAccountId","organizationId","userId") ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId","reviewerUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT
);
CREATE INDEX "StripeSandboxFinancialReview_request_idx" ON "StripeSandboxFinancialReview"("requestId","createdAt" DESC,"id");

CREATE FUNCTION guard_stripe_sandbox_financial_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "StripeSandboxFinancialAttempt" a JOIN "HostedSandboxCheckoutReservation" r ON r."id"=a."requestId"
    JOIN "HostedSandboxEnrollment" e ON e."provider"=r."provider" AND e."providerAccountId"=r."providerAccountId" AND e."customerAccountId"=r."customerAccountId"
    JOIN "CustomerAccount" ca ON ca."id"=a."customerAccountId" AND ca."organizationId"=a."organizationId"
    JOIN "Organization" o ON o."id"=a."organizationId"
    WHERE a."id"=NEW."attemptId" AND a."requestId"=NEW."requestId" AND a."customerAccountId"=NEW."customerAccountId" AND a."organizationId"=NEW."organizationId"
      AND a."ownerUserId"=NEW."ownerUserId" AND a."actorUserId"=NEW."collectorUserId" AND r."provider"='stripe' AND ca."status"='ACTIVE' AND o."active"=true
      AND NOT EXISTS (SELECT 1 FROM "HostedSandboxEnrollmentRevocation" v WHERE v."provider"=e."provider" AND v."providerAccountId"=e."providerAccountId" AND v."customerAccountId"=e."customerAccountId")
      AND NOT EXISTS (SELECT 1 FROM "StripeSandboxFinancialAttempt" n WHERE n."requestId"=a."requestId" AND n."ordinal">a."ordinal")
  ) OR (SELECT count(DISTINCT p."key") FROM "UserRole" ur JOIN "RolePermission" rp ON rp."roleId"=ur."roleId"
    JOIN "Permission" p ON p."id"=rp."permissionId" JOIN "User" u ON u."id"=ur."userId" AND u."organizationId"=ur."organizationId"
    WHERE ur."organizationId"=NEW."organizationId" AND ur."userId"=NEW."reviewerUserId" AND u."status"='ACTIVE'
      AND ur."scopeType"='ORGANIZATION' AND ur."scopeId" IS NULL
      AND p."key" IN ('billing.read','billing.payment.manage','billing.sandbox.financial.review','billing.sandbox.financial.approve'))<>4 THEN
    RAISE EXCEPTION 'Independent scoped Stripe sandbox reviewer and current attempt required';
  END IF;
  IF NEW."decision"='ACKNOWLEDGE_MATCHED' AND NOT EXISTS (
    SELECT 1 FROM "StripeSandboxFinancialObservation" o WHERE o."attemptId"=NEW."attemptId" AND o."kind"='OBSERVED'
      AND o."createdAt">=clock_timestamp()-interval '15 minutes'
  ) THEN RAISE EXCEPTION 'Fresh independently observed evidence required'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER stripe_sandbox_financial_review_guard BEFORE INSERT ON "StripeSandboxFinancialReview"
  FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_financial_review();

DO $$ DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['StripeSandboxFinancialEventReceipt','StripeSandboxFinancialReview'] LOOP
    EXECUTE format('CREATE TRIGGER hosted_sandbox_append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION reject_hosted_sandbox_history_mutation()', table_name);
    EXECUTE format('CREATE TRIGGER hosted_sandbox_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION reject_hosted_sandbox_history_mutation()', table_name);
  END LOOP;
END $$;
