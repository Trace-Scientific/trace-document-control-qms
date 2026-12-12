CREATE TABLE "QaPlan" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "organizationId" uuid NOT NULL REFERENCES "Organization"("id") ON DELETE RESTRICT,
 "planNumber" text NOT NULL CHECK (length(btrim("planNumber")) BETWEEN 1 AND 100),
 "title" text NOT NULL CHECK (length(btrim("title")) BETWEEN 1 AND 300),
 "periodStart" date NOT NULL,
 "periodEnd" date NOT NULL CHECK ("periodEnd">="periodStart"),
 "ownerUserId" uuid NOT NULL,
 "createdByUserId" uuid NOT NULL,
 "status" text NOT NULL DEFAULT 'DRAFT' CHECK ("status" IN ('DRAFT','IN_REVIEW','APPROVED','CLOSED','CANCELLED')),
 "lockVersion" integer NOT NULL DEFAULT 0 CHECK ("lockVersion">=0),
 "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE ("organizationId","id"),
 UNIQUE ("organizationId","planNumber"),
 FOREIGN KEY ("organizationId","ownerUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","createdByUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT
);
CREATE TABLE "QaObjective" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "organizationId" uuid NOT NULL,
 "planId" uuid NOT NULL,
 "title" text NOT NULL CHECK (length(btrim("title")) BETWEEN 1 AND 300),
 "description" text NOT NULL CHECK (length(btrim("description")) BETWEEN 1 AND 4000),
 "phase" text NOT NULL CHECK ("phase" IN ('PRE_ANALYTICAL','ANALYTICAL','POST_ANALYTICAL','SYSTEM')),
 "ownerUserId" uuid NOT NULL,
 "reviewDueOn" date NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY ("organizationId","planId") REFERENCES "QaPlan"("organizationId","id") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","ownerUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT
);
CREATE INDEX "QaObjective_plan_idx" ON "QaObjective"("organizationId","planId");
