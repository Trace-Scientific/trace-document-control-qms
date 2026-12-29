import {db} from "../db";
import type {AuthorizationContext} from "../security/authorization";
import {authorizeQa,QaConflict} from "./plans";
import {qaIndicatorInput} from "./indicator-input";
export async function listQaIndicators(context:AuthorizationContext,planId:string,linkedIndicatorId?:string){
 authorizeQa(context,"qa.read");
 return db.$queryRaw`SELECT id,"indicatorNumber",title,description,phase,"ownerUserId",frequency,"measurementType","numeratorDefinition","denominatorDefinition",direction,target::text,"warningThreshold"::text FROM "QaIndicator" WHERE "organizationId"=${context.organizationId}::uuid AND "planId"=${planId}::uuid ORDER BY (id=${linkedIndicatorId??null}::uuid) DESC NULLS LAST,"indicatorNumber",id LIMIT 500`;
}
export async function createQaIndicator(context:AuthorizationContext,planId:string,raw:unknown){
 authorizeQa(context,"qa.manage");const v=qaIndicatorInput.parse(raw);
 return db.$transaction(async tx=>{
 const [plan]=await tx.$queryRaw<Array<{status:string;lockVersion:number}>>`SELECT status,"lockVersion" FROM "QaPlan" WHERE "organizationId"=${context.organizationId}::uuid AND id=${planId}::uuid FOR UPDATE`;
 if(!plan||plan.status!=="DRAFT"||plan.lockVersion!==v.expectedLockVersion)throw new QaConflict("Draft plan unavailable or changed; reload");
 const owner=await tx.user.findFirst({where:{id:v.ownerUserId,organizationId:context.organizationId,status:"ACTIVE"},select:{id:true}});
 if(!owner)throw new QaConflict("Owner must be an active organization user");
 const [row]=await tx.$queryRaw<Array<{id:string}>>`INSERT INTO "QaIndicator" ("organizationId","planId","indicatorNumber",title,description,phase,"ownerUserId",frequency,"measurementType","numeratorDefinition","denominatorDefinition",direction,target,"warningThreshold") VALUES (${context.organizationId}::uuid,${planId}::uuid,${v.indicatorNumber},${v.title},${v.description},${v.phase},${owner.id}::uuid,${v.frequency},${v.measurementType},${v.numeratorDefinition},${v.denominatorDefinition},${v.direction},${v.target}::numeric,${v.warningThreshold}::numeric) RETURNING id`;
 await tx.$executeRaw`UPDATE "QaPlan" SET "lockVersion"="lockVersion"+1,"updatedAt"=CURRENT_TIMESTAMP WHERE "organizationId"=${context.organizationId}::uuid AND id=${planId}::uuid`;
 await tx.auditEvent.create({data:{organizationId:context.organizationId,actorUserId:context.userId,action:"QA_INDICATOR_CREATED",entityType:"QaIndicator",entityId:row.id,metadata:{planId,indicatorNumber:v.indicatorNumber}}});
 return {id:row.id,lockVersion:plan.lockVersion+1};
 });
}
