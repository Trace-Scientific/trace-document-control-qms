import { NextRequest,NextResponse } from "next/server";
import { z } from "zod";
import { equipmentPageInput,equipmentPageSize } from "@/lib/equipment/register-scope";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { authenticateRequest,AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { canReadQualityFollowUp } from "@/lib/quality/source-follow-up";
import { requireAuthorization } from "@/lib/security/authorization";

type HistoryEntry={
  id:string;
  kind:"EVENT"|"LIFECYCLE"|"SERVICE"|"AUDIT";
  occurredAt:Date;
  label:string;
  summary:string;
  evidenceFileId:string|null;
};

export async function GET(request:NextRequest,{params}:{params:Promise<{equipmentId:string}>}){
  try{
    const context=await authenticateRequest(request);
    const equipmentId=z.uuid().parse((await params).equipmentId).toLowerCase();
    requireAuthorization(context,{organizationId:context.organizationId,permission:"equipment.read"});
    const query=request.nextUrl.searchParams;
    if([...query.keys()].some(key=>key!=="page"||query.getAll(key).length!==1))return NextResponse.json({error:"Invalid history page"},{status:422});
    const page=query.has("page")?equipmentPageInput.parse({page:query.get("page")}).page:null;
    const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",Vary:"Cookie"};
    const canReviewQuality=canReadQualityFollowUp(context,"EQUIPMENT_SERVICE");
    const union=Prisma.sql`
      SELECT e.id,'EVENT'::text AS kind,e."occurredAt",e."eventType"::text AS label,e.summary,e."evidenceFileId"
      FROM "EquipmentEvent" e
      WHERE e."organizationId"=${context.organizationId}::uuid AND e."equipmentId"=${equipmentId}::uuid
      UNION ALL
      SELECT s.id,'LIFECYCLE'::text AS kind,s."changedAt",('STATUS '||s."fromStatus"::text||' → '||s."toStatus"::text) AS label,s.reason,NULL::uuid AS "evidenceFileId"
      FROM "EquipmentStatusChange" s
      WHERE s."organizationId"=${context.organizationId}::uuid AND s."equipmentId"=${equipmentId}::uuid
      UNION ALL
      SELECT r.id,'SERVICE'::text AS kind,r."servicedAt",('SERVICE '||r.outcome::text) AS label,
        CASE WHEN r.provider IS NULL OR btrim(r.provider)='' THEN r.description ELSE r.description||' · Provider: '||r.provider END AS summary,
        r."evidenceFileId"
      FROM "EquipmentServiceRecord" r
      WHERE r."organizationId"=${context.organizationId}::uuid AND r."equipmentId"=${equipmentId}::uuid
      UNION ALL
      SELECT a.id,'AUDIT'::text AS kind,a."occurredAt",'SCHEDULE CORRECTED'::text AS label,
        a.reason||' · Calibration due: '||COALESCE(NULLIF(left(a.metadata->>'previousCalibrationDueAt',10),''),'—')||' → '||COALESCE(NULLIF(left(a.metadata->>'nextCalibrationDueAt',10),''),'—')||' · Maintenance due: '||COALESCE(NULLIF(left(a.metadata->>'previousMaintenanceDueAt',10),''),'—')||' → '||COALESCE(NULLIF(left(a.metadata->>'nextMaintenanceDueAt',10),''),'—') AS summary,
        NULL::uuid AS "evidenceFileId"
      FROM "AuditEvent" a
      WHERE a."organizationId"=${context.organizationId}::uuid AND a."entityType"='Equipment' AND a."entityId"=${equipmentId}::uuid AND a.action='EQUIPMENT_SCHEDULE_CORRECTED'
    `;
    return await db.$transaction(async tx=>{
      const equipment=await tx.$queryRaw<{id:string}[]>(Prisma.sql`SELECT id FROM "Equipment" WHERE "organizationId"=${context.organizationId}::uuid AND id=${equipmentId}::uuid LIMIT 1`);
      if(!equipment.length)return NextResponse.json({error:"Equipment not found"},{status:404,headers});
      if(page===null){
        const data=await tx.$queryRaw<HistoryEntry[]>(Prisma.sql`${union} ORDER BY "occurredAt" DESC,kind,id`);
        return NextResponse.json({data,canReviewQuality},{headers});
      }
      const [{total}]=await tx.$queryRaw<{total:number}[]>(Prisma.sql`SELECT count(*)::int AS total FROM (${union}) history`);
      const offset=(page-1)*equipmentPageSize;
      const rows=await tx.$queryRaw<HistoryEntry[]>(Prisma.sql`${union} ORDER BY "occurredAt" DESC,kind,id LIMIT ${equipmentPageSize} OFFSET ${offset}`);
      return NextResponse.json({data:{equipmentId,page,pageSize:equipmentPageSize,total,hasMore:offset+rows.length<total,
        rows:rows.map(({evidenceFileId,...entry})=>({...entry,hasEvidence:!!evidenceFileId})),canReviewQuality}},{headers});
    },{isolationLevel:"RepeatableRead"});
  }catch(error){
    if(error instanceof z.ZodError)return NextResponse.json({error:"Invalid equipment history request"},{status:422});
    if(error instanceof AuthenticationRequiredError)return NextResponse.json({error:"Authentication required"},{status:401});
    if(error instanceof Error&&error.message==="Access denied")return NextResponse.json({error:"Access denied"},{status:403});
    return NextResponse.json({error:"Equipment history operation failed"},{status:500});
  }
}
