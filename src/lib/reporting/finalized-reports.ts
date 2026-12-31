import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "../db";
import type { AuthorizationContext } from "../security/authorization";
import { requireAuthorization } from "../security/authorization";
import { sha256Json } from "./report-integrity";
import { projectReportHistoryDetail,readJoinedReport,verifiedReportSnapshot } from "./report-history";
import { allowedReportSources,allowedSourceSql } from "./report-source-access";
import type { ReportSourceKey } from "./reporting";
import { ReportingError } from "./reporting";

type FinalizedReportRow={id:string;reportExecutionId:string;reportCode:string;reportName:string;sourceKey:string;parameters:unknown;result:unknown;resultSha256:string;rowCount:number;finalizedAt:Date};

function csvEscape(value:unknown){
  let text=value===null||value===undefined?"":String(value);
  if(typeof value==="string"&&/^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/u.test(text))text="'"+text;
  return /[",\n\r]/.test(text)?`"${text.replaceAll('"','""')}"`:text;
}

function governedCsvHeaders(row:Record<string,unknown>):string[]{
  const keys=Object.keys(row);
  const preferred=["status","count"].filter(key=>keys.includes(key));
  const remaining=keys.filter(key=>!preferred.includes(key)).sort();
  return [...preferred,...remaining];
}

export function renderGovernedCsv(result:unknown):string{
  if(!Array.isArray(result))throw new ReportingError("Finalized report result is not tabular");
  if(result.length===0)return "status,count";
  if(result.some(row=>!row||typeof row!=="object"||Array.isArray(row)))throw new ReportingError("Finalized report result is not tabular");
  const rows=result as Array<Record<string,unknown>>;
  const headers=governedCsvHeaders(rows[0]);
  if(headers.length===0||rows.some(row=>Object.keys(row).some(key=>!headers.includes(key))||headers.some(key=>!(key in row))))throw new ReportingError("Finalized report result has inconsistent columns");
  return [headers.map(csvEscape).join(","),...rows.map(row=>headers.map(header=>csvEscape(row[header])).join(","))].join("\n");
}

export class FinalizedReportService{
  async finalizeExecution(context:AuthorizationContext,input:{organizationId:string;reportExecutionId:string;expectedResultSha256:string;reason:string}){
    requireAuthorization(context,{organizationId:input.organizationId,permission:"report.manage"});
    requireAuthorization(context,{organizationId:input.organizationId,permission:"report.read"});
    const reason=input.reason?.trim();
    if(!reason||reason.length>500||!(/^[a-f0-9]{64}$/).test(input.expectedResultSha256))throw new ReportingError("A reviewed digest and valid finalization reason are required");
    return db.$transaction(async tx=>{
      const execution=(await tx.$queryRaw<Array<{id:string;reportCode:string;reportName:string;sourceKey:ReportSourceKey;parameters:unknown;result:unknown;resultSha256:string;rowCount:number}>>(Prisma.sql`SELECT id,"reportCode","reportName","sourceKey"::text AS "sourceKey",parameters,result,"resultSha256","rowCount" FROM "ReportExecution" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.reportExecutionId}::uuid AND ${allowedSourceSql(Prisma.sql`"sourceKey"`,allowedReportSources(context,input.organizationId))} FOR SHARE`))[0];
      if(!execution)throw new ReportingError("Report execution not found");
      if(!verifiedReportSnapshot(execution))throw new ReportingError("Report execution integrity verification failed");
      if(input.expectedResultSha256!==execution.resultSha256)throw new ReportingError("Report execution changed or does not match the reviewed digest. Refresh and review again.");
      const finalizedDigest=sha256Json(execution.result);
      const row=(await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`INSERT INTO "FinalizedReport" ("organizationId","reportExecutionId","reportCode","reportName","sourceKey",parameters,result,"resultSha256","rowCount","finalizedByUserId") VALUES (${input.organizationId}::uuid,${execution.id}::uuid,${execution.reportCode},${execution.reportName},${execution.sourceKey}::"ReportSourceKey",${JSON.stringify(execution.parameters)}::jsonb,${JSON.stringify(execution.result)}::jsonb,${finalizedDigest},${execution.rowCount},${context.userId}::uuid) ON CONFLICT ("organizationId","reportExecutionId") DO NOTHING RETURNING id`))[0];
      if(!row)throw new ReportingError("Report execution is already finalized");
      await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:context.userId,action:"REPORT_FINALIZED",entityType:"FinalizedReport",entityId:row.id,reason,metadata:{reportExecutionId:execution.id,executionResultSha256:execution.resultSha256,resultSha256:finalizedDigest,rowCount:execution.rowCount}}});
      return row;
    });
  }

  async list(context:AuthorizationContext,organizationId:string){
    requireAuthorization(context,{organizationId,permission:"report.read"});
    return db.$queryRaw<FinalizedReportRow[]>(Prisma.sql`SELECT f.id,f."reportExecutionId",f."reportCode",f."reportName",f."sourceKey"::text AS "sourceKey",f.parameters,f.result,f."resultSha256",f."rowCount",f."finalizedAt" FROM "FinalizedReport" f JOIN "ReportExecution" e ON e."organizationId"=f."organizationId" AND e.id=f."reportExecutionId" AND e."sourceKey"=f."sourceKey" WHERE f."organizationId"=${organizationId}::uuid AND ${allowedSourceSql(Prisma.sql`e."sourceKey"`,allowedReportSources(context,organizationId))} ORDER BY f."finalizedAt" DESC LIMIT 100`);
  }

  async exportCsv(context:AuthorizationContext,input:{organizationId:string;finalizedReportId:string}){
    requireAuthorization(context,{organizationId:input.organizationId,permission:"report.export"});
    requireAuthorization(context,{organizationId:input.organizationId,permission:"report.read"});
    return db.$transaction(async tx=>{
      const joined=await readJoinedReport(tx,input.organizationId,input.finalizedReportId,allowedReportSources(context,input.organizationId),"finalized");
      if(!joined)throw new ReportingError("Finalized report not found");
      const report=projectReportHistoryDetail(joined);
      if(report.integrity!=="VERIFIED"||!report.result||!report.finalizedId||!report.finalizedResultSha256)
        throw new ReportingError("Finalized report integrity verification failed");
      const csv=renderGovernedCsv(report.result),sha256=createHash("sha256").update(csv).digest("hex");
      await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:context.userId,action:"REPORT_EXPORTED_CSV",entityType:"FinalizedReport",entityId:report.finalizedId,newHash:sha256,
        metadata:{reportExecutionId:report.id,resultSha256:report.finalizedResultSha256,rowCount:report.rowCount,format:"CSV",sha256}}});
      return{filename:report.reportCode.toLowerCase().replace(/[^a-z0-9_-]+/g,"-")+".csv",csv,sha256};
    });
  }
}
