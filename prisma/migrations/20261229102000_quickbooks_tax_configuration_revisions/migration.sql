-- Preserve the original decision and mapping; corrections are append-only.
-- A durable fence permanently closes pre-export configuration recovery when
-- any invoice-export request or external invoice mapping is first recorded.
CREATE TABLE "CommercialAccountingTaxRevisionFence" (
 "connectionId" uuid PRIMARY KEY REFERENCES "CommercialAccountingConnection"("id") ON DELETE RESTRICT,
 "locked" boolean NOT NULL
);
INSERT INTO "CommercialAccountingTaxRevisionFence" ("connectionId","locked")
SELECT "connectionId",true FROM "CommercialAccountingSyncJob" WHERE "operation"='INVOICE_EXPORT'
UNION SELECT "connectionId",true FROM "CommercialAccountingInvoiceMap";
CREATE FUNCTION guard_accounting_tax_revision_fence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Tax evidence fence cannot be deleted'; END IF;
 IF NEW."connectionId" IS DISTINCT FROM OLD."connectionId" OR (OLD."locked" AND NOT NEW."locked") THEN
  RAISE EXCEPTION 'Tax evidence fence cannot be reopened';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "CommercialAccountingTaxRevisionFence_guard"
 BEFORE UPDATE OR DELETE ON "CommercialAccountingTaxRevisionFence"
 FOR EACH ROW EXECUTE FUNCTION guard_accounting_tax_revision_fence();

