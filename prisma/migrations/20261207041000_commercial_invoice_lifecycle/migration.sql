ALTER TABLE "CommercialInvoice"
  DROP CONSTRAINT "CommercialInvoice_status_check",
  ADD COLUMN "issuedAt" timestamptz,
  ADD COLUMN "dueAt" timestamptz,
  ADD COLUMN "voidedAt" timestamptz,
  ADD CONSTRAINT "CommercialInvoice_lifecycle_check" CHECK (
    ("status" = 'DRAFT' AND "issuedAt" IS NULL AND "dueAt" IS NULL AND "voidedAt" IS NULL)
    OR ("status" = 'ISSUED' AND "issuedAt" IS NOT NULL AND "dueAt" IS NOT NULL AND "dueAt" >= "issuedAt" AND "voidedAt" IS NULL)
    OR ("status" = 'VOIDED' AND "voidedAt" IS NOT NULL AND (
      ("issuedAt" IS NULL AND "dueAt" IS NULL)
      OR ("issuedAt" IS NOT NULL AND "dueAt" IS NOT NULL AND "dueAt" >= "issuedAt" AND "voidedAt" >= "issuedAt")
    ))
  );

CREATE FUNCTION enforce_commercial_invoice_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Invoice deletion prohibited'; END IF;
  IF (to_jsonb(NEW) - ARRAY['status','issuedAt','dueAt','voidedAt']) IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status','issuedAt','dueAt','voidedAt']) THEN
    RAISE EXCEPTION 'Invoice snapshot is immutable';
  END IF;
  IF OLD."status" = 'DRAFT' AND NEW."status" = 'ISSUED' THEN
    RETURN NEW;
  ELSIF OLD."status" IN ('DRAFT','ISSUED') AND NEW."status" = 'VOIDED'
    AND NEW."issuedAt" IS NOT DISTINCT FROM OLD."issuedAt"
    AND NEW."dueAt" IS NOT DISTINCT FROM OLD."dueAt" THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Invalid invoice transition';
END;
$$;

DROP TRIGGER "CommercialInvoice_draft_guard" ON "CommercialInvoice";
CREATE TRIGGER "CommercialInvoice_draft_guard" BEFORE INSERT ON "CommercialInvoice"
FOR EACH ROW EXECUTE FUNCTION enforce_commercial_invoice_draft();
CREATE TRIGGER "CommercialInvoice_transition_guard" BEFORE UPDATE OR DELETE ON "CommercialInvoice"
FOR EACH ROW EXECUTE FUNCTION enforce_commercial_invoice_transition();
