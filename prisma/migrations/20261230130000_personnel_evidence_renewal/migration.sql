-- Explicit, append-only renewals. Historical entries are never inferred,
-- rewritten, or silently superseded by similar free-text credentials.

ALTER TABLE "EmployeeCredential"
  ADD COLUMN "renewsId" uuid,
  ADD CONSTRAINT "EmployeeCredential_renewal_fkey" FOREIGN KEY ("organizationId","renewsId")
    REFERENCES "EmployeeCredential" ("organizationId",id) ON DELETE RESTRICT,
  ADD CONSTRAINT "EmployeeCredential_renewal_single_successor" UNIQUE ("organizationId","renewsId"),
  ADD CONSTRAINT "EmployeeCredential_renewal_not_self" CHECK ("renewsId" IS DISTINCT FROM id);

CREATE FUNCTION validate_employeecredential_renewal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior "EmployeeCredential"%ROWTYPE;
BEGIN
  IF NEW."renewsId" IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO prior FROM "EmployeeCredential"
    WHERE "organizationId"=NEW."organizationId" AND "employeeId"=NEW."employeeId" AND id=NEW."renewsId";
  IF NOT FOUND OR NEW."credentialType" IS DISTINCT FROM prior."credentialType"
    OR NEW."issuingAuthority" IS DISTINCT FROM prior."issuingAuthority"
    OR prior."expiresAt" IS NULL OR NEW."expiresAt" IS NULL OR NEW."expiresAt"<=prior."expiresAt"
    OR NEW."issuedAt" IS NULL OR NEW."issuedAt">(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date
    OR (prior."issuedAt" IS NOT NULL AND NEW."issuedAt"<=prior."issuedAt") THEN
    RAISE EXCEPTION 'Renewal must identify same employee and evidence scope with a later effective date and extended expiration';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "EmployeeCredential_validate_renewal" BEFORE INSERT ON "EmployeeCredential"
  FOR EACH ROW EXECUTE FUNCTION validate_employeecredential_renewal();

ALTER TABLE "EmployeeQualification"
  ADD COLUMN "renewsId" uuid,
  ADD CONSTRAINT "EmployeeQualification_renewal_fkey" FOREIGN KEY ("organizationId","renewsId")
    REFERENCES "EmployeeQualification" ("organizationId",id) ON DELETE RESTRICT,
  ADD CONSTRAINT "EmployeeQualification_renewal_single_successor" UNIQUE ("organizationId","renewsId"),
  ADD CONSTRAINT "EmployeeQualification_renewal_not_self" CHECK ("renewsId" IS DISTINCT FROM id);

CREATE FUNCTION validate_employeequalification_renewal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior "EmployeeQualification"%ROWTYPE;
BEGIN
  IF NEW."renewsId" IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO prior FROM "EmployeeQualification"
    WHERE "organizationId"=NEW."organizationId" AND "employeeId"=NEW."employeeId" AND id=NEW."renewsId";
  IF NOT FOUND OR NEW."qualificationType" IS DISTINCT FROM prior."qualificationType"
    OR NEW."qualificationScope" IS DISTINCT FROM prior."qualificationScope"
    OR prior."expiresAt" IS NULL OR NEW."expiresAt" IS NULL OR NEW."expiresAt"<=prior."expiresAt"
    OR NEW."qualifiedAt" IS NULL OR NEW."qualifiedAt">(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date
    OR (prior."qualifiedAt" IS NOT NULL AND NEW."qualifiedAt"<=prior."qualifiedAt") THEN
    RAISE EXCEPTION 'Renewal must identify same employee and evidence scope with a later effective date and extended expiration';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "EmployeeQualification_validate_renewal" BEFORE INSERT ON "EmployeeQualification"
  FOR EACH ROW EXECUTE FUNCTION validate_employeequalification_renewal();

CREATE FUNCTION reject_personnel_evidence_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Personnel evidence is append-only'; END; $$;
CREATE TRIGGER "EmployeeCredential_append_only" BEFORE UPDATE OR DELETE ON "EmployeeCredential"
  FOR EACH ROW EXECUTE FUNCTION reject_personnel_evidence_mutation();
CREATE TRIGGER "EmployeeQualification_append_only" BEFORE UPDATE OR DELETE ON "EmployeeQualification"
  FOR EACH ROW EXECUTE FUNCTION reject_personnel_evidence_mutation();

-- Extend only the packet selection constraints; no historical packet changes.
ALTER TABLE "InspectionReadinessPacket"
  DROP CONSTRAINT "InspectionReadinessPacket_sourceKeys_check",
  DROP CONSTRAINT "InspectionReadinessPacket_sourceKeys_check1",
  ADD CONSTRAINT "InspectionReadinessPacket_source_count_check" CHECK (cardinality("sourceKeys") BETWEEN 1 AND 15),
  ADD CONSTRAINT "InspectionReadinessPacket_source_keys_check" CHECK ("sourceKeys" <@ ARRAY['DOCUMENTS','TRAINING','COMPETENCY','QUALITY_CAPA','RISK','QA','MANAGEMENT_REVIEW','AUDITS','ACCREDITATION','PT','VALIDATION','EQUIPMENT','INVENTORY_QUALITY','SUPPLIERS','PERSONNEL']::text[]);
