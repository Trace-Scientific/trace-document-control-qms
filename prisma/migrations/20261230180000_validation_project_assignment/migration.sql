-- Project-level accountability is distinct from validation criterion results.
-- Existing projects remain unassigned; validation outcomes and lifecycle are unchanged.
CREATE TABLE "ValidationProjectAssignment" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  "ownerUserId" uuid NOT NULL,
  "dueOn" date NOT NULL CHECK ("dueOn" >= DATE '0001-01-01' AND "dueOn" <= DATE '9999-12-31'),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  "actorUserId" uuid NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE ("organizationId","projectId",version),
  FOREIGN KEY ("organizationId","projectId") REFERENCES "ValidationProject"("organizationId",id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId","ownerUserId") REFERENCES "User"("organizationId",id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId","actorUserId") REFERENCES "User"("organizationId",id) ON DELETE RESTRICT
);
CREATE FUNCTION guard_validation_project_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE project_status "ValidationProjectStatus"; previous "ValidationProjectAssignment"%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Validation assignment history is append-only'; END IF;
  SELECT status INTO project_status FROM "ValidationProject"
    WHERE "organizationId"=NEW."organizationId" AND id=NEW."projectId" FOR UPDATE;
  IF NOT FOUND OR project_status NOT IN ('DRAFT','IN_PROGRESS') THEN
    RAISE EXCEPTION 'Validation assignment requires an active project';
  END IF;
  SELECT * INTO previous FROM "ValidationProjectAssignment"
    WHERE "organizationId"=NEW."organizationId" AND "projectId"=NEW."projectId" ORDER BY version DESC LIMIT 1;
  IF NEW.version <> COALESCE(previous.version,0)+1
    OR (previous.version IS NOT NULL AND previous."ownerUserId"=NEW."ownerUserId" AND previous."dueOn"=NEW."dueOn") THEN
    RAISE EXCEPTION 'Validation assignment revision is stale or unchanged';
  END IF;
  PERFORM 1 FROM "User" WHERE "organizationId"=NEW."organizationId" AND id=NEW."ownerUserId" AND status='ACTIVE' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Validation assignment requires active tenant owner'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "ValidationProjectAssignment_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ValidationProjectAssignment"
  FOR EACH ROW EXECUTE FUNCTION guard_validation_project_assignment();
