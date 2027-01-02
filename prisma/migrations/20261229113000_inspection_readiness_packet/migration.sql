-- A dated internal inspection-readiness snapshot, not an approval or signature.
-- Source permissions are reapplied by the service whenever a packet is accessed.
CREATE TABLE "InspectionReadinessPacket" (
  id uuid NOT NULL,
  "organizationId" uuid NOT NULL REFERENCES "Organization"(id) ON DELETE RESTRICT,
  "createdByUserId" uuid NOT NULL,
  "capturedAt" timestamptz(3) NOT NULL,
  "sourceKeys" text[] NOT NULL,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
  "payloadSha256" text NOT NULL CHECK ("payloadSha256" ~ '^[a-f0-9]{64}$'),
  PRIMARY KEY ("organizationId",id),
  CONSTRAINT "InspectionReadinessPacket_actor_fkey" FOREIGN KEY ("organizationId","createdByUserId") REFERENCES "User"("organizationId",id) ON DELETE RESTRICT,
  CHECK (cardinality("sourceKeys") BETWEEN 1 AND 14),
  CHECK ("sourceKeys" <@ ARRAY['DOCUMENTS','TRAINING','COMPETENCY','QUALITY_CAPA','RISK','QA','MANAGEMENT_REVIEW','AUDITS','ACCREDITATION','PT','VALIDATION','EQUIPMENT','INVENTORY_QUALITY','SUPPLIERS']::text[])
);
CREATE INDEX "InspectionReadinessPacket_org_recent_idx" ON "InspectionReadinessPacket"("organizationId","capturedAt" DESC,id DESC);

CREATE FUNCTION reject_inspection_readiness_packet_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'InspectionReadinessPacket is append-only'; END; $$;
CREATE TRIGGER "InspectionReadinessPacket_append_only" BEFORE UPDATE OR DELETE ON "InspectionReadinessPacket"
  FOR EACH ROW EXECUTE FUNCTION reject_inspection_readiness_packet_mutation();
