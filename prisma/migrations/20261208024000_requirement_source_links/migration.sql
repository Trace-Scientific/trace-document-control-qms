CREATE TABLE "RequirementSourceLink" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId" uuid NOT NULL,
  "requirementId" uuid NOT NULL,
  "qaPlanId" uuid,
  "ptEventId" uuid,
  "validationProjectId" uuid,
  "managementReviewId" uuid,
  "auditId" uuid,
  "qualityEventId" uuid,
  "sourceKind" text GENERATED ALWAYS AS (
    CASE
      WHEN "qaPlanId" IS NOT NULL THEN 'QA_PLAN'
      WHEN "ptEventId" IS NOT NULL THEN 'PT_EVENT'
      WHEN "validationProjectId" IS NOT NULL THEN 'VALIDATION_PROJECT'
      WHEN "managementReviewId" IS NOT NULL THEN 'MANAGEMENT_REVIEW'
      WHEN "auditId" IS NOT NULL THEN 'AUDIT'
      WHEN "qualityEventId" IS NOT NULL THEN 'QUALITY_EVENT'
    END
  ) STORED,
  "sourceId" uuid GENERATED ALWAYS AS (
    COALESCE("qaPlanId", "ptEventId", "validationProjectId", "managementReviewId", "auditId", "qualityEventId")
  ) STORED,
  note text NOT NULL CHECK (length(btrim(note)) BETWEEN 1 AND 4000),
  "createdByUserId" uuid NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RequirementSourceLink_one_source_check" CHECK (
    num_nonnulls("qaPlanId", "ptEventId", "validationProjectId", "managementReviewId", "auditId", "qualityEventId") = 1
  ),
  CONSTRAINT "RequirementSourceLink_unique_source" UNIQUE ("organizationId", "requirementId", "sourceKind", "sourceId"),
  FOREIGN KEY ("organizationId", "requirementId") REFERENCES "AccreditationRequirement" ("organizationId", id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId", "qaPlanId") REFERENCES "QaPlan" ("organizationId", id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId", "ptEventId") REFERENCES "ProficiencyTestingEvent" ("organizationId", id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId", "validationProjectId") REFERENCES "ValidationProject" ("organizationId", id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId", "managementReviewId") REFERENCES "ManagementReview" ("organizationId", id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId", "auditId") REFERENCES "Audit" ("organizationId", id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId", "qualityEventId") REFERENCES "QualityEvent" ("organizationId", id) ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId", "createdByUserId") REFERENCES "User" ("organizationId", id) ON DELETE RESTRICT
);

CREATE TRIGGER "RequirementSourceLink_append_only"
BEFORE UPDATE OR DELETE ON "RequirementSourceLink"
FOR EACH ROW EXECUTE FUNCTION reject_requirement_evidence_mutation();
