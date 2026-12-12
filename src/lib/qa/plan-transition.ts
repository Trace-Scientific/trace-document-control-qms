import {db} from "../db";
import type {AuthorizationContext} from "../security/authorization";
import {authorizeQa,QaConflict} from "./plans";
import {transitionInput,nextQaStatus,qaTransitionPermission} from "./plan-lifecycle";
export async function transitionQaPlan(context:AuthorizationContext,planId:string,raw:unknown){
 const input=transitionInput.parse(raw);
 authorizeQa(context,qaTransitionPermission(input.action));
 return db.$transaction(async tx=>{
 const [plan]=await tx.$queryRaw<Array<{status:string;lockVersion:number;createdByUserId:string;ownerUserId:string}>>`SELECT "status","lockVersion","createdByUserId","ownerUserId" FROM "QaPlan" WHERE "organizationId"=${context.organizationId}::uuid AND "id"=${planId}::uuid FOR UPDATE`;
 if(!plan||plan.lockVersion!==input.expectedLockVersion)throw new QaConflict("Plan unavailable or changed; reload");
 const next=nextQaStatus(plan.status,input.action);
 if(!next)throw new QaConflict("Invalid plan transition");
 if(input.action==="APPROVE"&&(context.userId===plan.createdByUserId||context.userId===plan.ownerUserId))throw new QaConflict("Independent approver required");
 if(input.action==="SUBMIT"||input.action==="APPROVE"){
 const [check]=await tx.$queryRaw<Array<{hasObjectives:boolean;activeOwners:boolean}>>`SELECT EXISTS(SELECT 1 FROM "QaObjective" WHERE "organizationId"=${context.organizationId}::uuid AND "planId"=${planId}::uuid) AS "hasObjectives", NOT EXISTS(SELECT 1 FROM "QaObjective" o JOIN "User" u ON u."organizationId"=o."organizationId" AND u.id=o."ownerUserId" WHERE o."organizationId"=${context.organizationId}::uuid AND o."planId"=${planId}::uuid AND u.status<>'ACTIVE') AS "activeOwners"`;
 const owner=await tx.user.findFirst({where:{id:plan.ownerUserId,organizationId:context.organizationId,status:"ACTIVE"},select:{id:true}});
 if(!check.hasObjectives||!check.activeOwners||!owner)throw new QaConflict("Plan requires objectives and active owners");
 }
 await tx.$executeRaw`UPDATE "QaPlan" SET "status"=${next},"lockVersion"="lockVersion"+1,"updatedAt"=CURRENT_TIMESTAMP WHERE "organizationId"=${context.organizationId}::uuid AND "id"=${planId}::uuid`;
 await tx.auditEvent.create({data:{organizationId:context.organizationId,actorUserId:context.userId,action:"QA_PLAN_TRANSITION",entityType:"QaPlan",entityId:planId,metadata:{from:plan.status,to:next,reason:input.reason,action:input.action}}});
 return {id:planId,status:next,lockVersion:plan.lockVersion+1};
 });
}
