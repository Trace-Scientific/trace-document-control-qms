import { Prisma } from "@prisma/client";
import { db } from "../db";
import { evaluateAuthorization,requireAuthorization,type AuthorizationContext } from "../security/authorization";
import { canLinkQualityFollowUp,canReadQualityFollowUp,type QualitySourceFollowUp } from "../quality/source-follow-up";
import { currentSupplierAssignmentJoin,latestSupplierQualificationJoin,readSupplierAssignment,type SupplierAssignmentSummary } from "./supplier-qualification-assignment";
import { supplierQualityQueues,SUPPLIER_QUALITY_PAGE_SIZE,type SupplierQualityQueue,type SupplierQualityCounts } from "./supplier-quality-register";
import { qualitySourceFollowUpJson } from "../quality/source-follow-up-store";

export class SupplierQualificationError extends Error {}
export type SupplierDisposition="QUALIFIED"|"CONDITIONAL"|"NOT_QUALIFIED";
export type SupplierAssessment={id:string;revision:number;disposition:SupplierDisposition;evidence:string;reviewDueOn:string;createdAt:Date;followUp:QualitySourceFollowUp|null};
export type SupplierQualityRow={id:string;supplierNumber:string;name:string;status:string;latest:SupplierAssessment|null;assignment:SupplierAssignmentSummary|null};
type AssessmentInput={supplierId:string;expectedRevision:number;disposition:SupplierDisposition;evidence:string;reviewDueOn:string};
export async function listSupplierQuality(context:AuthorizationContext,query:string,supplierId:string|undefined,page:number,queue:SupplierQualityQueue="ALL"){
  const organizationId=context.organizationId;
  if(!Number.isInteger(page)||page<1||page>10_000||!supplierQualityQueues.includes(queue)||query.trim().length>120)
    throw new SupplierQualificationError("Invalid supplier register filters.");
  query=query.trim();
  requireAuthorization(context,{organizationId,permission:"procurement.read"});
  const readQuality=canReadQualityFollowUp(context,"SUPPLIER_QUALIFICATION");
  const canManage=evaluateAuthorization(context,{organizationId,permission:"procurement.manage"}).allowed;
  const projection=qualitySourceFollowUpJson("SUPPLIER_QUALIFICATION",Prisma.sql`q`,readQuality);
  return db.$transaction(async tx=>{
    // One repeatable-read observation for counts, page and selected evidence.
    const [clock]=await tx.$queryRaw<{observedOn:string}[]>`SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date::text AS "observedOn"`;
    const observedOn=clock.observedOn;
    const active=Prisma.sql`s.status='ACTIVE'`;
    const overdue=Prisma.sql`qualification."reviewDueOn"<${observedOn}::date`;
    const dueSoon=Prisma.sql`qualification."reviewDueOn" BETWEEN ${observedOn}::date AND ${observedOn}::date+30`;
    const unassessed=Prisma.sql`qualification.id IS NULL`;
    const conditional=Prisma.sql`qualification.disposition='CONDITIONAL'`;
    const notQualified=Prisma.sql`qualification.disposition='NOT_QUALIFIED'`;
    const ownerGap=Prisma.sql`(assignment.version IS NULL OR assignment_owner.status IS DISTINCT FROM 'ACTIVE')`;
    // Match management-review and inspection readiness: distinct active suppliers with a deficiency,
    // overdue assessment or accountability gap. Upcoming healthy reviews have their own queue.
    const attention=Prisma.sql`(${overdue} OR ${unassessed} OR ${conditional} OR ${notQualified} OR ${ownerGap})`;
    const filter:Record<SupplierQualityQueue,Prisma.Sql>={
      ALL:Prisma.sql`true`,ATTENTION:Prisma.sql`${active} AND ${attention}`,
      OVERDUE:Prisma.sql`${active} AND ${overdue}`,DUE_SOON:Prisma.sql`${active} AND ${dueSoon}`,
      UNASSESSED:Prisma.sql`${active} AND ${unassessed}`,CONDITIONAL:Prisma.sql`${active} AND ${conditional}`,
      NOT_QUALIFIED:Prisma.sql`${active} AND ${notQualified}`,OWNER_GAP:Prisma.sql`${active} AND ${ownerGap}`,
      MINE:Prisma.sql`${active} AND assignment."ownerUserId"=${context.userId}::uuid AND assignment_owner.status='ACTIVE'`,
      INACTIVE:Prisma.sql`s.status='INACTIVE'`,
    };
    const from=Prisma.sql`FROM "Supplier" s ${latestSupplierQualificationJoin(Prisma.sql`s`)} ${currentSupplierAssignmentJoin(Prisma.sql`s`)}
      WHERE s."organizationId"=${organizationId}::uuid AND (${query}='' OR position(lower(${query}) in lower(s."supplierNumber"||' '||s.name))>0)`;
    const [counts]=await tx.$queryRaw<SupplierQualityCounts[]>(Prisma.sql`
      SELECT ${Prisma.join(supplierQualityQueues.map(key=>Prisma.sql`count(*) FILTER (WHERE ${filter[key]})::int AS ${Prisma.raw('"'+key+'"')}`))} ${from}
    `);
    const suppliers=await tx.$queryRaw<SupplierQualityRow[]>(Prisma.sql`
      SELECT s.id,s."supplierNumber",s.name,s.status,
        (SELECT jsonb_build_object('id',q.id,'revision',q.revision,'disposition',q.disposition,'evidence',q.evidence,
          'reviewDueOn',q."reviewDueOn"::text,'createdAt',q."createdAt",'followUp',${projection})
        FROM "SupplierQualification" q WHERE q."organizationId"=s."organizationId" AND q.id=qualification.id) AS latest,
        CASE WHEN assignment.version IS NOT NULL THEN jsonb_build_object('version',assignment.version,'ownerUserId',assignment."ownerUserId",
          'ownerName',concat_ws(' ',assignment_owner."firstName",assignment_owner."lastName"),'ownerActive',assignment_owner.status='ACTIVE') END AS assignment
      ${from} AND (${filter[queue]})
      ORDER BY CASE WHEN NOT (${active}) THEN 4 WHEN ${overdue} THEN 0 WHEN ${attention} THEN 1 WHEN ${dueSoon} THEN 2 ELSE 3 END,
        qualification."reviewDueOn" ASC NULLS LAST,s.name,s.id LIMIT ${SUPPLIER_QUALITY_PAGE_SIZE+1} OFFSET ${(page-1)*SUPPLIER_QUALITY_PAGE_SIZE}
    `);
    const [selected]=supplierId?await tx.$queryRaw<{id:string;supplierNumber:string;name:string;status:string}[]>`
      SELECT id,"supplierNumber",name,status FROM "Supplier" WHERE "organizationId"=${organizationId}::uuid AND id=${supplierId}::uuid
    `:[];
    const history=selected?await tx.$queryRaw<SupplierAssessment[]>(Prisma.sql`
      SELECT q.id,q.revision,q.disposition,q.evidence,q."reviewDueOn"::text,q."createdAt",${projection} AS "followUp"
      FROM "SupplierQualification" q WHERE q."organizationId"=${organizationId}::uuid AND q."supplierId"=${selected.id}::uuid
      ORDER BY q.revision DESC LIMIT 50
    `):[];
    const assignment=selected?await readSupplierAssignment(tx,organizationId,selected.id,canManage&&selected.status==="ACTIVE"):null;
    return {suppliers:suppliers.slice(0,SUPPLIER_QUALITY_PAGE_SIZE),hasNext:suppliers.length>SUPPLIER_QUALITY_PAGE_SIZE,counts,queue,observedOn,total:counts[queue],selected:selected??null,history,assignment,
      canManage,
      canLink:canLinkQualityFollowUp(context,"SUPPLIER_QUALIFICATION")};
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
}

export async function recordSupplierQualification(context:AuthorizationContext,input:AssessmentInput){
  const {organizationId,userId}=context;
  requireAuthorization(context,{organizationId,permission:"procurement.read"});
  requireAuthorization(context,{organizationId,permission:"procurement.manage"});
  const evidence=input.evidence.trim();
  const date=new Date(input.reviewDueOn+"T00:00:00Z");
  if(!Number.isInteger(input.expectedRevision)||input.expectedRevision<0||!["QUALIFIED","CONDITIONAL","NOT_QUALIFIED"].includes(input.disposition)||
    !evidence||evidence.length>2000||Number.isNaN(date.getTime())||date.toISOString().slice(0,10)!==input.reviewDueOn)
    throw new SupplierQualificationError("Record a valid disposition, supporting evidence, and review date.");
  return db.$transaction(async tx=>{
    const [supplier]=await tx.$queryRaw<{id:string;status:string}[]>`SELECT id,status FROM "Supplier"
      WHERE "organizationId"=${organizationId}::uuid AND id=${input.supplierId}::uuid FOR UPDATE`;
    if(!supplier||supplier.status!=="ACTIVE")throw new SupplierQualificationError("Select an active supplier in this laboratory.");
    const [latest]=await tx.$queryRaw<{revision:number}[]>`SELECT revision FROM "SupplierQualification"
      WHERE "organizationId"=${organizationId}::uuid AND "supplierId"=${supplier.id}::uuid ORDER BY revision DESC LIMIT 1`;
    if((latest?.revision??0)!==input.expectedRevision)throw new SupplierQualificationError("Supplier qualification has changed. Refresh before recording a new revision.");
    const revision=input.expectedRevision+1;
    const [record]=await tx.$queryRaw<{id:string;revision:number}[]>`INSERT INTO "SupplierQualification"
      ("organizationId","supplierId",revision,disposition,evidence,"reviewDueOn","recordedByUserId")
      VALUES (${organizationId}::uuid,${supplier.id}::uuid,${revision},${input.disposition},${evidence},${input.reviewDueOn}::date,${userId}::uuid)
      RETURNING id,revision`;
    await tx.auditEvent.create({data:{organizationId,actorUserId:userId,action:"SUPPLIER_QUALIFICATION_RECORDED",entityType:"SupplierQualification",entityId:record.id,
      reason:evidence,metadata:{supplierId:supplier.id,revision,disposition:input.disposition,reviewDueOn:input.reviewDueOn}}});
    return record;
  });
}
