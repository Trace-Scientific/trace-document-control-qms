-- Preserve accountability separately from qualification, calibration, maintenance,
-- recall and clearance records. No existing owners are inferred.
CREATE TABLE "EquipmentAssignment" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "equipmentId" uuid NOT NULL,
  version integer NOT NULL CHECK(version > 0),
  "ownerUserId" uuid NOT NULL,
  "actorUserId" uuid NOT NULL,
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE ("organizationId","equipmentId",version),
  FOREIGN KEY ("organizationId","equipmentId") REFERENCES "Equipment"("organizationId",id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId","ownerUserId") REFERENCES "User"("organizationId",id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId","actorUserId") REFERENCES "User"("organizationId",id) ON DELETE RESTRICT
);
CREATE FUNCTION guard_equipment_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE equipment_status "EquipmentStatus"; previous "EquipmentAssignment"%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Equipment assignment history is append-only'; END IF;
  SELECT status INTO equipment_status FROM "Equipment"
    WHERE "organizationId"=NEW."organizationId" AND id=NEW."equipmentId" FOR UPDATE;
  IF NOT FOUND OR (equipment_status='RETIRED'
    AND NOT EXISTS(SELECT 1 FROM "EquipmentComplianceHold" WHERE "organizationId"=NEW."organizationId" AND "equipmentId"=NEW."equipmentId" AND "clearedAt" IS NULL)
    AND NOT EXISTS(SELECT 1 FROM "EquipmentRecall" WHERE "organizationId"=NEW."organizationId" AND "equipmentId"=NEW."equipmentId" AND status='OPEN'))
  THEN RAISE EXCEPTION 'Equipment has no remaining assignable work'; END IF;
  SELECT * INTO previous FROM "EquipmentAssignment"
    WHERE "organizationId"=NEW."organizationId" AND "equipmentId"=NEW."equipmentId" ORDER BY version DESC LIMIT 1;
  IF NEW.version <> COALESCE(previous.version,0)+1 OR previous."ownerUserId"=NEW."ownerUserId" THEN
    RAISE EXCEPTION 'Equipment assignment is stale or unchanged';
  END IF;
  PERFORM 1 FROM "User" WHERE "organizationId"=NEW."organizationId" AND id=NEW."ownerUserId" AND status='ACTIVE' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Equipment assignment requires active tenant owner'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "EquipmentAssignment_guard" BEFORE INSERT OR UPDATE OR DELETE ON "EquipmentAssignment"
  FOR EACH ROW EXECUTE FUNCTION guard_equipment_assignment();
