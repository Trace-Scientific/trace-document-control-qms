-- Align PT closure with the existing tenant-scoped signed quality follow-up.
CREATE OR REPLACE FUNCTION guard_pt_event_status() RETURNS trigger AS $$
DECLARE submission_count integer; score_count integer; event_outcome "ProficiencyTestingOutcome"; followup_count integer; linked_status text; linked_signed boolean;
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT ((OLD.status='SCHEDULED' AND NEW.status IN ('OPEN','CANCELLED')) OR (OLD.status='OPEN' AND NEW.status IN ('SUBMITTED','CANCELLED')) OR (OLD.status='SUBMITTED' AND NEW.status='SCORED') OR (OLD.status='SCORED' AND NEW.status='CLOSED')) THEN
      RAISE EXCEPTION 'Invalid proficiency testing event status transition';
    END IF;
    IF NEW.status='SUBMITTED' THEN
      SELECT count(*) INTO submission_count FROM "ProficiencyTestingSubmission" WHERE "organizationId"=NEW."organizationId" AND "proficiencyTestingEventId"=NEW.id;
      IF submission_count<>1 THEN RAISE EXCEPTION 'PT event requires exactly one submission before SUBMITTED'; END IF;
    END IF;
    IF NEW.status='SCORED' THEN
      SELECT count(*) INTO score_count FROM "ProficiencyTestingScore" WHERE "organizationId"=NEW."organizationId" AND "proficiencyTestingEventId"=NEW.id;
      IF score_count<>1 THEN RAISE EXCEPTION 'PT event requires exactly one score before SCORED'; END IF;
    END IF;
    IF NEW.status='CLOSED' THEN
      SELECT s.outcome INTO event_outcome FROM "ProficiencyTestingScore" s WHERE s."organizationId"=NEW."organizationId" AND s."proficiencyTestingEventId"=NEW.id;
      IF event_outcome IS NULL THEN RAISE EXCEPTION 'PT event requires a score before closure'; END IF;
      SELECT e.status::text, EXISTS (SELECT 1 FROM "QualityEventClosure" c WHERE c."organizationId"=e."organizationId" AND c."eventId"=e.id)
        INTO linked_status, linked_signed
        FROM "QualityEventSystemTrigger" t
        JOIN "QualityEvent" e ON e."organizationId"=t."organizationId" AND e.id=t."eventId"
        WHERE t."organizationId"=NEW."organizationId" AND t."sourceSystem"='PROFICIENCY_TESTING' AND t."sourceKey"=NEW.id::text
        FOR UPDATE OF e;
      IF FOUND THEN
        IF linked_status IS DISTINCT FROM 'CLOSED' OR linked_signed IS DISTINCT FROM TRUE THEN
          RAISE EXCEPTION 'Linked quality follow-up requires signed closure before PT closure';
        END IF;
      ELSIF event_outcome='UNSATISFACTORY' THEN
        SELECT count(*) INTO followup_count FROM "ProficiencyTestingFollowUp" WHERE "organizationId"=NEW."organizationId" AND "proficiencyTestingEventId"=NEW.id;
        IF followup_count=0 THEN RAISE EXCEPTION 'Unsatisfactory PT outcome requires documented follow-up before closure'; END IF;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
