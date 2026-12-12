ALTER TABLE "QaPlan" ADD COLUMN "periodType" text NOT NULL DEFAULT 'CUSTOM' CHECK ("periodType" IN ('ANNUAL','MONTHLY','CUSTOM'));
ALTER TABLE "QaPlan" ADD COLUMN "annualPlanId" uuid;
ALTER TABLE "QaPlan" ADD CONSTRAINT "QaPlan_annual_parent_fk" FOREIGN KEY ("organizationId","annualPlanId") REFERENCES "QaPlan"("organizationId","id") ON DELETE RESTRICT;
ALTER TABLE "QaPlan" ADD CONSTRAINT "QaPlan_parent_shape" CHECK ("annualPlanId" IS NULL OR ("periodType"='MONTHLY' AND "annualPlanId"<>"id"));
-- Parent type and date containment must be validated before exposing linked-plan writes.
