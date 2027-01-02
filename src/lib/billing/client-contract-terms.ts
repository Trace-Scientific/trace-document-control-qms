import { Prisma } from "@prisma/client";

/** Shared last-recorded financial terms of a subscription, with the existing
 * legacy plan-version fallback. These are not a reconstructed historic price
 * series; activated amendments may have updated the recorded contract. */
export const recordedContractTermsColumns=Prisma.sql`
 p."name" AS "planName",s."status"::text AS status,s."startsAt",s."endsAt",
 COALESCE(s."contractBillingCadence",pv."billingCadence")::text AS cadence,
 COALESCE(s."contractCurrency",pv."currency") AS currency,
 COALESCE(s."contractBaseAmountCents",pv."baseAmountCents") AS "baseAmountCents",
 COALESCE(s."contractIncludedFullUsers",pv."includedFullUsers") AS "includedFullUsers",
 s."contractIncludedSites" AS "includedSites",s."contractIncludedLimitedUsers" AS "includedLimitedUsers",
 COALESCE(s."contractStorageAllowanceGb",pv."storageAllowanceGb") AS "storageAllowanceGb",
 COALESCE((SELECT jsonb_agg(jsonb_build_object('key',f."key",'name',f."name") ORDER BY f."key")
 FROM "PlanFeature" pf JOIN "Feature" f ON f."id"=pf."featureId"
 WHERE pf."planVersionId"=pv."id" AND pf."enabled"=true),'[]'::jsonb) AS "contractedModules"`;

export type RecordedContractTerms={
 planName:string;status:string;startsAt:Date;endsAt:Date|null;
 cadence:string|null;currency:string|null;baseAmountCents:number|null;
 includedFullUsers:number|null;storageAllowanceGb:number|null;includedSites:number|null;includedLimitedUsers:number|null;
 contractedModules:Array<{key:string;name:string}>;
};
