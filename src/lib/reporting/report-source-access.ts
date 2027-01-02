import {Prisma} from "@prisma/client";
import {evaluateAuthorization,type AuthorizationContext} from "../security/authorization";
import {reportSourceCatalog,reportSourceKeys,isReportSourceKey,type ReportSourceKey} from "./report-source-catalog";

export function allowedReportSources(context:AuthorizationContext,organizationId=context.organizationId):ReportSourceKey[]{
  if(!evaluateAuthorization(context,{organizationId,permission:"report.read"}).allowed)return [];
  return reportSourceKeys.filter(key=>evaluateAuthorization(context,{organizationId,permission:reportSourceCatalog[key].permission}).allowed);
}

export function requireReportSource(context:AuthorizationContext,organizationId:string,source:unknown){
  if(!isReportSourceKey(source)||!allowedReportSources(context,organizationId).includes(source))throw new Error("Access denied");
}

/** Always use a fixed, server-owned column expression. No empty IN list and no
 * report definition/history metadata can leak when a module grant is revoked. */
export function allowedSourceSql(column:Prisma.Sql,sources:readonly ReportSourceKey[]){
  return sources.length?Prisma.sql`${column} IN (${Prisma.join(sources.map(source=>Prisma.sql`${source}::"ReportSourceKey"`))})`:Prisma.sql`FALSE`;
}

const base:Record<Exclude<ReportSourceKey,"RISK_DISPOSITION_SUMMARY"|"SUPPLIER_QUALIFICATION_SUMMARY">,{table:Prisma.Sql;state:Prisma.Sql;reference:Prisma.Sql;parent?:Prisma.Sql}>={
  QUALITY_EVENT_SUMMARY:{table:Prisma.sql`"QualityEvent"`,state:Prisma.sql`status`,reference:Prisma.sql`"eventNumber"`},
  EQUIPMENT_SUMMARY:{table:Prisma.sql`"Equipment"`,state:Prisma.sql`status`,reference:Prisma.sql`"equipmentNumber"`},
  DOCUMENT_SUMMARY:{table:Prisma.sql`"Document"`,state:Prisma.sql`"lifecycleState"`,reference:Prisma.sql`"documentNumber"`},
  RECORD_SUMMARY:{table:Prisma.sql`"QualityRecord"`,state:Prisma.sql`status`,reference:Prisma.sql`"recordNumber"`},
  PERSONNEL_SUMMARY:{table:Prisma.sql`"Employee"`,state:Prisma.sql`status`,reference:Prisma.sql`"employeeNumber"`},
  TRAINING_ASSIGNMENT_SUMMARY:{table:Prisma.sql`"TrainingAssignment"`,state:Prisma.sql`status`,reference:Prisma.sql`"id"`},
  CAPA_ACTION_SUMMARY:{table:Prisma.sql`"QualityCapaAction"`,state:Prisma.sql`status`,reference:Prisma.sql`"id"`,parent:Prisma.sql`"eventId"`},
  INTERNAL_AUDIT_SUMMARY:{table:Prisma.sql`"Audit"`,state:Prisma.sql`status`,reference:Prisma.sql`"auditNumber"`},
  AUDIT_FINDING_SUMMARY:{table:Prisma.sql`"AuditFinding"`,state:Prisma.sql`status`,reference:Prisma.sql`"findingNumber"`,parent:Prisma.sql`"auditId"`},
  MANAGEMENT_REVIEW_SUMMARY:{table:Prisma.sql`"ManagementReview"`,state:Prisma.sql`status`,reference:Prisma.sql`"reviewNumber"`},
  MANAGEMENT_ACTION_SUMMARY:{table:Prisma.sql`"ManagementReviewAction"`,state:Prisma.sql`status`,reference:Prisma.sql`"id"`,parent:Prisma.sql`"managementReviewId"`},
  PT_EVENT_SUMMARY:{table:Prisma.sql`"ProficiencyTestingEvent"`,state:Prisma.sql`status`,reference:Prisma.sql`"eventCode"`},
  VALIDATION_PROJECT_SUMMARY:{table:Prisma.sql`"ValidationProject"`,state:Prisma.sql`status`,reference:Prisma.sql`"projectNumber"`},
  MATERIAL_LOT_SUMMARY:{table:Prisma.sql`"MaterialLot"`,state:Prisma.sql`status`,reference:Prisma.sql`"lotNumber"`},
  QA_PLAN_SUMMARY:{table:Prisma.sql`"QaPlan"`,state:Prisma.sql`status`,reference:Prisma.sql`"planNumber"`},
};

/** Shared population for summary counts and current-record follow-up. Only
 * approved identifiers leave this projection; never include names, notes or
 * record contents. Risk and supplier state comes from the latest revision. */
export function governedSourceRows(organizationId:string,source:ReportSourceKey,status?:string){
  if(!isReportSourceKey(source))throw new Error("Access denied");
  if(status!==undefined&&!(reportSourceCatalog[source].statuses as readonly string[]).includes(status))throw new Error("Invalid report status");
  let rows:Prisma.Sql;
  if(source==="RISK_DISPOSITION_SUMMARY"){
    rows=Prisma.sql`SELECT r.id::text AS id,r."riskNumber"::text AS reference,NULL::text AS "parentId",latest.disposition::text AS status FROM "RiskRecord" r
      JOIN LATERAL (SELECT a.disposition FROM "RiskAssessment" a WHERE a."organizationId"=r."organizationId" AND a."riskId"=r.id
        ORDER BY a.revision DESC LIMIT 1) latest ON true WHERE r."organizationId"=${organizationId}::uuid`;
  }else if(source==="SUPPLIER_QUALIFICATION_SUMMARY"){
    rows=Prisma.sql`SELECT s.id::text AS id,s."supplierNumber"::text AS reference,NULL::text AS "parentId",COALESCE(latest.disposition,'UNASSESSED') AS status FROM "Supplier" s
      LEFT JOIN LATERAL (SELECT q.disposition FROM "SupplierQualification" q WHERE q."organizationId"=s."organizationId" AND q."supplierId"=s.id
        ORDER BY q.revision DESC LIMIT 1) latest ON true WHERE s."organizationId"=${organizationId}::uuid AND s.status='ACTIVE'`;
  }else{
    const {table,state,reference,parent}=base[source];
    rows=Prisma.sql`SELECT id::text AS id,${reference}::text AS reference,${parent??Prisma.sql`NULL`}::text AS "parentId",${state}::text AS status FROM ${table} WHERE "organizationId"=${organizationId}::uuid`;
  }
  return Prisma.sql`FROM (${rows}) approved ${status?Prisma.sql`WHERE status=${status}`:Prisma.empty}`;
}

export function governedSourceQuery(organizationId:string,source:ReportSourceKey,status?:string){
  return Prisma.sql`SELECT status,count(*)::int AS count ${governedSourceRows(organizationId,source,status)} GROUP BY status ORDER BY status`;
}
