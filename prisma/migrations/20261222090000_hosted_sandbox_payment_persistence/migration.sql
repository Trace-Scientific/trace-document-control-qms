-- Sandbox evidence only. No change to ClientPaymentRequest, ClientPaymentPreference,
-- commercial settlement tables, or the disabled runtime provider. No enrollment is seeded.
CREATE TABLE "HostedSandboxEnrollment" (
  "provider" text NOT NULL CHECK ("provider" ~ '^[a-z][a-z0-9-]{0,63}$'),
  "providerAccountId" text NOT NULL CHECK (length(btrim("providerAccountId")) BETWEEN 1 AND 200),
  "customerAccountId" uuid NOT NULL REFERENCES "CustomerAccount"("id") ON DELETE RESTRICT,
  "mode" text NOT NULL DEFAULT 'SANDBOX' CHECK ("mode" = 'SANDBOX'),
  "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("provider", "providerAccountId", "customerAccountId")
);

CREATE TABLE "HostedSandboxEnrollmentRevocation" (
  "provider" text NOT NULL,
  "providerAccountId" text NOT NULL,
  "customerAccountId" uuid NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
  PRIMARY KEY ("provider", "providerAccountId", "customerAccountId"),
  FOREIGN KEY ("provider", "providerAccountId", "customerAccountId") REFERENCES "HostedSandboxEnrollment"("provider", "providerAccountId", "customerAccountId") ON DELETE RESTRICT
);

CREATE TABLE "HostedSandboxCheckoutReservation" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "provider" text NOT NULL,
  "providerAccountId" text NOT NULL,
  "customerAccountId" uuid NOT NULL,
  "organizationId" uuid NOT NULL,
  "userId" uuid NOT NULL,
  "invoiceId" uuid NOT NULL,
  "revision" text NOT NULL CHECK ("revision" ~ '^[0-9a-f]{64}$'),
  "amountCents" integer NOT NULL CHECK ("amountCents" > 0),
  "currency" text NOT NULL CHECK ("currency" ~ '^[A-Z]{3}$'),
  "idempotencyKey" uuid NOT NULL,
  "fingerprint" text NOT NULL CHECK ("fingerprint" ~ '^[0-9a-f]{64}$'),
  "providerIdempotencyKey" text NOT NULL CHECK ("providerIdempotencyKey" ~ '^[0-9a-f]{64}$'),
  "claimTokenHash" text NOT NULL CHECK ("claimTokenHash" ~ '^[0-9a-f]{64}$'),
  "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("provider", "providerAccountId", "customerAccountId") REFERENCES "HostedSandboxEnrollment"("provider", "providerAccountId", "customerAccountId") ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId", "userId") REFERENCES "User"("organizationId", "id") ON DELETE RESTRICT,
  FOREIGN KEY ("invoiceId", "customerAccountId") REFERENCES "CommercialInvoice"("id", "customerAccountId") ON DELETE RESTRICT,
  UNIQUE ("customerAccountId", "idempotencyKey"),
  -- Deliberately no release path yet. Expiry, ambiguous responses and review holds
  -- cannot allow another reservation, even via a new key/provider or a process restart.
  UNIQUE ("invoiceId"),
  UNIQUE ("provider", "providerAccountId", "providerIdempotencyKey"),
  UNIQUE ("id", "provider", "providerAccountId", "amountCents", "currency")
);

CREATE TABLE "HostedSandboxCheckoutSession" (
  "requestId" uuid PRIMARY KEY,
  "provider" text NOT NULL,
  "providerAccountId" text NOT NULL,
  "providerSessionId" text NOT NULL CHECK (length(btrim("providerSessionId")) BETWEEN 1 AND 200),
  "providerPaymentId" text NOT NULL CHECK (length(btrim("providerPaymentId")) BETWEEN 1 AND 200),
  "amountCents" integer NOT NULL CHECK ("amountCents" > 0),
  "currency" text NOT NULL CHECK ("currency" ~ '^[A-Z]{3}$'),
  "checkoutCiphertext" bytea NOT NULL CHECK (octet_length("checkoutCiphertext") BETWEEN 1 AND 16384),
  "checkoutNonce" bytea NOT NULL CHECK (octet_length("checkoutNonce") = 12),
  "checkoutTag" bytea NOT NULL CHECK (octet_length("checkoutTag") = 16),
  "expiresAt" timestamptz NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ("expiresAt" > "createdAt"),
  FOREIGN KEY ("requestId", "provider", "providerAccountId", "amountCents", "currency") REFERENCES "HostedSandboxCheckoutReservation"("id", "provider", "providerAccountId", "amountCents", "currency") ON DELETE RESTRICT,
  UNIQUE ("requestId", "provider", "providerAccountId"),
  UNIQUE ("provider", "providerAccountId", "providerSessionId"),
  UNIQUE ("provider", "providerAccountId", "providerPaymentId")
);

