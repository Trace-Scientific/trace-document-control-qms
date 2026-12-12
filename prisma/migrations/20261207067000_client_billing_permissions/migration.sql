INSERT INTO "Permission" ("id","key","description") VALUES
 (gen_random_uuid(),'billing.read','Read own organization commercial billing records'),
 (gen_random_uuid(),'billing.contacts.manage','Manage own organization billing contacts'),
 (gen_random_uuid(),'billing.payment.manage','Manage own organization payment settings when enabled')
 ON CONFLICT ("key") DO NOTHING;
-- No default role grants. Billing access must be explicitly assigned.
