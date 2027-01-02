-- Risk identity and assessments are append-only. A reassessment creates a new
-- revision, never edits prior controls, score, ownership or disposition.
CREATE TYPE "RiskDisposition" AS ENUM ('OPEN','MITIGATING','MONITORING','ACCEPTED','RETIRED');

CREATE TABLE "RiskRecord" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL REFERENCES "Organization"("id") ON DELETE RESTRICT,
  "riskNumber" text NOT NULL CHECK (length(btrim("riskNumber")) BETWEEN 1 AND 120),
  "title" text NOT NULL CHECK (length(btrim("title")) BETWEEN 1 AND 240),
  "process" text NOT NULL CHECK (length(btrim("process")) BETWEEN 1 AND 240),
  "description" text NOT NULL CHECK (length(btrim("description")) BETWEEN 1 AND 5000),
  "createdByUserId" uuid NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("organizationId","id"),
  UNIQUE ("organizationId","riskNumber"),
  FOREIGN KEY ("organizationId","createdByUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT
);

CREATE TABLE "RiskAssessment" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "riskId" uuid NOT NULL,
  "revision" integer NOT NULL CHECK ("revision" >= 1),
  "disposition" "RiskDisposition" NOT NULL,
  "likelihood" integer NOT NULL CHECK ("likelihood" BETWEEN 1 AND 5),
  "impact" integer NOT NULL CHECK ("impact" BETWEEN 1 AND 5),
  "score" integer GENERATED ALWAYS AS ("likelihood" * "impact") STORED,
  "controls" text NOT NULL CHECK (length(btrim("controls")) BETWEEN 1 AND 5000),
  "rationale" text NOT NULL CHECK (length(btrim("rationale")) BETWEEN 1 AND 2000),
  "ownerUserId" uuid NOT NULL,
  "reviewDueAt" date NOT NULL,
  "recordedByUserId" uuid NOT NULL,
  "recordedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("organizationId","riskId","revision"),
  FOREIGN KEY ("organizationId","riskId") REFERENCES "RiskRecord"("organizationId","id") ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId","ownerUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId","recordedByUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT
);

CREATE INDEX "RiskAssessment_org_risk_revision_idx" ON "RiskAssessment"("organizationId","riskId","revision" DESC);
CREATE FUNCTION reject_risk_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Risk register identity and assessment history are append-only';
END;
$$;
CREATE TRIGGER "RiskRecord_append_only" BEFORE UPDATE OR DELETE ON "RiskRecord"
FOR EACH ROW EXECUTE FUNCTION reject_risk_history_mutation();
CREATE TRIGGER "RiskAssessment_append_only" BEFORE UPDATE OR DELETE ON "RiskAssessment"
FOR EACH ROW EXECUTE FUNCTION reject_risk_history_mutation();

CREATE FUNCTION guard_risk_assessment_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  previous_revision integer;
  previous_disposition "RiskDisposition";
BEGIN
  PERFORM id FROM "RiskRecord" WHERE "organizationId"=NEW."organizationId" AND id=NEW."riskId" FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Risk record unavailable'; END IF;
  SELECT revision,disposition INTO previous_revision,previous_disposition FROM "RiskAssessment"
    WHERE "organizationId"=NEW."organizationId" AND "riskId"=NEW."riskId"
    ORDER BY revision DESC LIMIT 1;
  IF previous_revision IS NULL THEN
    IF NEW.revision<>1 OR NEW.disposition<>'OPEN' THEN RAISE EXCEPTION 'Initial assessment must be open revision one'; END IF;
  ELSIF previous_disposition='RETIRED' OR NEW.revision<>previous_revision+1 THEN
    RAISE EXCEPTION 'Risk assessment revision is stale or retired';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "RiskAssessment_revision_guard" BEFORE INSERT ON "RiskAssessment"
FOR EACH ROW EXECUTE FUNCTION guard_risk_assessment_revision();
