CREATE TABLE "QaMeasurement" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "organizationId" uuid NOT NULL,
 "indicatorId" uuid NOT NULL,
 "periodStart" date NOT NULL,
 "periodEnd" date NOT NULL CHECK ("periodEnd">="periodStart"),
 numerator numeric(18,6) NOT NULL CHECK (numerator>=0),
 denominator numeric(18,6) CHECK (denominator>=0 AND numerator<=denominator),
 value numeric(18,6) CHECK (value>=0),
 classification text NOT NULL CHECK (classification IN ('MEETS_TARGET','WARNING','OUTSIDE_LIMIT','NO_DATA')),
 "sourceNote" text NOT NULL CHECK (length(btrim("sourceNote")) BETWEEN 1 AND 4000),
 "recordedByUserId" uuid NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY ("organizationId","indicatorId") REFERENCES "QaIndicator"("organizationId",id) ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","recordedByUserId") REFERENCES "User"("organizationId",id) ON DELETE RESTRICT,
 UNIQUE ("organizationId","indicatorId","periodStart","periodEnd"),
 CHECK ((classification='NO_DATA' AND value IS NULL AND denominator IS NOT NULL AND denominator=0) OR (classification<>'NO_DATA' AND value IS NOT NULL AND (denominator IS NULL OR denominator>0)))
);
