-- Supplier quality decisions are evidence, not changes to purchasing eligibility.
CREATE TABLE "SupplierQualification" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "supplierId" uuid NOT NULL,
  revision integer NOT NULL CHECK (revision>0),
  disposition text NOT NULL CHECK (disposition IN ('QUALIFIED','CONDITIONAL','NOT_QUALIFIED')),
  evidence text NOT NULL CHECK (length(btrim(evidence)) BETWEEN 1 AND 2000),
  "reviewDueOn" date NOT NULL,
  "recordedByUserId" uuid NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("organizationId","supplierId",revision),
  FOREIGN KEY ("organizationId","supplierId") REFERENCES "Supplier"("organizationId",id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId","recordedByUserId") REFERENCES "User"("organizationId",id) ON DELETE RESTRICT
);
CREATE FUNCTION reject_supplier_qualification_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'SupplierQualification is append-only'; END; $$;
CREATE TRIGGER "SupplierQualification_append_only" BEFORE UPDATE OR DELETE ON "SupplierQualification"
  FOR EACH ROW EXECUTE FUNCTION reject_supplier_qualification_mutation();

CREATE FUNCTION guard_supplier_qualification_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior_revision integer; supplier_status text;
BEGIN
  SELECT status::text INTO supplier_status FROM "Supplier"
  WHERE "organizationId"=NEW."organizationId" AND id=NEW."supplierId" FOR UPDATE;
  IF supplier_status IS DISTINCT FROM 'ACTIVE' THEN RAISE EXCEPTION 'Qualification requires an active supplier'; END IF;
  SELECT COALESCE(max(revision),0) INTO prior_revision FROM "SupplierQualification"
    WHERE "organizationId"=NEW."organizationId" AND "supplierId"=NEW."supplierId";
  IF NEW.revision<>prior_revision+1 THEN RAISE EXCEPTION 'Supplier qualification revision is stale'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "SupplierQualification_ordered_revision" BEFORE INSERT ON "SupplierQualification"
  FOR EACH ROW EXECUTE FUNCTION guard_supplier_qualification_insert();
