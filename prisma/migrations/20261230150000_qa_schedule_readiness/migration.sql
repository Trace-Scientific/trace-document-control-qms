-- Extend selected source scope without rewriting existing captured packets.
ALTER TABLE "InspectionReadinessPacket"
  DROP CONSTRAINT "InspectionReadinessPacket_source_count_check",
  DROP CONSTRAINT "InspectionReadinessPacket_source_keys_check",
  ADD CONSTRAINT "InspectionReadinessPacket_source_count_check" CHECK (cardinality("sourceKeys") BETWEEN 1 AND 17),
  ADD CONSTRAINT "InspectionReadinessPacket_source_keys_check" CHECK ("sourceKeys" <@ ARRAY['DOCUMENTS','TRAINING','COMPETENCY','QUALITY_CAPA','RISK','QA','MANAGEMENT_REVIEW','AUDITS','ACCREDITATION','PT','VALIDATION','EQUIPMENT','INVENTORY_QUALITY','SUPPLIERS','PERSONNEL','COMPETENCY_COVERAGE','QA_SCHEDULE']::text[]);
