CREATE TABLE "ClientPaymentPreference" (
 "customerAccountId" uuid PRIMARY KEY REFERENCES "CustomerAccount"("id") ON DELETE RESTRICT,
 "autopayEnabled" boolean NOT NULL DEFAULT false CHECK ("autopayEnabled"=false),
 "version" integer NOT NULL DEFAULT 0 CHECK ("version">=0),
 "updatedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "ClientPaymentRequest" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "customerAccountId" uuid NOT NULL REFERENCES "CustomerAccount"("id") ON DELETE RESTRICT,
 "invoiceId" uuid NOT NULL REFERENCES "CommercialInvoice"("id") ON DELETE RESTRICT,
 "requestedByUserId" uuid NOT NULL,
 "idempotencyKey" uuid NOT NULL,
 "amountCents" integer NOT NULL CHECK ("amountCents">0),
 "currency" text NOT NULL CHECK ("currency" ~ '^[A-Z]{3}$'),
 "status" text NOT NULL DEFAULT 'DISABLED' CHECK ("status"='DISABLED'),
 "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE ("customerAccountId","idempotencyKey")
);
