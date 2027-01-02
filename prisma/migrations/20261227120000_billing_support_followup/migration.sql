-- Internal billing support follow-up only. Does not change invoice/ledger state.
ALTER TABLE "HelpSupportRequest"
  ADD COLUMN "assignmentRevision" integer NOT NULL DEFAULT 0 CHECK ("assignmentRevision" >= 0);

CREATE FUNCTION track_help_support_assignment_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."assignmentRevision" IS DISTINCT FROM OLD."assignmentRevision" THEN
    RAISE EXCEPTION 'Assignment revision is database managed';
  END IF;
  IF ROW(NEW."assignedToIdentityId", NEW."assignedAt", NEW."responseDueAt", NEW."closureDueAt")
      IS DISTINCT FROM ROW(OLD."assignedToIdentityId", OLD."assignedAt", OLD."responseDueAt", OLD."closureDueAt") THEN
    NEW."assignmentRevision" := OLD."assignmentRevision" + 1;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "HelpSupportRequest_assignment_revision" BEFORE UPDATE ON "HelpSupportRequest"
  FOR EACH ROW EXECUTE FUNCTION track_help_support_assignment_revision();

CREATE TABLE "BillingSupportFollowUp" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "requestId" uuid NOT NULL REFERENCES "HelpSupportRequest"("id") ON DELETE RESTRICT,
  "assignmentRevision" integer NOT NULL CHECK ("assignmentRevision" >= 0),
  "sequence" integer NOT NULL CHECK ("sequence" > 0),
  "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
  "actorMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
  "submissionKey" uuid NOT NULL UNIQUE,
  "outcome" text NOT NULL CHECK ("outcome" IN ('WAITING_CUSTOMER','WAITING_INTERNAL','READY_TO_RESOLVE')),
  "nextFollowUpAt" timestamptz NOT NULL,
  "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
  "recordedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("requestId","assignmentRevision","sequence"),
  CHECK ("nextFollowUpAt">"recordedAt")
);
CREATE FUNCTION enforce_billing_support_followup() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h "HelpSupportRequest"%ROWTYPE; prior_seq integer;
BEGIN
  SELECT * INTO h FROM "HelpSupportRequest" WHERE "id"=NEW."requestId" FOR UPDATE;
  IF NOT FOUND OR h."category"<>'BILLING' OR h."status"='CLOSED'
    OR h."assignedToIdentityId" IS DISTINCT FROM NEW."actorIdentityId"
    OR h."assignmentRevision"<>NEW."assignmentRevision" THEN
    RAISE EXCEPTION 'Current active assigned billing request required';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "PlatformIdentity" pi
    JOIN "PlatformMembership" pm ON pm."identityId"=pi."id"
    WHERE pi."id"=NEW."actorIdentityId" AND pm."id"=NEW."actorMembershipId"
      AND pi."status"='ACTIVE' AND pm."status"='ACTIVE'
      AND 2=(SELECT count(DISTINCT pp."key") FROM "PlatformMembershipRole" pmr
        JOIN "PlatformRolePermission" prp ON prp."roleId"=pmr."roleId"
        JOIN "PlatformPermission" pp ON pp."id"=prp."permissionId"
        WHERE pmr."membershipId"=pm."id" AND pp."key" IN ('platform.support.request','platform.subscription.read'))
  ) THEN RAISE EXCEPTION 'Active billing support assignee grants required'; END IF;
  SELECT COALESCE(max("sequence"),0) INTO prior_seq FROM "BillingSupportFollowUp"
    WHERE "requestId"=NEW."requestId" AND "assignmentRevision"=NEW."assignmentRevision";
  IF NEW."sequence"<>prior_seq+1 OR NEW."nextFollowUpAt"<=CURRENT_TIMESTAMP
  THEN RAISE EXCEPTION 'Current follow-up sequence and future due time required'; END IF;
  NEW."recordedAt" := CURRENT_TIMESTAMP;
  RETURN NEW;
END $$;
CREATE TRIGGER "BillingSupportFollowUp_guard" BEFORE INSERT ON "BillingSupportFollowUp"
  FOR EACH ROW EXECUTE FUNCTION enforce_billing_support_followup();
CREATE FUNCTION reject_billing_support_followup_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Billing support follow-up history is append-only'; END $$;
CREATE TRIGGER "BillingSupportFollowUp_immutable" BEFORE UPDATE OR DELETE ON "BillingSupportFollowUp"
  FOR EACH ROW EXECUTE FUNCTION reject_billing_support_followup_mutation();
CREATE INDEX "HelpSupportRequest_billing_queue_idx" ON "HelpSupportRequest"("status","priority","submittedAt","id")
  WHERE "category"='BILLING';
