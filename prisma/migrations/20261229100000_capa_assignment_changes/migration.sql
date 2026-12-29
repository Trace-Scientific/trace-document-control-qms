-- Capture governed changes to the current assignment, without rewriting the earlier assignment evidence.
ALTER TABLE "QualityCapaAction" ADD COLUMN "assignmentVersion" integer NOT NULL DEFAULT 0 CHECK ("assignmentVersion" >= 0);

CREATE TABLE "QualityCapaAssignmentChange" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "eventId" uuid NOT NULL,
  "capaActionId" uuid NOT NULL,
  "version" integer NOT NULL CHECK ("version" > 0),
  "previousOwnerUserId" uuid NOT NULL,
  "nextOwnerUserId" uuid NOT NULL,
  "previousDueAt" date NOT NULL,
  "nextDueAt" date NOT NULL,
  "actorUserId" uuid NOT NULL,
  "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
  "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("organizationId", "capaActionId", "version"),
  FOREIGN KEY ("organizationId", "eventId") REFERENCES "QualityEvent"("organizationId","id") ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId", "capaActionId") REFERENCES "QualityCapaAction"("organizationId","id") ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId", "previousOwnerUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId", "nextOwnerUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId", "actorUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT,
  CHECK ("previousOwnerUserId" <> "nextOwnerUserId" OR "previousDueAt" <> "nextDueAt")
);

CREATE FUNCTION enforce_capa_assignment_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event_status text;
  current_action "QualityCapaAction"%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'CAPA assignment history is append-only'; END IF;
  SELECT "status"::text INTO event_status FROM "QualityEvent"
    WHERE "organizationId"=NEW."organizationId" AND "id"=NEW."eventId" FOR UPDATE;
  IF event_status IS NULL OR event_status='CLOSED' THEN RAISE EXCEPTION 'CAPA assignment requires an open event'; END IF;
  SELECT * INTO current_action FROM "QualityCapaAction"
    WHERE "organizationId"=NEW."organizationId" AND "eventId"=NEW."eventId" AND "id"=NEW."capaActionId" FOR UPDATE;
  IF NOT FOUND OR current_action."status"<>'OPEN' OR NEW."version"<>current_action."assignmentVersion"+1
    OR NEW."previousOwnerUserId"<>current_action."ownerUserId" OR NEW."previousDueAt"<>current_action."dueAt" THEN
    RAISE EXCEPTION 'CAPA assignment revision does not match the open action';
  END IF;
  PERFORM 1 FROM "User" WHERE "organizationId"=NEW."organizationId" AND "id"=NEW."nextOwnerUserId" AND "status"='ACTIVE' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CAPA assignment requires an active tenant owner'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "QualityCapaAssignmentChange_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "QualityCapaAssignmentChange" FOR EACH ROW EXECUTE FUNCTION enforce_capa_assignment_change();

CREATE FUNCTION guard_capa_current_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."assignmentVersion"<>0 THEN RAISE EXCEPTION 'Initial CAPA assignment version must be zero'; END IF;
    RETURN NEW;
  END IF;
  IF NEW."ownerUserId" IS DISTINCT FROM OLD."ownerUserId" OR NEW."dueAt" IS DISTINCT FROM OLD."dueAt"
    OR NEW."assignmentVersion" IS DISTINCT FROM OLD."assignmentVersion" THEN
    IF OLD."status"<>'OPEN' OR NEW."status"<>'OPEN' OR NEW."assignmentVersion"<>OLD."assignmentVersion"+1 OR NOT EXISTS (
      SELECT 1 FROM "QualityCapaAssignmentChange" h WHERE h."organizationId"=OLD."organizationId"
        AND h."eventId"=OLD."eventId" AND h."capaActionId"=OLD."id" AND h."version"=NEW."assignmentVersion"
        AND h."previousOwnerUserId"=OLD."ownerUserId" AND h."previousDueAt"=OLD."dueAt"
        AND h."nextOwnerUserId"=NEW."ownerUserId" AND h."nextDueAt"=NEW."dueAt"
    ) THEN RAISE EXCEPTION 'CAPA assignment changes require matching governed history'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "QualityCapaAction_assignment_guard" BEFORE INSERT OR UPDATE ON "QualityCapaAction"
FOR EACH ROW EXECUTE FUNCTION guard_capa_current_assignment();

CREATE FUNCTION apply_capa_assignment_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "QualityCapaAction" SET "ownerUserId"=NEW."nextOwnerUserId", "dueAt"=NEW."nextDueAt", "assignmentVersion"=NEW."version"
  WHERE "organizationId"=NEW."organizationId" AND "eventId"=NEW."eventId" AND "id"=NEW."capaActionId";
  IF NOT FOUND THEN RAISE EXCEPTION 'CAPA current assignment could not be updated'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "QualityCapaAssignmentChange_apply" AFTER INSERT ON "QualityCapaAssignmentChange"
FOR EACH ROW EXECUTE FUNCTION apply_capa_assignment_change();