CREATE TABLE "HostedSandboxCheckoutEvidence" (
  "id" bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  "requestId" uuid NOT NULL REFERENCES "HostedSandboxCheckoutReservation"("id") ON DELETE RESTRICT,
  "kind" text NOT NULL CHECK ("kind" IN ('RESERVED','COMPLETED','STALE_RESPONSE','CONFLICT_RESPONSE')),
  "responseSha256" text CHECK ("responseSha256" ~ '^[0-9a-f]{64}$'),
  "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (("kind" = 'RESERVED') = ("responseSha256" IS NULL))
);
CREATE INDEX "HostedSandboxCheckoutEvidence_request_idx" ON "HostedSandboxCheckoutEvidence" ("requestId", "id");

-- First authenticated receipt is canonical. Unknown requests and mismatches stay
-- visible as evidence, without creating or changing a payment or binding.
CREATE TABLE "HostedSandboxWebhookReceipt" (
  "id" bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  "provider" text NOT NULL CHECK ("provider" ~ '^[a-z][a-z0-9-]{0,63}$'),
  "providerAccountId" text NOT NULL CHECK (length(btrim("providerAccountId")) BETWEEN 1 AND 200),
  "providerEventId" text NOT NULL CHECK (length(btrim("providerEventId")) BETWEEN 1 AND 200),
  "requestId" uuid NOT NULL,
  "boundRequestId" uuid,
  "providerPaymentId" text NOT NULL CHECK (length(btrim("providerPaymentId")) BETWEEN 1 AND 200),
  "amountCents" integer NOT NULL CHECK ("amountCents" > 0),
  "currency" text NOT NULL CHECK ("currency" ~ '^[A-Z]{3}$'),
  "status" text NOT NULL CHECK ("status" IN ('PENDING','SETTLED','FAILED','REVERSED')),
  "eventFingerprint" text NOT NULL CHECK ("eventFingerprint" ~ '^[0-9a-f]{64}$'),
  "rawBodySha256" text NOT NULL CHECK ("rawBodySha256" ~ '^[0-9a-f]{64}$'),
  "signedAt" timestamptz NOT NULL,
  "receivedAt" timestamptz NOT NULL,
  "decision" text NOT NULL CHECK ("decision" IN ('UNBOUND','BINDING_MISMATCH','UNCHANGED','OUT_OF_ORDER','STATE_CONFLICT','WAIT','MATCHED_FOR_REVIEW','REVIEW')),
  "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("provider", "providerAccountId", "providerEventId"),
  CHECK ("boundRequestId" IS NULL OR "boundRequestId" = "requestId"),
  CHECK (("decision" = 'UNBOUND') = ("boundRequestId" IS NULL)),
  FOREIGN KEY ("boundRequestId", "provider", "providerAccountId") REFERENCES "HostedSandboxCheckoutSession"("requestId", "provider", "providerAccountId") ON DELETE RESTRICT
);
CREATE INDEX "HostedSandboxWebhookReceipt_request_idx" ON "HostedSandboxWebhookReceipt" ("provider", "providerAccountId", "requestId", "id");
CREATE INDEX "HostedSandboxWebhookReceipt_bound_idx" ON "HostedSandboxWebhookReceipt" ("boundRequestId", "id" DESC);

CREATE TABLE "HostedSandboxWebhookConflict" (
  "id" bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  "receiptId" bigint NOT NULL REFERENCES "HostedSandboxWebhookReceipt"("id") ON DELETE RESTRICT,
  "requestId" uuid NOT NULL,
  "providerPaymentId" text NOT NULL CHECK (length(btrim("providerPaymentId")) BETWEEN 1 AND 200),
  "amountCents" integer NOT NULL CHECK ("amountCents" > 0),
  "currency" text NOT NULL CHECK ("currency" ~ '^[A-Z]{3}$'),
  "status" text NOT NULL CHECK ("status" IN ('PENDING','SETTLED','FAILED','REVERSED')),
  "eventFingerprint" text NOT NULL CHECK ("eventFingerprint" ~ '^[0-9a-f]{64}$'),
  "rawBodySha256" text NOT NULL CHECK ("rawBodySha256" ~ '^[0-9a-f]{64}$'),
  "signedAt" timestamptz NOT NULL,
  "receivedAt" timestamptz NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("receiptId", "eventFingerprint", "rawBodySha256")
);
-- An event ID reused for a different request also holds that request for review.
CREATE INDEX "HostedSandboxWebhookConflict_request_idx" ON "HostedSandboxWebhookConflict" ("requestId");

