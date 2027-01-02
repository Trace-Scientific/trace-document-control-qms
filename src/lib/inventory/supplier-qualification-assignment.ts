import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "../db";
import { requireAuthorization,type AuthorizationContext } from "../security/authorization";
import type { WorkOwner } from "../workspace/work-owners";

export const supplierAssignmentInput=z.object({supplierId:z.uuid(),ownerUserId:z.uuid(),
  expectedVersion:z.number().int().min(0).max(2147483646),reason:z.string().trim().min(1).max(1000)}).strict();
export type SupplierAssignmentSummary={version:number;ownerUserId:string;ownerName:string;ownerActive:boolean};
export type SupplierAssignmentEntry=SupplierAssignmentSummary&{reason:string;actorName:string;recordedAt:string};
export type SupplierAssignmentDetail={history:SupplierAssignmentEntry[];owners:WorkOwner[]};
export class SupplierAssignmentError extends Error {}

export function currentSupplierAssignmentJoin(supplier:Prisma.Sql){
  return Prisma.sql`LEFT JOIN LATERAL(SELECT version,"ownerUserId" FROM "SupplierQualificationAssignment" a
    WHERE a."organizationId"=${supplier}."organizationId" AND a."supplierId"=${supplier}.id ORDER BY version DESC LIMIT 1) assignment ON true
    LEFT JOIN "User" assignment_owner ON assignment_owner."organizationId"=${supplier}."organizationId" AND assignment_owner.id=assignment."ownerUserId"`;
}
export function latestSupplierQualificationJoin(supplier:Prisma.Sql){
  return Prisma.sql`LEFT JOIN LATERAL(SELECT id,revision,disposition,"reviewDueOn" FROM "SupplierQualification" q
    WHERE q."organizationId"=${supplier}."organizationId" AND q."supplierId"=${supplier}.id ORDER BY revision DESC LIMIT 1) qualification ON true`;
}
export async function readSupplierAssignment(tx:Prisma.TransactionClient,organizationId:string,supplierId:string,canAssign:boolean):Promise<SupplierAssignmentDetail>{
  const history=await tx.$queryRaw<SupplierAssignmentEntry[]>`
    SELECT a.version,a."ownerUserId",concat_ws(' ',u."firstName",u."lastName") AS "ownerName",u.status='ACTIVE' AS "ownerActive",
      a.reason,concat_ws(' ',actor."firstName",actor."lastName") AS "actorName",to_char(a."createdAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "recordedAt"
    FROM "SupplierQualificationAssignment" a
    JOIN "User" u ON u."organizationId"=a."organizationId" AND u.id=a."ownerUserId"
    JOIN "User" actor ON actor."organizationId"=a."organizationId" AND actor.id=a."actorUserId"
    WHERE a."organizationId"=${organizationId}::uuid AND a."supplierId"=${supplierId}::uuid ORDER BY a.version DESC LIMIT 50`;
  const owners=canAssign?await tx.user.findMany({where:{organizationId,status:"ACTIVE"},select:{id:true,firstName:true,lastName:true},
    orderBy:[{lastName:"asc"},{firstName:"asc"},{id:"asc"}]}):[];
  return {history,owners};
}
export async function reviseSupplierAssignment(context:AuthorizationContext,input:z.infer<typeof supplierAssignmentInput>){
  const {organizationId,userId}=context;
  requireAuthorization(context,{organizationId,permission:"procurement.read"});
  requireAuthorization(context,{organizationId,permission:"procurement.manage"});
  const parsed=supplierAssignmentInput.safeParse(input);
  if(!parsed.success)throw new SupplierAssignmentError("Invalid supplier assignment");
  const {supplierId,ownerUserId,expectedVersion,reason}=parsed.data;
  return db.$transaction(async tx=>{
    const [supplier]=await tx.$queryRaw<{status:string}[]>`SELECT status FROM "Supplier"
      WHERE "organizationId"=${organizationId}::uuid AND id=${supplierId}::uuid FOR UPDATE`;
    if(!supplier||supplier.status!=="ACTIVE")throw new SupplierAssignmentError("Select an active supplier in this laboratory");
    const [previous]=await tx.$queryRaw<{version:number;ownerUserId:string}[]>`SELECT version,"ownerUserId" FROM "SupplierQualificationAssignment"
      WHERE "organizationId"=${organizationId}::uuid AND "supplierId"=${supplierId}::uuid ORDER BY version DESC LIMIT 1`;
    if((previous?.version??0)!==expectedVersion)throw new SupplierAssignmentError("Assignment changed; refresh and review before saving");
    if(previous?.ownerUserId===ownerUserId)throw new SupplierAssignmentError("Select a different accountable owner");
    const [owner]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM "User" WHERE "organizationId"=${organizationId}::uuid AND id=${ownerUserId}::uuid AND status='ACTIVE' FOR SHARE`;
    if(!owner)throw new SupplierAssignmentError("Select an active user in this laboratory");
    const [row]=await tx.$queryRaw<{id:string;version:number}[]>`INSERT INTO "SupplierQualificationAssignment"
      ("organizationId","supplierId",version,"ownerUserId","actorUserId",reason)
      VALUES (${organizationId}::uuid,${supplierId}::uuid,${expectedVersion+1},${ownerUserId}::uuid,${userId}::uuid,${reason}) RETURNING id,version`;
    await tx.auditEvent.create({data:{organizationId,actorUserId:userId,action:"SUPPLIER_QUALIFICATION_ASSIGNMENT_REVISED",entityType:"Supplier",
      entityId:supplierId,reason,metadata:{assignmentId:row.id,version:row.version,ownerUserId,previousOwnerUserId:previous?.ownerUserId??null}}});
    return row;
  });
}

/** One row per active supplier, with review date from the latest immutable
 * assessment. No new task or evidence record, and no purchasing decision. */
export function supplierWorkProjection(org:string,today:string,owner?:string){
  return Prisma.sql`SELECT s.id,s."supplierNumber",left(s.name,240) AS title,qualification.id AS "qualificationId",
    qualification.disposition,qualification."reviewDueOn" AS "dueOn",assignment."ownerUserId",
    (assignment.version IS NULL OR assignment_owner.status IS DISTINCT FROM 'ACTIVE') AS "assignmentGap",
    concat_ws(' · ',CASE WHEN assignment.version IS NULL THEN 'Assignment required' WHEN assignment_owner.status IS DISTINCT FROM 'ACTIVE' THEN 'Owner unavailable; reassignment required' END,
      CASE WHEN qualification.id IS NULL THEN 'Supplier not assessed'
        WHEN qualification.disposition='NOT_QUALIFIED' THEN 'Not-qualified supplier'
        WHEN qualification.disposition='CONDITIONAL' THEN 'Conditional supplier' ELSE 'Scheduled qualification review' END,
      CASE WHEN qualification."reviewDueOn"<${today}::date THEN 'Overdue review'
        WHEN qualification."reviewDueOn"<=${today}::date+30 THEN 'Review due within 30 days' END) AS stage,
    (assignment.version IS NULL OR assignment_owner.status IS DISTINCT FROM 'ACTIVE' OR qualification.disposition IS DISTINCT FROM 'QUALIFIED') AS attention
    FROM "Supplier" s ${latestSupplierQualificationJoin(Prisma.sql`s`)} ${currentSupplierAssignmentJoin(Prisma.sql`s`)}
    WHERE s."organizationId"=${org}::uuid AND s.status='ACTIVE'
      ${owner?Prisma.sql`AND assignment."ownerUserId"=${owner}::uuid AND assignment_owner.status='ACTIVE'`:Prisma.empty}`;
}
