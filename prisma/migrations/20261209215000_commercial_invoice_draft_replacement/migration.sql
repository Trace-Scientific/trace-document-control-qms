ALTER TABLE "CommercialInvoice"
  ADD COLUMN "replacesInvoiceId" uuid REFERENCES "CommercialInvoice" ("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "CommercialInvoice_replacesInvoiceId_key" UNIQUE ("replacesInvoiceId"),
  DROP CONSTRAINT "CommercialInvoice_unique_period";

CREATE INDEX "CommercialInvoice_subscription_period_idx"
  ON "CommercialInvoice" ("subscriptionId", "periodStartsAt");
CREATE UNIQUE INDEX "CommercialInvoice_reserved_period_key"
  ON "CommercialInvoice" ("subscriptionId", "periodStartsAt")
  WHERE "status" <> 'VOIDED' OR "issuedAt" IS NOT NULL;

CREATE OR REPLACE FUNCTION enforce_commercial_invoice_draft() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM "Subscription" s
    WHERE s."id" = NEW."subscriptionId"
      AND s."customerAccountId" = NEW."customerAccountId"
      AND s."status" = 'ACTIVE'
      AND s."startsAt" <= NEW."periodStartsAt"
      AND s."endsAt" >= NEW."periodEndsAt"
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice requires an active matching finite subscription and contained period';
  END IF;

  IF NEW."replacesInvoiceId" IS NOT NULL AND (NEW."status" <> 'DRAFT' OR NOT EXISTS (
    SELECT 1 FROM "CommercialInvoice" p
    WHERE p."id" = NEW."replacesInvoiceId"
      AND p."subscriptionId" = NEW."subscriptionId"
      AND p."customerAccountId" = NEW."customerAccountId"
      AND p."periodStartsAt" = NEW."periodStartsAt"
      AND p."periodEndsAt" = NEW."periodEndsAt"
      AND p."status" = 'VOIDED' AND p."issuedAt" IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM "CommercialInvoice" successor WHERE successor."replacesInvoiceId" = p."id"
      )
  )) THEN
    RAISE EXCEPTION 'Replacement requires an unreplaced voided draft for the same billing period';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "CommercialInvoice" i
    WHERE i."subscriptionId" = NEW."subscriptionId"
      AND i."periodStartsAt" < NEW."periodEndsAt"
      AND i."periodEndsAt" > NEW."periodStartsAt"
      AND (
        NEW."replacesInvoiceId" IS NULL
        OR i."status" <> 'VOIDED' OR i."issuedAt" IS NOT NULL
        OR i."periodStartsAt" <> NEW."periodStartsAt" OR i."periodEndsAt" <> NEW."periodEndsAt"
      )
  ) THEN
    RAISE EXCEPTION 'Invoice billing periods cannot overlap';
  END IF;
  RETURN NEW;
END;
$$;
