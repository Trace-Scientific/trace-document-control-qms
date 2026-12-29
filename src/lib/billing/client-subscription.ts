import type { Prisma } from "@prisma/client";
import type { NextRequest } from "next/server";
import { withClientBillingScope } from "./client-authorization";
import { readCustomerModuleEntitlements } from "../platform/customer-module-entitlements";
import { billingSchedule } from "../platform/billing-schedule";

type SubscriptionView={
 id:string;planName:string;status:string;startsAt:Date;endsAt:Date|null;
 cadence:string|null;currency:string|null;baseAmountCents:number|null;
 includedFullUsers:number|null;storageAllowanceGb:number|null;includedSites:number|null;includedLimitedUsers:number|null;
 contractedModules:Array<{key:string;name:string}>;
};
export async function getClientSubscription(request:NextRequest){
 return withClientBillingScope(request, "billing.read", async (tx,scope)=>{
  const snapshot=await readClientSubscription(tx,scope);
  const [grant]=await tx.$queryRaw<{allowed:boolean}[]>`
   SELECT EXISTS (SELECT 1 FROM "UserRole" ur JOIN "RolePermission" rp ON rp."roleId"=ur."roleId"
     JOIN "Permission" p ON p."id"=rp."permissionId"
     WHERE ur."organizationId"=${scope.organizationId}::uuid AND ur."userId"=${scope.userId}::uuid
       AND ur."scopeType"='ORGANIZATION' AND ur."scopeId" IS NULL AND p."key"='administration.manage') AS allowed
  `;
  return {...snapshot,canManageOrganization:grant?.allowed===true};
 });
}

