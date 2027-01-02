-- Independent, one-use pre-run authorization. Existing attempts remain immutable;
-- new attempts must reference a durable authorization, never just a manifest.
INSERT INTO "Permission" ("id","key","description") VALUES
 (gen_random_uuid(),'billing.sandbox.financial.authorize','Independently authorize synthetic read-only Stripe sandbox evidence collection'),
 (gen_random_uuid(),'billing.sandbox.financial.assign','Assign sandbox financial exception follow-up')
 ON CONFLICT ("key") DO NOTHING;

CREATE FUNCTION stripe_sandbox_financial_has_grant(org uuid, actor uuid, extra text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT count(DISTINCT p."key")=4 FROM "UserRole" ur
 JOIN "User" u ON u."organizationId"=ur."organizationId" AND u."id"=ur."userId"
 JOIN "RolePermission" rp ON rp."roleId"=ur."roleId" JOIN "Permission" p ON p."id"=rp."permissionId"
 WHERE ur."organizationId"=org AND ur."userId"=actor AND u."status"='ACTIVE'
 AND ur."scopeType"='ORGANIZATION' AND ur."scopeId" IS NULL
 AND p."key" IN ('billing.read','billing.payment.manage','billing.sandbox.financial.review',extra)
$$;
CREATE FUNCTION stripe_sandbox_financial_can_collect(org uuid, actor uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT count(DISTINCT p."key")=3 FROM "UserRole" ur
 JOIN "User" u ON u."organizationId"=ur."organizationId" AND u."id"=ur."userId"
 JOIN "RolePermission" rp ON rp."roleId"=ur."roleId" JOIN "Permission" p ON p."id"=rp."permissionId"
 WHERE ur."organizationId"=org AND ur."userId"=actor AND u."status"='ACTIVE'
 AND ur."scopeType"='ORGANIZATION' AND ur."scopeId" IS NULL
 AND p."key" IN ('billing.read','billing.payment.manage','billing.sandbox.financial.review')
$$;
CREATE TABLE "StripeSandboxAcceptanceAuthorization" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "requestId" uuid NOT NULL REFERENCES "HostedSandboxCheckoutSession"("requestId") ON DELETE RESTRICT,
 "customerAccountId" uuid NOT NULL,
 "organizationId" uuid NOT NULL,
 "ownerUserId" uuid NOT NULL,
 "collectorUserId" uuid NOT NULL,
 "issuerUserId" uuid NOT NULL,
 "purpose" text NOT NULL CHECK ("purpose"='SYNTHETIC_READ_ONLY_ACCEPTANCE'),
 "issuedAt" timestamptz NOT NULL DEFAULT date_trunc('milliseconds',clock_timestamp()),
 "expiresAt" timestamptz NOT NULL,
 FOREIGN KEY ("requestId","customerAccountId","organizationId","ownerUserId")
 REFERENCES "HostedSandboxCheckoutReservation"("id","customerAccountId","organizationId","userId") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","collectorUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","issuerUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT,
 CHECK ("issuerUserId"<>"collectorUserId" AND "issuerUserId"<>"ownerUserId"),
 CHECK ("expiresAt">="issuedAt"+interval '125 seconds' AND "expiresAt"<="issuedAt"+interval '15 minutes')
);
CREATE INDEX "StripeSandboxAcceptanceAuthorization_scope_idx" ON "StripeSandboxAcceptanceAuthorization"("requestId","issuedAt" DESC,"id");

CREATE TABLE "StripeSandboxAcceptanceRevocation" (
 "authorizationId" uuid PRIMARY KEY REFERENCES "StripeSandboxAcceptanceAuthorization"("id") ON DELETE RESTRICT,
 "actorUserId" uuid NOT NULL,
 "reason" text NOT NULL CHECK ("reason" IN ('OPERATOR_WITHDRAWN','SCOPE_CHANGED','SYNTHETIC_DATA_UNCONFIRMED','FURTHER_REVIEW_REQUIRED')),
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE FUNCTION guard_stripe_sandbox_acceptance_authorization() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(
   SELECT 1 FROM "HostedSandboxCheckoutReservation" r JOIN "HostedSandboxCheckoutSession" s ON s."requestId"=r."id"
   JOIN "HostedSandboxEnrollment" e ON e."provider"=r."provider" AND e."providerAccountId"=r."providerAccountId" AND e."customerAccountId"=r."customerAccountId"
   JOIN "CustomerAccount" ca ON ca."id"=r."customerAccountId" AND ca."organizationId"=r."organizationId"
   JOIN "Organization" o ON o."id"=r."organizationId"
   WHERE r."id"=NEW."requestId" AND r."customerAccountId"=NEW."customerAccountId" AND r."organizationId"=NEW."organizationId"
   AND r."provider"='stripe' AND r."providerAccountId" ~ '^acct_[A-Za-z0-9]{1,100}$' AND r."currency"='USD'
   AND s."providerSessionId" ~ '^cs_test_[A-Za-z0-9]{1,180}$' AND s."providerPaymentId"=s."providerSessionId"
   AND ca."status"='ACTIVE' AND o."active" AND NOT EXISTS(SELECT 1 FROM "HostedSandboxEnrollmentRevocation" v
    WHERE v."provider"=e."provider" AND v."providerAccountId"=e."providerAccountId" AND v."customerAccountId"=e."customerAccountId")
 ) OR NOT stripe_sandbox_financial_has_grant(NEW."organizationId",NEW."issuerUserId",'billing.sandbox.financial.authorize')
 OR NOT stripe_sandbox_financial_can_collect(NEW."organizationId",NEW."collectorUserId")
 OR NEW."issuedAt">clock_timestamp() OR NEW."issuedAt"<clock_timestamp()-interval '5 seconds'
 THEN RAISE EXCEPTION 'Independent scoped sandbox authorization required'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER stripe_sandbox_acceptance_authorization_guard BEFORE INSERT ON "StripeSandboxAcceptanceAuthorization"
 FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_acceptance_authorization();

CREATE FUNCTION guard_stripe_sandbox_acceptance_revocation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "StripeSandboxAcceptanceAuthorization" a WHERE a."id"=NEW."authorizationId"
 AND NEW."actorUserId"<>a."collectorUserId" AND NEW."actorUserId"<>a."ownerUserId"
 AND stripe_sandbox_financial_has_grant(a."organizationId",NEW."actorUserId",'billing.sandbox.financial.authorize'))
 THEN RAISE EXCEPTION 'Independent sandbox revocation authority required'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER stripe_sandbox_acceptance_revocation_guard BEFORE INSERT ON "StripeSandboxAcceptanceRevocation"
 FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_acceptance_revocation();

CREATE FUNCTION guard_stripe_sandbox_attempt_authorization() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "StripeSandboxAcceptanceAuthorization" a
 WHERE a."id"=NEW."approvalId" AND a."requestId"=NEW."requestId" AND a."customerAccountId"=NEW."customerAccountId"
 AND a."organizationId"=NEW."organizationId" AND a."ownerUserId"=NEW."ownerUserId" AND a."collectorUserId"=NEW."actorUserId"
 AND a."expiresAt"=NEW."approvedUntil" AND a."issuedAt"<=clock_timestamp() AND a."expiresAt">=clock_timestamp()+interval '120 seconds'
 AND stripe_sandbox_financial_has_grant(a."organizationId",a."issuerUserId",'billing.sandbox.financial.authorize')
 AND NOT EXISTS(SELECT 1 FROM "StripeSandboxAcceptanceRevocation" v WHERE v."authorizationId"=a."id"))
 THEN RAISE EXCEPTION 'Unrevoked durable sandbox authorization required'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER stripe_sandbox_attempt_authorization_guard BEFORE INSERT ON "StripeSandboxFinancialAttempt"
 FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_attempt_authorization();

