-- One append-only owner assignment stream per exact PT event. Existing events
-- are unassigned; the submission deadline and existing lifecycle are unchanged.
CREATE TABLE "PtEventAssignment" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "eventId" uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  "ownerUserId" uuid NOT NULL,
  "dueAt" timestamptz(3),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  "actorUserId" uuid NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE ("organizationId","eventId",version),
  FOREIGN KEY ("organizationId","eventId") REFERENCES "ProficiencyTestingEvent"("organizationId",id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId","ownerUserId") REFERENCES "User"("organizationId",id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId","actorUserId") REFERENCES "User"("organizationId",id) ON DELETE RESTRICT
);
CREATE FUNCTION guard_pt_event_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event_status "ProficiencyTestingEventStatus"; original_due timestamptz; previous "PtEventAssignment"%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'PT assignment history is append-only'; END IF;
  SELECT status,"dueAt" INTO event_status,original_due FROM "ProficiencyTestingEvent"
    WHERE "organizationId"=NEW."organizationId" AND id=NEW."eventId" FOR UPDATE;
  IF NOT FOUND OR event_status IN ('CLOSED','CANCELLED') THEN
    RAISE EXCEPTION 'PT assignment requires an active event';
  END IF;
  SELECT * INTO previous FROM "PtEventAssignment"
    WHERE "organizationId"=NEW."organizationId" AND "eventId"=NEW."eventId" ORDER BY version DESC LIMIT 1;
  IF NEW.version <> COALESCE(previous.version,0)+1
    OR (previous.version IS NOT NULL AND previous."ownerUserId"=NEW."ownerUserId" AND previous."dueAt" IS NOT DISTINCT FROM NEW."dueAt") THEN
    RAISE EXCEPTION 'PT assignment revision is stale or unchanged';
  END IF;
  -- Do not erase a recorded submission deadline or rewrite it after submission.
  IF (COALESCE(previous."dueAt",original_due) IS NOT NULL AND NEW."dueAt" IS NULL)
    OR (event_status NOT IN ('SCHEDULED','OPEN') AND NEW."dueAt" IS DISTINCT FROM COALESCE(previous."dueAt",original_due)) THEN
    RAISE EXCEPTION 'PT submission deadline is retained and locked after submission';
  END IF;
  PERFORM 1 FROM "User" WHERE "organizationId"=NEW."organizationId" AND id=NEW."ownerUserId" AND status='ACTIVE' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PT assignment requires an active tenant owner'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "PtEventAssignment_guard" BEFORE INSERT OR UPDATE OR DELETE ON "PtEventAssignment"
  FOR EACH ROW EXECUTE FUNCTION guard_pt_event_assignment();


-- The original scheduled deadline remains evidence; corrections use revisions.
CREATE FUNCTION guard_pt_original_due_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."dueAt" IS DISTINCT FROM OLD."dueAt" THEN
    RAISE EXCEPTION 'Revise PT assignment to change the submission deadline';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "PTEvent_original_due_at_guard" BEFORE UPDATE OF "dueAt" ON "ProficiencyTestingEvent"
  FOR EACH ROW EXECUTE FUNCTION guard_pt_original_due_at();
