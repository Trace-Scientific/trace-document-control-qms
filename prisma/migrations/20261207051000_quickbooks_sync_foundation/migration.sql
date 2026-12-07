-- A QuickBooks payment may be allocated across multiple invoices.
CREATE TABLE "CommercialAccountingPaymentMap" (
 "connectionId" uuid NOT NULL REFERENCES "CommercialAccountingConnection"("id") ON DELETE RESTRICT,
 "paymentId" uuid NOT NULL REFERENCES "CommercialPayment"("id") ON DELETE RESTRICT,
 "externalPaymentId" text NOT NULL CHECK (length(btrim("externalPaymentId")) BETWEEN 1 AND 200),
 "externalInvoiceId" text NOT NULL CHECK (length(btrim("externalInvoiceId")) BETWEEN 1 AND 200),
 "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY ("connectionId","paymentId"),
 UNIQUE ("connectionId","externalPaymentId","externalInvoiceId"),
 FOREIGN KEY ("connectionId","externalInvoiceId") REFERENCES "CommercialAccountingInvoiceMap"("connectionId","externalInvoiceId") ON DELETE RESTRICT
);
CREATE TABLE "CommercialAccountingCreditMap" (
 "connectionId" uuid NOT NULL REFERENCES "CommercialAccountingConnection"("id") ON DELETE RESTRICT,
 "creditId" uuid NOT NULL REFERENCES "CommercialInvoiceCredit"("id") ON DELETE RESTRICT,
 "externalCreditMemoId" text NOT NULL CHECK (length(btrim("externalCreditMemoId")) BETWEEN 1 AND 200),
 "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY ("connectionId","creditId"),
 UNIQUE ("connectionId","externalCreditMemoId")
);
CREATE FUNCTION enforce_accounting_payment_mapping() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (
 SELECT 1 FROM "CommercialPayment" p JOIN "CommercialAccountingInvoiceMap" m ON m."invoiceId"=p."invoiceId"
 WHERE p."id"=NEW."paymentId" AND m."connectionId"=NEW."connectionId" AND m."externalInvoiceId"=NEW."externalInvoiceId"
 ) THEN RAISE EXCEPTION 'Payment allocation must match mapped invoice'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "CommercialAccountingPaymentMap_guard" BEFORE INSERT OR UPDATE ON "CommercialAccountingPaymentMap"
FOR EACH ROW EXECUTE FUNCTION enforce_accounting_payment_mapping();
CREATE TABLE "CommercialAccountingSyncJob" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "connectionId" uuid NOT NULL REFERENCES "CommercialAccountingConnection"("id") ON DELETE RESTRICT,
 "operation" text NOT NULL CHECK ("operation" IN ('CUSTOMER_EXPORT','INVOICE_EXPORT','CREDIT_EXPORT','PAYMENT_IMPORT','PAYMENT_RECONCILE','CREDIT_RECONCILE','INVOICE_RECONCILE')),
 "sourceKey" text NOT NULL CHECK (length(btrim("sourceKey")) BETWEEN 1 AND 300),
 "requestId" uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
 "status" text NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING','PROCESSING','SUCCEEDED','FAILED','REVIEW_REQUIRED','CANCELLED')),
 "attemptCount" integer NOT NULL DEFAULT 0 CHECK ("attemptCount">=0),
 "nextAttemptAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "leaseExpiresAt" timestamptz,
 "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "lastErrorCode" text CHECK (length("lastErrorCode")<=100),
 UNIQUE ("connectionId","operation","sourceKey"),
 CHECK (("status"='PROCESSING')=("leaseExpiresAt" IS NOT NULL))
);
CREATE INDEX "CommercialAccountingSyncJob_ready" ON "CommercialAccountingSyncJob" ("connectionId","nextAttemptAt") WHERE "status"='PENDING';
-- No worker or automatic external requests are enabled by this migration.