CREATE FUNCTION assert_accounting_tax_configuration_unlocked(target uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 -- Upsert serializes changes against first invoice evidence, including
 -- concurrent transactions under snapshot isolation.
 INSERT INTO "CommercialAccountingTaxRevisionFence" ("connectionId","locked") VALUES (target,false)
 ON CONFLICT ("connectionId") DO UPDATE SET "locked"=false
 WHERE NOT "CommercialAccountingTaxRevisionFence"."locked";
 IF NOT FOUND THEN RAISE EXCEPTION 'Invoice evidence locks tax configuration'; END IF;
END;
$$;

CREATE FUNCTION lock_accounting_tax_configuration_for_invoice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='CommercialAccountingSyncJob' THEN
  IF NEW."operation"<>'INVOICE_EXPORT' THEN RETURN NEW; END IF;
 END IF;
 INSERT INTO "CommercialAccountingTaxRevisionFence" ("connectionId","locked") VALUES (NEW."connectionId",true)
 ON CONFLICT ("connectionId") DO UPDATE SET "locked"=true
 WHERE NOT "CommercialAccountingTaxRevisionFence"."locked";
 RETURN NEW;
END;
$$;
CREATE TRIGGER "CommercialAccountingSyncJob_tax_fence"
 BEFORE INSERT OR UPDATE OF "connectionId","operation" ON "CommercialAccountingSyncJob"
 FOR EACH ROW EXECUTE FUNCTION lock_accounting_tax_configuration_for_invoice();
CREATE TRIGGER "CommercialAccountingInvoiceMap_tax_fence"
 BEFORE INSERT OR UPDATE OF "connectionId" ON "CommercialAccountingInvoiceMap"
 FOR EACH ROW EXECUTE FUNCTION lock_accounting_tax_configuration_for_invoice();

CREATE TABLE "CommercialAccountingTaxConfigurationRevision" (
 "connectionId" uuid NOT NULL REFERENCES "CommercialAccountingInvoiceTaxConfiguration"("connectionId") ON DELETE RESTRICT,
 "revision" integer NOT NULL CHECK ("revision">0),
 "previousTaxCodeId" text CHECK ("previousTaxCodeId" ~ '^[0-9]{1,200}$'),
 "treatment" text NOT NULL CHECK ("treatment" IN ('NON_TAXABLE_CONFIRMED','TAX_REVIEW_REQUIRED')),
 "externalTaxCodeId" text CHECK ("externalTaxCodeId" ~ '^[0-9]{1,200}$'),
 "externalTaxCodeName" text CHECK (length(btrim("externalTaxCodeName")) BETWEEN 1 AND 500),
 "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
 "createdByIdentityId" uuid NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY ("connectionId","revision"),
 CHECK (("treatment"='NON_TAXABLE_CONFIRMED' AND "externalTaxCodeId" IS NOT NULL AND "externalTaxCodeName" IS NOT NULL)
     OR ("treatment"='TAX_REVIEW_REQUIRED' AND "externalTaxCodeId" IS NULL AND "externalTaxCodeName" IS NULL))
);
CREATE VIEW "CommercialAccountingTaxConfigurationHistory" AS
 SELECT t."connectionId",0 AS "revision",t."treatment",m."externalTaxCodeId",m."externalTaxCodeName",
 t."reason",t."createdByIdentityId",t."createdAt",m."reason" AS "mappingReason",m."createdAt" AS "mappedAt"
 FROM "CommercialAccountingInvoiceTaxConfiguration" t LEFT JOIN "CommercialAccountingTaxCodeMap" m ON m."connectionId"=t."connectionId"
 UNION ALL
 SELECT r."connectionId",r."revision",r."treatment",r."externalTaxCodeId",r."externalTaxCodeName",
 r."reason",r."createdByIdentityId",r."createdAt",
 CASE WHEN r."externalTaxCodeId" IS NOT NULL THEN r."reason" END,
 CASE WHEN r."externalTaxCodeId" IS NOT NULL THEN r."createdAt" END
 FROM "CommercialAccountingTaxConfigurationRevision" r;
CREATE VIEW "CommercialAccountingEffectiveTaxConfiguration" AS
 SELECT DISTINCT ON ("connectionId") * FROM "CommercialAccountingTaxConfigurationHistory"
 ORDER BY "connectionId","revision" DESC;

CREATE FUNCTION enforce_accounting_tax_configuration_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_revision integer; current_code text; current_treatment text; current_name text;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Tax configuration revisions are immutable'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "CommercialAccountingConnection" a JOIN "CommercialAccountingCredential" c ON c."connectionId"=a."id"
  WHERE a."id"=NEW."connectionId" AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE' AND c."refreshExpiresAt">clock_timestamp()) THEN
  RAISE EXCEPTION 'Authorized sandbox configuration required';
 END IF;
 PERFORM assert_accounting_tax_configuration_unlocked(NEW."connectionId");
 SELECT "revision","externalTaxCodeId","treatment","externalTaxCodeName" INTO current_revision,current_code,current_treatment,current_name
 FROM "CommercialAccountingEffectiveTaxConfiguration" WHERE "connectionId"=NEW."connectionId";
 IF NOT FOUND OR NEW."revision"<>current_revision+1 OR NEW."previousTaxCodeId" IS DISTINCT FROM current_code THEN
  RAISE EXCEPTION 'Tax configuration revision changed';
 END IF;
 IF NEW."treatment"=current_treatment AND NEW."externalTaxCodeId" IS NOT DISTINCT FROM current_code
 AND NEW."externalTaxCodeName" IS NOT DISTINCT FROM current_name THEN RAISE EXCEPTION 'Tax configuration has not changed'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "CommercialAccountingTaxConfigurationRevision_guard"
 BEFORE INSERT OR UPDATE OR DELETE ON "CommercialAccountingTaxConfigurationRevision"
 FOR EACH ROW EXECUTE FUNCTION enforce_accounting_tax_configuration_revision();

CREATE OR REPLACE FUNCTION enforce_accounting_invoice_tax_configuration() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Tax configuration is immutable'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "CommercialAccountingConnection" WHERE "id"=NEW."connectionId" AND "provider"='QUICKBOOKS_ONLINE' AND "environment"='SANDBOX') THEN
  RAISE EXCEPTION 'Sandbox QuickBooks connection required';
 END IF;
 PERFORM assert_accounting_tax_configuration_unlocked(NEW."connectionId");
 RETURN NEW;
END;
$$;

-- The legacy first mapping must never mutate the effective baseline after a
-- revision or financial evidence. Preserve the original immutability guard.
CREATE OR REPLACE FUNCTION enforce_accounting_tax_code_mapping() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Tax code mapping is immutable'; END IF;
 PERFORM assert_accounting_tax_configuration_unlocked(NEW."connectionId");
 IF EXISTS(SELECT 1 FROM "CommercialAccountingTaxConfigurationRevision" WHERE "connectionId"=NEW."connectionId") THEN
  RAISE EXCEPTION 'Use governed tax configuration revision';
 END IF;
 IF NOT EXISTS (
 SELECT 1 FROM "CommercialAccountingInvoiceTaxConfiguration" t JOIN "CommercialAccountingConnection" a ON a."id"=t."connectionId"
 WHERE t."connectionId"=NEW."connectionId" AND t."treatment"='NON_TAXABLE_CONFIRMED'
 AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 ) THEN RAISE EXCEPTION 'Confirmed sandbox tax configuration required'; END IF;
 RETURN NEW;
END;
$$;
ALTER TABLE "CommercialAccountingInvoiceExportApproval" ADD COLUMN "taxConfigurationRevision" integer NOT NULL DEFAULT 0 CHECK ("taxConfigurationRevision">=0);
CREATE OR REPLACE FUNCTION bind_invoice_approval_tax_code() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE mapped_code text; active_revision integer;
BEGIN
 SELECT t."externalTaxCodeId",t."revision" INTO mapped_code,active_revision
 FROM "CommercialAccountingSyncJob" j JOIN "CommercialAccountingEffectiveTaxConfiguration" t ON t."connectionId"=j."connectionId"
 WHERE j."id"=NEW."jobId" AND t."treatment"='NON_TAXABLE_CONFIRMED';
 IF mapped_code IS NULL OR NEW."externalTaxCodeId" IS DISTINCT FROM mapped_code OR NEW."taxConfigurationRevision" IS DISTINCT FROM active_revision THEN
  RAISE EXCEPTION 'Approval requires matching verified tax configuration revision';
 END IF;
 RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION enforce_accounting_invoice_export_approval() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP <> 'INSERT' THEN
  RAISE EXCEPTION 'Invoice export approval snapshots are immutable';
 END IF;
 PERFORM 1 FROM "CommercialInvoice" i WHERE i."id"=NEW."invoiceId" FOR UPDATE;
 IF NOT EXISTS (
 SELECT 1 FROM "CommercialAccountingSyncJob" j
 JOIN "CommercialAccountingConnection" a ON a."id"=j."connectionId"
 JOIN "CommercialInvoice" i ON i."id"=NEW."invoiceId"
 JOIN "CommercialAccountingCustomerMap" cm ON cm."connectionId"=a."id" AND cm."customerAccountId"=i."customerAccountId"
 JOIN "CommercialAccountingItemMap" im ON im."connectionId"=a."id" AND im."purpose"='SUBSCRIPTION_SERVICE'
 JOIN "CommercialAccountingEffectiveTaxConfiguration" t ON t."connectionId"=a."id"
 WHERE j."id"=NEW."jobId" AND j."operation"='INVOICE_EXPORT' AND j."status"='PENDING'
 AND j."sourceKey"=i."id"::text AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
 AND i."status"='ISSUED' AND i."invoiceNumber"=NEW."invoiceNumber"
 AND i."currency"=NEW."currency" AND i."baseAmountCents"=NEW."amountCents"
 AND i."issuedAt"=NEW."issuedAt" AND i."dueAt"=NEW."dueAt"
 AND cm."externalCustomerId"=NEW."externalCustomerId" AND im."externalItemId"=NEW."externalItemId"
 AND t."treatment"=NEW."taxTreatment"
 AND NOT EXISTS (SELECT 1 FROM "CommercialAccountingInvoiceMap" m WHERE m."connectionId"=a."id" AND m."invoiceId"=i."id")
 AND NOT EXISTS (SELECT 1 FROM "CommercialPayment" p WHERE p."invoiceId"=i."id")
 AND NOT EXISTS (SELECT 1 FROM "CommercialInvoiceCredit" c WHERE c."invoiceId"=i."id")
 ) THEN RAISE EXCEPTION 'Invoice export approval does not match eligible source records'; END IF;
 RETURN NEW;
END;
$$;