CREATE FUNCTION guard_stripe_sandbox_observation_authorization() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "StripeSandboxFinancialAttempt" f
 JOIN "StripeSandboxAcceptanceAuthorization" a ON a."id"=f."approvalId"
 WHERE f."id"=NEW."attemptId" AND a."expiresAt">clock_timestamp()
 AND stripe_sandbox_financial_has_grant(a."organizationId",a."issuerUserId",'billing.sandbox.financial.authorize')
 AND stripe_sandbox_financial_can_collect(a."organizationId",a."collectorUserId")
 AND NOT EXISTS(SELECT 1 FROM "StripeSandboxAcceptanceRevocation" v WHERE v."authorizationId"=a."id"))
 THEN RAISE EXCEPTION 'Current sandbox acceptance authorization required to store evidence'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER stripe_sandbox_observation_authorization_guard BEFORE INSERT ON "StripeSandboxFinancialObservation"
 FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_observation_authorization();

DO $$ DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['StripeSandboxAcceptanceAuthorization','StripeSandboxAcceptanceRevocation'] LOOP
  EXECUTE format('CREATE TRIGGER hosted_sandbox_append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION reject_hosted_sandbox_history_mutation()',t);
  EXECUTE format('CREATE TRIGGER hosted_sandbox_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION reject_hosted_sandbox_history_mutation()',t);
 END LOOP;
END $$;