export async function readClientSubscription(tx: Prisma.TransactionClient, scope: {
 customerAccountId: string;
 organizationId: string;
}, at = new Date()) {
 const subscriptions=await tx.$queryRaw<SubscriptionView[]>`
 SELECT s."id",p."name" AS "planName",s."status"::text AS status,s."startsAt",s."endsAt",
 COALESCE(s."contractBillingCadence",pv."billingCadence")::text AS cadence,
 COALESCE(s."contractCurrency",pv."currency") AS currency,
 COALESCE(s."contractBaseAmountCents",pv."baseAmountCents") AS "baseAmountCents",
 COALESCE(s."contractIncludedFullUsers",pv."includedFullUsers") AS "includedFullUsers",
 s."contractIncludedSites" AS "includedSites",s."contractIncludedLimitedUsers" AS "includedLimitedUsers",
 COALESCE(s."contractStorageAllowanceGb",pv."storageAllowanceGb") AS "storageAllowanceGb",
 COALESCE((SELECT jsonb_agg(jsonb_build_object('key',f."key",'name',f."name") ORDER BY f."key")
 FROM "PlanFeature" pf JOIN "Feature" f ON f."id"=pf."featureId"
 WHERE pf."planVersionId"=pv."id" AND pf."enabled"=true),'[]'::jsonb) AS "contractedModules"
 FROM "Subscription" s JOIN "PlanVersion" pv ON pv."id"=s."planVersionId"
 JOIN "Plan" p ON p."id"=pv."planId"
 WHERE s."customerAccountId"=${scope.customerAccountId}::uuid
 AND s."status" IN ('ACTIVE','SUSPENDED') AND s."startsAt"<=${at}
 AND (s."endsAt" IS NULL OR s."endsAt">${at})
 ORDER BY s."startsAt" DESC,s."id" LIMIT 2
 `;
 const entitlement = await readCustomerModuleEntitlements(tx, { customerAccountId: scope.customerAccountId }, at);
 const effectiveModules = (entitlement?.modules ?? []).map(({ key, name, entitled, source }) => ({
   key, name, entitled, source,
 }));
 const counts=await tx.$queryRaw<Array<{fullUsers:number;limitedUsers:number;nonBillableUsers:number;unclassifiedUsers:number;activeUsers:number;occupiedFullUsers:number;occupiedLimitedUsers:number}>>`
 SELECT COUNT(*) FILTER (WHERE "status"=\'ACTIVE\')::int AS "activeUsers",
 COUNT(*) FILTER (WHERE COALESCE("commercialLicenseClass",\'FULL\')=\'FULL\')::int AS "occupiedFullUsers",
 COUNT(*) FILTER (WHERE "commercialLicenseClass"=\'LIMITED\')::int AS "occupiedLimitedUsers",
 COUNT(*) FILTER (WHERE "commercialLicenseClass"='FULL')::int AS "fullUsers",
 COUNT(*) FILTER (WHERE "commercialLicenseClass"='LIMITED')::int AS "limitedUsers",
 COUNT(*) FILTER (WHERE "commercialLicenseClass"='NON_BILLABLE')::int AS "nonBillableUsers",
 COUNT(*) FILTER (WHERE "commercialLicenseClass" IS NULL)::int AS "unclassifiedUsers"
 FROM "User" WHERE "organizationId"=${scope.organizationId}::uuid AND "status" IN ('ACTIVE','PENDING','LOCKED')
 `;
 const {activeUsers,...licenseCounts}=counts[0];
 const activeSites=await tx.site.count({where:{organizationId:scope.organizationId,active:true}});
 const activeDepartments=await tx.department.count({where:{organizationId:scope.organizationId,active:true}});
 const storage=await tx.fileObject.aggregate({where:{organizationId:scope.organizationId},_sum:{sizeBytes:true}});
 const recordedStorageBytes=(storage._sum.sizeBytes??0n).toString();
 const usage={recordedStorageBytes,storageCountBasis:"ALL_FILE_OBJECT_RECORDS",activeUsers,...licenseCounts,activeSites,activeDepartments,siteCapacity:subscriptions.length===1?subscriptions[0].includedSites:null,userCountBasis:"ACTIVE_PENDING_LOCKED_ORGANIZATION_USERS"};
 const amendments=await tx.$queryRaw<Array<{id:string;currentAllowance:number;requestedAllowance:number;currentRecurringCents:number;revisedRecurringCents:number;currency:string;cadence:string;effectiveAt:Date;activatedAt:Date|null;cancelledAt:Date|null}>>`
 SELECT a."id",a."currentAllowance",a."requestedAllowance",a."currentRecurringCents",a."revisedRecurringCents",a."currency",a."cadence",a."effectiveAt",x."createdAt" AS "activatedAt",c."createdAt" AS "cancelledAt"
 FROM "SubscriptionSeatAmendment" a JOIN "Subscription" s ON s."id"=a."subscriptionId"
 JOIN "SubscriptionSeatAmendmentDecision" d ON d."amendmentId"=a."id" AND d."decision"='APPROVED'
 LEFT JOIN "SubscriptionSeatAmendmentActivation" x ON x."amendmentId"=a."id"
 LEFT JOIN "SubscriptionSeatAmendmentCancellation" c ON c."amendmentId"=a."id"
 WHERE s."customerAccountId"=${scope.customerAccountId}::uuid
 ORDER BY a."effectiveAt" DESC,a."id" LIMIT 100
 `;
 if(subscriptions.length!==1)return {subscription:null,usage,effectiveModules,amendments,availability:subscriptions.length?"AMBIGUOUS":"NO_CURRENT_CONTRACT",observedAt:at.toISOString()};
 const {id,...subscription}=subscriptions[0];
 const schedule=billingSchedule({...subscription,startsAt:subscription.startsAt.toISOString(),endsAt:subscription.endsAt?.toISOString()??null});
 const next=subscription.status==="ACTIVE"?schedule.periods.find(p=>p.baseAmountCents!==null&&new Date(p.scheduledAt)>=at):undefined;
 const account=await tx.$queryRaw<Array<{renewalAt:Date|null}>>`
 SELECT "renewalAt" FROM "CustomerAccount" WHERE "id"=${scope.customerAccountId}::uuid
 `;
 // Preview only recorded, contiguous successor contracts of this same account.
 // No proposal contents, internal identifiers or future entitlement decisions.
 const successor=await tx.$queryRaw<Omit<SubscriptionView,"id">[]>`
 SELECT p."name" AS "planName",s."status"::text AS status,s."startsAt",s."endsAt",
 COALESCE(s."contractBillingCadence",pv."billingCadence")::text AS cadence,
 COALESCE(s."contractCurrency",pv."currency") AS currency,
 COALESCE(s."contractBaseAmountCents",pv."baseAmountCents") AS "baseAmountCents",
 COALESCE(s."contractIncludedFullUsers",pv."includedFullUsers") AS "includedFullUsers",
 s."contractIncludedSites" AS "includedSites",s."contractIncludedLimitedUsers" AS "includedLimitedUsers",
 COALESCE(s."contractStorageAllowanceGb",pv."storageAllowanceGb") AS "storageAllowanceGb",
 COALESCE((SELECT jsonb_agg(jsonb_build_object('key',f."key",'name',f."name") ORDER BY f."key")
 FROM "PlanFeature" pf JOIN "Feature" f ON f."id"=pf."featureId"
 WHERE pf."planVersionId"=pv."id" AND pf."enabled"=true),'[]'::jsonb) AS "contractedModules"
 FROM "Subscription" s JOIN "PlanVersion" pv ON pv."id"=s."planVersionId"
 JOIN "Plan" p ON p."id"=pv."planId"
 WHERE s."customerAccountId"=${scope.customerAccountId}::uuid
 AND s."predecessorSubscriptionId"=${id}::uuid AND s."status" IN ('PENDING','ACTIVE')
 AND s."startsAt"=${subscription.endsAt} AND s."startsAt">${at}
 ORDER BY s."startsAt",s."id" LIMIT 2
 `;
 const renewalContract=successor.length===1?successor[0]:null;
 return {subscription:{...subscription,nextScheduledBillingDate:next?.scheduledAt??null,
 renewalContract,renewalContractAmbiguous:successor.length>1,
 renewalDate:renewalContract?.startsAt??(successor.length===0?account[0]?.renewalAt??null:null),
 renewalDateSource:successor.length===1?"SUCCESSOR_CONTRACT":successor.length===0&&account[0]?.renewalAt?"CUSTOMER_ACCOUNT":null,scheduleComplete:schedule.complete},
 usage,effectiveModules,amendments,availability:"CURRENT_CONTRACT",observedAt:at.toISOString()};
}
