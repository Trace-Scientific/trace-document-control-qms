CREATE TABLE "CommercialAccountingConnection" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "provider" text NOT NULL CHECK ("provider"='QUICKBOOKS_ONLINE'),
 "environment" text NOT NULL CHECK ("environment" IN ('SANDBOX','PRODUCTION')),
 "realmId" text NOT NULL CHECK (length(btrim("realmId")) BETWEEN 1 AND 200),
 "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE ("provider","environment","realmId")
);
CREATE TABLE "CommercialAccountingCustomerMap" (
 "connectionId" uuid NOT NULL REFERENCES "CommercialAccountingConnection"("id") ON DELETE RESTRICT,
 "customerAccountId" uuid NOT NULL REFERENCES "CustomerAccount"("id") ON DELETE RESTRICT,
 "externalCustomerId" text NOT NULL CHECK (length(btrim("externalCustomerId")) BETWEEN 1 AND 200),
 "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY ("connectionId","customerAccountId"),
 UNIQUE ("connectionId","externalCustomerId")
);
CREATE TABLE "CommercialAccountingInvoiceMap" (
 "connectionId" uuid NOT NULL REFERENCES "CommercialAccountingConnection"("id") ON DELETE RESTRICT,
 "invoiceId" uuid NOT NULL REFERENCES "CommercialInvoice"("id") ON DELETE RESTRICT,
 "externalInvoiceId" text NOT NULL CHECK (length(btrim("externalInvoiceId")) BETWEEN 1 AND 200),
 "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY ("connectionId","invoiceId"),
 UNIQUE ("connectionId","externalInvoiceId")
);
-- Mapping foundation only. No OAuth credentials, network calls or synchronization.
