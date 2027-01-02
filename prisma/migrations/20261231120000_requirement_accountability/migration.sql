-- Assignment is independent of immutable requirement text, evidence mapping,
-- assessment outcomes, audit finding closeout, and accreditation status.
CREATE TABLE "AccreditationRequirementAssignment" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "accreditationRequirementId" uuid NOT NULL,
  version integer NOT NULL CHECK(version>0),
  "ownerUserId" uuid NOT NULL,
  "actorUserId" uuid NOT NULL,
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE ("organizationId","accreditationRequirementId",version),
  FOREIGN KEY ("organizationId","accreditationRequirementId") REFERENCES "AccreditationRequirement"("organizationId",id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId","ownerUserId") REFERENCES "User"("organizationId",id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId","actorUserId") REFERENCES "User"("organizationId",id) ON DELETE RESTRICT
);
CREATE FUNCTION guard_requirement_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE program_status "AccreditationProgramStatus"; prior "AccreditationRequirementAssignment"%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Requirement assignment history is append-only'; END IF;
  SELECT p.status INTO program_status FROM "AccreditationRequirement" r JOIN "AccreditationProgram" p
    ON p."organizationId"=r."organizationId" AND p.id=r."accreditationProgramId"
    WHERE r."organizationId"=NEW."organizationId" AND r.id=NEW."accreditationRequirementId"
    FOR UPDATE OF r FOR SHARE OF p;
  IF NOT FOUND OR program_status<>'ACTIVE' THEN RAISE EXCEPTION 'Requirement is not in an active program'; END IF;
  SELECT * INTO prior FROM "AccreditationRequirementAssignment" WHERE "organizationId"=NEW."organizationId"
    AND "accreditationRequirementId"=NEW."accreditationRequirementId" ORDER BY version DESC LIMIT 1;
  IF NEW.version<>COALESCE(prior.version,0)+1 OR prior."ownerUserId"=NEW."ownerUserId"
    THEN RAISE EXCEPTION 'Requirement assignment is stale or unchanged'; END IF;
  PERFORM 1 FROM "User" WHERE "organizationId"=NEW."organizationId" AND id=NEW."ownerUserId" AND status='ACTIVE' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Requirement assignment requires active tenant owner'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "AccreditationRequirementAssignment_guard" BEFORE INSERT OR UPDATE OR DELETE ON "AccreditationRequirementAssignment"
  FOR EACH ROW EXECUTE FUNCTION guard_requirement_assignment();
