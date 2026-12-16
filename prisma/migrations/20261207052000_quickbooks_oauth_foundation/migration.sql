CREATE TABLE "CommercialAccountingCredential" (
 "connectionId" uuid PRIMARY KEY REFERENCES "CommercialAccountingConnection"("id") ON DELETE RESTRICT,
 "encryptedAccessToken" text NOT NULL CHECK (length("encryptedAccessToken") BETWEEN 1 AND 32768),
 "encryptedRefreshToken" text NOT NULL CHECK (length("encryptedRefreshToken") BETWEEN 1 AND 32768),
 "keyVersion" text NOT NULL CHECK (length(btrim("keyVersion")) BETWEEN 1 AND 100),
 "accessExpiresAt" timestamptz NOT NULL,
 "refreshExpiresAt" timestamptz NOT NULL,
 "lockVersion" integer NOT NULL DEFAULT 0 CHECK ("lockVersion">=0),
 "updatedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK ("refreshExpiresAt">="accessExpiresAt")
);
CREATE TABLE "CommercialAccountingOAuthState" (
 "stateHash" text PRIMARY KEY CHECK ("stateHash" ~ '^[0-9a-f]{64}$'),
 "environment" text NOT NULL CHECK ("environment" IN ('SANDBOX','PRODUCTION')),
 "platformIdentityId" uuid NOT NULL,
 "platformMembershipId" uuid NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "expiresAt" timestamptz NOT NULL,
 "consumedAt" timestamptz,
 CHECK ("expiresAt">"createdAt" AND "expiresAt"<="createdAt"+interval '15 minutes'),
 CHECK ("consumedAt" IS NULL OR ("consumedAt">="createdAt" AND "consumedAt"<="expiresAt"))
);
CREATE INDEX "CommercialAccountingOAuthState_expiry" ON "CommercialAccountingOAuthState" ("expiresAt");
-- Storage foundation only. Application encryption, state consumption, session binding,
-- refresh coordination and provider revocation must be implemented before activation.
