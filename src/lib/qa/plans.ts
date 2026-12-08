import {db} from "../db";
import {evaluateAuthorization,type AuthorizationContext} from "../security/authorization";
import {qaPlanInput,qaObjectiveInput} from "./plan-input";
export class QaAccessDenied extends Error {}
export class QaConflict extends Error {}
export function authorizeQa(context:AuthorizationContext,permission:"qa.read"|"qa.manage"|"qa.approve"){
 if(!evaluateAuthorization(context,{organizationId:context.organizationId,permission}).allowed)throw new QaAccessDenied();
}
export async function listQaPlans(context:AuthorizationContext){
 authorizeQa(context,"qa.read");
 return db.$queryRaw`SELECT "id","planNumber","title","periodStart","periodEnd","periodType","annualPlanId","ownerUserId","status","lockVersion" FROM "QaPlan" WHERE "organizationId"=${context.organizationId}::uuid ORDER BY "periodStart" DESC,"id" LIMIT 100`;
}
export async function createQaPlan(context:AuthorizationContext,raw:unknown){
 authorizeQa(context,"qa.manage");const input=qaPlanInput.parse(raw);
 return db.$transaction(async tx=>{
 const owner=await tx.user.findFirst({where:{id:input.ownerUserId,organizationId:context.organizationId,status:"ACTIVE"},select:{id:true}});
 if(!owner)throw new QaConflict("Owner must be an active organization user");
 if(input.annualPlanId){
 const [parent]=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM "QaPlan" WHERE "organizationId"=${context.organizationId}::uuid AND id=${input.annualPlanId}::uuid AND "periodType"='ANNUAL' AND "status" IN ('DRAFT','IN_REVIEW','APPROVED') AND "periodStart"<=${input.periodStart}::date AND "periodEnd">=${input.periodEnd}::date FOR UPDATE`;
 if(!parent)throw new QaConflict("Annual parent unavailable or does not contain monthly period");
 }
 const [row]=await tx.$queryRaw<Array<{id:string}>>`INSERT INTO "QaPlan" ("organizationId","planNumber","title","periodStart","periodEnd","ownerUserId","createdByUserId","periodType","annualPlanId") VALUES (${context.organizationId}::uuid,${input.planNumber},${input.title},${input.periodStart}::date,${input.periodEnd}::date,${owner.id}::uuid,${context.userId}::uuid,${input.periodType},${input.annualPlanId}::uuid) RETURNING "id"`;
 await tx.auditEvent.create({data:{organizationId:context.organizationId,actorUserId:context.userId,action:"QA_PLAN_CREATED",entityType:"QaPlan",entityId:row.id,metadata:{planNumber:input.planNumber,periodType:input.periodType,annualPlanId:input.annualPlanId}}});return row;
 });
}
export async function addQaObjective(context:AuthorizationContext,planId:string,raw:unknown){
 authorizeQa(context,"qa.manage");const input=qaObjectiveInput.parse(raw);
 return db.$transaction(async tx=>{
 const [plan]=await tx.$queryRaw<Array<{status:string;lockVersion:number;periodStart:string;periodEnd:string}>>`SELECT "status","lockVersion","periodStart"::text AS "periodStart","periodEnd"::text AS "periodEnd" FROM "QaPlan" WHERE "organizationId"=${context.organizationId}::uuid AND "id"=${planId}::uuid FOR UPDATE`;
 if(!plan||plan.status!=="DRAFT"||plan.lockVersion!==input.expectedLockVersion)throw new QaConflict("Plan unavailable or changed; reload");
 if(input.reviewDueOn<plan.periodStart||input.reviewDueOn>plan.periodEnd)throw new QaConflict("Review date must fall within plan period");
 const owner=await tx.user.findFirst({where:{id:input.ownerUserId,organizationId:context.organizationId,status:"ACTIVE"},select:{id:true}});
 if(!owner)throw new QaConflict("Owner must be an active organization user");
 const [row]=await tx.$queryRaw<Array<{id:string}>>`INSERT INTO "QaObjective" ("organizationId","planId","title","description","phase","ownerUserId","reviewDueOn") VALUES (${context.organizationId}::uuid,${planId}::uuid,${input.title},${input.description},${input.phase},${owner.id}::uuid,${input.reviewDueOn}::date) RETURNING "id"`;
 await tx.$executeRaw`UPDATE "QaPlan" SET "lockVersion"="lockVersion"+1,"updatedAt"=CURRENT_TIMESTAMP WHERE "organizationId"=${context.organizationId}::uuid AND "id"=${planId}::uuid`;
 await tx.auditEvent.create({data:{organizationId:context.organizationId,actorUserId:context.userId,action:"QA_OBJECTIVE_CREATED",entityType:"QaPlan",entityId:planId,metadata:{objectiveId:row.id}}});return {id:row.id,lockVersion:plan.lockVersion+1};
 });
}
