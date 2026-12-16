INSERT INTO "Permission" ("id","key","description") VALUES
(gen_random_uuid(),'qa.read','Read organization QA plans'),
(gen_random_uuid(),'qa.manage','Create QA plans and assign objectives'),
(gen_random_uuid(),'qa.approve','Approve organization QA plans')
ON CONFLICT ("key") DO NOTHING;
-- Explicit grants only; no automatic role assignment.