CREATE FUNCTION reject_hosted_sandbox_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Hosted sandbox payment evidence is append-only';
END;
$$;
DO $$ DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['HostedSandboxEnrollment','HostedSandboxEnrollmentRevocation','HostedSandboxCheckoutReservation','HostedSandboxCheckoutSession','HostedSandboxCheckoutEvidence','HostedSandboxWebhookReceipt','HostedSandboxWebhookConflict'] LOOP
    EXECUTE format('CREATE TRIGGER hosted_sandbox_append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION reject_hosted_sandbox_history_mutation()', table_name);
    EXECUTE format('CREATE TRIGGER hosted_sandbox_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION reject_hosted_sandbox_history_mutation()', table_name);
  END LOOP;
END $$;

-- Recheck the customer-to-actor organization binding even for a direct insert.
CREATE FUNCTION guard_hosted_sandbox_reservation_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM "CustomerAccount" ca WHERE ca."id" = NEW."customerAccountId"
    AND ca."organizationId" = NEW."organizationId" AND ca."status" = 'ACTIVE' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Hosted sandbox reservation requires matching active customer organization'; END IF;
  PERFORM 1 FROM "HostedSandboxEnrollment" e WHERE e."provider" = NEW."provider" AND e."providerAccountId" = NEW."providerAccountId" AND e."customerAccountId" = NEW."customerAccountId" FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM "HostedSandboxEnrollmentRevocation" r WHERE r."provider" = NEW."provider" AND r."providerAccountId" = NEW."providerAccountId" AND r."customerAccountId" = NEW."customerAccountId") THEN
    RAISE EXCEPTION 'Hosted sandbox enrollment missing or revoked';
  END IF;
  PERFORM 1 FROM "Organization" o JOIN "User" u ON u."organizationId"=o."id"
    WHERE o."id"=NEW."organizationId" AND o."active"=true AND u."id"=NEW."userId" AND u."status"='ACTIVE' FOR SHARE OF o,u;
  IF NOT FOUND THEN RAISE EXCEPTION 'Hosted sandbox reservation requires active actor'; END IF;
  IF (SELECT count(DISTINCT p."key") FROM "UserRole" ur JOIN "RolePermission" rp ON rp."roleId"=ur."roleId"
      JOIN "Permission" p ON p."id"=rp."permissionId" WHERE ur."organizationId"=NEW."organizationId" AND ur."userId"=NEW."userId"
      AND ur."scopeType"='ORGANIZATION' AND ur."scopeId" IS NULL AND p."key" IN ('billing.read','billing.payment.manage')) <> 2 THEN
    RAISE EXCEPTION 'Hosted sandbox reservation requires both organization-wide billing grants';
  END IF;
  PERFORM 1 FROM "CommercialInvoice" i WHERE i."id"=NEW."invoiceId" AND i."customerAccountId"=NEW."customerAccountId"
    AND i."status"='ISSUED' AND i."currency"=NEW."currency" FOR UPDATE;
  IF NOT FOUND OR commercial_invoice_remaining(NEW."invoiceId") IS DISTINCT FROM NEW."amountCents"::bigint THEN
    RAISE EXCEPTION 'Hosted sandbox reservation requires current issued invoice amount';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER hosted_sandbox_reservation_scope BEFORE INSERT ON "HostedSandboxCheckoutReservation" FOR EACH ROW EXECUTE FUNCTION guard_hosted_sandbox_reservation_scope();

CREATE FUNCTION lock_hosted_sandbox_enrollment_revocation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM "HostedSandboxEnrollment" e WHERE e."provider" = NEW."provider" AND e."providerAccountId" = NEW."providerAccountId" AND e."customerAccountId" = NEW."customerAccountId" FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Hosted sandbox enrollment not found'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER hosted_sandbox_enrollment_revocation_guard BEFORE INSERT ON "HostedSandboxEnrollmentRevocation" FOR EACH ROW EXECUTE FUNCTION lock_hosted_sandbox_enrollment_revocation();