-- Exception actions are append-only, versioned per financial review revision.
-- Assignment and follow-up never modify provider state or release a hold.
CREATE TABLE "StripeSandboxFinancialExceptionAction" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "ordinal" bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 "requestId" uuid NOT NULL,
 "attemptId" uuid NOT NULL REFERENCES "StripeSandboxFinancialAttempt"("id") ON DELETE RESTRICT,
 "customerAccountId" uuid NOT NULL,
 "organizationId" uuid NOT NULL,
 "ownerUserId" uuid NOT NULL,
 "revisionSha256" text NOT NULL CHECK ("revisionSha256" ~ '^[0-9a-f]{64}$'),
 "previousId" uuid UNIQUE REFERENCES "StripeSandboxFinancialExceptionAction"("id") ON DELETE RESTRICT,
 "action" text NOT NULL CHECK ("action" IN ('ASSIGN','FOLLOW_UP')),
 "actorUserId" uuid NOT NULL,
 "assigneeUserId" uuid NOT NULL,
 "dueAt" timestamptz NOT NULL,
 "reason" text NOT NULL CHECK ("reason" IN ('INITIAL_REVIEW','REASSIGNMENT','AWAITING_PROVIDER','NEEDS_FRESH_LOOKUP','EVIDENCE_CONFLICT','ESCALATED')),
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY ("requestId","customerAccountId","organizationId","ownerUserId") REFERENCES "HostedSandboxCheckoutReservation"("id","customerAccountId","organizationId","userId") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","actorUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","assigneeUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT,
 CHECK ("action"='ASSIGN' OR "previousId" IS NOT NULL),
 CHECK (("action"='ASSIGN' AND "reason" IN ('INITIAL_REVIEW','REASSIGNMENT')) OR
 ("action"='FOLLOW_UP' AND "reason" IN ('AWAITING_PROVIDER','NEEDS_FRESH_LOOKUP','EVIDENCE_CONFLICT','ESCALATED')))
);
CREATE UNIQUE INDEX "StripeSandboxException_initial_idx" ON "StripeSandboxFinancialExceptionAction"("requestId","revisionSha256") WHERE "previousId" IS NULL;
CREATE INDEX "StripeSandboxException_history_idx" ON "StripeSandboxFinancialExceptionAction"("requestId","ordinal" DESC);
CREATE FUNCTION guard_stripe_sandbox_exception_action() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior "StripeSandboxFinancialExceptionAction"%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "StripeSandboxFinancialAttempt" a
 JOIN "HostedSandboxCheckoutReservation" r ON r."id"=a."requestId"
 JOIN "HostedSandboxEnrollment" e ON e."provider"=r."provider" AND e."providerAccountId"=r."providerAccountId" AND e."customerAccountId"=r."customerAccountId"
 JOIN "CustomerAccount" ca ON ca."id"=a."customerAccountId" AND ca."organizationId"=a."organizationId"
 JOIN "Organization" o ON o."id"=a."organizationId"
 WHERE a."id"=NEW."attemptId" AND a."requestId"=NEW."requestId" AND r."provider"='stripe' AND ca."status"='ACTIVE' AND o."active"
 AND NOT EXISTS(SELECT 1 FROM "HostedSandboxEnrollmentRevocation" v WHERE v."provider"=e."provider" AND v."providerAccountId"=e."providerAccountId" AND v."customerAccountId"=e."customerAccountId")
 AND a."customerAccountId"=NEW."customerAccountId" AND a."organizationId"=NEW."organizationId" AND a."ownerUserId"=NEW."ownerUserId"
 AND NOT EXISTS(SELECT 1 FROM "StripeSandboxFinancialAttempt" n WHERE n."requestId"=a."requestId" AND n."ordinal">a."ordinal"))
 OR NOT stripe_sandbox_financial_can_collect(NEW."organizationId",NEW."assigneeUserId")
 OR NOT stripe_sandbox_financial_can_collect(NEW."organizationId",NEW."actorUserId")
 THEN RAISE EXCEPTION 'Scoped current sandbox exception action required'; END IF;
 SELECT * INTO prior FROM "StripeSandboxFinancialExceptionAction" a WHERE a."requestId"=NEW."requestId"
 AND a."revisionSha256"=NEW."revisionSha256" ORDER BY a."ordinal" DESC LIMIT 1;
 IF NEW."previousId" IS DISTINCT FROM prior."id" THEN RAISE EXCEPTION 'Stale sandbox exception action'; END IF;
 IF NEW."action"='ASSIGN' THEN
  IF NOT stripe_sandbox_financial_has_grant(NEW."organizationId",NEW."actorUserId",'billing.sandbox.financial.assign')
  OR NEW."dueAt"<=clock_timestamp() OR NEW."dueAt">clock_timestamp()+interval '30 days'
  OR (prior."id" IS NULL AND NEW."reason"<>'INITIAL_REVIEW') OR (prior."id" IS NOT NULL AND NEW."reason"<>'REASSIGNMENT')
  THEN RAISE EXCEPTION 'Authorized exception assignment and bounded due date required'; END IF;
 ELSE
  IF NEW."actorUserId"<>prior."assigneeUserId" OR NEW."assigneeUserId"<>prior."assigneeUserId" OR NEW."dueAt"<>prior."dueAt"
  THEN RAISE EXCEPTION 'Only current assignee may record follow-up without extending due date'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER stripe_sandbox_exception_action_guard BEFORE INSERT ON "StripeSandboxFinancialExceptionAction"
 FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_exception_action();
CREATE TRIGGER hosted_sandbox_append_only BEFORE UPDATE OR DELETE ON "StripeSandboxFinancialExceptionAction"
 FOR EACH ROW EXECUTE FUNCTION reject_hosted_sandbox_history_mutation();
CREATE TRIGGER hosted_sandbox_no_truncate BEFORE TRUNCATE ON "StripeSandboxFinancialExceptionAction"
 FOR EACH STATEMENT EXECUTE FUNCTION reject_hosted_sandbox_history_mutation();
