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

const base:Record<Exclude<ReportSourceKey,"RISK_DISPOSITION_SUMMARY"|"SUPPLIER_QUALIFICATION_SUMMARY">,{table:Prisma.Sql;state:Prisma.Sql}>={
  QUALITY_EVENT_SUMMARY:{table:Prisma.sql`"QualityEvent"`,state:Prisma.sql`status`},
  EQUIPMENT_SUMMARY:{table:Prisma.sql`"Equipment"`,state:Prisma.sql`status`},
  DOCUMENT_SUMMARY:{table:Prisma.sql`"Document"`,state:Prisma.sql`"lifecycleState"`},
  RECORD_SUMMARY:{table:Prisma.sql`"QualityRecord"`,state:Prisma.sql`status`},
  PERSONNEL_SUMMARY:{table:Prisma.sql`"Employee"`,state:Prisma.sql`status`},
  TRAINING_ASSIGNMENT_SUMMARY:{table:Prisma.sql`"TrainingAssignment"`,state:Prisma.sql`status`},
  CAPA_ACTION_SUMMARY:{table:Prisma.sql`"QualityCapaAction"`,state:Prisma.sql`status`},
  INTERNAL_AUDIT_SUMMARY:{table:Prisma.sql`"Audit"`,state:Prisma.sql`status`},
  AUDIT_FINDING_SUMMARY:{table:Prisma.sql`"AuditFinding"`,state:Prisma.sql`status`},
  MANAGEMENT_REVIEW_SUMMARY:{table:Prisma.sql`"ManagementReview"`,state:Prisma.sql`status`},
  MANAGEMENT_ACTION_SUMMARY:{table:Prisma.sql`"ManagementReviewAction"`,state:Prisma.sql`status`},
  PT_EVENT_SUMMARY:{table:Prisma.sql`"ProficiencyTestingEvent"`,state:Prisma.sql`status`},
  VALIDATION_PROJECT_SUMMARY:{table:Prisma.sql`"ValidationProject"`,state:Prisma.sql`status`},
  MATERIAL_LOT_SUMMARY:{table:Prisma.sql`"MaterialLot"`,state:Prisma.sql`status`},
  QA_PLAN_SUMMARY:{table:Prisma.sql`"QaPlan"`,state:Prisma.sql`status`},
};

export function governedSourceQuery(organizationId:string,source:ReportSourceKey,status?:string){
  if(!isReportSourceKey(source))throw new Error("Access denied");
  if(status!==undefined&&!(reportSourceCatalog[source].statuses as readonly string[]).includes(status))throw new Error("Invalid report status");
  let rows:Prisma.Sql;
  if(source==="RISK_DISPOSITION_SUMMARY"){
    rows=Prisma.sql`SELECT latest.disposition::text AS status FROM "RiskRecord" r
      JOIN LATERAL (SELECT a.disposition FROM "RiskAssessment" a WHERE a."organizationId"=r."organizationId" AND a."riskId"=r.id
        ORDER BY a.revision DESC LIMIT 1) latest ON true WHERE r."organizationId"=${organizationId}::uuid`;
  }else if(source==="SUPPLIER_QUALIFICATION_SUMMARY"){
    rows=Prisma.sql`SELECT COALESCE(latest.disposition,'UNASSESSED') AS status FROM "Supplier" s
      LEFT JOIN LATERAL (SELECT q.disposition FROM "SupplierQualification" q WHERE q."organizationId"=s."organizationId" AND q."supplierId"=s.id
        ORDER BY q.revision DESC LIMIT 1) latest ON true WHERE s."organizationId"=${organizationId}::uuid AND s.status='ACTIVE'`;
  }else{
    const {table,state}=base[source];
    rows=Prisma.sql`SELECT ${state}::text AS status FROM ${table} WHERE "organizationId"=${organizationId}::uuid`;
  }
  return Prisma.sql`SELECT status,count(*)::int AS count FROM (${rows}) approved
    ${status?Prisma.sql`WHERE status=${status}`:Prisma.empty} GROUP BY status ORDER BY status`;
}
