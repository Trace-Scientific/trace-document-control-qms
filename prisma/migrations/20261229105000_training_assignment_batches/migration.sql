-- A receipt binds an employee selection and its exact result to an authenticated
-- actor. Replaying an acknowledged submission cannot create another assignment.
CREATE TABLE "TrainingAssignmentBatch" (
 "organizationId" uuid NOT NULL,
 "id" uuid NOT NULL,
 "courseId" uuid NOT NULL,
 "actorUserId" uuid NOT NULL,
 "requestDigest" text NOT NULL CHECK ("requestDigest" ~ '^[0-9a-f]{64}$'),
 "result" jsonb NOT NULL CHECK (jsonb_typeof("result")='object'),
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY ("organizationId","id"),
 FOREIGN KEY ("organizationId","courseId") REFERENCES "TrainingCourse"("organizationId","id") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","actorUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT
);
CREATE FUNCTION guard_training_assignment_batch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Training assignment batch receipts are immutable';
END;
$$;
CREATE TRIGGER "TrainingAssignmentBatch_guard" BEFORE UPDATE OR DELETE ON "TrainingAssignmentBatch"
 FOR EACH ROW EXECUTE FUNCTION guard_training_assignment_batch();
