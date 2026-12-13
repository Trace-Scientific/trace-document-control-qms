ALTER TABLE "HelpSupportRequest"
  DROP CONSTRAINT "HelpSupportRequest_category_check",
  ADD CONSTRAINT "HelpSupportRequest_category_check"
    CHECK ("category" IN ('GENERAL','ACCESS','DOCUMENTS','TRAINING','QUALITY','LABORATORY','REPORTING','TECHNICAL','BILLING'));
