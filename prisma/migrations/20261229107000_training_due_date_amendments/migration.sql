ALTER TABLE "TrainingAssignment" ADD COLUMN "dueDateVersion" integer NOT NULL DEFAULT 0 CHECK ("dueDateVersion">=0);
CREATE TABLE "TrainingAssignmentDueDateChange" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "organizationId" uuid NOT NULL,
 "assignmentId" uuid NOT NULL,
 "version" integer NOT NULL CHECK ("version">0),
 "previousDueAt" date,
 "nextDueAt" date,
 "actorUserId" uuid NOT NULL,
 "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 500),
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE ("organizationId","assignmentId","version"),
 FOREIGN KEY ("organizationId","assignmentId") REFERENCES "TrainingAssignment"("organizationId","id") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","actorUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT,
 CHECK ("previousDueAt" IS DISTINCT FROM "nextDueAt")
);
CREATE FUNCTION enforce_training_due_date_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior "TrainingAssignment"%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Training due date history is immutable'; END IF;
 SELECT * INTO prior FROM "TrainingAssignment" WHERE "organizationId"=NEW."organizationId" AND id=NEW."assignmentId" FOR UPDATE;
 IF NOT FOUND OR prior.status<>'ASSIGNED' OR NEW."version"<>prior."dueDateVersion"+1 OR NEW."previousDueAt" IS DISTINCT FROM prior."dueAt"
 OR (NEW."nextDueAt" IS NOT NULL AND NEW."nextDueAt"<prior."assignedAt")
 THEN RAISE EXCEPTION 'Training due date amendment requires current open assignment and valid deadline'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "TrainingDueDateChange_guard" BEFORE INSERT OR UPDATE OR DELETE ON "TrainingAssignmentDueDateChange"
 FOR EACH ROW EXECUTE FUNCTION enforce_training_due_date_change();
CREATE FUNCTION guard_training_due_date_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW."dueDateVersion"<>0 THEN RAISE EXCEPTION 'Initial training due date version must be zero'; END IF;
  RETURN NEW;
 END IF;
 IF NEW."dueAt" IS DISTINCT FROM OLD."dueAt" OR NEW."dueDateVersion" IS DISTINCT FROM OLD."dueDateVersion" THEN
  IF OLD.status<>'ASSIGNED' OR NEW.status<>OLD.status OR NEW."dueDateVersion"<>OLD."dueDateVersion"+1
  OR (to_jsonb(NEW)-'dueAt'-'dueDateVersion'-'updatedAt')<>(to_jsonb(OLD)-'dueAt'-'dueDateVersion'-'updatedAt')
  OR NOT EXISTS (
   SELECT 1 FROM "TrainingAssignmentDueDateChange" c WHERE c."organizationId"=OLD."organizationId" AND c."assignmentId"=OLD.id
    AND c."version"=NEW."dueDateVersion" AND c."previousDueAt" IS NOT DISTINCT FROM OLD."dueAt" AND c."nextDueAt" IS NOT DISTINCT FROM NEW."dueAt"
  ) THEN RAISE EXCEPTION 'Training due date changes require matching governed history'; END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "TrainingAssignment_due_date_guard" BEFORE INSERT OR UPDATE ON "TrainingAssignment"
 FOR EACH ROW EXECUTE FUNCTION guard_training_due_date_assignment();
CREATE FUNCTION apply_training_due_date_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE "TrainingAssignment" SET "dueAt"=NEW."nextDueAt","dueDateVersion"=NEW."version","updatedAt"=clock_timestamp()
 WHERE "organizationId"=NEW."organizationId" AND id=NEW."assignmentId";
 IF NOT FOUND THEN RAISE EXCEPTION 'Training assignment due date could not be amended'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "TrainingDueDateChange_apply" AFTER INSERT ON "TrainingAssignmentDueDateChange"
 FOR EACH ROW EXECUTE FUNCTION apply_training_due_date_change();
