-- Bounded personal work projections use organization + current owner; no
-- changes to regulated records, assignment history, or workflow authority.
CREATE INDEX "QualityCapaAction_org_owner_status_due_idx"
  ON "QualityCapaAction" ("organizationId", "ownerUserId", "status", "dueAt");
CREATE INDEX "ManagementReviewAction_org_owner_status_due_idx"
  ON "ManagementReviewAction" ("organizationId", "ownerUserId", "status", "dueAt");
