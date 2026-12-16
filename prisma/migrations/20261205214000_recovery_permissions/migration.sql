INSERT INTO "Permission" ("id", "key", "description") VALUES
(gen_random_uuid(), 'security.recovery.verify', 'Record independently verified recovery email ownership'),
(gen_random_uuid(), 'security.recovery.revoke', 'Revoke recovery email eligibility'),
(gen_random_uuid(), 'security.password.reset', 'Initiate administrator-assisted password recovery')
ON CONFLICT ("key") DO NOTHING;
