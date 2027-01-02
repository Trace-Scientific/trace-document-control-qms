import {readFileSync} from "node:fs";
import {Prisma} from "@prisma/client";
import {describe,expect,it} from "vitest";
import type {AuthorizationContext} from "../security/authorization";
import {reportSourceCatalog,reportSourceKeys} from "./report-source-catalog";
import {allowedReportSources,allowedSourceSql,governedSourceQuery,requireReportSource} from "./report-source-access";
import {ReportingService,validateReportingParameters} from "./reporting";
import {verifiedReportSnapshot} from "./report-history";
import {sha256Json} from "./report-integrity";
const organizationId="00000000-0000-4000-8000-000000000001",userId="00000000-0000-4000-8000-000000000002";
const context=(...permissions:string[]):AuthorizationContext=>({organizationId,userId,userState:"ACTIVE",grants:permissions.map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))});
describe("approved reporting sources",()=>{
  it("keeps the append-only enum extension in sync with the UI and API catalog",()=>{
    const migration=readFileSync("prisma/migrations/20261231130000_governed_report_source_catalog/migration.sql","utf8");
    const added=Array.from(migration.matchAll(/ADD VALUE IF NOT EXISTS '([A-Z_]+)'/g),m=>m[1]);
    expect(added).toEqual(reportSourceKeys.slice(2));expect(added).toHaveLength(15);
  });
  it("requires organization-wide report AND source access; revoked and scoped grants fail closed",()=>{
    expect(allowedReportSources(context("report.read"))).toEqual([]);
    expect(allowedReportSources(context("quality_event.read"))).toEqual([]);
    expect(allowedReportSources(context("report.read","quality_event.read"))).toEqual(["QUALITY_EVENT_SUMMARY","CAPA_ACTION_SUMMARY","RISK_DISPOSITION_SUMMARY"]);
    const siteGrant={...context("report.read"),grants:[...context("report.read").grants,{permission:"training.read",scopeType:"SITE" as const,scopeId:userId}]};
    expect(allowedReportSources(siteGrant)).toEqual([]);
    expect(allowedReportSources(context("report.read","training.read"),userId)).toEqual([]);
    expect(()=>requireReportSource(context("report.read","training.read"),organizationId,"PERSONNEL_SUMMARY")).toThrow("Access denied");
    expect(allowedSourceSql(Prisma.sql`e."sourceKey"`,[]).sql).toBe("FALSE");
  });
  it("uses only bound tenant/status values and approved SQL identifiers on every source",()=>{
    for(const source of reportSourceKeys){
      const {statuses}=reportSourceCatalog[source],status=statuses[0];
      const query=governedSourceQuery(organizationId,source,status);
      expect(query.values).toEqual([organizationId,status]);
      expect(query.sql).toContain('GROUP BY status');expect(query.sql).toContain('"organizationId"');
      expect(query.sql).not.toContain(organizationId);
      expect(validateReportingParameters(source,{status})).toEqual({status});
      expect(()=>governedSourceQuery(organizationId,source,"invalid")).toThrow("Invalid report status");
      const result=[{status,count:3}];
      expect(verifiedReportSnapshot({reportCode:source,reportName:source,sourceKey:source,parameters:{status},result,rowCount:1,resultSha256:sha256Json(result)})).toMatchObject({representedCount:3});
    }
    expect(()=>governedSourceQuery(organizationId,"User" as never)).toThrow("Access denied");
  });
  it("aggregates only the latest tenant-correlated risk and supplier revision before applying the status filter",()=>{
    for(const key of ["RISK_DISPOSITION_SUMMARY","SUPPLIER_QUALIFICATION_SUMMARY"] as const){
      const sql=governedSourceQuery(organizationId,key,reportSourceCatalog[key].statuses[0]).sql;
      expect(sql).toContain("LATERAL");expect(sql).toContain('ORDER BY');
      expect(sql.indexOf("LIMIT 1")).toBeLessThan(sql.lastIndexOf("WHERE status="));
    }
    expect(governedSourceQuery(organizationId,"SUPPLIER_QUALIFICATION_SUMMARY").sql).toContain("UNASSESSED");
  });
  it("does not grant standard/custom setup from report.manage alone",async()=>{
    const manager=context("report.manage","report.read");
    await expect(new ReportingService().ensureStandardDefinition(manager,{organizationId,sourceKey:"PT_EVENT_SUMMARY"})).rejects.toThrow("Access denied");
    await expect(new ReportingService().createDefinition(manager,{organizationId,code:"PT",name:"PT",sourceKey:"PT_EVENT_SUMMARY"})).rejects.toThrow("Access denied");
  });
});
