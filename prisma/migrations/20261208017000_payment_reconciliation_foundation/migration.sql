-- Disabled provider-independent reconciliation foundation. No ledger posting.
CREATE TABLE "ClientPaymentSettlementReview" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "requestId" uuid NOT NULL REFERENCES "ClientPaymentRequest"("id") ON DELETE RESTRICT,
 "provider" text NOT NULL CHECK (length(trim("provider")) BETWEEN 1 AND 100),
 "providerAccountId" text NOT NULL CHECK (length(trim("providerAccountId")) BETWEEN 1 AND 200),
 "providerPaymentId" text NOT NULL CHECK (length(trim("providerPaymentId")) BETWEEN 1 AND 200),
 "providerEventId" text NOT NULL CHECK (length(trim("providerEventId")) BETWEEN 1 AND 200),
 "amountCents" integer NOT NULL CHECK ("amountCents">0),
 "currency" text NOT NULL CHECK ("currency" ~ '^[A-Z]{3}$'),
 "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE ("provider","providerAccountId","providerEventId"),
 UNIQUE ("provider","providerAccountId","providerPaymentId"),
 UNIQUE ("requestId")
);
-- No ingestion endpoint or settlement posting is enabled.
