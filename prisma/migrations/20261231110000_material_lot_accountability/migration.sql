-- Accountability does not alter acceptance, quarantine, expiry, inventory
-- transactions, recall impact evidence, or linked signed closure requirements.
CREATE TABLE "MaterialLotAssignment" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "materialLotId" uuid NOT NULL,
  version integer NOT NULL CHECK(version>0),
  "ownerUserId" uuid NOT NULL,
  "actorUserId" uuid NOT NULL,
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE ("organizationId","materialLotId",version),
  FOREIGN KEY ("organizationId","materialLotId") REFERENCES "MaterialLot"("organizationId",id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId","ownerUserId") REFERENCES "User"("organizationId",id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId","actorUserId") REFERENCES "User"("organizationId",id) ON DELETE RESTRICT
);

CREATE FUNCTION guard_material_lot_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE lot_status "MaterialLotStatus"; expiry date; prior "MaterialLotAssignment"%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Material lot assignment history is append-only'; END IF;
  SELECT status,"expirationDate" INTO lot_status,expiry FROM "MaterialLot"
    WHERE "organizationId"=NEW."organizationId" AND id=NEW."materialLotId" FOR UPDATE;
  IF NOT FOUND OR NOT (
    lot_status IN ('RECEIVED','QUARANTINED') OR (lot_status='ACCEPTED' AND expiry IS NOT NULL)
    OR EXISTS(SELECT 1 FROM "MaterialRecallImpact" i
      WHERE i."organizationId"=NEW."organizationId" AND i."materialLotId"=NEW."materialLotId"
        AND NOT EXISTS(SELECT 1 FROM "MaterialRecallImpactActionEvent" a WHERE a."organizationId"=i."organizationId"
          AND a."materialRecallImpactId"=i.id AND a.action='CLOSURE'))
  ) THEN RAISE EXCEPTION 'Material lot has no remaining assignable work'; END IF;
  SELECT * INTO prior FROM "MaterialLotAssignment" WHERE "organizationId"=NEW."organizationId"
    AND "materialLotId"=NEW."materialLotId" ORDER BY version DESC LIMIT 1;
  IF NEW.version<>COALESCE(prior.version,0)+1 OR prior."ownerUserId"=NEW."ownerUserId"
  THEN RAISE EXCEPTION 'Material lot assignment is stale or unchanged'; END IF;
  PERFORM 1 FROM "User" WHERE "organizationId"=NEW."organizationId" AND id=NEW."ownerUserId" AND status='ACTIVE' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Material lot assignment requires active tenant owner'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "MaterialLotAssignment_guard" BEFORE INSERT OR UPDATE OR DELETE ON "MaterialLotAssignment"
  FOR EACH ROW EXECUTE FUNCTION guard_material_lot_assignment();
