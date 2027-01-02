import { describe,expect,it } from "vitest";
import { randomUUID } from "node:crypto";
import type { AuthorizationContext } from "../security/authorization";
import { allowedReadinessSources,canCaptureReadiness,readinessItemUrl,readinessSelection,readinessSources,readinessSourceInfo,requireReadinessSources,packetSchema,type ReadinessPacket } from "./inspection-readiness";
import { renderReadinessPacket } from "./inspection-readiness-packet";
import { sha256Json,stableJsonStringify } from "./report-integrity";
function context(...permissions:string[]):AuthorizationContext {
  return {organizationId:randomUUID(),userId:randomUUID(),userState:"ACTIVE",grants:permissions.map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};
}
describe("inspection readiness scope and reference integrity",()=>{
  it("requires report read, exact source organization-level grants and separate export permission",()=>{
    expect(allowedReadinessSources(context("quality_event.read"))).toEqual([]);
    const reader=context("report.read","quality_event.read");
    expect(allowedReadinessSources(reader)).toEqual(["QUALITY_CAPA","RISK"]);
    expect(canCaptureReadiness(reader)).toBe(false);
    expect(()=>requireReadinessSources(reader,["INVENTORY_QUALITY"])).toThrow("Access denied");
    expect(canCaptureReadiness(context("report.read","report.export","quality_event.read"))).toBe(true);
    const site={...reader,grants:reader.grants.map(g=>({...g,scopeType:"SITE" as const,scopeId:randomUUID()}))};
    expect(allowedReadinessSources(site)).toEqual([]);
    expect(allowedReadinessSources({...reader,userState:"SUSPENDED"})).toEqual([]);
  });
  it("filters the competency entitlement and forbids duplicate or unknown category selection",()=>{
    const full=context("report.read",...readinessSources.flatMap(key=>readinessSourceInfo[key].permissions));
    expect(allowedReadinessSources(full)).toEqual([...readinessSources]);
    expect(allowedReadinessSources(context("report.read","qa.read"))).toEqual(["QA_SCHEDULE"]);
    expect(allowedReadinessSources(context("report.read","qa.read","quality_event.read"))).toContain("QA");
    expect(allowedReadinessSources(context("report.read","personnel.read"))).toEqual(["PERSONNEL"]);
    expect(allowedReadinessSources(context("report.read","personnel.manage"))).toEqual([]);
    expect(allowedReadinessSources({...full,competencyEntitled:false})).not.toContain("COMPETENCY");
    expect(allowedReadinessSources({...full,competencyEntitled:false})).not.toContain("COMPETENCY_COVERAGE");
    expect(allowedReadinessSources(context("report.read","training.read"))).toEqual(["TRAINING","COMPETENCY"]);
    expect(allowedReadinessSources(context("report.read","training.read","personnel.read"))).toEqual(["TRAINING","COMPETENCY","PERSONNEL","COMPETENCY_COVERAGE"]);
    for(const selection of [[],["PT","PT"],["UNKNOWN"]])expect(readinessSelection.safeParse(selection).success).toBe(false);
    expect(()=>requireReadinessSources(full,["PT","PT"])).toThrow("Access denied");
  });
  const id=randomUUID(),parentId=randomUUID(),secondaryId=randomUUID();
  const item={id,parentId,secondaryId,reference:"<script>reference</script>",issue:"Open recall impact",dueOn:null,attention:true};
  it("builds exact, encoded internal record links without accepting arbitrary URL input",()=>{
    expect(readinessItemUrl("QUALITY_CAPA",item)).toContain("qualityEvent="+parentId);
    expect(readinessItemUrl("INVENTORY_QUALITY",item)).toContain("operationalSource=MATERIAL_RECALL_IMPACT&sourceId="+id);
    expect(readinessItemUrl("ACCREDITATION",item)).toContain("accreditationRequirement="+id);
    expect(readinessItemUrl("QA",item)).toContain("measurementId="+id);
    expect(readinessItemUrl("QA_SCHEDULE",{...item,secondaryId:null})).toBe("/qa?planId="+parentId+"&section=objectives&objectiveId="+id);
    expect(readinessItemUrl("QA_SCHEDULE",{...item,secondaryId:id,dueOn:"2024-12-31"})).toBe("/qa?planId="+parentId+"&section=indicators&indicatorId="+id+"&windowEnd=2024-12-31");
    expect(readinessItemUrl("INVENTORY_QUALITY",{...item,issue:"Quarantine awaiting disposition"})).toContain("inventoryLot="+id);
    expect(readinessItemUrl("INVENTORY_QUALITY",{...item,issue:"Lot accountability gap"})).toContain("inventoryLot="+id+"&inventoryLotWork=1");
    expect(readinessItemUrl("TRAINING",item)).toContain("inspectionTarget=training&trainingAssignment="+id);
    expect(readinessItemUrl("DOCUMENTS",item)).toBe("/?supervisorPeriodicReview="+id);
    expect(readinessItemUrl("COMPETENCY_COVERAGE",item)).toContain("inspectionTarget=competency-requirements&competencyProgram="+id+"&competencyEmployee="+parentId);
    expect(readinessItemUrl("COMPETENCY",item)).toContain("inspectionTarget=competency&competencyAssessment="+id);
    expect(readinessItemUrl("EQUIPMENT",{...item,issue:"Uncleared equipment compliance hold"})).toContain("equipmentRecord="+parentId+"&equipmentHold="+id);
    const schedule=readinessItemUrl("EQUIPMENT",{...item,id:parentId,issue:"Required calibration missing or overdue"});
    expect(schedule).toContain("equipmentRecord="+parentId);expect(schedule).not.toContain("equipmentHold");
    expect(readinessItemUrl("PERSONNEL",{...item,issue:"Expired credential"})).toContain("inspectionTarget=personnel-credentials&personnelCredential="+id);
    expect(readinessItemUrl("PERSONNEL",{...item,issue:"Expiring qualification"})).toContain("inspectionTarget=personnel-qualifications&personnelQualification="+id);
    expect(readinessItemUrl("SUPPLIERS",item)).toContain("supplierRecord="+id);
    expect(readinessItemUrl("AUDITS",item)).toContain("audit="+parentId+"&auditFinding="+id);
    expect(readinessItemUrl("QUALITY_CAPA",item)).toContain("capaAction="+id);
    expect(readinessItemUrl("QUALITY_CAPA",{...item,id:parentId})).not.toContain("capaAction");
  });
  it("escapes source identifiers in printable evidence and includes omission counts and digest",()=>{
    const packet:ReadinessPacket={schemaVersion:1,id,organizationId:randomUUID(),organizationName:"<img src=x onerror=alert(1)>",
      capturedAt:"2026-12-29T18:00:00.000Z",sourceKeys:["INVENTORY_QUALITY"],recordLimit:50,
      sections:[{source:"INVENTORY_QUALITY",total:51,overdue:0,byIssue:[{issue:"Open recall impact",count:51}],items:[item]}]};
    expect(packetSchema.safeParse(packet).success).toBe(true);
    const hash=sha256Json(packet),html=renderReadinessPacket(packet,hash);
    expect(html).not.toContain("<script>reference");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;reference");
    expect(html).toContain("50 references omitted by packet limit");
    expect(html).toContain(hash);
    expect(sha256Json(JSON.parse(stableJsonStringify(packet)))).toBe(hash);
  });
});
