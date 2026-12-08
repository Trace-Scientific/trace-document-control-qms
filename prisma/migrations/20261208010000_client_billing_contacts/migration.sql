CREATE TABLE "ClientBillingContacts" (
 "customerAccountId" uuid PRIMARY KEY REFERENCES "CustomerAccount"("id") ON DELETE RESTRICT,
 "contacts" jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof("contacts")='array' AND jsonb_array_length("contacts")<=20),
 "version" integer NOT NULL DEFAULT 0 CHECK ("version">=0),
 "updatedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "ClientBillingContactChange" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "customerAccountId" uuid NOT NULL REFERENCES "CustomerAccount"("id") ON DELETE RESTRICT,
 "actorUserId" uuid NOT NULL,
 "version" integer NOT NULL CHECK ("version">0),
 "previousContacts" jsonb NOT NULL,
 "nextContacts" jsonb NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE ("customerAccountId","version")
);
