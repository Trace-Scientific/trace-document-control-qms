-- A release from quarantine cannot bypass a linked unsigned quality event.
-- Check all prior linked adverse dispositions conservatively; never block
-- quarantine, rejection, recall, depletion, or expiration.
CREATE FUNCTION material_lot_quality_closure_pending(org uuid, lot uuid)
RETURNS boolean LANGUAGE sql VOLATILE AS $$
  SELECT EXISTS (
    SELECT 1 FROM "MaterialLotStatusChange" s
    JOIN "QualityEventSystemTrigger" t ON t."organizationId"=s."organizationId"
      AND t."sourceSystem"='MATERIAL_LOT_DISPOSITION' AND t."sourceKey"=s.id::text
    JOIN "QualityEvent" e ON e."organizationId"=t."organizationId" AND e.id=t."eventId"
    WHERE s."organizationId"=org AND s."materialLotId"=lot
      AND NOT (e.status='CLOSED' AND EXISTS (
        SELECT 1 FROM "QualityEventClosure" c WHERE c."organizationId"=e."organizationId" AND c."eventId"=e.id))
  );
$$;
CREATE FUNCTION guard_material_lot_quality_release() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status='QUARANTINED' AND NEW.status='ACCEPTED'
    AND material_lot_quality_closure_pending(NEW."organizationId",NEW.id) THEN
    RAISE EXCEPTION 'The linked quality follow-up requires signed closure before release from quarantine';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "MaterialLot_quality_release_guard" BEFORE UPDATE OF status ON "MaterialLot"
  FOR EACH ROW EXECUTE FUNCTION guard_material_lot_quality_release();

-- Serialize action inserts and source linking on the immutable impact identity.
-- Retain both original lifecycle guards, including the disposition requirement.
CREATE OR REPLACE FUNCTION enforce_material_recall_impact_action_lifecycle() RETURNS trigger AS $$
BEGIN
  PERFORM id FROM "MaterialRecallImpact" WHERE "organizationId"=NEW."organizationId"
    AND id=NEW."materialRecallImpactId" FOR UPDATE;
  IF EXISTS (SELECT 1 FROM "MaterialRecallImpactActionEvent" a WHERE a."organizationId"=NEW."organizationId" AND a."materialRecallImpactId"=NEW."materialRecallImpactId" AND a.action='CLOSURE') THEN
    RAISE EXCEPTION 'Closed recall impact cannot receive additional actions';
  END IF;
  IF NEW.action='CLOSURE' THEN
    IF NOT EXISTS (SELECT 1 FROM "MaterialRecallImpactActionEvent" a WHERE a."organizationId"=NEW."organizationId" AND a."materialRecallImpactId"=NEW."materialRecallImpactId" AND a.action='DISPOSITION') THEN
      RAISE EXCEPTION 'Recall impact requires a disposition before closure';
    END IF;
    IF EXISTS (
      SELECT 1 FROM "QualityEventSystemTrigger" t
      JOIN "QualityEvent" e ON e."organizationId"=t."organizationId" AND e.id=t."eventId"
      WHERE t."organizationId"=NEW."organizationId" AND t."sourceSystem"='MATERIAL_RECALL_IMPACT'
        AND t."sourceKey"=NEW."materialRecallImpactId"::text
        AND NOT(e.status='CLOSED' AND EXISTS (SELECT 1 FROM "QualityEventClosure" c WHERE c."organizationId"=e."organizationId" AND c."eventId"=e.id))
    ) THEN RAISE EXCEPTION 'The linked quality follow-up requires signed closure before recall impact closure'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
