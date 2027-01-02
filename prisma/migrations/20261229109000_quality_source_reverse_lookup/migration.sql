-- Reverse navigation from the canonical quality event to its source records.
CREATE INDEX "QualityEventSystemTrigger_org_event_idx" ON "QualityEventSystemTrigger"("organizationId","eventId");
