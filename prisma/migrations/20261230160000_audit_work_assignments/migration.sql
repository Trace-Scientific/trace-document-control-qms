-- One append-only assignment stream per audit or exact finding.
-- Existing records remain explicitly unassigned; authorship is not ownership.
ALTER TABLE "AuditFinding" ADD CONSTRAINT "AuditFinding_org_audit_id_key" UNIQUE ("organizationId","auditId",id);
CREATE TABLE "AuditWorkAssignment" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "auditId" uuid NOT NULL,
  "findingId" uuid,
  version integer NOT NULL CHECK (version > 0),
  "ownerUserId" uuid NOT NULL,
  "dueOn" date NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  "actorUserId" uuid NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "AuditWorkAssignment_revision_key" UNIQUE NULLS NOT DISTINCT ("organizationId","auditId","findingId",version),
  FOREIGN KEY ("organizationId","auditId") REFERENCES "Audit"("organizationId",id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId","auditId","findingId") REFERENCES "AuditFinding"("organizationId","auditId",id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId","ownerUserId") REFERENCES "User"("organizationId",id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId","actorUserId") REFERENCES "User"("organizationId",id) ON DELETE RESTRICT
);
CREATE FUNCTION guard_audit_work_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE audit_status "AuditStatus"; finding_status "AuditFindingStatus"; previous "AuditWorkAssignment"%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Audit assignment history is append-only'; END IF;
  -- Parent first, then finding: matches the application lock order and
  -- serializes revisions with audit/finding status changes.
  SELECT status INTO audit_status FROM "Audit"
    WHERE "organizationId"=NEW."organizationId" AND id=NEW."auditId" FOR UPDATE;
  IF NOT FOUND OR audit_status NOT IN ('PLANNED','IN_PROGRESS') THEN
    RAISE EXCEPTION 'Audit assignment requires an active audit';
  END IF;
  IF NEW."findingId" IS NOT NULL THEN
    SELECT status INTO finding_status FROM "AuditFinding"
      WHERE "organizationId"=NEW."organizationId" AND "auditId"=NEW."auditId" AND id=NEW."findingId" FOR UPDATE;
    IF NOT FOUND OR audit_status <> 'IN_PROGRESS' OR finding_status='CLOSED' THEN
      RAISE EXCEPTION 'Finding assignment requires an open finding on an in-progress audit';
    END IF;
  END IF;
  SELECT * INTO previous FROM "AuditWorkAssignment"
    WHERE "organizationId"=NEW."organizationId" AND "auditId"=NEW."auditId"
      AND "findingId" IS NOT DISTINCT FROM NEW."findingId" ORDER BY version DESC LIMIT 1;
  IF NEW.version <> COALESCE(previous.version,0)+1
    OR (previous.version IS NOT NULL AND previous."ownerUserId"=NEW."ownerUserId" AND previous."dueOn"=NEW."dueOn") THEN
    RAISE EXCEPTION 'Audit assignment revision is stale or unchanged';
  END IF;
  PERFORM 1 FROM "User" WHERE "organizationId"=NEW."organizationId" AND id=NEW."ownerUserId" AND status='ACTIVE' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Audit assignment requires active tenant owner'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "AuditWorkAssignment_guard" BEFORE INSERT OR UPDATE OR DELETE ON "AuditWorkAssignment"
  FOR EACH ROW EXECUTE FUNCTION guard_audit_work_assignment();
