-- Qualification review accountability is separate from supplier eligibility,
-- purchasing authorization and immutable qualification/quality-event evidence.
CREATE TABLE "SupplierQualificationAssignment" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "supplierId" uuid NOT NULL,
  version integer NOT NULL CHECK(version > 0),
  "ownerUserId" uuid NOT NULL,
  "actorUserId" uuid NOT NULL,
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE ("organizationId","supplierId",version),
  FOREIGN KEY ("organizationId","supplierId") REFERENCES "Supplier"("organizationId",id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId","ownerUserId") REFERENCES "User"("organizationId",id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId","actorUserId") REFERENCES "User"("organizationId",id) ON DELETE RESTRICT
);

CREATE FUNCTION guard_supplier_qualification_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE supplier_status "SupplierStatus"; prior "SupplierQualificationAssignment"%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Supplier qualification assignment history is append-only'; END IF;
  SELECT status INTO supplier_status FROM "Supplier"
    WHERE "organizationId"=NEW."organizationId" AND id=NEW."supplierId" FOR UPDATE;
  IF NOT FOUND OR supplier_status<>'ACTIVE' THEN RAISE EXCEPTION 'Assignment requires an active supplier'; END IF;
  SELECT * INTO prior FROM "SupplierQualificationAssignment"
    WHERE "organizationId"=NEW."organizationId" AND "supplierId"=NEW."supplierId" ORDER BY version DESC LIMIT 1;
  IF NEW.version<>COALESCE(prior.version,0)+1 OR prior."ownerUserId"=NEW."ownerUserId"
  THEN RAISE EXCEPTION 'Supplier assignment is stale or unchanged'; END IF;
  PERFORM 1 FROM "User" WHERE "organizationId"=NEW."organizationId" AND id=NEW."ownerUserId" AND status='ACTIVE' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Supplier assignment requires active tenant owner'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "SupplierQualificationAssignment_guard" BEFORE INSERT OR UPDATE OR DELETE ON "SupplierQualificationAssignment"
  FOR EACH ROW EXECUTE FUNCTION guard_supplier_qualification_assignment();
