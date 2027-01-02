ALTER TABLE "ManagementReviewAction" ADD COLUMN "assignmentVersion" integer NOT NULL DEFAULT 0 CHECK ("assignmentVersion">=0);
CREATE TABLE "ManagementReviewActionAssignmentChange" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "organizationId" uuid NOT NULL,
 "managementReviewId" uuid NOT NULL,
 "managementReviewActionId" uuid NOT NULL,
 "version" integer NOT NULL CHECK ("version">0),
 "previousOwnerUserId" uuid NOT NULL,
 "nextOwnerUserId" uuid NOT NULL,
 "previousDueAt" timestamptz(3),
 "nextDueAt" timestamptz(3),
 "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
 "actorUserId" uuid NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE ("organizationId","managementReviewActionId","version"),
 FOREIGN KEY ("organizationId","managementReviewId") REFERENCES "ManagementReview"("organizationId","id") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","managementReviewActionId") REFERENCES "ManagementReviewAction"("organizationId","id") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","previousOwnerUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","nextOwnerUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","actorUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT,
 CHECK ("previousOwnerUserId" <> "nextOwnerUserId" OR "previousDueAt" IS DISTINCT FROM "nextDueAt")
);
CREATE FUNCTION enforce_management_review_action_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE review_status "ManagementReviewStatus"; current_action "ManagementReviewAction"%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Review action assignment history is append-only'; END IF;
 SELECT status INTO review_status FROM "ManagementReview" WHERE "organizationId"=NEW."organizationId" AND id=NEW."managementReviewId" FOR UPDATE;
 IF review_status IS NULL OR review_status NOT IN ('IN_PROGRESS','COMPLETED') THEN RAISE EXCEPTION 'Review does not permit action reassignment'; END IF;
 SELECT * INTO current_action FROM "ManagementReviewAction" WHERE "organizationId"=NEW."organizationId" AND "managementReviewId"=NEW."managementReviewId" AND id=NEW."managementReviewActionId" FOR UPDATE;
 IF NOT FOUND OR current_action.status NOT IN ('OPEN','IN_PROGRESS') OR NEW."version"<>current_action."assignmentVersion"+1
  OR NEW."previousOwnerUserId"<>current_action."ownerUserId" OR NEW."previousDueAt" IS DISTINCT FROM current_action."dueAt" THEN
  RAISE EXCEPTION 'Review action assignment revision is stale or closed';
 END IF;
 PERFORM 1 FROM "User" WHERE "organizationId"=NEW."organizationId" AND id=NEW."nextOwnerUserId" AND status='ACTIVE' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Review action requires active tenant owner'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "ManagementReviewActionAssignmentChange_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ManagementReviewActionAssignmentChange"
 FOR EACH ROW EXECUTE FUNCTION enforce_management_review_action_assignment();

CREATE FUNCTION guard_management_review_current_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW."assignmentVersion"<>0 THEN RAISE EXCEPTION 'Initial assignment version must be zero'; END IF;
  RETURN NEW;
 END IF;
 IF NEW."ownerUserId" IS DISTINCT FROM OLD."ownerUserId" OR NEW."dueAt" IS DISTINCT FROM OLD."dueAt" OR NEW."assignmentVersion" IS DISTINCT FROM OLD."assignmentVersion" THEN
  IF OLD.status NOT IN ('OPEN','IN_PROGRESS') OR NEW.status<>OLD.status OR NEW."assignmentVersion"<>OLD."assignmentVersion"+1 OR NOT EXISTS(
   SELECT 1 FROM "ManagementReviewActionAssignmentChange" h WHERE h."organizationId"=OLD."organizationId" AND h."managementReviewId"=OLD."managementReviewId" AND h."managementReviewActionId"=OLD.id
   AND h."version"=NEW."assignmentVersion" AND h."previousOwnerUserId"=OLD."ownerUserId" AND h."previousDueAt" IS NOT DISTINCT FROM OLD."dueAt"
   AND h."nextOwnerUserId"=NEW."ownerUserId" AND h."nextDueAt" IS NOT DISTINCT FROM NEW."dueAt"
  ) THEN RAISE EXCEPTION 'Review action assignment changes require matching governed history'; END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "ManagementReviewAction_assignment_guard" BEFORE INSERT OR UPDATE ON "ManagementReviewAction"
 FOR EACH ROW EXECUTE FUNCTION guard_management_review_current_assignment();
CREATE FUNCTION apply_management_review_action_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE "ManagementReviewAction" SET "ownerUserId"=NEW."nextOwnerUserId","dueAt"=NEW."nextDueAt","assignmentVersion"=NEW."version"
 WHERE "organizationId"=NEW."organizationId" AND "managementReviewId"=NEW."managementReviewId" AND id=NEW."managementReviewActionId";
 IF NOT FOUND THEN RAISE EXCEPTION 'Review action assignment could not be updated'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "ManagementReviewActionAssignmentChange_apply" AFTER INSERT ON "ManagementReviewActionAssignmentChange"
 FOR EACH ROW EXECUTE FUNCTION apply_management_review_action_assignment();
