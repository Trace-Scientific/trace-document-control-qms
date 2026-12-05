CREATE TABLE "AdministratorEnrollment" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "customerAccountId" UUID NOT NULL REFERENCES "CustomerAccount"("id") ON DELETE RESTRICT,
  "organizationId" UUID NOT NULL REFERENCES "Organization"("id") ON DELETE RESTRICT,
  "email" TEXT NOT NULL,
  "firstName" TEXT NOT NULL,
  "lastName" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL UNIQUE,
  "issuedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "consumedAt" TIMESTAMPTZ(3),
  "revokedAt" TIMESTAMPTZ(3),
  CONSTRAINT "AdministratorEnrollment_expiry_check" CHECK ("expiresAt" > "issuedAt"),
  CONSTRAINT "AdministratorEnrollment_terminal_check" CHECK (NOT ("consumedAt" IS NOT NULL AND "revokedAt" IS NOT NULL)),
  CONSTRAINT "AdministratorEnrollment_hash_check" CHECK ("tokenHash" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "AdministratorEnrollment_email_check" CHECK ("email" = lower(trim("email")) AND length("email") BETWEEN 3 AND 320),
  CONSTRAINT "AdministratorEnrollment_names_check" CHECK (length(trim("firstName")) BETWEEN 1 AND 120 AND length(trim("lastName")) BETWEEN 1 AND 120)
);
CREATE UNIQUE INDEX "AdministratorEnrollment_open_organization_key"
  ON "AdministratorEnrollment" ("organizationId")
  WHERE "consumedAt" IS NULL AND "revokedAt" IS NULL;
CREATE INDEX "AdministratorEnrollment_customer_idx" ON "AdministratorEnrollment" ("customerAccountId");
CREATE INDEX "AdministratorEnrollment_expiry_idx" ON "AdministratorEnrollment" ("expiresAt");
