import {Prisma} from "@prisma/client";
import {z} from "zod";
import {db} from "../db";
import {requireAuthorization,type AuthorizationContext} from "../security/authorization";
import {allowedReportSources,governedSourceRows} from "./report-source-access";
import {projectReportHistoryDetail,readJoinedReport} from "./report-history";
import {ReportingError} from "./reporting";
import type {ReportSourceKey} from "./report-source-catalog";

export const currentSourceInput=z.object({
  status:z.string().regex(/^[A-Z_]+$/).max(80),
  expectedResultSha256:z.string().regex(/^[a-f0-9]{64}$/),
  page:z.string().regex(/^[1-9][0-9]{0,5}$/).transform(Number).default(1),
}).strict();
export const currentSourcePageSize=50;
export type CurrentSourceRow={id:string;reference:string;status:string;href:string|null};
export type CurrentSourcePage={
  executionId:string;sourceKey:ReportSourceKey;status:string;storedCount:number;
  resultSha256:string;observedAt:Date;total:number;rows:CurrentSourceRow[];
  page:number;pageSize:number;hasMore:boolean;
};

// Only real, existing tenant-scoped record destinations. Child records must
// use the parent from the same database projection; never accept one from URL input.
export function currentSourceRecordHref(source:ReportSourceKey,id:string,parentId:string|null){
  const home=(parameters:Record<string,string>)=>"/?"+new URLSearchParams(parameters)+"#operational-workspaces";
  switch(source){
    case "DOCUMENT_SUMMARY":return "/?"+new URLSearchParams({documentRecord:id})+"#controlled-document-library";
    case "RECORD_SUMMARY":return home({inspectionTarget:"records",qualityRecord:id});
    case "PERSONNEL_SUMMARY":return home({inspectionTarget:"personnel",employeeRecord:id});
    case "QUALITY_EVENT_SUMMARY":return home({qualityEvent:id});
    case "CAPA_ACTION_SUMMARY":return parentId?home({qualityEvent:parentId,capaAction:id}):null;
    case "RISK_DISPOSITION_SUMMARY":return home({riskRecord:id});
    case "INTERNAL_AUDIT_SUMMARY":return home({audit:id});
    case "AUDIT_FINDING_SUMMARY":return parentId?home({audit:parentId,auditFinding:id}):null;
    case "MANAGEMENT_REVIEW_SUMMARY":return home({managementReview:id});
    case "MANAGEMENT_ACTION_SUMMARY":return parentId?home({managementReview:parentId,managementReviewAction:id}):null;
    case "PT_EVENT_SUMMARY":return home({ptEvent:id});
    case "VALIDATION_PROJECT_SUMMARY":return home({validationProject:id});
    case "EQUIPMENT_SUMMARY":return home({inspectionTarget:"equipment",equipmentRecord:id});
    case "TRAINING_ASSIGNMENT_SUMMARY":return home({inspectionTarget:"training",trainingAssignment:id});
    case "MATERIAL_LOT_SUMMARY":return home({inspectionTarget:"inventory",inventoryLot:id,inventoryLotWork:"1"});
    case "SUPPLIER_QUALIFICATION_SUMMARY":return home({inspectionTarget:"suppliers",supplierRecord:id});
    case "QA_PLAN_SUMMARY":return "/qa?"+new URLSearchParams({planId:id});
    default:return null;
  }
}

/** Follow-up is a new observation, not historic membership or an export.
 * Require both grants and the exact reviewed snapshot/group on every page. */
export async function readCurrentSourceRecords(context:AuthorizationContext,executionId:string,input:z.input<typeof currentSourceInput>):Promise<CurrentSourcePage>{
  requireAuthorization(context,{organizationId:context.organizationId,permission:"report.read"});
  const {status,expectedResultSha256,page}=currentSourceInput.parse(input);
  const offset=(page-1)*currentSourcePageSize,organizationId=context.organizationId;
  return db.$transaction(async tx=>{
    const joined=await readJoinedReport(tx,organizationId,executionId,allowedReportSources(context));
    if(!joined)throw new ReportingError("Report execution not found");
    const detail=projectReportHistoryDetail(joined);
    if(detail.integrity!=="VERIFIED"||detail.resultSha256!==expectedResultSha256)throw new ReportingError("Refresh the verified stored report before reviewing current records");
    const group=detail.result?.find(row=>row.status===status);
    if(!group)throw new ReportingError("Status group not present in the verified stored report");
    const scope=governedSourceRows(organizationId,detail.sourceKey,status);
    const [counts]=await tx.$queryRaw<{total:number;observedAt:Date}[]>(Prisma.sql`SELECT count(*)::int AS total,CURRENT_TIMESTAMP AS "observedAt" ${scope}`);
    const selected=await tx.$queryRaw<(Omit<CurrentSourceRow,"href">&{parentId:string|null})[]>(Prisma.sql`SELECT id,reference,status,"parentId" ${scope} ORDER BY id LIMIT ${currentSourcePageSize} OFFSET ${offset}`);
    const rows=selected.map(({id,reference,status,parentId})=>({id,reference,status,href:currentSourceRecordHref(detail.sourceKey,id,parentId)}));
    return {executionId,sourceKey:detail.sourceKey,status,storedCount:group.count,resultSha256:detail.resultSha256,
      ...counts,rows,page,pageSize:currentSourcePageSize,hasMore:offset+rows.length<counts.total};
  },{isolationLevel:"RepeatableRead"});
}
