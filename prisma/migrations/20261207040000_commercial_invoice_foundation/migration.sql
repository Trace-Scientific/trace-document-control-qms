CREATE SEQUENCE "CommercialInvoice_number_seq" AS bigint START WITH 1;

CREATE TABLE "CommercialInvoice" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "invoiceNumber" bigint NOT NULL DEFAULT nextval('"CommercialInvoice_number_seq"') UNIQUE,
  "subscriptionId" UUID NOT NULL REFERENCES "Subscription"("id") ON DELETE RESTRICT,
  "customerAccountId" UUID NOT NULL REFERENCES "CustomerAccount"("id") ON DELETE RESTRICT,
  "periodStartsAt" timestamptz NOT NULL,
  "periodEndsAt" timestamptz NOT NULL,
  "currency" text NOT NULL CHECK ("currency" ~ '^[A-Z]{3}$'),
  "baseAmountCents" integer NOT NULL CHECK ("baseAmountCents" >= 0),
  "status" text NOT NULL DEFAULT 'DRAFT' CHECK ("status" = 'DRAFT'),
  "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdByIdentityId" UUID NOT NULL,
  "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
  CONSTRAINT "CommercialInvoice_valid_period" CHECK ("periodEndsAt" > "periodStartsAt"),
  CONSTRAINT "CommercialInvoice_unique_period" UNIQUE ("subscriptionId", "periodStartsAt")
);

ALTER SEQUENCE "CommercialInvoice_number_seq" OWNED BY "CommercialInvoice"."invoiceNumber";
CREATE INDEX "CommercialInvoice_customer_idx" ON "CommercialInvoice" ("customerAccountId", "createdAt");

CREATE FUNCTION enforce_commercial_invoice_draft() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Invoice snapshots are immutable in the draft foundation';
  END IF;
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
  IF EXISTS (SELECT 1 FROM "CommercialInvoice" i
    WHERE i."subscriptionId" = NEW."subscriptionId"
      AND i."periodStartsAt" < NEW."periodEndsAt"
      AND i."periodEndsAt" > NEW."periodStartsAt") THEN
    RAISE EXCEPTION 'Invoice billing periods cannot overlap';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "CommercialInvoice_draft_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "CommercialInvoice"
FOR EACH ROW EXECUTE FUNCTION enforce_commercial_invoice_draft();
