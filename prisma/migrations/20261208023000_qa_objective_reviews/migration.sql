ALTER TABLE "QaObjective"
  ADD CONSTRAINT "QaObjective_org_id_key" UNIQUE ("organizationId", id);

CREATE TABLE "QaObjectiveReview" (
  "organizationId" uuid NOT NULL,
  "objectiveId" uuid NOT NULL,
  "reviewedByUserId" uuid NOT NULL,
  "reviewedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "notes" text NOT NULL CHECK (length(btrim("notes")) BETWEEN 1 AND 4000),
  PRIMARY KEY ("organizationId", "objectiveId"),
  FOREIGN KEY ("organizationId", "objectiveId") REFERENCES "QaObjective" ("organizationId", id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId", "reviewedByUserId") REFERENCES "User" ("organizationId", id) ON DELETE RESTRICT
);

CREATE FUNCTION reject_qa_objective_review_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'QA objective reviews are append-only';
END;
$$;

CREATE TRIGGER "QaObjectiveReview_append_only"
BEFORE UPDATE OR DELETE ON "QaObjectiveReview"
FOR EACH ROW EXECUTE FUNCTION reject_qa_objective_review_mutation();

CREATE FUNCTION guard_qa_objective_review_plan() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  plan_status text;
BEGIN
  SELECT p.status INTO plan_status
  FROM "QaObjective" o
  JOIN "QaPlan" p ON p."organizationId" = o."organizationId" AND p.id = o."planId"
  WHERE o."organizationId" = NEW."organizationId" AND o.id = NEW."objectiveId"
  FOR UPDATE OF p;
  IF plan_status IS DISTINCT FROM 'APPROVED' THEN
    RAISE EXCEPTION 'QA objective review requires an approved plan';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "QaObjectiveReview_plan_status_guard"
BEFORE INSERT ON "QaObjectiveReview"
FOR EACH ROW EXECUTE FUNCTION guard_qa_objective_review_plan();
