import { PersonnelCredentialService } from "../personnel/credentials";
import { PrismaPersonnelCredentialStore } from "../personnel/credential-store";
import { PersonnelQualificationService } from "../personnel/qualifications";
import { PrismaPersonnelQualificationStore } from "../personnel/qualification-store";
import { listMyWork,listSupervisorWork } from "../workspace/my-work-store";
import { readAcknowledgmentOversight } from "../acknowledgments/oversight";
import { myWorkSources, type MyWorkFilter } from "../workspace/my-work";
import { listInspectionReadiness } from "../reporting/inspection-readiness-store";
import { captureInspectionReadinessPacket,exportInspectionReadinessPacket,listInspectionReadinessPackets } from "../reporting/inspection-readiness-packet";
import { readinessSources,readinessSourceInfo,readinessItemUrl } from "../reporting/inspection-readiness";
import { sha256Json } from "../reporting/report-integrity";
import { collectReviewSnapshot } from "../audits/management-review-snapshots";
import { RequirementAccountabilityService } from "../audits/requirement-accountability";
import { LotAccountabilityService } from "../inventory/lot-accountability";
import { InventoryService } from "../inventory/inventory";
import { PrismaInventoryStore } from "../inventory/inventory-store";
import { InventoryTraceabilityService } from "../inventory/inventory-traceability";
import { InventoryRecallControlService } from "../inventory/inventory-recall-controls";
import { listLotDispositionHistory } from "../inventory/lot-disposition-history";
import { listOperationalFollowUp } from "./operational-follow-up";
import { reviseSupplierAssignment } from "../inventory/supplier-qualification-assignment";
import { listSupplierQuality,recordSupplierQualification } from "../inventory/supplier-quality";
import { EquipmentComplianceService } from "../equipment/compliance";
import { PrismaEquipmentComplianceStore } from "../equipment/compliance-store";
import { PrismaEquipmentOperationsStore } from "../equipment/operations-store";
import { closeCompetencyRemediation,openCompetencyRemediation,readCompetencyRemediation } from "../training/competency-remediation";
import { RiskRegisterService } from "./risk-register";
import { initialRiskFilter,verifyRiskRegisterPage } from "./risk-register-scope";
import { PrismaRiskRegisterStore } from "./risk-register-store";
import { QualityFollowUpService } from "./source-follow-up";
import { PrismaQualityFollowUpStore } from "./source-follow-up-store";
import { linkRequirementSource, listRequirementSourceLinks, searchRequirementSources } from "../audits/requirement-source-links";
import { exportAccreditationInspectionPacket } from "../audits/accreditation-inspection-packet";
import { LaboratoryValidationService } from "../laboratory/validation";
import { LaboratoryTestMethodService } from "../laboratory/test-methods";
import { ProficiencyTestingService } from "../laboratory/proficiency-testing";
import { escalatePtEvent } from "../laboratory/proficiency-testing-quality-event";
import { findLinkedPtFile, listPtEvidenceFiles } from "../laboratory/proficiency-testing-evidence";
import { Prisma } from "@prisma/client";
import { qaScheduleAttentionQuery } from "../qa/schedule-attention-query";
import { expectedQaWindows,reviewQaMeasurementWindows,type QaFrequency } from "../qa/measurement-schedule";
import { getQaMeasurementSchedule } from "../qa/schedule-records";
import { listQaObjectiveRecords, recordQaObjectiveReview } from "../qa/objective-reviews";
import { AuditAccreditationService } from "../audits/accreditation";
import { getAuditRecord, listAccreditationWork, listProgramRequirements } from "../audits/accreditation-records";
import { exportAccreditationCoverage } from "../audits/accreditation-coverage-export";
import { RequirementEvidenceService } from "../audits/requirement-evidence";
import { findAccreditationFile } from "../audits/accreditation-files";
import { getManagementReview, listAssignedReviewActions, listManagementReviews, listManagementReviewOwners } from "../audits/management-review-records";
import { findReviewInputEvidence, listReviewEvidence } from "../audits/management-review-evidence";
import { ManagementReviewService } from "../audits/management-reviews";
import { PrismaDeliveryStore } from "../notifications/prisma-store";
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { exportQaInspectionEvidence } from "../qa/inspection-evidence";
import { exportQaPerformance, qaReportPeriod } from "../qa/performance-report";
import { listQaPerformance } from "../qa/performance";
import { listQaMeasurements, recordQaMeasurement } from "../qa/measurement-records";
import { initiateQaMeasurementQualityEvent } from "../qa/measurement-quality-event";
import type { AuthorizationContext } from "../security/authorization";
import { db } from "../db";
import { PrismaQualityCapaStore } from "./capa-store";
import { findQualityEvidenceFile } from "./evidence-download";
import { PrismaQualityEventStore } from "./events-store";
import { PrismaQualityClosureStore } from "./closure-store";
import { PrismaQualityInvestigationStore } from "./investigations-store";

import { PrismaQualityEventWorkspaceStore } from "./event-workspace-store";
import { QualityEventWorkspaceService, nextQualityStep } from "./event-workspace";

const enabled = process.env.RUN_DEMO_FIXTURE_INTEGRATION === "1";
const disposableUrl = "postgresql://trace_qms_test:local_integration_test_only@127.0.0.1:5433/trace_qms_integration_test?schema=public";

describe.skipIf(!enabled)("CAPA worklist in migrated PostgreSQL", () => {
  beforeAll(async () => {
    expect(process.env.DATABASE_URL).toBe(disposableUrl);
    const [identity] = await db.$queryRaw<{ name: string; username: string }[]>`
      SELECT current_database() AS name, current_user AS username
    `;
    expect(identity).toEqual({ name: "trace_qms_integration_test", username: "trace_qms_test" });
  });

  afterAll(async () => db.$disconnect());

  async function createTenant() {
    const organization = await db.organization.create({
      data: { loginCode: `capa-${randomUUID()}`, legalName: "Synthetic CAPA tenant", displayName: "Synthetic CAPA tenant" },
    });
    const owner = await db.user.create({
      data: { organizationId: organization.id, email: "capa@example.invalid", firstName: "Synthetic", lastName: "Owner" },
    });
    return { organizationId: organization.id, ownerId: owner.id };
  }

  type Tenant = Awaited<ReturnType<typeof createTenant>>;

  async function createEvent({ organizationId, ownerId }: Tenant, eventNumber: string, closed = false) {
    const [event] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "QualityEvent" ("organizationId", "eventNumber", "type", "severity", "status", "summary", "discoveredAt", "reportedByUserId")
      VALUES (${organizationId}::uuid, ${eventNumber}, 'NONCONFORMANCE', 'HIGH',
              ${closed ? "CLOSED" : "VERIFICATION"}::"QualityEventStatus", 'Synthetic event', CURRENT_TIMESTAMP, ${ownerId}::uuid)
      RETURNING "id"
    `;
    return event.id;
  }

  async function createAction({ organizationId, ownerId }: Tenant, eventId: string, description: string, completedAt: Date | null) {
    const [action] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "QualityCapaAction" ("organizationId", "eventId", "actionType", "description", "ownerUserId",
                                       "dueAt", "status", "completedAt", "completionEvidence", "createdByUserId")
      VALUES (${organizationId}::uuid, ${eventId}::uuid, 'CORRECTIVE', ${description}, ${ownerId}::uuid,
              '2026-11-01', ${completedAt ? "COMPLETED" : "OPEN"}::"QualityCapaActionStatus",
              ${completedAt}, ${completedAt ? "Synthetic completion evidence" : null}, ${ownerId}::uuid)
      RETURNING "id"
    `;
    return action.id;
  }

  async function recordCheck({ organizationId, ownerId }: Tenant, eventId: string, actionId: string, result: "PASS" | "FAIL", checkedAt = new Date()) {
    await db.$executeRaw`
      INSERT INTO "QualityEffectivenessCheck" ("organizationId", "eventId", "capaActionId", "result", "evidence", "checkedByUserId", "checkedAt")
      VALUES (${organizationId}::uuid, ${eventId}::uuid, ${actionId}::uuid, ${result}::"QualityEffectivenessResult",
              'Synthetic effectiveness evidence', ${ownerId}::uuid, ${checkedAt})
    `;
  }

  it("combines only current personal work across the authorized queues with bounded pages and current source authority",async()=>{
    const tenant=await createTenant(),foreign=await createTenant(),{organizationId,ownerId}=tenant;
    const otherUser=await db.user.create({data:{organizationId,email:"other-work@example.invalid",firstName:"Other",lastName:"Owner"}});
    const context:AuthorizationContext={organizationId,userId:ownerId,userState:"ACTIVE",grants:[
      "document.review.complete","document.acknowledge","quality_event.read","management_review.read","qa.read","audit.read","lab_test.read","equipment.read","procurement.read","inventory.read","accreditation.read","requirement_evidence.read",
    ].map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};
    const filter:MyWorkFilter={source:"ALL",priority:"ALL",search:"",page:1};
    const now=new Date("2026-12-29T20:00:00Z");
    const event=await createEvent(tenant,"QE-MY-WORK");
    const open=await createAction(tenant,event,"My open CAPA",null);
    const failed=await createAction(tenant,event,"My failed effectiveness",new Date("2026-12-10"));
    await recordCheck(tenant,event,failed,"FAIL");
    const passed=await createAction(tenant,event,"My passing effectiveness",new Date("2026-12-10"));
    await recordCheck(tenant,event,passed,"PASS");
    await createAction({organizationId,ownerId:otherUser.id},event,"OTHER-OWNER",null);
    const foreignEvent=await createEvent(foreign,"FOREIGN-WORK");
    await createAction(foreign,foreignEvent,"FOREIGN-OWNER",null);
    const docType=await db.documentType.create({data:{organizationId,code:"SOP-MYWORK",name:"Synthetic SOP"}});
    const doc=await db.document.create({data:{organizationId,documentTypeId:docType.id,documentNumber:"SOP-WORK",title:"Synthetic controlled document"}});
    const version=await db.documentVersion.create({data:{organizationId,documentId:doc.id,versionNumber:1,revisionLabel:"1",status:"EFFECTIVE",authoredByUserId:ownerId,effectiveAt:new Date("2026-01-01"),contentHash:"a".repeat(64),changeSummary:"Synthetic revision"}});
    await db.document.update({where:{id:doc.id},data:{currentVersionId:version.id}});
    const periodic=await db.documentReviewTask.create({data:{organizationId,documentId:doc.id,documentVersionId:version.id,assignedToUserId:ownerId,dueAt:new Date("2026-12-29T08:00:00Z")}});
    const ack=await db.acknowledgmentAssignment.create({data:{organizationId,documentId:doc.id,documentVersionId:version.id,assignedToUserId:ownerId,assignedByUserId:otherUser.id,dueAt:new Date("2026-12-28T08:00:00Z")}});
    await db.acknowledgmentAssignment.create({data:{organizationId,documentId:doc.id,documentVersionId:version.id,assignedToUserId:otherUser.id,assignedByUserId:ownerId}});
    const [employee]=await db.$queryRaw<{id:string}[]>`INSERT INTO "Employee" ("organizationId","employeeNumber","firstName","lastName") VALUES (${organizationId}::uuid,'WORK-EMP','Synthetic','Employee') RETURNING id`;
    const [course]=await db.$queryRaw<{id:string}[]>`INSERT INTO "TrainingCourse" ("organizationId",code,title) VALUES (${organizationId}::uuid,'WORK-TR','Synthetic training') RETURNING id`;
    await db.$executeRaw`INSERT INTO "TrainingEmployeeUserLink" ("organizationId","employeeId","userId","createdByUserId") VALUES (${organizationId}::uuid,${employee.id}::uuid,${ownerId}::uuid,${otherUser.id}::uuid)`;
    const [training]=await db.$queryRaw<{id:string}[]>`INSERT INTO "TrainingAssignment" ("organizationId","employeeId","courseId","assignedAt","dueAt","createdByUserId") VALUES (${organizationId}::uuid,${employee.id}::uuid,${course.id}::uuid,'2026-12-01','2026-12-29',${otherUser.id}::uuid) RETURNING id`;
    const [review]=await db.$queryRaw<{id:string}[]>`INSERT INTO "ManagementReview" ("organizationId","reviewNumber",title,"createdByUserId",status,"startedAt") VALUES (${organizationId}::uuid,'MR-WORK','Synthetic review',${otherUser.id}::uuid,'IN_PROGRESS',CURRENT_TIMESTAMP) RETURNING id`;
    const [followUp]=await db.$queryRaw<{id:string}[]>`INSERT INTO "ManagementReviewAction" ("organizationId","managementReviewId",description,"ownerUserId","createdByUserId") VALUES (${organizationId}::uuid,${review.id}::uuid,'My review follow-up',${ownerId}::uuid,${otherUser.id}::uuid) RETURNING id`;
    const work=await listMyWork(context,filter,now);
    expect(work.availableSources).toEqual([...myWorkSources]);
    expect(work.total).toBe(6);
    expect(work.sourceCounts).toEqual({TRAINING:1,PERIODIC_REVIEW:1,ACKNOWLEDGMENT:1,CAPA:2,MANAGEMENT_REVIEW:1});
    expect(work.priorityCounts).toEqual({OVERDUE:2,ATTENTION:1,DUE_SOON:2,UPCOMING:1});
    expect(work.items).toEqual(expect.arrayContaining([
      expect.objectContaining({id:open,priority:"OVERDUE",parentId:event}),
      expect.objectContaining({id:failed,priority:"ATTENTION",dueOn:null}),
      expect.objectContaining({id:periodic.id,priority:"DUE_SOON"}),
      expect.objectContaining({id:ack.id,priority:"OVERDUE"}),
      expect.objectContaining({id:training.id,priority:"DUE_SOON"}),
      expect.objectContaining({id:followUp.id,priority:"UPCOMING",parentId:review.id}),
    ]));
    expect(JSON.stringify(work)).not.toContain("OTHER-OWNER");
    expect(JSON.stringify(work)).not.toContain("FOREIGN");
    expect(work.items.map(item=>item.id)).not.toContain(passed);
    expect((await listMyWork(context,{...filter,search:"sop-work"},now)).matched).toBe(2);
    expect((await listMyWork(context,{...filter,priority:"ATTENTION"},now)).items.map(item=>item.id)).toEqual([failed]);
    const learner={...context,grants:[]};
    expect((await listMyWork(learner,filter,now)).items.map(item=>item.id)).toEqual([training.id]);
    const scoped={...context,grants:context.grants.map(grant=>({...grant,scopeType:"SITE" as const,scopeId:randomUUID()}))};
    expect((await listMyWork(scoped,filter,now)).availableSources).toEqual(["TRAINING"]);
    await expect(listMyWork(scoped,{...filter,source:"CAPA"},now)).rejects.toThrow("Access denied");
    await expect(listMyWork({...context,userState:"SUSPENDED"},filter,now)).rejects.toThrow("Access denied");
    const another=await listMyWork({...context,userId:otherUser.id},filter,now);
    expect(another.items.some(item=>item.id===open||item.id===training.id)).toBe(false);
    expect(another.items.some(item=>item.title==="OTHER-OWNER")).toBe(true);
    // A bound passing attempt is still an outstanding training assignment, but
    // awaits manager verification rather than being offered as next learner work.
    const [waitCourse]=await db.$queryRaw<{id:string}[]>`INSERT INTO "TrainingCourse" ("organizationId",code,title) VALUES (${organizationId}::uuid,'WORK-WAIT','Synthetic verification course') RETURNING id`;
    const [publication]=await db.$queryRaw<{id:string}[]>`
      WITH approved AS (
        INSERT INTO "TrainingCourseReview" ("organizationId","courseId","draftRevision",status,"submittedByUserId","decidedByUserId","decidedAt")
        VALUES (${organizationId}::uuid,${waitCourse.id}::uuid,1,'APPROVED',${ownerId}::uuid,${otherUser.id}::uuid,CURRENT_TIMESTAMP) RETURNING id
      )
      INSERT INTO "TrainingCoursePublishedVersion" ("organizationId","courseId",version,"reviewId",content,"publishedByUserId")
      SELECT ${organizationId}::uuid,${waitCourse.id}::uuid,1,id,'{}'::jsonb,${otherUser.id}::uuid FROM approved RETURNING id`;
    const [waitAssignment]=await db.$queryRaw<{id:string}[]>`INSERT INTO "TrainingAssignment"
      ("organizationId","employeeId","courseId","publishedVersionId","assignedAt","dueAt","createdByUserId")
      VALUES (${organizationId}::uuid,${employee.id}::uuid,${waitCourse.id}::uuid,${publication.id}::uuid,'2026-12-01','2026-12-20',${otherUser.id}::uuid) RETURNING id`;
    await db.$executeRaw`INSERT INTO "TrainingAssessmentAttempt"
      ("organizationId","assignmentId","employeeId","courseId","publishedVersionId","submittedByUserId",answers,"questionCount","correctCount","scorePercent","passingScorePercent",passed)
      VALUES (${organizationId}::uuid,${waitAssignment.id}::uuid,${employee.id}::uuid,${waitCourse.id}::uuid,${publication.id}::uuid,${ownerId}::uuid,'[0]'::jsonb,1,1,100,80,true)`;
    expect((await listMyWork(learner,{...filter,priority:"WAITING"},now)).items).toMatchObject([{id:waitAssignment.id,stage:"Passed; awaiting manager verification",dueOn:"2026-12-20"}]);

    const supervisor={...context,grants:["training.read","training.manage","document.read","document.review.manage","document.distribute","quality_event.read","quality_event.manage","management_review.read","management_review.manage","personnel.read"].map(permission=>({permission,scopeType:"ORGANIZATION" as const,scopeId:null}))};
    const exactAck=await readAcknowledgmentOversight(supervisor,ack.id);
    expect(exactAck).toMatchObject({assignmentId:ack.id,documentVersionId:version.id,documentNumber:"SOP-WORK",revisionLabel:"1",dueAt:"2026-12-28T08:00:00.000Z"});
    expect(await readAcknowledgmentOversight({...supervisor,organizationId:foreign.organizationId},ack.id)).toBeNull();
    expect(await readAcknowledgmentOversight(supervisor,randomUUID())).toBeNull();
    await expect(readAcknowledgmentOversight(context,ack.id)).rejects.toThrow("Access denied");
    await expect(readAcknowledgmentOversight({...supervisor,grants:supervisor.grants.map(g=>({...g,scopeType:"SITE",scopeId:randomUUID()}))},ack.id)).rejects.toThrow("Access denied");
    const oversight=await listSupervisorWork(supervisor,filter,now);
    expect(oversight.total).toBe(9);
    expect(oversight.items).toEqual(expect.arrayContaining([
      expect.objectContaining({id:training.id,owner:"Synthetic Employee"}),
      expect.objectContaining({title:"OTHER-OWNER",owner:"Other Owner"}),
      expect.objectContaining({id:waitAssignment.id,priority:"WAITING"}),
    ]));
    expect(JSON.stringify(oversight)).not.toContain("FOREIGN");
    expect((await listSupervisorWork(supervisor,{...filter,search:"Other Owner"},now)).matched).toBe(2);
    expect((await listSupervisorWork(supervisor,{...filter,employeeId:employee.id},now)).total).toBe(7);
    const site=await db.site.create({data:{organizationId,name:"Work site"}});
    const department=await db.department.create({data:{organizationId,siteId:site.id,name:"Work department"}});
    const otherSite=await db.site.create({data:{organizationId,name:"Different site"}});
    const otherDepartment=await db.department.create({data:{organizationId,siteId:otherSite.id,name:"Different department"}});
    const [job]=await db.$queryRaw<{id:string}[]>`INSERT INTO "JobDescription" ("organizationId",code,title) VALUES (${organizationId}::uuid,'WORK-JOB','Supervisor fixture') RETURNING id`;
    await db.$executeRaw`INSERT INTO "EmployeeJobAssignment" ("organizationId","employeeId","jobDescriptionId","siteId","departmentId","assignedAt","createdByUserId") VALUES
      (${organizationId}::uuid,${employee.id}::uuid,${job.id}::uuid,${site.id}::uuid,${department.id}::uuid,'2026-01-01',${ownerId}::uuid),
      (${organizationId}::uuid,${employee.id}::uuid,${job.id}::uuid,${otherSite.id}::uuid,${otherDepartment.id}::uuid,'2026-01-01',${ownerId}::uuid)`;
    const sitePage=await listSupervisorWork(supervisor,{...filter,siteId:site.id,departmentId:department.id},now);
    expect(sitePage.total).toBe(7);
    expect(sitePage.sourceCounts).toEqual({TRAINING:2,PERIODIC_REVIEW:1,ACKNOWLEDGMENT:1,CAPA:2,MANAGEMENT_REVIEW:1});
    expect(sitePage.priorityCounts.WAITING).toBe(1);
    expect((await listSupervisorWork(supervisor,{...filter,siteId:site.id,departmentId:otherDepartment.id},now)).total).toBe(0);
    expect((await listSupervisorWork(supervisor,{...filter,employeeId:randomUUID()},now)).total).toBe(0);
    for(const scopeType of ["SITE","DEPARTMENT"] as const){
      await expect(listSupervisorWork({...supervisor,grants:supervisor.grants.map(g=>({...g,scopeType,scopeId:scopeType==="SITE"?site.id:department.id}))},filter,now)).rejects.toThrow("Access denied");
    }
    expect((await listMyWork(context,filter,now)).total).toBe(7);
    expect((await listMyWork(context,filter,now)).items.every(item=>!("owner" in item))).toBe(true);

    // Pagination is across the complete authorized filtered register, not a client-side sample.
    await db.$executeRaw`INSERT INTO "QualityCapaAction" ("organizationId","eventId","actionType","description","ownerUserId","dueAt","createdByUserId")
      SELECT ${organizationId}::uuid,${event}::uuid,'CORRECTIVE','Page item '||n,${ownerId}::uuid,'2026-12-30',${otherUser.id}::uuid FROM generate_series(1,26) n`;
    const one=await listMyWork(context,{...filter,source:"CAPA"},now),two=await listMyWork(context,{...filter,source:"CAPA",page:2},now);
    expect([one.matched,one.items.length,two.items.length]).toEqual([28,25,3]);
    expect(new Set([...one.items,...two.items].map(r=>r.id)).size).toBe(28);
    const supOne=await listSupervisorWork(supervisor,{...filter,source:"CAPA"},now),supTwo=await listSupervisorWork(supervisor,{...filter,source:"CAPA",page:2},now);
    expect([supOne.matched,supOne.items.length,supTwo.items.length]).toEqual([29,25,4]);
    expect(new Set([...supOne.items,...supTwo.items].map(r=>r.id)).size).toBe(29);
    await recordCheck(tenant,event,failed,"PASS");
    expect((await listMyWork(context,{...filter,priority:"ATTENTION"},now)).matched).toBe(0);
    await db.acknowledgmentAssignment.update({where:{id:ack.id},data:{status:"CANCELLED"}});
    expect(await readAcknowledgmentOversight(supervisor,ack.id)).toBeNull();
  },60000);

  it("keeps supplier qualification ownership, review deadlines and evidence consistent across work queues and snapshots",async()=>{
    const tenant=await createTenant(),foreign=await createTenant(),{organizationId,ownerId}=tenant;
    await db.user.update({where:{id:ownerId},data:{status:"ACTIVE"}});
    await db.user.update({where:{id:foreign.ownerId},data:{status:"ACTIVE"}});
    const next=await db.user.create({data:{organizationId,email:"supplier-assign-next@example.invalid",firstName:"Synthetic",lastName:"Reviewer",status:"ACTIVE"}});
    const unavailable=await db.user.create({data:{organizationId,email:"supplier-assign-disabled@example.invalid",firstName:"Synthetic",lastName:"Unavailable",status:"INACTIVE"}});
    const grants=(...keys:string[])=>keys.map(permission=>({permission,scopeType:"ORGANIZATION" as const,scopeId:null}));
    const context:AuthorizationContext={organizationId,userId:ownerId,userState:"ACTIVE",
      grants:grants("procurement.read","procurement.manage","report.read","management_review.manage","management_review.read")};
    const reader={...context,grants:grants("procurement.read","report.read")},managerOnly={...context,grants:grants("procurement.manage")};
    const other={...context,organizationId:foreign.organizationId,userId:foreign.ownerId};
    const make=async(t:Tenant,number:string)=>{
      const [row]=await db.$queryRaw<{id:string}[]>`INSERT INTO "Supplier" ("organizationId","supplierNumber",name,"createdByUserId")
        VALUES (${t.organizationId}::uuid,${number},'Synthetic supplier',${t.ownerId}::uuid) RETURNING id`;return row.id;
    };
    const unassessed=await make(tenant,"SUP-UNASSESSED"),overdue=await make(tenant,"SUP-OVERDUE"),
      upcoming=await make(tenant,"SUP-UPCOMING"),future=await make(tenant,"SUP-FUTURE"),
      inactive=await make(tenant,"SUP-INACTIVE"),foreignId=await make(foreign,"SUP-FOREIGN");
    const [clock]=await db.$queryRaw<{today:Date;soon:Date}[]>`SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date AS today,((CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date+5) AS soon`;
    const now=clock.today,soon=clock.soon.toISOString().slice(0,10);
    const assess=(supplierId:string,disposition:"QUALIFIED"|"CONDITIONAL"|"NOT_QUALIFIED",reviewDueOn:string,expectedRevision=0)=>recordSupplierQualification(context,
      {supplierId,disposition,reviewDueOn,expectedRevision,evidence:"Private supplier qualification evidence"});
    await assess(overdue,"CONDITIONAL","2000-01-01");
    await assess(upcoming,"QUALIFIED",soon);
    await assess(future,"QUALIFIED","2099-01-01");
    const assign=(supplierId:string,ownerUserId:string=ownerId,expectedVersion=0)=>reviseSupplierAssignment(context,{supplierId,ownerUserId,expectedVersion,reason:"Private synthetic assignment reason"});
    await expect(reviseSupplierAssignment(reader,{supplierId:overdue,ownerUserId:ownerId,expectedVersion:0,reason:"No management authority"})).rejects.toThrow("Access denied");
    await expect(reviseSupplierAssignment(managerOnly,{supplierId:overdue,ownerUserId:ownerId,expectedVersion:0,reason:"No read authority"})).rejects.toThrow("Access denied");
    await expect(assign(foreignId)).rejects.toThrow("active supplier");
    await expect(assign(overdue,foreign.ownerId)).rejects.toThrow("active user");
    await expect(assign(overdue,unavailable.id)).rejects.toThrow("active user");
    const initial=await assign(overdue);expect(initial.version).toBe(1);
    await assign(upcoming);await assign(inactive);
    await db.$executeRaw`UPDATE "Supplier" SET status='INACTIVE' WHERE "organizationId"=${organizationId}::uuid AND id=${inactive}::uuid`;
    await expect(assign(inactive,next.id,1)).rejects.toThrow("active supplier");
    await expect(assign(overdue,ownerId,1)).rejects.toThrow("different accountable owner");
    const filter:MyWorkFilter={source:"SUPPLIER_QUALIFICATION",priority:"ALL",search:"",page:1};
    const owned=await listMyWork(reader,filter,now);
    expect(owned.total).toBe(2);
    expect(owned.items).toEqual(expect.arrayContaining([
      expect.objectContaining({id:overdue,priority:"OVERDUE",dueOn:"2000-01-01",stage:expect.stringContaining("Conditional supplier")}),
      expect.objectContaining({id:upcoming,priority:"UPCOMING",dueOn:soon,stage:expect.stringContaining("Review due within 30 days")})]));
    const all=await listSupervisorWork(context,filter,now);
    expect(all.total).toBe(4);expect(all.items.map(row=>row.id).sort()).toEqual([unassessed,overdue,upcoming,future].sort());
    expect(all.items.find(row=>row.id===unassessed)).toMatchObject({priority:"ATTENTION",stage:expect.stringContaining("Assignment required")});
    expect(all.items.find(row=>row.id===future)).toMatchObject({priority:"ATTENTION"});
    expect(JSON.stringify(all)).not.toMatch(/Private supplier qualification evidence|Private synthetic assignment reason|SUP-FOREIGN/);
    await expect(listSupervisorWork(reader,filter,now)).rejects.toThrow("Access denied");
    expect((await listMyWork({...reader,userId:next.id},filter,now)).total).toBe(0);
    const view=await listSupplierQuality(reader,"",overdue,1);
    expect(view.observedOn).toBe(now.toISOString().slice(0,10));
    expect(view.counts).toEqual({ALL:5,ATTENTION:3,OVERDUE:1,DUE_SOON:1,UNASSESSED:1,CONDITIONAL:1,NOT_QUALIFIED:0,OWNER_GAP:2,MINE:2,INACTIVE:1});
    expect(view.total).toBe(5);
    expect(view.suppliers[0].id).toBe(overdue);
    const queues=[["ATTENTION",[unassessed,overdue,future]],["OVERDUE",[overdue]],["DUE_SOON",[upcoming]],
      ["UNASSESSED",[unassessed]],["CONDITIONAL",[overdue]],["NOT_QUALIFIED",[]],["OWNER_GAP",[unassessed,future]],
      ["MINE",[overdue,upcoming]],["INACTIVE",[inactive]]] as const;
    for(const [queue,expected] of queues){
      const result=await listSupplierQuality(reader,"",undefined,1,queue);
      expect(result.queue).toBe(queue);
      expect(result.total).toBe(expected.length);
      expect(result.suppliers.map(row=>row.id).sort()).toEqual([...expected].sort());
      expect(result.counts).toEqual(view.counts);
    }
    const exact=await listSupplierQuality(reader,"SUP-UPCOMING",overdue,1,"DUE_SOON");
    expect(exact.suppliers.map(row=>row.id)).toEqual([upcoming]);
    expect(exact.counts.ALL).toBe(1);
    expect(exact.selected?.id).toBe(overdue); // Exact deep links are not silently replaced by the current filter.
    expect(exact.history[0].revision).toBe(1);
    const foreignRegister=await listSupplierQuality(other,"SUP-OVERDUE",overdue,1,"ALL");
    expect(foreignRegister.total).toBe(0);expect(foreignRegister.selected).toBeNull();expect(foreignRegister.history).toEqual([]);
    await expect(listSupplierQuality(managerOnly,"",undefined,1,"ATTENTION")).rejects.toThrow("Access denied");
    expect(view.assignment?.history).toMatchObject([{version:1,ownerUserId:ownerId,ownerActive:true}]);
    expect(view.assignment?.owners).toEqual([]);
    expect(view.suppliers.find(row=>row.id===overdue)?.assignment).toMatchObject({version:1,ownerUserId:ownerId});
    expect((await listSupplierQuality(context,"",overdue,1)).assignment?.owners.map(u=>u.id)).toEqual(expect.arrayContaining([ownerId,next.id]));
    expect((await listSupplierQuality(context,"",overdue,1)).assignment?.owners.map(u=>u.id)).not.toContain(unavailable.id);
    expect((await listSupplierQuality(other,"",overdue,1)).assignment).toBeNull();
    const readiness=(await listInspectionReadiness(reader,"SUPPLIERS")).sections[0];
    expect(readiness.total).toBe(4);expect(readiness.overdue).toBe(1);
    expect(readiness.items).toEqual(expect.arrayContaining([
      expect.objectContaining({id:unassessed,issue:"Supplier not assessed"}),
      expect.objectContaining({id:overdue,issue:"Overdue qualification review"}),
      expect.objectContaining({id:upcoming,issue:"Supplier qualification review due within 30 days"}),
      expect.objectContaining({id:future,issue:"Supplier qualification accountability gap"})]));
    expect((await collectReviewSnapshot(db,reader,"SUPPLIERS")).metrics).toEqual({
      "Active suppliers":4,"Suppliers not assessed":1,"Conditional suppliers":1,"Not-qualified suppliers":0,
      "Overdue supplier qualification reviews":1,"Supplier reviews due within 30 days":1,"Suppliers needing owner assignment":2,"Distinct suppliers needing attention":3});
    await expect(collectReviewSnapshot(db,managerOnly,"SUPPLIERS")).rejects.toThrow("Access denied");
    const reviewService=new ManagementReviewService(),review=await reviewService.createReview(context,{organizationId,reviewNumber:"MR-SUPPLIERS",title:"Synthetic supplier review"});
    const recorded=await reviewService.addSourceSnapshot(context,{managementReviewId:review.id,source:"SUPPLIERS"});
    expect(recorded.created).toBe(true);
    expect(await reviewService.addSourceSnapshot(context,{managementReviewId:review.id,source:"SUPPLIERS"})).toMatchObject({id:recorded.id,created:false});
    expect((await getManagementReview(context,review.id))?.inputs).toMatchObject([{id:recorded.id,snapshotSource:"SUPPLIERS"}]);
    const outcomes=await Promise.allSettled([assign(overdue,next.id,1),assign(overdue,next.id,1)]);
    expect(outcomes.filter(result=>result.status==="fulfilled")).toHaveLength(1);
    expect(outcomes.filter(result=>result.status==="rejected")).toHaveLength(1);
    expect((await listMyWork(reader,filter,now)).items.map(row=>row.id)).toEqual([upcoming]);
    expect((await listMyWork({...reader,userId:next.id},filter,now)).items).toMatchObject([{id:overdue}]);
    await expect(assign(overdue,ownerId,1)).rejects.toThrow("changed");
    await db.user.update({where:{id:next.id},data:{status:"INACTIVE"}});
    expect((await listMyWork({...reader,userId:next.id},filter,now)).total).toBe(0);
    expect((await listSupervisorWork(context,filter,now)).items.find(row=>row.id===overdue)?.stage).toContain("Owner unavailable");
    expect((await listSupplierQuality(reader,"",undefined,1,"OWNER_GAP")).suppliers.map(row=>row.id)).toContain(overdue);
    expect((await listSupplierQuality({...reader,userId:next.id},"",undefined,1,"MINE")).total).toBe(0);

    expect((await listSupplierQuality(context,"",overdue,1)).assignment?.history).toMatchObject([
      {version:2,ownerUserId:next.id,ownerActive:false},{version:1,ownerUserId:ownerId}]);
    await assign(overdue,ownerId,2);
    await assess(overdue,"QUALIFIED","2099-01-01",1);
    expect((await listMyWork(reader,filter,now)).items.find(row=>row.id===overdue)).toMatchObject({priority:"UPCOMING",dueOn:"2099-01-01"});
    expect((await listInspectionReadiness(reader,"SUPPLIERS")).sections[0].items.map(row=>row.id)).not.toContain(overdue);
    await expect(db.$executeRaw`UPDATE "SupplierQualificationAssignment" SET reason='Overwrite' WHERE "supplierId"=${overdue}::uuid`).rejects.toThrow();
    await expect(db.$executeRaw`DELETE FROM "SupplierQualificationAssignment" WHERE "supplierId"=${overdue}::uuid`).rejects.toThrow();
    await expect(db.$executeRaw`INSERT INTO "SupplierQualificationAssignment" ("organizationId","supplierId",version,"ownerUserId","actorUserId",reason)
      VALUES (${organizationId}::uuid,${overdue}::uuid,4,${foreign.ownerId}::uuid,${ownerId}::uuid,'Cross tenant')`).rejects.toThrow();
    expect(await db.auditEvent.count({where:{organizationId,entityId:overdue,action:"SUPPLIER_QUALIFICATION_ASSIGNMENT_REVISED"}})).toBe(3);
    expect((await listSupplierQuality(reader,"",overdue,1)).history.map(row=>row.revision)).toEqual([2,1]);
    expect((await listSupplierQuality(reader,"",inactive,1)).selected?.status).toBe("INACTIVE");
    expect((await listSupplierQuality(reader,"",undefined,1,"OVERDUE")).total).toBe(0);
    expect((await listSupplierQuality(reader,"",undefined,1,"CONDITIONAL")).total).toBe(0);
    await db.$executeRaw`INSERT INTO "Supplier" ("organizationId","supplierNumber",name,"createdByUserId")
      SELECT ${organizationId}::uuid,'SUP-PAGE-'||lpad(n::text,3,'0'),'Identical supplier name',${ownerId}::uuid FROM generate_series(1,51) n`;
    const first=await listSupplierQuality(reader,"SUP-PAGE",undefined,1,"UNASSESSED");
    const second=await listSupplierQuality(reader,"SUP-PAGE",first.suppliers[0].id,2,"UNASSESSED");
    expect(first).toMatchObject({total:51,hasNext:true,counts:{ALL:51,UNASSESSED:51,ATTENTION:51,OWNER_GAP:51}});
    expect(second).toMatchObject({total:51,hasNext:false,selected:{id:first.suppliers[0].id}});
    expect(first.suppliers).toHaveLength(50);expect(second.suppliers).toHaveLength(1);
    expect(new Set([...first.suppliers,...second.suppliers].map(row=>row.id)).size).toBe(51);
    const todayId=await make(tenant,"SUP-BOUNDARY-TODAY"),lastId=await make(tenant,"SUP-BOUNDARY-LAST"),laterId=await make(tenant,"SUP-BOUNDARY-LATER");
    const offset=(days:number)=>new Date(now.getTime()+days*86400000).toISOString().slice(0,10);
    await assess(todayId,"QUALIFIED",offset(0));
    await assess(lastId,"QUALIFIED",offset(30));
    await assess(laterId,"NOT_QUALIFIED",offset(31));
    const boundary=await listSupplierQuality(reader,"SUP-BOUNDARY",undefined,1,"DUE_SOON");
    expect(boundary.suppliers.map(row=>row.id)).toEqual([todayId,lastId]);
    expect(boundary.counts).toMatchObject({ALL:3,DUE_SOON:2,OVERDUE:0,NOT_QUALIFIED:1,ATTENTION:3});
    expect((await listSupplierQuality(reader,"SUP-BOUNDARY",undefined,1,"NOT_QUALIFIED")).suppliers.map(row=>row.id)).toEqual([laterId]);


  },30000);

  it("captures permission-scoped inspection references across all categories, verifies immutable packets, and preserves source authority",async()=>{
    const tenant=await createTenant(),foreign=await createTenant(),{organizationId,ownerId}=tenant;
    const grants=[...new Set(["report.read","report.export","inventory.manage","accreditation.manage","audit.manage","requirement_evidence.manage","procurement.manage",
      ...readinessSources.flatMap(key=>readinessSourceInfo[key].permissions)])];
    const context:AuthorizationContext={organizationId,userId:ownerId,userState:"ACTIVE",competencyEntitled:true,
      grants:grants.map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};
    const other={...context,organizationId:foreign.organizationId,userId:foreign.ownerId};
    const empty=await listInspectionReadiness(context);
    expect(empty.sections.map(section=>section.source)).toEqual([...readinessSources]);
    expect(empty.sections.every(section=>section.total===0&&section.items.length===0)).toBe(true);
    const eventId=await createEvent(tenant,"QE-INSPECTION");
    await createEvent(foreign,"FOREIGN-INSPECTION");
    const open=await createAction(tenant,eventId,"Private synthetic action narrative",null);
    const complete=await createAction(tenant,eventId,"Private completed action",new Date("2026-01-01"));
    await db.$executeRaw`UPDATE "QualityEvent" SET "dueAt"='2000-01-01' WHERE "organizationId"=${organizationId}::uuid AND id=${eventId}::uuid`;
    // Fifty-two additional canonical event records demonstrate explicit
    // truncation in captured packages and an independently paged live register.
    await db.$executeRaw`INSERT INTO "QualityEvent" ("organizationId","eventNumber","type","severity","summary","discoveredAt","reportedByUserId")
      SELECT ${organizationId}::uuid,'QE-PAGE-'||n,'NONCONFORMANCE','LOW','Synthetic reference',CURRENT_TIMESTAMP,${ownerId}::uuid
      FROM generate_series(1,52) n`;
    const inventory=new InventoryService(new PrismaInventoryStore());
    const material=await inventory.createMaterial(context,{organizationId,materialNumber:"MAT-READINESS",name:"Synthetic material"});
    const lot=await inventory.receiveLot(context,{organizationId,materialId:material.id,lotNumber:"L-READINESS",receivedAt:new Date("2026-01-01")});
    await inventory.transitionLot(context,{organizationId,lotId:lot.id,status:"QUARANTINED",reason:"Private synthetic disposition"});
    const [supplier]=await db.$queryRaw<{id:string}[]>`INSERT INTO "Supplier" ("organizationId","supplierNumber",name,"createdByUserId")
      VALUES(${organizationId}::uuid,'SUP-READINESS','Synthetic supplier',${ownerId}::uuid) RETURNING id`;
    const audits=new AuditAccreditationService();
    const program=await audits.createProgram(context,{organizationId,programCode:"ACC-READINESS",name:"Synthetic program",authorityName:"Internal"});
    const requirement=await audits.addRequirement(context,{organizationId,accreditationProgramId:program.id,requirementCode:"R-READINESS",title:"Synthetic requirement",requirementText:"Private synthetic requirement text"});
    const audit=await audits.createAudit(context,{organizationId,auditNumber:"AUD-READINESS",title:"Synthetic audit",scope:"Synthetic scope"});
    await audits.transitionAudit(context,{organizationId,auditId:audit.id,toStatus:"IN_PROGRESS",reason:"Begin audit"});
    const finding=await audits.addFinding(context,{organizationId,auditId:audit.id,findingNumber:"F-READINESS",severity:"MAJOR",description:"Private synthetic finding"});
    const view=await listInspectionReadiness(context);
    expect(view.sections.find(s=>s.source==="AUDITS")?.items).toMatchObject([{id:finding.id,parentId:audit.id}]);
    const auditItem=view.sections.find(s=>s.source==="AUDITS")!.items[0];
    expect(readinessItemUrl("AUDITS",auditItem)).toContain("audit="+audit.id+"&auditFinding="+finding.id);
    expect(await getAuditRecord(context,audit.id)).toMatchObject({findings:[{id:finding.id}]});
    expect(await getAuditRecord(other,audit.id)).toBeNull();
    const supplierItem=view.sections.find(s=>s.source==="SUPPLIERS")!.items[0];
    expect(readinessItemUrl("SUPPLIERS",supplierItem)).toContain("supplierRecord="+supplier.id);
    expect((await listSupplierQuality(context,"",supplier.id,1)).selected?.id).toBe(supplier.id);
    expect((await listSupplierQuality(other,"",supplier.id,1)).selected).toBeNull();
    const capaItem=view.sections.find(s=>s.source==="QUALITY_CAPA")!.items.find(r=>r.id===open)!;
    expect(readinessItemUrl("QUALITY_CAPA",capaItem)).toContain("qualityEvent="+eventId+"&capaAction="+open);
    expect(view.sections.find(s=>s.source==="QUALITY_CAPA")).toMatchObject({total:55,overdue:2,items:expect.arrayContaining([
      expect.objectContaining({id:eventId,issue:"Open quality event"}),
      expect.objectContaining({id:open,issue:"Open CAPA action"}),
      expect.objectContaining({id:complete,issue:"Awaiting passing effectiveness"})])});
    expect(view.sections.find(s=>s.source==="INVENTORY_QUALITY")?.items).toMatchObject([{id:lot.id,issue:"Quarantine awaiting disposition"}]);
    expect(view.sections.find(s=>s.source==="ACCREDITATION")?.items).toMatchObject([{id:requirement.id,parentId:program.id,issue:"No current available mapped evidence"}]);
    expect(view.sections.find(s=>s.source==="SUPPLIERS")?.items).toMatchObject([{id:supplier.id,issue:"Supplier not assessed"}]);
    const first=(await listInspectionReadiness(context,"QUALITY_CAPA",1)).sections[0],second=(await listInspectionReadiness(context,"QUALITY_CAPA",2)).sections[0];
    expect([first.items.length,second.items.length]).toEqual([50,5]);
    expect(new Set([...first.items,...second.items].map(r=>r.id)).size).toBe(55);
    expect((await listInspectionReadiness(other,"QUALITY_CAPA")).sections[0].items).toMatchObject([{reference:"FOREIGN-INSPECTION"}]);
    const restricted={...context,grants:context.grants.filter(g=>!g.permission.startsWith("inventory."))};
    const noExport={...context,grants:context.grants.filter(g=>g.permission!=="report.export")};
    expect((await listInspectionReadiness(noExport)).canCapture).toBe(false);
    expect((await listInspectionReadiness(restricted)).sections.some(s=>s.source==="INVENTORY_QUALITY")).toBe(false);
    await expect(listInspectionReadiness(restricted,"INVENTORY_QUALITY")).rejects.toThrow("Access denied");
    await expect(captureInspectionReadinessPacket(noExport,randomUUID(),["QUALITY_CAPA"])).rejects.toThrow("Access denied");
    await expect(captureInspectionReadinessPacket(restricted,randomUUID(),["QUALITY_CAPA","INVENTORY_QUALITY"])).rejects.toThrow("Access denied");
    const requestId=randomUUID();
    const [one,two]=await Promise.all([captureInspectionReadinessPacket(context,requestId,[...readinessSources]),captureInspectionReadinessPacket(context,requestId,[...readinessSources])]);
    expect([one.created,two.created].sort()).toEqual([false,true]);
    expect(one.payloadSha256).toBe(two.payloadSha256);
    await expect(captureInspectionReadinessPacket(context,requestId,["QUALITY_CAPA"])).rejects.toThrow("already in use");
    const [row]=await db.$queryRaw<{payload:{sections:{source:string;total:number;items:unknown[]}[]};payloadSha256:string}[]>`SELECT payload,"payloadSha256" FROM "InspectionReadinessPacket" WHERE "organizationId"=${organizationId}::uuid AND id=${requestId}::uuid`;
    expect(sha256Json(row.payload)).toBe(row.payloadSha256);
    expect(row.payload.sections.find(s=>s.source==="QUALITY_CAPA")).toMatchObject({total:55,items:expect.any(Array)});
    expect(row.payload.sections.find(s=>s.source==="QUALITY_CAPA")?.items).toHaveLength(50);
    expect(JSON.stringify(row.payload)).not.toContain("Private");
    expect(JSON.stringify(row.payload)).not.toContain("FOREIGN-INSPECTION");
    const original=await exportInspectionReadinessPacket(context,requestId);
    expect(original?.filename).toBe(`inspection-readiness-${requestId}.zip`);
    expect(original?.bytes.readUInt32LE(0)).toBe(0x04034b50);
    expect(original?.bytes.toString("utf8")).toContain("5 references omitted by packet limit");
    expect(original?.bytes.toString("utf8")).toContain("snapshot.json");
    await recordCheck(tenant,eventId,complete,"PASS");
    expect((await listInspectionReadiness(context,"QUALITY_CAPA")).sections[0].total).toBe(54);
    const later=await exportInspectionReadinessPacket(context,requestId);expect(later?.bytes.equals(original!.bytes)).toBe(true);
    expect((await listInspectionReadinessPackets(context)).rows.map(r=>r.id)).toEqual([requestId]);
    expect((await listInspectionReadinessPackets(restricted)).rows).toEqual([]);
    expect((await listInspectionReadinessPackets(other)).rows).toEqual([]);
    await expect(exportInspectionReadinessPacket(restricted,requestId)).resolves.toBeNull();
    await expect(exportInspectionReadinessPacket(other,requestId)).resolves.toBeNull();
    // A client-selected request identifier is scoped by organization, not a cross-tenant existence oracle.
    await expect(captureInspectionReadinessPacket(other,requestId,["QUALITY_CAPA"])).resolves.toMatchObject({created:true});
    expect((await exportInspectionReadinessPacket(other,requestId))?.payloadSha256).not.toBe(one.payloadSha256);
    await expect(exportInspectionReadinessPacket(noExport,requestId)).rejects.toThrow("Access denied");
    await expect(db.$executeRaw`UPDATE "InspectionReadinessPacket" SET "payloadSha256"=${"b".repeat(64)} WHERE "organizationId"=${organizationId}::uuid AND id=${requestId}::uuid`).rejects.toThrow("append-only");
    await expect(db.$executeRaw`DELETE FROM "InspectionReadinessPacket" WHERE "organizationId"=${organizationId}::uuid AND id=${requestId}::uuid`).rejects.toThrow("append-only");
    const events=await db.auditEvent.findMany({where:{organizationId,entityType:"InspectionReadinessPacket",entityId:requestId}});
    expect(events.map(e=>e.action).sort()).toEqual(["INSPECTION_READINESS_PACKET_CAPTURED","INSPECTION_READINESS_PACKET_EXPORTED","INSPECTION_READINESS_PACKET_EXPORTED"]);
  },60000);

  it("records only explicit same-employee personnel renewals, keeps immutable history, and scopes readiness and packets",async()=>{
    const tenant=await createTenant(),foreign=await createTenant(),{organizationId,ownerId}=tenant;
    const context:AuthorizationContext={organizationId,userId:ownerId,userState:"ACTIVE",
      grants:["personnel.read","personnel.manage","report.read","report.export"].map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};
    const other={...context,organizationId:foreign.organizationId,userId:foreign.ownerId};
    const reader={...context,grants:context.grants.filter(g=>g.permission!=="personnel.manage")};
    const restricted={...context,grants:context.grants.filter(g=>!g.permission.startsWith("personnel."))};
    async function employee(t:Tenant,status:"ACTIVE"|"INACTIVE"|"TERMINATED"){
      const [row]=await db.$queryRaw<{id:string}[]>`INSERT INTO "Employee" ("organizationId","employeeNumber","firstName","lastName",status)
        VALUES(${t.organizationId}::uuid,${randomUUID()},'Private synthetic','Employee',${status}::"EmployeeStatus") RETURNING id`;
      return row.id;
    }
    const employeeId=await employee(tenant,"ACTIVE"),otherEmployeeId=await employee(tenant,"ACTIVE");
    const inactiveId=await employee(tenant,"INACTIVE"),terminatedId=await employee(tenant,"TERMINATED"),foreignId=await employee(foreign,"ACTIVE");
    const [clock]=await db.$queryRaw<{today:Date}[]>`SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date AS today`;
    const date=(days:number)=>new Date(clock.today.getTime()+days*86400000);
    const credential=new PersonnelCredentialService(new PrismaPersonnelCredentialStore());
    const qualification=new PersonnelQualificationService(new PrismaPersonnelQualificationStore());
    const cred={organizationId,employeeId,credentialType:"Private synthetic license",credentialNumber:"PRIVATE-NUMBER",issuingAuthority:"Private issuer",issuedAt:date(-365),expiresAt:date(-1)};
    const qual={organizationId,employeeId,qualificationType:"Private synthetic qualification",qualificationScope:"Private scope",qualifiedAt:date(-365),expiresAt:date(30)};
    const previous=await credential.createCredential(context,cred),priorQualification=await qualification.createQualification(context,qual);
    const unrelated=await credential.createCredential(context,{...cred,credentialNumber:"PRIVATE-OTHER"});
    await credential.createCredential(context,{...cred,employeeId:inactiveId});
    await credential.createCredential(other,{...cred,organizationId:foreign.organizationId,employeeId:foreignId});
    await qualification.createQualification(context,{...qual,employeeId:otherEmployeeId,expiresAt:date(31)});
    await credential.createCredential(context,{...cred,employeeId:otherEmployeeId,issuedAt:date(1),expiresAt:date(5)});
    await credential.createCredential(context,{...cred,employeeId:otherEmployeeId,expiresAt:null});
    await expect(credential.createCredential(context,{...cred,employeeId:terminatedId})).rejects.toThrow("terminated");
    const initial=(await listInspectionReadiness(reader,"PERSONNEL")).sections[0];
    expect(initial).toMatchObject({total:3,overdue:2});
    expect(initial.items.map(item=>item.id).sort()).toEqual([previous.id,priorQualification.id,unrelated.id].sort());
    expect(JSON.stringify(initial)).not.toContain("Private");
    expect(JSON.stringify(initial)).not.toContain("PRIVATE");
    expect(readinessItemUrl("PERSONNEL",initial.items.find(item=>item.id===previous.id)!)).toContain("personnelCredential="+previous.id);
    expect(readinessItemUrl("PERSONNEL",initial.items.find(item=>item.id===priorQualification.id)!)).toContain("personnelQualification="+priorQualification.id);
    expect((await listInspectionReadiness(other,"PERSONNEL")).sections[0].total).toBe(1);
    await expect(listInspectionReadiness(restricted,"PERSONNEL")).rejects.toThrow("Access denied");
    const receipt=await captureInspectionReadinessPacket(reader,randomUUID(),["PERSONNEL"]);
    const original=await exportInspectionReadinessPacket(reader,receipt.id);
    await expect(exportInspectionReadinessPacket(restricted,receipt.id)).resolves.toBeNull();
    const renewal={...cred,renewsId:previous.id,issuedAt:date(-2),expiresAt:date(365)};
    expect(()=>credential.createCredential(reader,renewal)).toThrow("Access denied");
    await expect(credential.createCredential(context,{...renewal,employeeId:otherEmployeeId})).rejects.toThrow("Access denied");
    await expect(credential.createCredential(other,{...renewal,organizationId:foreign.organizationId,employeeId:foreignId})).rejects.toThrow("Access denied");
    await expect(credential.createCredential(context,{...renewal,issuingAuthority:"Different"})).rejects.toThrow("scope");
    await expect(credential.createCredential(context,{...renewal,issuedAt:date(1)})).rejects.toThrow("future");
    await expect(credential.createCredential(context,{...renewal,expiresAt:date(-1)})).rejects.toThrow("extend");
    const concurrent=await Promise.allSettled([credential.createCredential(context,renewal),credential.createCredential(context,renewal)]);
    expect(concurrent.map(result=>result.status).sort()).toEqual(["fulfilled","rejected"]);
    const renewed=concurrent.find(result=>result.status==="fulfilled")!.value;
    expect(renewed.renewsId).toBe(previous.id);
    await expect(qualification.createQualification(context,{...qual,renewsId:priorQualification.id,qualifiedAt:date(-5),expiresAt:date(365),qualificationScope:"Different"})).rejects.toThrow("scope");
    const requalified=await qualification.createQualification(context,{...qual,renewsId:priorQualification.id,qualifiedAt:date(-5),expiresAt:date(365)});
    expect(requalified.renewsId).toBe(priorQualification.id);
    const current=(await listInspectionReadiness(reader,"PERSONNEL")).sections[0];
    expect(current).toMatchObject({total:1,overdue:1,items:[{id:unrelated.id}]});
    expect((await credential.listCredentials(reader,organizationId,employeeId)).find(record=>record.id===previous.id)).toEqual(previous);
    expect((await qualification.listQualifications(reader,organizationId,employeeId)).find(record=>record.id===priorQualification.id)).toEqual(priorQualification);
    await expect(db.$executeRaw`UPDATE "EmployeeCredential" SET "expiresAt"=${date(999)} WHERE id=${previous.id}::uuid`).rejects.toThrow("append-only");
    await expect(db.$executeRaw`DELETE FROM "EmployeeQualification" WHERE id=${priorQualification.id}::uuid`).rejects.toThrow("append-only");
    await expect(db.$executeRaw`INSERT INTO "EmployeeCredential" ("organizationId","employeeId","credentialType","issuedAt","expiresAt","renewsId","createdByUserId")
      VALUES(${organizationId}::uuid,${otherEmployeeId}::uuid,${cred.credentialType},${date(-1)},${date(365)},${unrelated.id}::uuid,${ownerId}::uuid)`).rejects.toThrow("same employee");
    await expect(db.$executeRaw`INSERT INTO "EmployeeQualification" ("organizationId","employeeId","qualificationType","qualificationScope","qualifiedAt","expiresAt","renewsId","createdByUserId")
      VALUES(${organizationId}::uuid,${employeeId}::uuid,${qual.qualificationType},${qual.qualificationScope},${date(-4)},${date(400)},${priorQualification.id}::uuid,${ownerId}::uuid)`).rejects.toThrow();
    const audit=await db.auditEvent.findMany({where:{organizationId,entityId:{in:[renewed.id,requalified.id]}}});
    expect(audit.map(event=>event.metadata)).toEqual(expect.arrayContaining([expect.objectContaining({renewsId:previous.id}),expect.objectContaining({renewsId:priorQualification.id})]));
    const later=await exportInspectionReadinessPacket(reader,receipt.id);
    expect(later?.bytes.equals(original!.bytes)).toBe(true);
  },60000);

  it("uses one accountable inventory lot work row across receipt, expiry and terminal recall obligations",async()=>{
    const tenant=await createTenant(),foreign=await createTenant(),{organizationId,ownerId}=tenant;
    await db.user.update({where:{id:ownerId},data:{status:"ACTIVE"}});
    await db.user.update({where:{id:foreign.ownerId},data:{status:"ACTIVE"}});
    const next=await db.user.create({data:{organizationId,email:"lot-review-next@example.invalid",firstName:"Synthetic",lastName:"Reviewer",status:"ACTIVE"}});
    const inactive=await db.user.create({data:{organizationId,email:"lot-review-disabled@example.invalid",firstName:"Synthetic",lastName:"Inactive",status:"INACTIVE"}});
    const grants=(...keys:string[])=>keys.map(permission=>({permission,scopeType:"ORGANIZATION" as const,scopeId:null}));
    const manager:AuthorizationContext={organizationId,userId:ownerId,userState:"ACTIVE",grants:grants("inventory.read","inventory.manage","quality_event.read","report.read")};
    const reader={...manager,grants:grants("inventory.read")},managerOnly={...manager,grants:grants("inventory.manage")};
    const other={...manager,organizationId:foreign.organizationId,userId:foreign.ownerId};
    const inventory=new InventoryService(new PrismaInventoryStore()),trace=new InventoryTraceabilityService(),recalls=new InventoryRecallControlService(),work=new LotAccountabilityService();
    const material=await inventory.createMaterial(manager,{organizationId,materialNumber:"LOT-WORK",name:"Synthetic material"});
    const foreignMaterial=await inventory.createMaterial(other,{organizationId:other.organizationId,materialNumber:"FOREIGN-LOT",name:"Foreign synthetic"});
    const [clock]=await db.$queryRaw<{today:Date;soon:Date}[]>`SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date AS today,((CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date+5) AS soon`;
    const now=clock.today,soon=clock.soon.toISOString().slice(0,10);
    const receive=async(lotNumber:string,expirationDate?:Date)=>inventory.receiveLot(manager,{organizationId,materialId:material.id,lotNumber,receivedAt:now,expirationDate});
    const received=await receive("RECEIPT"),quarantined=await receive("QUARANTINE"),expiring=await receive("EXPIRY",clock.soon),
      undated=await receive("UNDATED"),terminal=await receive("REJECTED"),recalled=await receive("RECALLED");
    const foreignLot=await inventory.receiveLot(other,{organizationId:other.organizationId,materialId:foreignMaterial.id,lotNumber:"FOREIGN",receivedAt:now});
    const file=await db.fileObject.create({data:{organizationId,storageKey:`synthetic/${randomUUID()}`,originalName:"acceptance.txt",mimeType:"text/plain",sizeBytes:8,
      sha256:"a".repeat(64),status:"AVAILABLE",uploadedByUserId:ownerId}});
    await db.auditEvent.create({data:{organizationId,actorUserId:ownerId,entityType:"FileObject",entityId:file.id,action:"EVIDENCE_FILE_UPLOADED_PENDING_SCAN",
      newHash:file.sha256,metadata:{evidenceDomain:"INVENTORY"}}});
    for(const lot of [expiring,undated])await inventory.transitionLot(manager,{organizationId,lotId:lot.id,status:"ACCEPTED",reason:"Synthetic acceptance",acceptanceEvidenceFileId:file.id});
    await inventory.transitionLot(manager,{organizationId,lotId:quarantined.id,status:"QUARANTINED",reason:"Private synthetic quarantine"});
    await inventory.transitionLot(manager,{organizationId,lotId:terminal.id,status:"REJECTED",reason:"Synthetic rejection"});
    const recall=await trace.createRecall(manager,{organizationId,manufacturer:"Synthetic manufacturer",externalReference:"RECALL-WORK",reason:"Private recall narrative",lotIds:[recalled.id]});
    const [impact]=await db.$queryRaw<{id:string}[]>`SELECT id FROM "MaterialRecallImpact" WHERE "organizationId"=${organizationId}::uuid AND "materialRecallId"=${recall.id}::uuid`;
    const assign=(lotId:string,ownerUserId:string=ownerId,expectedVersion=0)=>work.revise(manager,lotId,{ownerUserId,expectedVersion,reason:"Private assignment reason"});
    const filter:MyWorkFilter={source:"INVENTORY_LOT",priority:"ALL",search:"",page:1};
    expect((await listSupervisorWork(manager,filter,now)).total).toBe(4);
    expect((await listMyWork(reader,filter,now)).total).toBe(0);
    await expect(work.revise(reader,received.id,{ownerUserId:ownerId,expectedVersion:0,reason:"No manage"})).rejects.toThrow("Access denied");
    await expect(work.revise(managerOnly,received.id,{ownerUserId:ownerId,expectedVersion:0,reason:"No read"})).rejects.toThrow("Access denied");
    await expect(assign(foreignLot.id)).rejects.toThrow("Lot unavailable");
    await expect(assign(received.id,foreign.ownerId)).rejects.toThrow("active user");
    await expect(assign(received.id,inactive.id)).rejects.toThrow("active user");
    await expect(assign(terminal.id)).rejects.toThrow("no remaining");
    await expect(assign(undated.id)).rejects.toThrow("no remaining");
    expect(await work.detail(other,received.id)).toBeNull();
    expect(await work.detail(reader,received.id)).toMatchObject({eligible:true,history:[],owners:[],canManage:false});
    await assign(received.id);await assign(expiring.id);await assign(recalled.id);
    expect(await work.detail(manager,recalled.id)).toMatchObject({eligible:true,lotStatus:"RECALLED",openImpacts:1,impacts:[{id:impact.id,reference:"RECALL-WORK"}]});
    expect(await work.detail(reader,recalled.id)).toMatchObject({openImpacts:1,canOpenImpacts:false,impacts:[],owners:[]});
    const owned=await listMyWork(reader,filter,now);
    expect(owned.items.map(item=>item.id).sort()).toEqual([received.id,expiring.id,recalled.id].sort());
    expect(owned.items.find(item=>item.id===expiring.id)).toMatchObject({priority:"UPCOMING",dueOn:soon,stage:expect.stringContaining("Expiry within 30 days")});
    expect((await listMyWork(reader,filter,new Date(clock.soon.getTime()+86400000))).items.find(item=>item.id===expiring.id)).toMatchObject({priority:"OVERDUE"});
    const oversight=await listSupervisorWork(manager,filter,now);
    expect(oversight.total).toBe(4);expect(oversight.items).toHaveLength(4);
    expect(oversight.items.find(item=>item.id===quarantined.id)?.stage).toContain("Assignment required");
    expect(JSON.stringify(oversight)).not.toMatch(/Private synthetic quarantine|Private recall narrative|Private assignment reason|FOREIGN/);
    await expect(listSupervisorWork(reader,filter,now)).rejects.toThrow("Access denied");
    const readiness=(await listInspectionReadiness(manager,"INVENTORY_QUALITY")).sections[0];
    expect(readiness.total).toBe(4);
    expect(readiness.items).toEqual(expect.arrayContaining([
      expect.objectContaining({id:received.id,issue:"Receipt awaiting disposition"}),
      expect.objectContaining({id:quarantined.id,issue:"Quarantine awaiting disposition"}),
      expect.objectContaining({id:expiring.id,issue:"Lot expiry within 30 days"}),
      expect.objectContaining({id:impact.id,issue:"Open recall impact"})]));
    expect((await collectReviewSnapshot(db,manager,"INVENTORY_QUALITY")).metrics).toMatchObject({
      "Distinct lots with outstanding work":4,"Lots awaiting receipt disposition":1,"Lots needing accountable owner":1,
      "Distinct lots with open recall impacts":1,"Lots expiring within 30 days":1});
    const revisions=await Promise.allSettled([assign(received.id,next.id,1),assign(received.id,next.id,1)]);
    expect(revisions.map(result=>result.status).sort()).toEqual(["fulfilled","rejected"]);
    expect((await listMyWork({...reader,userId:next.id},filter,now)).items).toMatchObject([{id:received.id}]);
    await expect(assign(received.id,ownerId,1)).rejects.toThrow("changed");
    await db.user.update({where:{id:next.id},data:{status:"INACTIVE"}});
    expect((await listMyWork({...reader,userId:next.id},filter,now)).total).toBe(0);
    expect((await listSupervisorWork(manager,filter,now)).items.find(item=>item.id===received.id)?.stage).toContain("Owner unavailable");
    await assign(received.id,ownerId,2);
    await expect(db.$executeRaw`UPDATE "MaterialLotAssignment" SET reason='Overwrite' WHERE "materialLotId"=${received.id}::uuid`).rejects.toThrow();
    await expect(db.$executeRaw`DELETE FROM "MaterialLotAssignment" WHERE "materialLotId"=${received.id}::uuid`).rejects.toThrow();
    await expect(recalls.closeImpact(manager,{organizationId,impactId:impact.id,reason:"Premature closure"})).rejects.toThrow("requires a disposition");
    await recalls.dispositionImpact(manager,{organizationId,impactId:impact.id,disposition:"NO_IMPACT",reason:"Synthetic assessment"});
    await recalls.closeImpact(manager,{organizationId,impactId:impact.id,reason:"Synthetic closure"});
    expect(await work.detail(manager,recalled.id)).toMatchObject({eligible:false,lotStatus:"RECALLED",openImpacts:0,history:[{version:1,ownerUserId:ownerId}],owners:[]});
    await expect(assign(recalled.id,next.id,1)).rejects.toThrow("no remaining");
    await inventory.transitionLot(manager,{organizationId,lotId:received.id,status:"REJECTED",reason:"Synthetic receipt disposition"});
    expect(await work.detail(manager,received.id)).toMatchObject({eligible:false,history:[{version:3},{version:2},{version:1}]});
    expect((await listSupervisorWork(manager,filter,now)).total).toBe(2);
    expect(await db.auditEvent.count({where:{organizationId,entityId:received.id,action:"MATERIAL_LOT_ASSIGNMENT_REVISED"}})).toBe(3);
  },30000);

  it("links immutable inventory incidents, deduplicates quality reporting, and enforces signed closure without bypassing evidence",async()=>{
    const tenant=await createTenant(),foreign=await createTenant(),{organizationId,ownerId}=tenant;
    const grants=["inventory.read","inventory.manage","quality_event.read","quality_event.manage"];
    const context:AuthorizationContext={organizationId,userId:ownerId,userState:"ACTIVE",grants:grants.map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};
    const other={...context,organizationId:foreign.organizationId,userId:foreign.ownerId};
    const inventoryOnly={...context,grants:context.grants.filter(g=>g.permission.startsWith("inventory."))};
    const qualityOnly={...context,grants:context.grants.filter(g=>g.permission.startsWith("quality_event."))};
    const inventory=new InventoryService(new PrismaInventoryStore()),traceability=new InventoryTraceabilityService(),recalls=new InventoryRecallControlService();
    const material=await inventory.createMaterial(context,{organizationId,materialNumber:"REAGENT-FOLLOW",name:"Synthetic reagent"});
    const lot=await inventory.receiveLot(context,{organizationId,materialId:material.id,lotNumber:"Q-1",receivedAt:new Date("2026-12-01"),quantityReceived:3,unitOfMeasure:"box"});
    const recalled=await inventory.receiveLot(context,{organizationId,materialId:material.id,lotNumber:"R-1",receivedAt:new Date("2026-12-01")});
    const file=await db.fileObject.create({data:{organizationId,storageKey:`synthetic/${randomUUID()}`,originalName:"acceptance.txt",mimeType:"text/plain",sizeBytes:8,
      sha256:"a".repeat(64),status:"AVAILABLE",uploadedByUserId:ownerId}});
    await db.auditEvent.create({data:{organizationId,actorUserId:ownerId,entityType:"FileObject",entityId:file.id,action:"EVIDENCE_FILE_UPLOADED_PENDING_SCAN",newHash:file.sha256,
      metadata:{evidenceDomain:"INVENTORY"}}});
    const acceptance={organizationId,lotId:lot.id,status:"ACCEPTED",reason:"Acceptance certificate reviewed",acceptanceEvidenceFileId:file.id} as const;
    await inventory.transitionLot(context,acceptance);
    await inventory.transitionLot(context,{...acceptance,status:"QUARANTINED",acceptanceEvidenceFileId:undefined,reason:"Synthetic suspected failure"});
    const history=await listLotDispositionHistory(context,lot.id);
    const change=history.entries.find(row=>row.toStatus==="QUARANTINED")!;
    const initialAccepted=history.entries.find(row=>row.toStatus==="ACCEPTED")!;
    const follow=new QualityFollowUpService(new PrismaQualityFollowUpStore());
    await expect(follow.options(context,"MATERIAL_LOT_DISPOSITION",initialAccepted.id)).resolves.toBeNull();
    await expect(follow.options(other,"MATERIAL_LOT_DISPOSITION",change.id)).resolves.toBeNull();
    expect(()=>follow.options(qualityOnly,"MATERIAL_LOT_DISPOSITION",change.id)).toThrow("Access denied");
    const command={source:"MATERIAL_LOT_DISPOSITION",sourceId:change.id,operation:"CREATE",severity:"HIGH",reason:"Synthetic investigation"} as const;
    const links=await Promise.all([follow.link(context,command),follow.link(context,command)]);
    expect(links.map(result=>result.created).sort()).toEqual([false,true]);
    const {eventId,eventNumber}=links[0].followUp;
    expect((await listLotDispositionHistory(context,lot.id)).entries.find(row=>row.id===change.id)?.qualityFollowUp?.eventId).toBe(eventId);
    expect((await listLotDispositionHistory(inventoryOnly,lot.id)).entries.find(row=>row.id===change.id)).toMatchObject({qualityFollowUp:null,canLinkQualityFollowUp:false});
    const recall=await traceability.createRecall(context,{organizationId,manufacturer:"Synthetic manufacturer",externalReference:"RECALL-FOLLOW",reason:"Synthetic recall",lotIds:[recalled.id]});
    const [impact]=await db.$queryRaw<{id:string}[]>`SELECT id FROM "MaterialRecallImpact" WHERE "organizationId"=${organizationId}::uuid AND "materialRecallId"=${recall.id}::uuid`;
    const recallChange=(await listLotDispositionHistory(context,recalled.id)).entries.find(row=>row.toStatus==="RECALLED")!;
    for(const [source,sourceId] of [["MATERIAL_RECALL_IMPACT",impact.id],["MATERIAL_LOT_DISPOSITION",recallChange.id]] as const){
      await expect(follow.options(other,source,sourceId)).resolves.toBeNull();
      await follow.link(context,{source,sourceId,operation:"REUSE",eventId,reason:"Same incident"});
    }
    const inspect=await listOperationalFollowUp(context,"MATERIAL_RECALL_IMPACT",impact.id,1);
    expect(inspect.canonical).toEqual({linkedEvents:1,pendingEvents:1});
    await expect(collectReviewSnapshot(db,inventoryOnly,"INVENTORY_QUALITY")).rejects.toThrow("Access denied");
    expect((await collectReviewSnapshot(db,context,"INVENTORY_QUALITY")).metrics).toMatchObject({
      "Lots in quarantine":1,"Quarantined lots awaiting linked signed closure":1,"Open recall impact reviews":1,
      "Open impacts awaiting disposition":1,"Distinct inventory-linked events awaiting signed closure":1});

    expect(inspect.rows[0]).toMatchObject({id:impact.id,recallReview:{disposition:null,closed:false},followUp:{eventId}});
    expect(inspect.counts.find(c=>c.source==="MATERIAL_LOT_DISPOSITION")).toMatchObject({total:2,open:2});
    expect((await new QualityEventWorkspaceService(new PrismaQualityEventWorkspaceStore()).read(context,eventId))?.sources).toHaveLength(3);
    expect((await new QualityEventWorkspaceService(new PrismaQualityEventWorkspaceStore()).read(qualityOnly,eventId))?.sources).toHaveLength(0);
    await expect(listOperationalFollowUp(other,"MATERIAL_RECALL_IMPACT",impact.id,1)).resolves.toMatchObject({rows:[]});
    const closeImpact={organizationId,impactId:impact.id,reason:"Synthetic review complete"};
    await expect(recalls.closeImpact(context,closeImpact)).rejects.toThrow("requires a disposition");
    await expect(recalls.dispositionImpact(other,{...closeImpact,organizationId:other.organizationId,disposition:"POTENTIAL_IMPACT"})).rejects.toThrow("not found");
    await recalls.dispositionImpact(context,{...closeImpact,disposition:"POTENTIAL_IMPACT"});
    await expect(recalls.closeImpact(inventoryOnly,closeImpact)).rejects.toThrow("signed closure");
    await expect(inventory.transitionLot(inventoryOnly,{...acceptance,acceptanceEvidenceFileId:undefined})).rejects.toThrow("signed closure");
    expect((await inventory.listLots(inventoryOnly,organizationId)).find(row=>row.id===lot.id)).toMatchObject({qualityClosurePending:true});
    expect(await new LotAccountabilityService().detail(inventoryOnly,lot.id)).toMatchObject({eligible:true,qualityClosurePending:true});
    await expect(db.$executeRaw`UPDATE "MaterialLot" SET status='ACCEPTED' WHERE "organizationId"=${organizationId}::uuid AND id=${lot.id}::uuid`).rejects.toThrow("signed closure");
    await expect(db.$executeRaw`INSERT INTO "MaterialRecallImpactActionEvent" ("organizationId","materialRecallImpactId",action,reason,"actorUserId")
      VALUES (${organizationId}::uuid,${impact.id}::uuid,'CLOSURE','Bypass attempt',${ownerId}::uuid)`).rejects.toThrow("signed closure");
    const events=new PrismaQualityEventStore(),capa=new PrismaQualityCapaStore();
    const life={organizationId,eventId,actorUserId:ownerId,reason:"Synthetic review"};
    await events.updateLifecycle({...life,status:"INVESTIGATING",expectedLifecycleRevision:0});
    await new PrismaQualityInvestigationStore().create({organizationId,eventId,findings:"Synthetic finding",affectedScope:"Reagent lots",evidenceSummary:null,evidenceFileId:null,
      rootCauseMethod:"FIVE_WHYS",rootCause:"Shared cause",riskLikelihood:4,riskImpact:4,investigatorUserId:ownerId});
    await events.updateLifecycle({...life,status:"ACTION_REQUIRED",expectedLifecycleRevision:1});
    const action=await capa.create({organizationId,eventId,actionType:"CORRECTIVE",description:"One shared CAPA",ownerUserId:ownerId,dueAt:new Date("2027-02-01"),actorUserId:ownerId});
    await capa.complete({organizationId,eventId,capaActionId:action.id,completionEvidence:"Synthetic completion",completionEvidenceFileId:null,expectedAssignmentVersion:0,actorUserId:ownerId});
    await capa.verify({organizationId,eventId,capaActionId:action.id,result:"PASS",evidence:"Synthetic verification",evidenceFileId:null,actorUserId:ownerId});
    await events.updateLifecycle({...life,status:"VERIFICATION",expectedLifecycleRevision:2});
    await new PrismaQualityClosureStore().commitClosure({organizationId,eventId,eventNumber,signerUserId:ownerId,closureReason:"Synthetic signed closure",
      payloadHash:"a".repeat(64),signedAt:new Date(),authenticationValidUntil:new Date(Date.now()+300000)});
    await expect(inventory.transitionLot(context,{...acceptance,acceptanceEvidenceFileId:undefined})).resolves.toMatchObject({status:"ACCEPTED"});
    expect((await inventory.listBalances(context,organizationId,lot.id))[0].quantityOnHand.toString()).toBe("3");
    expect((await inventory.listLots(inventoryOnly,organizationId)).find(row=>row.id===lot.id)).toMatchObject({qualityClosurePending:false});
    await expect(recalls.closeImpact(context,closeImpact)).resolves.toMatchObject({id:expect.any(String)});
    await expect(recalls.dispositionImpact(context,{...closeImpact,disposition:"NO_IMPACT"})).rejects.toThrow("Closed recall impact");
    await expect(inventory.transitionLot(context,{...acceptance,lotId:recalled.id,acceptanceEvidenceFileId:undefined})).rejects.toThrow("Invalid material lot status");
    expect((await collectReviewSnapshot(db,context,"INVENTORY_QUALITY")).metrics).toMatchObject({
      "Lots in quarantine":0,"Quarantined lots awaiting linked signed closure":0,"Open recall impact reviews":0,
      "Closed recall impact reviews":1,"Distinct inventory-linked events awaiting signed closure":0});
    expect(await listOperationalFollowUp(context,"MATERIAL_RECALL_IMPACT",impact.id,1)).toMatchObject({canonical:{linkedEvents:1,pendingEvents:0},
      rows:[{id:impact.id,recallReview:{disposition:"POTENTIAL_IMPACT",closed:true},followUp:{eventId,signedClosed:true}}]});
  },60000);

  it("unifies operational deficiencies, preserves evidence, and gates hold and competency remediation closure", async()=>{
    const tenant=await createTenant(),foreign=await createTenant(),{organizationId,ownerId}=tenant;
    const grants=["quality_event.read","quality_event.manage","equipment.read","equipment.manage","training.read","training.manage","procurement.read","procurement.manage"];
    const context:AuthorizationContext={organizationId,userId:ownerId,userState:"ACTIVE",grants:grants.map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};
    const other={...context,organizationId:foreign.organizationId,userId:foreign.ownerId};
    const [equipment]=await db.$queryRaw<{id:string}[]>`INSERT INTO "Equipment" ("organizationId","equipmentNumber",name,"calibrationRequired","calibrationIntervalDays","nextCalibrationDueAt","createdByUserId")
      VALUES (${organizationId}::uuid,'EQ-FOLLOW','Synthetic analyzer',true,30,'2027-01-01',${ownerId}::uuid) RETURNING id`;
    const [hold]=await db.$queryRaw<{id:string}[]>`INSERT INTO "EquipmentComplianceHold" ("organizationId","equipmentId",kind,"dueAt")
      VALUES (${organizationId}::uuid,${equipment.id}::uuid,'CALIBRATION_OVERDUE','2026-12-01') RETURNING id`;
    const [failed]=await db.$queryRaw<{id:string}[]>`INSERT INTO "EquipmentServiceRecord" ("organizationId","equipmentId","servicedAt",description,outcome,"createdByUserId")
      VALUES (${organizationId}::uuid,${equipment.id}::uuid,CURRENT_TIMESTAMP,'Synthetic failure','FAILED',${ownerId}::uuid) RETURNING id`;
    const [supplier]=await db.$queryRaw<{id:string}[]>`INSERT INTO "Supplier" ("organizationId","supplierNumber",name,"createdByUserId")
      VALUES (${organizationId}::uuid,'SUP-FOLLOW','Synthetic supplier',${ownerId}::uuid) RETURNING id`;
    const assessmentInput={supplierId:supplier.id,expectedRevision:0,disposition:"CONDITIONAL" as const,evidence:"Synthetic deficiency",reviewDueOn:"2027-02-01"};
    const qualification=await recordSupplierQualification(context,assessmentInput);
    await expect(recordSupplierQualification(context,assessmentInput)).rejects.toThrow("changed");
    await expect(recordSupplierQualification(other,assessmentInput)).rejects.toThrow("active supplier");
    await expect(db.$executeRaw`UPDATE "SupplierQualification" SET evidence='rewrite' WHERE id=${qualification.id}::uuid`).rejects.toThrow("append-only");
    const [employee]=await db.$queryRaw<{id:string}[]>`INSERT INTO "Employee" ("organizationId","employeeNumber","firstName","lastName")
      VALUES (${organizationId}::uuid,'EMP-FOLLOW','Synthetic','Employee') RETURNING id`;
    const [program]=await db.$queryRaw<{id:string}[]>`INSERT INTO "CompetencyProgram" ("organizationId",code,title)
      VALUES (${organizationId}::uuid,'COMP-FOLLOW','Synthetic assessment') RETURNING id`;
    const [assessment]=await db.$queryRaw<{id:string}[]>`INSERT INTO "CompetencyAssessment" ("organizationId","employeeId","programId","assessedAt",outcome,"assessorUserId")
      VALUES (${organizationId}::uuid,${employee.id}::uuid,${program.id}::uuid,'2026-12-01','NOT_QUALIFIED',${ownerId}::uuid) RETURNING id`;
    const remediation={organizationId,assessmentId:assessment.id,actorUserId:ownerId};
    await openCompetencyRemediation({...remediation,plan:"Synthetic retraining",dueOn:"2027-01-03"});
    const [passing]=await db.$queryRaw<{id:string}[]>`INSERT INTO "CompetencyAssessment" ("organizationId","employeeId","programId","assessedAt",outcome,"assessorUserId")
      VALUES (${organizationId}::uuid,${employee.id}::uuid,${program.id}::uuid,'2026-12-02','QUALIFIED',${ownerId}::uuid) RETURNING id`;
    const follow=new QualityFollowUpService(new PrismaQualityFollowUpStore());
    const create={source:"EQUIPMENT_HOLD",sourceId:hold.id,operation:"CREATE",severity:"HIGH",reason:"Shared deficiency"} as const;
    const linked=await Promise.all([follow.link(context,create),follow.link(context,create)]);
    expect(linked.map(r=>r.created).sort()).toEqual([false,true]);
    const {eventId,eventNumber}=linked[0].followUp;
    for(const [source,sourceId] of [["EQUIPMENT_SERVICE",failed.id],["COMPETENCY_ASSESSMENT",assessment.id],["SUPPLIER_QUALIFICATION",qualification.id]] as const){
      await expect(follow.options(other,source,sourceId)).resolves.toBeNull();
      await expect(follow.link(context,{source,sourceId,operation:"REUSE",eventId,reason:"Same cause"})).resolves.toMatchObject({linked:true,followUp:{eventId}});
    }
    await expect(follow.link(context,{source:"COMPETENCY_ASSESSMENT",sourceId:passing.id,operation:"REUSE",eventId,reason:"Not a deficiency"})).rejects.toThrow("Only active");
    const workspace=new QualityEventWorkspaceService(new PrismaQualityEventWorkspaceStore());
    expect((await workspace.read(context,eventId))?.sources).toHaveLength(4);
    const equipmentOnly={...context,grants:context.grants.filter(g=>g.permission.startsWith("equipment.")||g.permission.startsWith("quality_event."))};
    expect((await workspace.read(equipmentOnly,eventId))?.sources?.map(s=>s.source).sort()).toEqual(["EQUIPMENT_HOLD","EQUIPMENT_SERVICE"]);
    const view=await listOperationalFollowUp(context,"SUPPLIER_QUALIFICATION",qualification.id,1);
    expect(view.rows).toEqual([expect.objectContaining({id:qualification.id,followUp:expect.objectContaining({eventId})})]);
    expect(view.counts.every(count=>count.open===1&&count.unlinked===0)).toBe(true);
    await expect(listOperationalFollowUp(other,"SUPPLIER_QUALIFICATION",qualification.id,1)).resolves.toMatchObject({rows:[]});
    await expect(listOperationalFollowUp(equipmentOnly,"SUPPLIER_QUALIFICATION",undefined,1)).rejects.toThrow("Access denied");
    expect((await listSupplierQuality(context,"",supplier.id,1)).history[0].followUp?.eventId).toBe(eventId);
    const supplierOnly={...context,grants:context.grants.filter(g=>g.permission.startsWith("procurement."))};
    expect((await listSupplierQuality(supplierOnly,"",supplier.id,1)).history[0].followUp).toBeNull();
    const holdStore=new PrismaEquipmentComplianceStore();
    await expect(new EquipmentComplianceService(holdStore).assess(context,{organizationId,equipmentId:equipment.id,holdId:hold.id,disposition:"CONFIRMED_IMPACT",scopeSummary:"Synthetic affected scope",rationale:"Linked case"})).resolves.toMatchObject({qualityEventId:eventId});
    const [eventCount]=await db.$queryRaw<{total:number}[]>`SELECT count(*)::int AS total FROM "QualityEvent" WHERE "organizationId"=${organizationId}::uuid`;
    expect(eventCount.total).toBe(1);
    const clear={organizationId,equipmentId:equipment.id,holdId:hold.id,actorUserId:ownerId,reason:"Calibration evidence reviewed"};
    await expect(holdStore.clearHold(clear)).rejects.toThrow("linked quality follow-up");
    expect((await holdStore.listHolds(organizationId,equipment.id,true))[0]).toMatchObject({canClear:false,qualityClosurePending:true,qualityFollowUp:{eventId}});
    expect((await new PrismaEquipmentOperationsStore().workspace(organizationId))[0].readyHoldCount).toBe(0);
    const close={...remediation,followUpAssessmentId:passing.id,resolution:"Qualified reassessment"};
    await expect(closeCompetencyRemediation(close)).rejects.toThrow("linked quality follow-up");
    expect(await readCompetencyRemediation(remediation,true,false)).toMatchObject({qualityFollowUp:null,qualityClosurePending:true});
    const events=new PrismaQualityEventStore(),capa=new PrismaQualityCapaStore(),investigations=new PrismaQualityInvestigationStore();
    const life={organizationId,eventId,actorUserId:ownerId,reason:"Synthetic review"};
    await events.updateLifecycle({...life,status:"INVESTIGATING",expectedLifecycleRevision:0});
    await investigations.create({organizationId,eventId,findings:"Synthetic finding",affectedScope:"Scope",evidenceSummary:null,evidenceFileId:null,
      rootCauseMethod:"FIVE_WHYS",rootCause:"Shared cause",riskLikelihood:4,riskImpact:4,investigatorUserId:ownerId});
    await events.updateLifecycle({...life,status:"ACTION_REQUIRED",expectedLifecycleRevision:1});
    const action=await capa.create({organizationId,eventId,actionType:"CORRECTIVE",description:"One shared CAPA",ownerUserId:ownerId,dueAt:new Date("2027-02-01"),actorUserId:ownerId});
    await capa.complete({organizationId,eventId,capaActionId:action.id,completionEvidence:"Synthetic completion",completionEvidenceFileId:null,expectedAssignmentVersion:0,actorUserId:ownerId});
    await capa.verify({organizationId,eventId,capaActionId:action.id,result:"PASS",evidence:"Synthetic verification",evidenceFileId:null,actorUserId:ownerId});
    await events.updateLifecycle({...life,status:"VERIFICATION",expectedLifecycleRevision:2});
    await new PrismaQualityClosureStore().commitClosure({organizationId,eventId,eventNumber,signerUserId:ownerId,closureReason:"Synthetic signed closure",
      payloadHash:"a".repeat(64),signedAt:new Date(),authenticationValidUntil:new Date(Date.now()+300000)});
    await expect(holdStore.clearHold(clear)).resolves.toMatchObject({clearedAt:expect.any(Date)});
    await expect(closeCompetencyRemediation(close)).resolves.toMatchObject({id:expect.any(String)});
    const next=await recordSupplierQualification(context,{...assessmentInput,expectedRevision:1,disposition:"QUALIFIED",evidence:"Verified reassessment"});
    expect((await listSupplierQuality(context,"",supplier.id,1)).history.map(r=>r.id)).toEqual([next.id,qualification.id]);
    expect((await listOperationalFollowUp(context,"EQUIPMENT_HOLD",hold.id,1)).rows[0].followUp).toMatchObject({eventId,signedClosed:true,totalActions:1});
  },60000);

  it("pages latest tenant risk metadata, filters UTC due dates and owners, and exports the complete audited register",async()=>{
    const tenant=await createTenant(),foreign=await createTenant(),{organizationId,ownerId}=tenant;
    const service=new RiskRegisterService(new PrismaRiskRegisterStore());
    const scope={scopeType:"ORGANIZATION",scopeId:null} as const;
    const context:AuthorizationContext={organizationId,userId:ownerId,userState:"ACTIVE",grants:["quality_event.read","quality_event.manage"].map(permission=>({...scope,permission}))};
    const other=await db.user.create({data:{organizationId,email:"risk-other@example.invalid",firstName:"Other",lastName:"Reviewer",status:"ACTIVE"}});
    const ids=Array.from({length:51},()=>randomUUID()).sort();
    await db.$executeRaw`INSERT INTO "RiskRecord" (id,"organizationId","riskNumber",title,process,description,"createdByUserId")
      SELECT id::uuid,${organizationId}::uuid,'TIED-'||n,'Synthetic % risk','Lab','Private hazard',${ownerId}::uuid
      FROM unnest(${ids}::text[]) WITH ORDINALITY AS x(id,n)`;
    await db.$executeRaw`INSERT INTO "RiskAssessment" ("organizationId","riskId",revision,disposition,likelihood,impact,controls,rationale,"ownerUserId","reviewDueAt","recordedByUserId")
      SELECT ${organizationId}::uuid,id::uuid,1,'OPEN'::"RiskDisposition",4,4,'Private controls','Private rationale',${ownerId}::uuid,'2000-01-01'::date,${ownerId}::uuid FROM unnest(${ids}::text[]) id`;
    const [{today}]=await db.$queryRaw<{today:string}[]>`SELECT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC','YYYY-MM-DD') AS today`;
    const base={likelihood:1,impact:1,controls:"Private controls",rationale:"Private rationale",ownerUserId:ownerId,reviewDueAt:today,title:"Synthetic due risk",process:"Lab",description:"Private hazard"};
    const due=await service.create(context,{...base,riskNumber:"TODAY"});
    const retired=await service.create(context,{...base,riskNumber:"RETIRED",reviewDueAt:"2000-01-01"});
    await service.revise(context,{...base,riskId:retired.id,expectedRevision:1,disposition:"RETIRED",reviewDueAt:"2000-01-01"});
    const otherRisk=await service.create(context,{...base,riskNumber:"OTHER",ownerUserId:other.id,likelihood:5,impact:5,reviewDueAt:"2099-01-01"});
    const list=(patch:Partial<typeof initialRiskFilter>={},actor=context)=>service.list(actor,{...initialRiskFilter,...patch});
    const first=verifyRiskRegisterPage(await list(),initialRiskFilter),page2=await list({page:2});
    expect(first.counts).toEqual({all:54,current:53,high:52,overdue:51,dueSoon:1,retired:1});
    expect(first.total).toBe(53);expect(first.rows).toHaveLength(50);expect(page2.rows).toHaveLength(3);
    expect([...first.rows,...page2.rows].map(r=>r.id)).toEqual([otherRisk.id,...ids,due.id]);
    expect(JSON.stringify(first)).not.toMatch(/Private hazard|Private controls|Private rationale|recordedByName/);
    expect((await list({view:"OVERDUE"})).total).toBe(51);
    expect((await list({view:"DUE_SOON"})).rows.map(r=>r.id)).toEqual([due.id]);
    expect((await list({view:"RETIRED"})).rows.map(r=>r.id)).toEqual([retired.id]);
    expect((await list({view:"ALL",owner:"MINE"})).total).toBe(53);
    expect((await list({search:"% synthetic",view:"HIGH"})).total).toBe(51);
    expect((await list({search:"Private hazard"})).total).toBe(0);
    const readOnly={...context,grants:context.grants.filter(g=>g.permission.endsWith(".read"))};
    expect((await list({},readOnly)).canManage).toBe(false);
    expect(await service.options(readOnly)).toEqual({canManage:false,owners:[]});
    expect((await service.options(context)).owners.map(o=>o.id)).toContain(other.id);
    const foreignContext={...context,organizationId:foreign.organizationId,userId:foreign.ownerId};
    expect((await list({},foreignContext)).total).toBe(0);
    expect(await service.detail(foreignContext,ids[0])).toBeNull();
    expect(()=>service.export(readOnly,{view:"ALL",owner:"ALL",search:""},"Review")).toThrow("Access denied");
    expect(()=>service.list({...context,grants:context.grants.map(g=>({...g,scopeType:"SITE",scopeId:randomUUID()}))})).toThrow("Access denied");
    const reason="Synthetic risk register review",filters={view:"OVERDUE" as const,owner:"MINE" as const,search:"% synthetic"};
    const result=await service.export(context,filters,reason);
    expect(result.rowCount).toBe(51);expect(result.csv.trimEnd().split("\r\n")).toHaveLength(52);
    for(const id of ids)expect(result.csv).toContain(id);
    expect(result.csv).not.toMatch(/Private hazard|Private controls|Private rationale|OTHER|RETIRED/);
    expect(result.sha256).toBe(createHash("sha256").update(result.csv).digest("hex"));
    const receipts=await db.auditEvent.findMany({where:{organizationId,action:"RISK_REGISTER_EXPORTED"}});
    expect(receipts).toMatchObject([{actorUserId:ownerId,reason,newHash:result.sha256,metadata:{view:filters.view,owner:filters.owner,
      rowCount:51,asOf:today,searchSha256:createHash("sha256").update(filters.search).digest("hex"),sha256:result.sha256}}]);
    await service.revise(context,{...base,riskId:ids[0],expectedRevision:1,disposition:"MONITORING",ownerUserId:other.id,reviewDueAt:"2099-01-01"});
    expect((await list({view:"OVERDUE"})).total).toBe(50);
    expect((await list({view:"CURRENT",owner:"MINE"})).total).toBe(51);
    expect(await service.detail(context,ids[0])).toMatchObject({assessment:{revision:2,ownerUserId:other.id},history:[{revision:2},{revision:1}]});
  },60000);

  it("shares one quality event and one CAPA across risk, audit and review, preserves assessment history and gates completion on signed closure",async()=>{
    const tenant=await createTenant(),foreign=await createTenant(),{organizationId,ownerId}=tenant;
    const scope={scopeType:"ORGANIZATION",scopeId:null} as const;
    const context:AuthorizationContext={organizationId,userId:ownerId,userState:"ACTIVE",grants:[
      "quality_event.read","quality_event.manage","audit.read","audit.manage","management_review.read","management_review.manage",
    ].map(permission=>({...scope,permission}))};
    const other={...context,organizationId:foreign.organizationId,userId:foreign.ownerId};
    const risks=new RiskRegisterService(new PrismaRiskRegisterStore()),follow=new QualityFollowUpService(new PrismaQualityFollowUpStore());
    const audits=new AuditAccreditationService(),reviews=new ManagementReviewService();
    const assessment={likelihood:4,impact:4,controls:"Synthetic controls",rationale:"Synthetic assessment",ownerUserId:ownerId,reviewDueAt:"2027-01-05"};
    const risk=await risks.create(context,{...assessment,riskNumber:"R-1",title:"Sample handling",process:"Laboratory",description:"Synthetic risk"});
    await expect(risks.detail(context,risk.id)).resolves.toMatchObject({assessment:{score:16,revision:1,disposition:"OPEN"},history:[{revision:1}]});
    await expect(risks.detail(other,risk.id)).resolves.toBeNull();
    await expect(risks.create(context,{...assessment,riskNumber:"R-1",title:"Duplicate",process:"Lab",description:"Duplicate"})).rejects.toThrow("already in use");
    await expect(db.$executeRaw`UPDATE "RiskAssessment" SET likelihood=1 WHERE "riskId"=${risk.id}::uuid`).rejects.toThrow("append-only");
    const attempts=await Promise.all([1,2].map(()=>follow.link(context,{source:"RISK_RECORD",sourceId:risk.id,operation:"CREATE",reason:"Investigate shared cause"})));
    expect(attempts.map(a=>a.created).sort()).toEqual([false,true]);
    const eventId=attempts[0].followUp.eventId,eventNumber=attempts[0].followUp.eventNumber;
    expect(attempts[1].followUp.eventId).toBe(eventId);
    await expect(follow.options(other,"RISK_RECORD",risk.id)).resolves.toBeNull();
    const audit=await audits.createAudit(context,{organizationId,auditNumber:"AUD-LINK",title:"Synthetic audit",scope:"Synthetic scope"});
    await audits.transitionAudit(context,{organizationId,auditId:audit.id,toStatus:"IN_PROGRESS",reason:"Begin audit"});
    const finding=await audits.addFinding(context,{organizationId,auditId:audit.id,findingNumber:"F-LINK",severity:"MAJOR",description:"Shared issue",assignment:{ownerUserId:ownerId,dueOn:"2027-01-05"}});
    const foreignEvent=await createEvent(foreign,"QE-FOREIGN");
    await expect(follow.link(context,{source:"AUDIT_FINDING",sourceId:finding.id,operation:"REUSE",eventId:foreignEvent,reason:"Invalid foreign event"})).rejects.toThrow("available quality event");
    await expect(follow.link(context,{source:"AUDIT_FINDING",sourceId:finding.id,operation:"REUSE",eventId,reason:"Same root cause"})).resolves.toMatchObject({created:false,linked:true,followUp:{eventId}});
    const review=await reviews.createReview(context,{organizationId,reviewNumber:"MR-LINK",title:"Synthetic review"});
    await reviews.transitionReview(context,{organizationId,managementReviewId:review.id,toStatus:"IN_PROGRESS",reason:"Begin review"});
    const action=await reviews.addAction(context,{organizationId,managementReviewId:review.id,ownerUserId:ownerId,description:"Shared corrective action"});
    await expect(follow.link(context,{source:"MANAGEMENT_REVIEW_ACTION",sourceId:action.id,operation:"REUSE",eventId,reason:"Same root cause"})).resolves.toMatchObject({created:false,linked:true,followUp:{eventId}});
    const [counts]=await db.$queryRaw<{events:number;links:number}[]>`SELECT
      (SELECT count(*)::int FROM "QualityEvent" WHERE "organizationId"=${organizationId}::uuid) AS events,
      (SELECT count(*)::int FROM "QualityEventSystemTrigger" WHERE "organizationId"=${organizationId}::uuid AND "eventId"=${eventId}::uuid) AS links`;
    expect(counts).toEqual({events:1,links:3});
    await audits.transitionFinding(context,{organizationId,auditFindingId:finding.id,toStatus:"UNDER_REVIEW",reason:"Begin finding review"});
    const closeFinding={organizationId,auditFindingId:finding.id,toStatus:"CLOSED" as const,reason:"Verified evidence"};
    const completeAction={organizationId,managementReviewActionId:action.id,toStatus:"COMPLETED" as const,reason:"Verified evidence"};
    const accept={...assessment,riskId:risk.id,expectedRevision:1,disposition:"ACCEPTED" as const};
    await expect(audits.transitionFinding(context,closeFinding)).rejects.toThrow("signed closure");
    await expect(reviews.transitionAction(context,completeAction)).rejects.toThrow("signed closure");
    await expect(risks.revise(context,accept)).rejects.toThrow("signed closure");
    const events=new PrismaQualityEventStore(),capa=new PrismaQualityCapaStore(),investigations=new PrismaQualityInvestigationStore();
    const lifecycle={organizationId,eventId,actorUserId:ownerId,reason:"Synthetic review"};
    await events.updateLifecycle({...lifecycle,status:"INVESTIGATING",expectedLifecycleRevision:0});
    await investigations.create({organizationId,eventId,findings:"Synthetic finding",affectedScope:"Scope",evidenceSummary:null,evidenceFileId:null,
      rootCauseMethod:"FIVE_WHYS",rootCause:"Shared cause",riskLikelihood:4,riskImpact:4,investigatorUserId:ownerId});
    await events.updateLifecycle({...lifecycle,status:"ACTION_REQUIRED",expectedLifecycleRevision:1});
    const capaAction=await capa.create({organizationId,eventId,actionType:"CORRECTIVE",description:"One shared CAPA",ownerUserId:ownerId,dueAt:new Date("2027-01-05"),actorUserId:ownerId});
    await expect(getAuditRecord(context,audit.id)).resolves.toMatchObject({findings:[{id:finding.id,qualityFollowUp:{eventId,totalActions:1,openActions:1}}]});
    await expect(getManagementReview(context,review.id)).resolves.toMatchObject({actions:[{id:action.id,qualityFollowUp:{eventId,totalActions:1}}]});
    const auditReader={...context,grants:[{...scope,permission:"audit.read"}]};
    await expect(getAuditRecord(auditReader,audit.id)).resolves.toMatchObject({findings:[{qualityFollowUp:null}],canLinkQualityFollowUp:false});
    const snapshots=await Promise.all([reviews.addSourceSnapshot(context,{managementReviewId:review.id,source:"QUALITY_CAPA"}),reviews.addSourceSnapshot(context,{managementReviewId:review.id,source:"QUALITY_CAPA"})]);
    expect(snapshots[0].id).toBe(snapshots[1].id);
    await reviews.addSourceSnapshot(context,{managementReviewId:review.id,source:"RISK"});
    expect((await getManagementReview(context,review.id))?.inputs).toEqual(expect.arrayContaining([
      expect.objectContaining({snapshotSource:"QUALITY_CAPA",summary:expect.stringContaining("Open CAPA actions: 1")}),
      expect.objectContaining({snapshotSource:"RISK",summary:expect.stringContaining("Current high or critical scores: 1")}),
    ]));
    await capa.complete({organizationId,eventId,capaActionId:capaAction.id,completionEvidence:"Synthetic completion",completionEvidenceFileId:null,expectedAssignmentVersion:0,actorUserId:ownerId});
    await capa.verify({organizationId,eventId,capaActionId:capaAction.id,result:"PASS",evidence:"Synthetic verified outcome",evidenceFileId:null,actorUserId:ownerId});
    await events.updateLifecycle({...lifecycle,status:"VERIFICATION",expectedLifecycleRevision:2});
    await new PrismaQualityClosureStore().commitClosure({organizationId,eventId,eventNumber,signerUserId:ownerId,closureReason:"Synthetic closure",
      payloadHash:"a".repeat(64),signedAt:new Date(),authenticationValidUntil:new Date(Date.now()+300000)});
    await audits.transitionFinding(context,closeFinding);
    await reviews.transitionAction(context,completeAction);
    await expect(risks.revise(context,accept)).resolves.toMatchObject({revision:2});
    await expect(risks.revise(context,accept)).rejects.toThrow("changed");
    await expect(risks.detail(context,risk.id)).resolves.toMatchObject({assessment:{revision:2,disposition:"ACCEPTED"},history:[{revision:2},{revision:1}],qualityFollowUp:{signedClosed:true,totalActions:1}});
    expect((await risks.list(context)).rows).toMatchObject([{id:risk.id,assessment:{revision:2,disposition:"ACCEPTED"},qualityFollowUp:{eventId,signedClosed:true,totalActions:1}}]);
  },60000);

  it("loads one exact quality workspace, saves combined lifecycle changes and rejects stale lifecycle and CAPA revisions", async () => {
    const tenant=await createTenant(),foreign=await createTenant();
    const {organizationId,ownerId}=tenant;
    const events=new PrismaQualityEventStore(),capa=new PrismaQualityCapaStore(),investigations=new PrismaQualityInvestigationStore();
    const service=new QualityEventWorkspaceService(new PrismaQualityEventWorkspaceStore());
    const context:AuthorizationContext={organizationId,userId:ownerId,userState:"ACTIVE",grants:[
      {permission:"quality_event.read",scopeType:"ORGANIZATION",scopeId:null},
      {permission:"quality_event.manage",scopeType:"ORGANIZATION",scopeId:null},
    ]};
    const event=await events.createEvent({organizationId,type:"NONCONFORMANCE",severity:"HIGH",source:"MANUAL",summary:"Synthetic guided workflow",
      description:"Synthetic report",discoveredAt:new Date("2026-12-01"),ownerUserId:null,dueAt:null,actorUserId:ownerId});
    const eventId=event.id,scope={organizationId,eventId,actorUserId:ownerId,reason:"Synthetic assigned investigation"};
    let snapshot=await service.read(context,eventId);
    expect(snapshot).toMatchObject({event:{status:"OPEN"},lifecycleRevision:0,investigations:[],actions:[],canManage:true});
    expect(snapshot!.owners.map(owner=>owner.id)).toEqual([ownerId]);
    expect(nextQualityStep(snapshot!.readiness)).toMatchObject({step:"lifecycle",advance:true});
    expect(await service.read({...context,organizationId:foreign.organizationId,userId:foreign.ownerId},eventId)).toBeNull();
    expect(await service.read({...context,grants:context.grants.slice(0,1)},eventId)).toMatchObject({owners:[],canManage:false});
    await events.updateLifecycle({...scope,status:"INVESTIGATING",ownerUserId:ownerId,dueAt:new Date("2026-12-15"),expectedLifecycleRevision:0});
    snapshot=await service.read(context,eventId);
    expect(snapshot).toMatchObject({event:{status:"INVESTIGATING",ownerUserId:ownerId,dueAt:new Date("2026-12-15")},lifecycleRevision:3});
    expect(snapshot!.lifecycle.map(row=>row.kind).sort()).toEqual(["DUE_DATE","OWNER","STATUS"]);
    await expect(events.updateLifecycle({...scope,dueAt:new Date("2026-12-25"),expectedLifecycleRevision:0})).rejects.toThrow("lifecycle changed");
    const attempts=await Promise.allSettled([
      events.updateLifecycle({...scope,dueAt:new Date("2026-12-20"),expectedLifecycleRevision:3}),
      events.updateLifecycle({...scope,dueAt:new Date("2026-12-21"),expectedLifecycleRevision:3}),
    ]);
    expect(attempts.filter(result=>result.status==="fulfilled")).toHaveLength(1);
    expect(attempts.filter(result=>result.status==="rejected")).toHaveLength(1);
    expect(await db.auditEvent.count({where:{organizationId,entityId:eventId,action:"QUALITY_EVENT_LIFECYCLE_UPDATED"}})).toBe(2);
    await investigations.create({organizationId,eventId,findings:"Synthetic finding",affectedScope:"Synthetic scope",evidenceSummary:null,evidenceFileId:null,rootCauseMethod:"FIVE_WHYS",rootCause:"Synthetic cause",riskLikelihood:2,riskImpact:3,investigatorUserId:ownerId});
    snapshot=await service.read(context,eventId);
    expect(nextQualityStep(snapshot!.readiness)).toMatchObject({step:"lifecycle",advance:true});
    await events.updateLifecycle({...scope,status:"ACTION_REQUIRED",expectedLifecycleRevision:snapshot!.lifecycleRevision});
    const action=await capa.create({organizationId,eventId,actionType:"CORRECTIVE",description:"Synthetic corrective action",ownerUserId:ownerId,dueAt:new Date("2026-12-29"),actorUserId:ownerId});
    snapshot=await service.read(context,eventId);
    expect(nextQualityStep(snapshot!.readiness)).toMatchObject({step:"capa",actionId:action.id});
    await capa.changeAssignment({organizationId,eventId,capaActionId:action.id,ownerUserId:ownerId,dueAt:new Date("2027-01-04"),reason:"Synthetic due change",expectedVersion:0,actorUserId:ownerId});
    const complete={organizationId,eventId,capaActionId:action.id,completionEvidence:"Synthetic completion",completionEvidenceFileId:null,actorUserId:ownerId};
    await expect(capa.complete({...complete,expectedAssignmentVersion:0})).rejects.toThrow("Assignment changed");
    await capa.complete({...complete,expectedAssignmentVersion:1});
    snapshot=await service.read(context,eventId);
    expect(snapshot).toMatchObject({readiness:{completedWithoutPass:1,openActions:0},assignmentChanges:[{version:1}]});
    expect(nextQualityStep(snapshot!.readiness)).toMatchObject({step:"capa",actionId:action.id});
    await capa.verify({organizationId,eventId,capaActionId:action.id,result:"PASS",evidence:"Synthetic verified outcome",evidenceFileId:null,actorUserId:ownerId});
    await events.updateLifecycle({...scope,status:"VERIFICATION",expectedLifecycleRevision:snapshot!.lifecycleRevision});
    snapshot=await service.read(context,eventId);
    expect(snapshot).toMatchObject({event:{status:"VERIFICATION"},readiness:{hasInvestigation:true,totalActions:1,openActions:0,completedWithoutPass:0},closure:null});
    expect(nextQualityStep(snapshot!.readiness)).toMatchObject({step:"closure"});
    expect(await db.auditEvent.count({where:{organizationId,entityId:action.id,action:"QUALITY_CAPA_ACTION_COMPLETED"}})).toBe(1);
  },60000);

  it("reassigns an open CAPA through immutable versioned history and rejects stale, closed, or foreign changes", async () => {
    const store=new PrismaQualityCapaStore(),tenant=await createTenant(),foreign=await createTenant();
    const eventId=await createEvent(tenant,"QE-ASSIGN"),actionId=await createAction(tenant,eventId,"Synthetic reassignment",null);
    const owner=await db.user.create({data:{organizationId:tenant.organizationId,email:"new-owner@example.invalid",firstName:"Synthetic",lastName:"Replacement",status:"ACTIVE"}});
    const input={organizationId:tenant.organizationId,eventId,capaActionId:actionId,expectedVersion:0,ownerUserId:owner.id,
      dueAt:new Date("2026-12-15T00:00:00Z"),reason:"Synthetic owner transfer",actorUserId:tenant.ownerId};
    await expect(store.changeAssignment({...input,ownerUserId:foreign.ownerId})).rejects.toThrow("active owner");
    const attempts=await Promise.allSettled([store.changeAssignment(input),store.changeAssignment(input)]);
    expect(attempts.filter(result=>result.status==="fulfilled")).toHaveLength(1);
    expect(attempts.filter(result=>result.status==="rejected")).toHaveLength(1);
    expect(await store.list(tenant.organizationId,eventId)).toMatchObject([{id:actionId,ownerUserId:owner.id,assignmentVersion:1,dueAt:new Date("2026-12-15T00:00:00Z")}]);
    expect(await store.listAssignmentHistory(tenant.organizationId,eventId)).toMatchObject([{version:1,capaActionId:actionId,
      previousOwnerName:"Synthetic Owner",nextOwnerName:"Synthetic Replacement",reason:input.reason}]);
    expect(await store.listAssignmentHistory(foreign.organizationId,eventId)).toEqual([]);
    expect(await store.listWorklist(tenant.organizationId)).toMatchObject([{id:actionId,ownerUserId:owner.id,dueAt:"2026-12-15"}]);
    await expect(store.changeAssignment({...input,expectedVersion:1})).rejects.toThrow("different owner or due date");
    await expect(db.$executeRaw`UPDATE "QualityCapaAction" SET "dueAt"='2027-01-01' WHERE "id"=${actionId}::uuid`).rejects.toThrow("governed history");
    await expect(db.$executeRaw`DELETE FROM "QualityCapaAssignmentChange" WHERE "capaActionId"=${actionId}::uuid`).rejects.toThrow("append-only");
    const [audit]=await db.$queryRaw<{metadata:Record<string,unknown>}[]>`SELECT "metadata" FROM "AuditEvent" WHERE "entityId"=${actionId}::uuid AND "action"='QUALITY_CAPA_ASSIGNMENT_CHANGED'`;
    expect(audit.metadata).toMatchObject({version:1,previousOwnerUserId:tenant.ownerId,nextOwnerUserId:owner.id});
    const completed=await createAction(tenant,eventId,"Completed",new Date());
    await expect(store.changeAssignment({...input,capaActionId:completed})).rejects.toThrow("Only open CAPA");
    const closed=await createEvent(tenant,"QE-CLOSED-ASSIGN",true);
    const closedAction=await createAction(tenant,closed,"Closed",null);
    await expect(store.changeAssignment({...input,eventId:closed,capaActionId:closedAction})).rejects.toThrow("after quality event closure");
  });

  it("lists only pending work from its tenant and follows the closure rule for effectiveness", async () => {
    const store = new PrismaQualityCapaStore();
    const tenant = await createTenant();
    const otherTenant = await createTenant();
    const eventId = await createEvent(tenant, "QE-000001");
    const secondEventId = await createEvent(tenant, "QE-000002");
    const closedEventId = await createEvent(tenant, "QE-000003", true);
    const otherEventId = await createEvent(otherTenant, "QE-000001");
    const open = await createAction(tenant, eventId, "Open action", null);
    const pending = await createAction(tenant, secondEventId, "Pending review", new Date("2026-11-02T00:01:00Z"));
    const failed = await createAction(tenant, secondEventId, "Failed review", new Date("2026-11-03T00:01:00Z"));
    await createAction(tenant, closedEventId, "Closed event action", null);
    const other = await createAction(otherTenant, otherEventId, "Other tenant action", null);
    await recordCheck(tenant, secondEventId, failed, "FAIL");

    const first = await store.listWorklist(tenant.organizationId);
    expect(first.map(item => [item.id, item.stage])).toEqual([
      [open, "OPEN"], [pending, "NEEDS_CHECK"], [failed, "FAILED_CHECK"],
    ]);
    expect(first[1]).toEqual(expect.objectContaining({
      eventId: secondEventId, eventNumber: "QE-000002", eventStatus: "VERIFICATION", ownerUserId: tenant.ownerId,
      ownerName: "Synthetic Owner", dueAt: "2026-11-01", completedAt: "2026-11-02",
    }));
    expect(first[1]).not.toHaveProperty("completionEvidence");
    expect((await store.listWorklist(otherTenant.organizationId)).map(item => item.id)).toEqual([other]);

    await recordCheck(tenant, secondEventId, failed, "PASS");
    await recordCheck(tenant, secondEventId, failed, "FAIL");
    expect((await store.listWorklist(tenant.organizationId)).map(item => item.id)).toEqual([open, pending]);
  });

  it("reloads a QA measurement's linked event and CAPA only for authorized same-tenant readers", async () => {
    const { organizationId, ownerId } = await createTenant();
    const other = await createTenant();
    await db.user.update({ where: { id: ownerId }, data: { status: "ACTIVE" } });
    const context: AuthorizationContext = {
      organizationId, userId: ownerId, userState: "ACTIVE",
      grants: ["qa.read", "qa.manage", "quality_event.read", "quality_event.manage"].map(permission => ({
        permission, scopeType: "ORGANIZATION", scopeId: null,
      })),
    };
    const [plan] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "QaPlan" ("organizationId", "planNumber", title, "periodStart", "periodEnd", "ownerUserId", "createdByUserId", status)
      VALUES (${organizationId}::uuid, 'QA-1', '=Synthetic QA', '2020-01-01', '2020-12-31', ${ownerId}::uuid, ${ownerId}::uuid, 'APPROVED')
      RETURNING id
    `;
    const [indicator] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "QaIndicator" ("organizationId", "planId", "indicatorNumber", title, description, phase,
        "ownerUserId", frequency, "measurementType", "numeratorDefinition", direction, target, "warningThreshold")
      VALUES (${organizationId}::uuid, ${plan.id}::uuid, 'QI-1', 'Synthetic indicator', 'Count exceptions', 'SYSTEM',
        ${ownerId}::uuid, 'MONTHLY', 'COUNT', 'Exceptions', 'LOWER_IS_BETTER', 1, 3)
      RETURNING id
    `;
    await expect(listQaPerformance(context, "CUSTOM", "2026-12-08")).resolves.toMatchObject([{
      id: plan.id, indicatorCount: 1, indicatorsWithoutMeasurements: 1, meetsTarget: 0, warnings: 0,
      outsideLimit: 0, noData: 0, quality: { openEvents: 0, openActions: 0, overdueActions: 0, completedActions: 0 },
    }]);
    const measurement = await recordQaMeasurement(context, indicator.id, {
      periodStart: "2020-01-01", periodEnd: "2020-01-31", numerator: 4, denominator: null, sourceNote: "Synthetic log <script>alert(1)</script>",
    });
    await expect(listQaMeasurements(context, indicator.id)).resolves.toMatchObject([{ id: measurement.id, qualityEvent: null }]);
    const event = await initiateQaMeasurementQualityEvent(context, measurement.id, { severity: "HIGH", reason: "Investigate exceptions" });
    await expect(initiateQaMeasurementQualityEvent(context, measurement.id.toUpperCase(), {
      severity: "LOW", reason: "Different retry details",
    })).resolves.toEqual({ ...event, created: false });

    await db.$executeRaw`
      UPDATE "QualityEvent" SET "ownerUserId" = ${ownerId}::uuid, "dueAt" = '2020-03-01', "status" = 'VERIFICATION'
      WHERE "organizationId" = ${organizationId}::uuid AND id = ${event.eventId}::uuid
    `;
    await new PrismaQualityInvestigationStore().create({
      organizationId, eventId: event.eventId, investigatorUserId: ownerId, findings: "Synthetic finding",
      affectedScope: "Synthetic scope", evidenceSummary: null, evidenceFileId: null, rootCauseMethod: "FIVE_WHYS",
      rootCause: "Incomplete instructions", riskLikelihood: 1, riskImpact: 2,
    });
    const tenant = { organizationId, ownerId };
    const open = await createAction(tenant, event.eventId, "Follow up", null);
    const completed = await createAction(tenant, event.eventId, "Revise instructions", new Date("2020-02-20"));
    await recordCheck(tenant, event.eventId, completed, "FAIL");
    await recordCheck(tenant, event.eventId, completed, "PASS");
    await expect(listQaMeasurements(context, indicator.id)).resolves.toMatchObject([{
      id: measurement.id,
      qualityEvent: {
        id: event.eventId, eventNumber: event.eventNumber, ownerName: "Synthetic Owner", dueAt: "2020-03-01",
        status: "VERIFICATION", severity: "HIGH", closedAt: null,
        investigation: { method: "FIVE_WHYS", rootCause: "Incomplete instructions" },
        actions: expect.arrayContaining([
          expect.objectContaining({ id: open, status: "OPEN", overdue: true, effectiveness: null }),
          expect.objectContaining({ id: completed, status: "COMPLETED", overdue: false, effectiveness: "PASS" }),
        ]),
      },
    }]);
    await expect(listQaPerformance(context, null, "2026-12-08")).resolves.toMatchObject([{
      id: plan.id, indicatorCount: 1, indicatorsWithoutMeasurements: 0, outsideLimit: 1, noData: 0,
      quality: { openEvents: 1, openActions: 1, overdueActions: 1, completedActions: 1 },
    }]);
    await expect(listQaPerformance(context, "MONTHLY", "2026-12-08")).resolves.toEqual([]);
    await expect(listQaPerformance({ ...context, organizationId: other.organizationId, userId: other.ownerId }, null, "2026-12-08"))
      .resolves.toEqual([]);
    const qaOnly = { ...context, grants: context.grants.filter(grant => grant.permission === "qa.read") };
    await expect(listQaPerformance(qaOnly, null, "2026-12-08")).resolves.toMatchObject([{
      id: plan.id, outsideLimit: 1, quality: null,
    }]);
    await expect(listQaMeasurements(qaOnly, indicator.id)).resolves.toMatchObject([{ id: measurement.id, qualityEvent: null }]);
    await expect(listQaMeasurements({
      ...context, grants: [...qaOnly.grants, { permission: "quality_event.read", scopeType: "SITE", scopeId: indicator.id }],
    }, indicator.id)).resolves.toMatchObject([{ id: measurement.id, qualityEvent: null }]);
    await expect(listQaMeasurements({ ...context, organizationId: other.organizationId, userId: other.ownerId }, indicator.id))
      .resolves.toEqual([]);

    const exportGrant = { permission: "report.export", scopeType: "ORGANIZATION", scopeId: null } as const;
    const reportingContext = { ...context, grants: [...context.grants, exportGrant] };
    const period = { start: "2020-01-01", end: "2020-03-31" };
    await expect(exportQaPerformance(context, plan.id, period)).rejects.toThrow();
    const report = await exportQaPerformance(reportingContext, plan.id, period);
    expect(report?.filename).toBe("qa-performance-2020-01-01-2020-03-31.csv");
    expect(report?.csv).toContain("'=Synthetic QA");
    expect(report?.csv).toContain("2020-03-31");
    const audit = await db.auditEvent.findFirst({ where: {
      organizationId, entityId: plan.id, action: "QA_PERFORMANCE_EXPORTED_CSV",
    } });
    expect(audit?.metadata).toMatchObject({
      periodStart: period.start, periodEnd: period.end, includesQualityEvents: true,
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(await exportQaPerformance({ ...qaOnly, grants: [...qaOnly.grants, exportGrant] }, plan.id, period))
      .toMatchObject({ csv: expect.stringContaining("Restricted") });
    await expect(exportQaPerformance(reportingContext, plan.id, { start: "2020-02-01", end: "2020-02-29" }))
      .resolves.toMatchObject({ csv: expect.stringContaining("2020-02-29") });
    await expect(listQaPerformance(context, null, "2026-12-08", { planId: plan.id, start: "2020-02-01", end: "2020-02-29" }))
      .resolves.toMatchObject([{ outsideLimit: 0, indicatorsWithoutMeasurements: 1, quality: { openEvents: 0, completedActions: 0 } }]);
    expect(qaReportPeriod.safeParse({ start: "2020-02-30", end: "2020-03-31" }).success).toBe(false);
    await expect(exportQaPerformance(reportingContext, plan.id, { start: "2019-01-01", end: "2020-03-31" })).resolves.toBeNull();
    await expect(exportQaPerformance({ ...reportingContext, organizationId: other.organizationId, userId: other.ownerId }, plan.id, period))
      .resolves.toBeNull();

    const management = new ManagementReviewService();
    const managementGrant = { permission: "management_review.manage", scopeType: "ORGANIZATION", scopeId: null } as const;
    const reviewContext = { ...context, grants: [...context.grants, managementGrant] };
    const review = await management.createReview(reviewContext, {
      organizationId, reviewNumber: "MR-1", title: "Synthetic management review",
    });
    const input = { managementReviewId: review.id, planId: plan.id, ...period };
    await expect(management.listOpenReviewsForQa(reviewContext)).resolves.toMatchObject([{ id: review.id }]);
    await expect(management.addQaPerformanceInput(context, input)).rejects.toThrow("Access denied");
    await expect(management.addQaPerformanceInput({
      ...reviewContext, organizationId: other.organizationId, userId: other.ownerId,
    }, input)).rejects.toThrow("before review completion");
    const [first, second] = await Promise.all([
      management.addQaPerformanceInput(reviewContext, input),
      management.addQaPerformanceInput(reviewContext, input),
    ]);
    expect(first.id).toBe(second.id);
    expect([first.created, second.created].sort()).toEqual([false, true]);
    const [record] = await db.$queryRaw<Array<{ summary: string; type: string }>>`
      SELECT summary, "inputType"::text AS type FROM "ManagementReviewInput"
      WHERE "organizationId" = ${organizationId}::uuid AND id = ${first.id}::uuid
    `;
    expect(record.type).toBe("QUALITY_METRICS");
    expect(record.summary).toContain("Outside limit: 1");
    expect(record.summary).toContain("Linked open events: 1");
    expect(record.summary).not.toContain("Incomplete instructions");
    const reviewAudit = await db.auditEvent.findFirst({ where: {
      organizationId, entityId: review.id, action: "MANAGEMENT_REVIEW_INPUT_RECORDED",
    } });
    expect(reviewAudit?.metadata).toMatchObject({ inputId: first.id, qaSource: { planId: plan.id, ...period } });
    await management.transitionReview(reviewContext, {
      organizationId, managementReviewId: review.id, toStatus: "CANCELLED", reason: "Synthetic review ended",
    });
    await expect(management.listOpenReviewsForQa(reviewContext)).resolves.toEqual([]);
    await expect(management.addQaPerformanceInput(reviewContext, input)).rejects.toThrow("before review completion");

    const reviewReadGrant = { permission: "management_review.read", scopeType: "ORGANIZATION", scopeId: null } as const;
    const evidenceContext = { ...reportingContext, grants: [...reportingContext.grants, reviewReadGrant] };
    expect(await getManagementReview(evidenceContext, review.id)).toMatchObject({
      inputs: [{ qaPlanId: plan.id, summary: expect.stringContaining("Linked open events: 1") }],
    });
    expect(await getManagementReview({ ...qaOnly, grants: [...qaOnly.grants, reviewReadGrant] }, review.id))
      .toMatchObject({ hasInputs: true, inputs: [] });
    expect(await getManagementReview({ ...reviewContext, grants: [reviewReadGrant] }, review.id))
      .toMatchObject({ hasInputs: true, inputs: [] });

    const evidence = await exportQaInspectionEvidence(evidenceContext, plan.id);
    expect(evidence?.html).toContain("Incomplete instructions");
    expect(evidence?.html).toContain("QA audit and approval history");
    expect(evidence?.html).toContain("MR-1");
    expect(evidence?.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(evidence?.html).not.toContain("<script>");
    const restricted = await exportQaInspectionEvidence({
      ...qaOnly, grants: [...qaOnly.grants, exportGrant, reviewReadGrant],
    }, plan.id);
    expect(restricted?.html).not.toContain(event.eventNumber);
    expect(restricted?.html).not.toContain("MR-1");
    expect(restricted?.html).not.toContain("Incomplete instructions");
    await expect(exportQaInspectionEvidence(context, plan.id)).rejects.toThrow();
    await expect(exportQaInspectionEvidence({
      ...evidenceContext, organizationId: other.organizationId, userId: other.ownerId,
    }, plan.id)).resolves.toBeNull();
    const evidenceAudit = await db.auditEvent.findFirst({ where: {
      organizationId, entityId: plan.id, action: "QA_INSPECTION_EVIDENCE_EXPORTED",
    }, orderBy: { occurredAt: "asc" } });
    expect(evidenceAudit?.metadata).toMatchObject({
      includeQuality: true, includeReviews: true, measurements: 1, sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    const nextMeasurement=await recordQaMeasurement(context,indicator.id,{periodStart:"2020-02-01",periodEnd:"2020-02-29",numerator:5,denominator:null,sourceNote:"Another occurrence"});
    const follow=new QualityFollowUpService(new PrismaQualityFollowUpStore());
    await expect(follow.link(context,{source:"QA_MEASUREMENT",sourceId:nextMeasurement.id,operation:"REUSE",eventId:event.eventId,reason:"Same underlying cause"})).resolves.toMatchObject({created:false,followUp:{eventId:event.eventId}});
    await expect(initiateQaMeasurementQualityEvent(context,nextMeasurement.id,{severity:"HIGH",reason:"Retry from previous client"})).resolves.toMatchObject({eventId:event.eventId,created:false});
    await expect(listQaPerformance(context,null,"2026-12-08")).resolves.toMatchObject([{outsideLimit:2,quality:{openEvents:1,openActions:1,completedActions:1}}]);
    const packet=await exportQaInspectionEvidence(evidenceContext,plan.id);
    expect(packet?.html).toContain(nextMeasurement.id);
    expect(packet?.html?.match(/Revise instructions/g)).toHaveLength(1);
    const workspace=new QualityEventWorkspaceService(new PrismaQualityEventWorkspaceStore());
    expect((await workspace.read(context,event.eventId))?.sources).toEqual(expect.arrayContaining([
      expect.objectContaining({source:"QA_MEASUREMENT",sourceId:measurement.id,parentId:plan.id,secondaryId:indicator.id}),
      expect.objectContaining({source:"QA_MEASUREMENT",sourceId:nextMeasurement.id,parentId:plan.id}),
    ]));
    expect((await workspace.read({...context,grants:context.grants.filter(g=>g.permission.startsWith("quality_event."))},event.eventId))?.sources).toEqual([]);
  });

  it("governs review inputs, decisions, and actions after review completion", async () => {
    const tenant = await createTenant();
    const other = await createTenant();
    const scope = { scopeType: "ORGANIZATION", scopeId: null } as const;
    const context: AuthorizationContext = {
      organizationId: tenant.organizationId, userId: tenant.ownerId, userState: "ACTIVE",
      grants: [{ permission: "management_review.read", ...scope }, { permission: "management_review.manage", ...scope }],
    };
    const service = new ManagementReviewService();
    const organizationId = tenant.organizationId;
    const review = await service.createReview(context, { organizationId, reviewNumber: "MR-WORKSPACE", title: "Synthetic review cycle" });
    const fields = { organizationId, managementReviewId: review.id };
    await expect(listManagementReviews(context)).resolves.toMatchObject([{ id: review.id, status: "PLANNED" }]);
    await expect(listManagementReviewOwners(context)).resolves.toMatchObject([{ id: tenant.ownerId }]);
    await service.transitionReview(context, { ...fields, toStatus: "IN_PROGRESS", reason: "Meeting started" });
    const complete = { ...fields, toStatus: "COMPLETED" as const, reason: "Review recorded" };
    await expect(service.transitionReview(context, complete)).rejects.toThrow(/one input and one decision/);
    const file = await db.fileObject.create({ data: {
      organizationId, uploadedByUserId: tenant.ownerId, storageKey: "synthetic-review-evidence",
      originalName: "Review input.txt", mimeType: "text/plain", sizeBytes: 12, sha256: "a".repeat(64),
    } });
    await db.auditEvent.create({ data: {
      organizationId, actorUserId: tenant.ownerId, action: "EVIDENCE_FILE_UPLOADED_PENDING_SCAN",
      entityType: "FileObject", entityId: file.id, newHash: file.sha256, metadata: { evidenceDomain: "MANAGEMENT-REVIEW" },
    } });
    await expect(listReviewEvidence(organizationId)).resolves.toMatchObject([{ id: file.id, status: "PENDING_SCAN" }]);
    const evidence = { ...fields, inputType: "AUDIT_SUMMARY" as const, summary: "Synthetic audit input", evidenceFileId: file.id };
    await expect(service.addInput(context, evidence)).rejects.toThrow(/passed malware scanning/);
    await db.fileObject.update({ where: { id: file.id }, data: { status: "AVAILABLE" } });
    const input = await service.addInput(context, evidence);
    await expect(service.transitionReview(context, complete)).rejects.toThrow(/one input and one decision/);
    const decision = await service.addDecision(context, { ...fields, decision: "Record follow-up", rationale: "Synthetic finding" });
    await expect(service.addAction(context, { ...fields, ownerUserId: other.ownerId, description: "Invalid assignee" }))
      .rejects.toThrow(/active user in the organization/);
    const action = await service.addAction(context, {
      ...fields, ownerUserId: tenant.ownerId, description: "Follow up after meeting", dueAt: "2020-01-01T12:00:00Z",
    });
    await service.transitionReview(context, complete);
    const coworker = await db.user.create({ data: {
      organizationId, email: "follow-up-coworker@example.invalid", firstName: "Review", lastName: "Coworker",
    } });
    const assignmentPayload = { managementReviewId: review.id, managementReviewActionId: action.id };
    await db.$executeRaw`
      INSERT INTO "NotificationOutbox" ("organizationId", "eventKey", "recipientUserId", channel, status,
        "templateKey", "topicKey", payload, "sentAt")
      VALUES (${organizationId}::uuid, ${"review-action-" + action.id}, ${tenant.ownerId}::uuid, 'IN_APP', 'SENT',
        'LAB_CONFIGURED_TEMPLATE', 'management_review.action.created', ${JSON.stringify(assignmentPayload)}::jsonb, CURRENT_TIMESTAMP)
    `;
    const inbox = new PrismaDeliveryStore();
    await expect(inbox.listInbox(organizationId, tenant.ownerId)).resolves.toMatchObject([
      { topicKey: "management_review.action.created", payload: assignmentPayload },
    ]);
    await expect(inbox.listInbox(organizationId, coworker.id)).resolves.toEqual([]);
    await expect(listAssignedReviewActions(context)).resolves.toMatchObject([
      { id: action.id, reviewId: review.id, reviewNumber: "MR-WORKSPACE", status: "OPEN", overdue: true },
    ]);
    await expect(listAssignedReviewActions({ ...context, userId: coworker.id })).resolves.toEqual([]);
    await expect(listAssignedReviewActions({ ...context, organizationId: other.organizationId, userId: other.ownerId }))
      .resolves.toEqual([]);
    await expect(service.addDecision(context, { ...fields, decision: "Too late", rationale: "Synthetic finding" }))
      .rejects.toThrow(/IN_PROGRESS/);
    await expect(getManagementReview(context, review.id)).resolves.toMatchObject({
      status: "COMPLETED", hasInputs: true, decisions: [{ id: decision.id }],
      inputs: [{ id: input.id, evidence: { name: file.originalName, available: true } }],
      actions: [{ id: action.id, status: "OPEN", overdue: true }],
    });
    const assignment = { ...fields, managementReviewActionId: action.id, expectedAssignmentVersion: 0,
      ownerUserId: coworker.id, dueAt: "2099-01-01T12:00:00Z", reason: "Synthetic reassignment after review" };
    await expect(service.reviseActionAssignment({ ...context, grants: [{ permission: "management_review.read", ...scope }] }, assignment)).rejects.toThrow();
    await expect(service.reviseActionAssignment(context, { ...assignment, ownerUserId: other.ownerId })).rejects.toThrow(/active user/);
    const change = await service.reviseActionAssignment(context, assignment);
    expect(change.version).toBe(1);
    await expect(listAssignedReviewActions(context)).resolves.toEqual([]);
    await expect(listAssignedReviewActions({ ...context, userId: coworker.id })).resolves.toMatchObject([{ id: action.id, overdue: false }]);
    await expect(service.reviseActionAssignment(context, assignment)).rejects.toThrow(/changed/);
    await expect(db.$executeRaw`UPDATE "ManagementReviewAction" SET "ownerUserId"=${tenant.ownerId}::uuid WHERE id=${action.id}::uuid`).rejects.toThrow();
    await expect(db.$executeRaw`DELETE FROM "ManagementReviewActionAssignmentChange" WHERE id=${change.id}::uuid`).rejects.toThrow();
    await expect(getManagementReview(context, review.id)).resolves.toMatchObject({
      actions: [{ id: action.id, ownerUserId: coworker.id, assignmentVersion: 1, assignmentHistory: [
        { id: change.id, previousOwnerName: expect.any(String), nextOwnerName: "Review Coworker", previousDueAt: expect.any(String), reason: assignment.reason },
      ] }],
    });
    const dueChange = await service.reviseActionAssignment(context, { ...assignment, expectedAssignmentVersion: 1, dueAt: null });
    expect(dueChange.version).toBe(2);
    await expect(getManagementReview(context, review.id)).resolves.toMatchObject({ actions: [{ id: action.id, dueAt: null, assignmentVersion: 2 }] });
    await service.transitionAction(context, {
      organizationId, managementReviewActionId: action.id, toStatus: "COMPLETED", reason: "Follow-up confirmed",
    });
    await expect(service.reviseActionAssignment(context, { ...assignment, expectedAssignmentVersion: 2 })).rejects.toThrow(/no longer open/);
    await expect(listAssignedReviewActions({ ...context, userId: coworker.id })).resolves.toEqual([]);

    await expect(listAssignedReviewActions(context)).resolves.toEqual([]);
    await expect(getManagementReview(context, review.id)).resolves.toMatchObject({
      actions: [{ id: action.id, status: "COMPLETED", overdue: false, history: [{ reason: "Follow-up confirmed" }] }],
    });
    await expect(findReviewInputEvidence(context, review.id, input.id)).resolves.toMatchObject({ id: file.id });
    const outsider = { ...context, organizationId: other.organizationId, userId: other.ownerId };
    await expect(getManagementReview(outsider, review.id)).resolves.toBeNull();
    await expect(findReviewInputEvidence(outsider, review.id, input.id)).resolves.toBeNull();
  });

  it("captures dated management review inputs and preserves each source permission", async () => {
    const { organizationId, ownerId } = await createTenant();
    const outsider = await createTenant();
    const scope = { scopeType: "ORGANIZATION", scopeId: null } as const;
    const context: AuthorizationContext = { organizationId, userId: ownerId, userState: "ACTIVE",
      grants: ["management_review.read", "management_review.manage", "lab_test.read", "training.read",
        "equipment.read", "document.read", "document.review.manage", "audit.read", "audit.manage"]
        .map(permission => ({ ...scope, permission })) };
    const managed = new ManagementReviewService();
    const review = await managed.createReview(context, { organizationId, reviewNumber: "MR-SNAPSHOT", title: "Synthetic review cycle" });
    const input = { managementReviewId: review.id };
    const audits = new AuditAccreditationService();
    await audits.createAudit(context, { organizationId, auditNumber: "AUD-SNAPSHOT", title: "Tenant audit", scope: "Synthetic scope" });
    const isolatedContext = { ...context, organizationId: outsider.organizationId, userId: outsider.ownerId };
    await audits.createAudit(isolatedContext, {
      organizationId: outsider.organizationId, auditNumber: "AUD-SNAPSHOT", title: "Other tenant audit", scope: "Synthetic scope",
    });
    await db.$executeRaw`
      INSERT INTO "Equipment" ("organizationId", "equipmentNumber", name, "createdByUserId", status)
      VALUES (${organizationId}::uuid, 'EQ-SNAPSHOT', 'Synthetic instrument', ${ownerId}::uuid, 'OUT_OF_SERVICE')
    `;
    const [employee] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "Employee" ("organizationId", "employeeNumber", "firstName", "lastName")
      VALUES (${organizationId}::uuid, 'EMP-SNAPSHOT', 'Synthetic', 'Employee') RETURNING id
    `;
    const [course] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "TrainingCourse" ("organizationId", code, title)
      VALUES (${organizationId}::uuid, 'TR-SNAPSHOT', 'Synthetic training') RETURNING id
    `;
    await db.$executeRaw`
      INSERT INTO "TrainingAssignment" ("organizationId", "employeeId", "courseId", "assignedAt", "dueAt", "createdByUserId")
      VALUES (${organizationId}::uuid, ${employee.id}::uuid, ${course.id}::uuid, '2020-01-01', '2020-02-01', ${ownerId}::uuid)
    `;
    const type = await db.documentType.create({ data: { organizationId, code: "SOP-SNAPSHOT", name: "Synthetic SOP" } });
    const document = await db.document.create({ data: {
      organizationId, documentTypeId: type.id, documentNumber: "SOP-SNAPSHOT", title: "Synthetic controlled document",
    } });
    const version = await db.documentVersion.create({ data: {
      organizationId, documentId: document.id, versionNumber: 1, revisionLabel: "1.0", status: "EFFECTIVE",
      authoredByUserId: ownerId, effectiveAt: new Date("2020-01-01"), contentHash: "a".repeat(64), changeSummary: "Synthetic revision",
    } });
    await db.document.update({ where: { id: document.id }, data: { currentVersionId: version.id } });
    await db.documentReviewTask.create({ data: {
      organizationId, documentId: document.id, documentVersionId: version.id, dueAt: new Date("2020-01-31"),
    } });

    const attempts = await Promise.all([
      managed.addSourceSnapshot(context, { ...input, source: "AUDITS" }),
      managed.addSourceSnapshot(context, { ...input, source: "AUDITS" }),
    ]);
    expect(attempts[0].id).toBe(attempts[1].id);
    expect(attempts.map(attempt => attempt.created).sort()).toEqual([false, true]);
    for (const source of ["PT", "EQUIPMENT", "TRAINING", "DOCUMENTS"] as const) {
      await managed.addSourceSnapshot(context, { ...input, source });
    }
    const recorded = await getManagementReview(context, review.id);
    expect(recorded?.inputs).toEqual(expect.arrayContaining([
      expect.objectContaining({ snapshotSource: "AUDITS", summary: expect.stringContaining("Planned audits: 1") }),
      expect.objectContaining({ snapshotSource: "PT", summary: expect.stringContaining("PT events in register: 0") }),
      expect.objectContaining({ snapshotSource: "TRAINING", summary: expect.stringContaining("Overdue training assignments: 1") }),
      expect.objectContaining({ snapshotSource: "EQUIPMENT", summary: expect.stringContaining("Out-of-service equipment: 1") }),
      expect.objectContaining({ snapshotSource: "DOCUMENTS", summary: expect.stringContaining("Overdue reviews of current versions: 1") }),
    ]));
    const docReader = { ...context, grants: ["management_review.read", "management_review.manage", "document.read"]
      .map(permission => ({ ...scope, permission })) };
    await expect(managed.addSourceSnapshot(docReader, { ...input, source: "DOCUMENTS" })).rejects.toThrow("Access denied");
    await expect(getManagementReview(docReader, review.id)).resolves.toMatchObject({ hasInputs: true, inputs: [] });
    const auditReader = { ...docReader, grants: [...docReader.grants, { ...scope, permission: "audit.read" }] };
    expect((await getManagementReview(auditReader, review.id))?.inputs.map(row => row.snapshotSource)).toEqual(["AUDITS"]);
    await expect(managed.addSourceSnapshot(isolatedContext, { ...input, source: "AUDITS" })).rejects.toThrow(/review completion/);
    await expect(getManagementReview(isolatedContext, review.id)).resolves.toBeNull();
    const audit = await db.auditEvent.findMany({ where: {
      organizationId, entityId: review.id, action: "MANAGEMENT_REVIEW_INPUT_RECORDED",
    } });
    expect(audit).toHaveLength(5);
    expect(audit.map(row => row.metadata)).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceSnapshot: expect.objectContaining({ source: "AUDITS", digest: expect.stringMatching(/^[a-f0-9]{64}$/) }) }),
    ]));
    await audits.createAudit(context, { organizationId, auditNumber: "AUD-SNAPSHOT-2", title: "Later audit", scope: "Synthetic scope" });
    await expect(managed.addSourceSnapshot(context, { ...input, source: "AUDITS" })).resolves.toMatchObject({ created: true });
    expect((await getManagementReview(auditReader, review.id))?.inputs.map(row => row.summary)).toEqual(expect.arrayContaining([
      expect.stringContaining("Planned audits: 1"), expect.stringContaining("Planned audits: 2"),
    ]));
    await managed.transitionReview(context, { organizationId, ...input, toStatus: "CANCELLED", reason: "Synthetic review stopped" });
    await expect(managed.addSourceSnapshot(context, { ...input, source: "AUDITS" })).rejects.toThrow(/review completion/);
  }, 30000); // Multiple migrated-database snapshots and permission assertions.

  it("integrates accountable accreditation evidence gaps and expiration without creating separate tasks",async()=>{
    const tenant=await createTenant(),foreign=await createTenant(),{organizationId,ownerId}=tenant;
    await db.user.update({where:{id:ownerId},data:{status:"ACTIVE"}});
    await db.user.update({where:{id:foreign.ownerId},data:{status:"ACTIVE"}});
    const next=await db.user.create({data:{organizationId,email:"accreditation-next@example.invalid",firstName:"Synthetic",lastName:"Reviewer",status:"ACTIVE"}});
    const inactive=await db.user.create({data:{organizationId,email:"accreditation-disabled@example.invalid",firstName:"Synthetic",lastName:"Inactive",status:"INACTIVE"}});
    const grants=(...keys:string[])=>keys.map(permission=>({permission,scopeType:"ORGANIZATION" as const,scopeId:null}));
    const manager:AuthorizationContext={organizationId,userId:ownerId,userState:"ACTIVE",grants:grants("accreditation.read","accreditation.manage","requirement_evidence.read","requirement_evidence.manage","report.read","management_review.read","management_review.manage")};
    const reader={...manager,grants:grants("accreditation.read","requirement_evidence.read","report.read")};
    const programReader={...manager,grants:grants("accreditation.read")},evidenceReader={...manager,grants:grants("requirement_evidence.read","requirement_evidence.manage")};
    const outsider={...manager,organizationId:foreign.organizationId,userId:foreign.ownerId};
    const audits=new AuditAccreditationService(),evidence=new RequirementEvidenceService(),service=new RequirementAccountabilityService();
    const program=await audits.createProgram(manager,{organizationId,programCode:"ACC-WORK",name:"Synthetic program",authorityName:"Internal"});
    const inactiveProgram=await audits.createProgram(manager,{organizationId,programCode:"ACC-INACTIVE",name:"Synthetic inactive",authorityName:"Internal"});
    const foreignProgram=await audits.createProgram(outsider,{organizationId:foreign.organizationId,programCode:"ACC-FOREIGN",name:"Foreign synthetic",authorityName:"Internal"});
    const requirement=(requirementCode:string,parent=program.id)=>audits.addRequirement(manager,{organizationId,accreditationProgramId:parent,requirementCode,title:"Synthetic requirement",requirementText:"Private synthetic requirement text"});
    const gap=await requirement("GAP"),partial=await requirement("PARTIAL"),expiry=await requirement("EXPIRY"),complete=await requirement("COMPLETE"),unassigned=await requirement("UNASSIGNED"),closed=await requirement("INACTIVE",inactiveProgram.id);
    const foreignReq=await audits.addRequirement(outsider,{organizationId:foreign.organizationId,accreditationProgramId:foreignProgram.id,requirementCode:"FOREIGN",title:"Foreign requirement",requirementText:"Foreign private text"});
    const file=await db.fileObject.create({data:{organizationId,storageKey:`synthetic/${randomUUID()}`,originalName:"private-evidence.txt",mimeType:"text/plain",sizeBytes:8,
      sha256:"a".repeat(64),status:"AVAILABLE",uploadedByUserId:ownerId}});
    await db.auditEvent.create({data:{organizationId,actorUserId:ownerId,entityType:"FileObject",entityId:file.id,action:"EVIDENCE_FILE_UPLOADED_PENDING_SCAN",newHash:file.sha256,metadata:{evidenceDomain:"ACCREDITATION"}}});
    const [clock]=await db.$queryRaw<{soon:Date;later:Date}[]>`SELECT CURRENT_TIMESTAMP+interval '5 days' AS soon,CURRENT_TIMESTAMP+interval '60 days' AS later`;
    const map=(id:string,expiresAt?:string)=>evidence.addEvidence(manager,{organizationId,accreditationRequirementId:id,evidenceFileId:file.id,evidenceType:"RECORD",description:"Private synthetic evidence narrative",expiresAt});
    const assess=(id:string,outcome:"COMPLIANT"|"PARTIALLY_COMPLIANT")=>evidence.assessRequirement(manager,{organizationId,accreditationRequirementId:id,outcome,rationale:"Private synthetic rationale"});
    await map(partial.id);await assess(partial.id,"PARTIALLY_COMPLIANT");
    await map(expiry.id,clock.soon.toISOString());await map(expiry.id,clock.later.toISOString());await assess(expiry.id,"COMPLIANT");
    for(const r of [complete,unassigned]){await map(r.id);await assess(r.id,"COMPLIANT");}
    const assign=(id:string,ownerUserId=ownerId,expectedVersion=0)=>service.revise(manager,id,{ownerUserId,expectedVersion,reason:"Private synthetic assignment reason"});
    await expect(service.detail(programReader,gap.id)).rejects.toThrow("Access denied");
    await expect(service.detail(evidenceReader,gap.id)).rejects.toThrow("Access denied");
    await expect(service.revise(reader,gap.id,{ownerUserId:ownerId,expectedVersion:0,reason:"No manage"})).rejects.toThrow("Access denied");
    await expect(service.revise(evidenceReader,gap.id,{ownerUserId:ownerId,expectedVersion:0,reason:"No program read"})).rejects.toThrow("Access denied");
    await expect(assign(foreignReq.id)).rejects.toThrow("Requirement unavailable");
    await expect(assign(gap.id,foreign.ownerId)).rejects.toThrow("active user");
    await expect(assign(gap.id,inactive.id)).rejects.toThrow("active user");
    expect(await service.detail(outsider,gap.id)).toBeNull();
    for(const r of [gap,partial,expiry,complete,closed])await assign(r.id);
    await db.$executeRaw`UPDATE "AccreditationProgram" SET status='INACTIVE' WHERE "organizationId"=${organizationId}::uuid AND id=${inactiveProgram.id}::uuid`;
    await expect(assign(closed.id,next.id,1)).rejects.toThrow("not in an active program");
    expect(await service.detail(reader,closed.id)).toMatchObject({active:false,owners:[],history:[{version:1}]});
    expect(await service.detail(reader,expiry.id)).toMatchObject({active:true,canManage:false,owners:[],currentEvidenceCount:2,latestOutcome:"COMPLIANT",nextExpiry:clock.soon.toISOString(),history:[{version:1}]});
    const filter:MyWorkFilter={source:"ACCREDITATION_REQUIREMENT",priority:"ALL",search:"",page:1};
    const owned=await listMyWork(reader,filter);expect(owned.items.map(row=>row.id).sort()).toEqual([gap.id,partial.id,expiry.id].sort());
    expect(owned.items.find(row=>row.id===expiry.id)).toMatchObject({parentId:program.id,priority:"UPCOMING",dueOn:clock.soon.toISOString().slice(0,10)});
    expect((await listMyWork(reader,filter,new Date(clock.soon.getTime()+1000))).items.find(row=>row.id===expiry.id)).toMatchObject({dueOn:clock.later.toISOString().slice(0,10),priority:"UPCOMING"});
    expect((await listMyWork(reader,filter,new Date(clock.later.getTime()+1000))).items.find(row=>row.id===expiry.id)).toMatchObject({dueOn:null,priority:"ATTENTION",stage:expect.stringContaining("No current available mapped evidence")});
    const all=await listSupervisorWork(manager,filter);expect(all.total).toBe(4);
    expect(all.items.map(row=>row.id).sort()).toEqual([gap.id,partial.id,expiry.id,unassigned.id].sort());
    expect(JSON.stringify(all)).not.toMatch(/Private synthetic|private-evidence|ACC-FOREIGN/);
    await expect(listSupervisorWork(reader,filter)).rejects.toThrow("Access denied");
    const readiness=(await listInspectionReadiness(reader,"ACCREDITATION")).sections[0];
    expect(readiness.total).toBe(4);
    expect(readiness.items).toEqual(expect.arrayContaining([
      expect.objectContaining({id:gap.id,issue:"No current available mapped evidence"}),
      expect.objectContaining({id:partial.id,issue:"Internal assessment not compliant"}),
      expect.objectContaining({id:expiry.id,issue:"Current evidence expiring within 30 days"}),
      expect.objectContaining({id:unassigned.id,issue:"Requirement owner assignment needed"})]));
    expect((await collectReviewSnapshot(db,reader,"ACCREDITATION")).metrics).toEqual({
      "Active-program requirements":5,"Requirements lacking current available mapped evidence":1,"Requirements lacking compliant internal assessment":2,
      "Requirements needing accountable owner":1,"Requirements with evidence expiring within 30 days":1,"Distinct requirements needing follow-up":4});
    await expect(collectReviewSnapshot(db,programReader,"ACCREDITATION")).rejects.toThrow("Access denied");
    const reviewService=new ManagementReviewService(),review=await reviewService.createReview(manager,{organizationId,reviewNumber:"MR-ACC-WORK",title:"Synthetic accreditation review"});
    const recorded=await reviewService.addSourceSnapshot(manager,{managementReviewId:review.id,source:"ACCREDITATION"});
    expect(recorded.created).toBe(true);
    expect(await reviewService.addSourceSnapshot(manager,{managementReviewId:review.id,source:"ACCREDITATION"})).toMatchObject({id:recorded.id,created:false});
    expect((await getManagementReview(manager,review.id))?.inputs).toMatchObject([{id:recorded.id,snapshotSource:"ACCREDITATION"}]);
    const revisions=await Promise.allSettled([assign(gap.id,next.id,1),assign(gap.id,next.id,1)]);
    expect(revisions.map(result=>result.status).sort()).toEqual(["fulfilled","rejected"]);
    await expect(assign(gap.id,ownerId,1)).rejects.toThrow("changed");
    await db.user.update({where:{id:next.id},data:{status:"INACTIVE"}});
    expect((await listMyWork({...reader,userId:next.id},filter)).total).toBe(0);
    expect((await listSupervisorWork(manager,filter)).items.find(row=>row.id===gap.id)?.stage).toContain("Owner unavailable");
    await assign(gap.id,ownerId,2);
    await expect(db.$executeRaw`UPDATE "AccreditationRequirementAssignment" SET reason='Overwrite' WHERE "accreditationRequirementId"=${gap.id}::uuid`).rejects.toThrow("append-only");
    await expect(db.$executeRaw`DELETE FROM "AccreditationRequirementAssignment" WHERE "accreditationRequirementId"=${gap.id}::uuid`).rejects.toThrow("append-only");
    await expect(assess(gap.id,"COMPLIANT")).rejects.toThrow("current, available evidence");
    await map(gap.id);await assess(gap.id,"COMPLIANT");
    await assign(unassigned.id);
    expect((await listSupervisorWork(manager,filter)).total).toBe(2);
    expect(await service.detail(reader,gap.id)).toMatchObject({stage:"No outstanding evidence review",history:[{version:3},{version:2},{version:1}]});
    expect(await db.auditEvent.count({where:{organizationId,entityId:gap.id,action:"ACCREDITATION_REQUIREMENT_ASSIGNMENT_REVISED"}})).toBe(3);
  },30000);

  it("maps scanned accreditation evidence and closes linked findings before completing the audit", async () => {
    const { organizationId, ownerId } = await createTenant();
    const other = await createTenant();
    const scope = { scopeType: "ORGANIZATION" as const, scopeId: null };
    const context: AuthorizationContext = { organizationId, userId: ownerId, userState: "ACTIVE",
      grants: ["audit.read", "audit.manage", "accreditation.read", "accreditation.manage",
        "requirement_evidence.read", "requirement_evidence.manage", "report.export"]
        .map(permission => ({ ...scope, permission })) };
    const audits = new AuditAccreditationService();
    const evidence = new RequirementEvidenceService();
    const data = { organizationId };
    const program = await audits.createProgram(context, { ...data, programCode: "ACC-1", name: "Synthetic program", authorityName: "Internal" });
    const programId = program.id;
    const requirement = await audits.addRequirement(context, { ...data, accreditationProgramId: programId,
      requirementCode: "R-1", title: "=Synthetic title", requirementText: "Synthetic evidence requirement" });
    const requirementId = requirement.id;
    const foreignProgram = await audits.createProgram(context, { ...data, programCode: "ACC-2", name: "Different program", authorityName: "Internal" });
    const foreignRequirement = await audits.addRequirement(context, { ...data, accreditationProgramId: foreignProgram.id,
      requirementCode: "R-2", title: "Different requirement", requirementText: "Separate program scope" });
    const audit = await audits.createAudit(context, { ...data, auditNumber: "AUD-1", title: "Synthetic audit",
      scope: "Synthetic requirement review", accreditationProgramId: programId });
    const auditFields = { ...data, auditId: audit.id };
    await expect(listProgramRequirements(context, programId)).resolves.toMatchObject([{ id: requirementId }]);
    const auditOnly = { ...context, grants: [{ ...scope, permission: "audit.read" }] };
    await expect(listAccreditationWork(auditOnly)).resolves.toMatchObject({ programs: [], audits: [{ id: audit.id }] });
    await expect(getAuditRecord(auditOnly, audit.id)).resolves.toMatchObject({ programName: null, requirements: [] });
    const finding = { ...auditFields, findingNumber: "F-1", severity: "MINOR" as const, description: "Synthetic finding" };
    await expect(audits.addFinding(context, finding)).rejects.toThrow(/IN_PROGRESS/);
    await audits.transitionAudit(context, { ...auditFields, toStatus: "IN_PROGRESS", reason: "Audit started" });
    await expect(audits.addFinding(context, { ...finding, requirementId: foreignRequirement.id })).rejects.toThrow(/belong to the audit/);
    const opened = await audits.addFinding(context, { ...finding, requirementId });
    const complete = { ...auditFields, toStatus: "COMPLETED" as const, reason: "Findings resolved" };
    await expect(audits.transitionAudit(context, complete)).rejects.toThrow(/findings remain open/);
    const findingFields = { ...data, auditFindingId: opened.id };
    await expect(audits.transitionFinding(context, { ...findingFields, toStatus: "CLOSED", reason: "Bypass review" })).rejects.toThrow(/unavailable/);
    await audits.transitionFinding(context, { ...findingFields, toStatus: "UNDER_REVIEW", reason: "Review opened" });
    await audits.transitionFinding(context, { ...findingFields, toStatus: "CLOSED", reason: "Evidence checked" });
    await audits.transitionAudit(context, complete);
    const linkInput = { requirementId, kind: "AUDIT" as const, sourceId: audit.id, note: "Audit supports control verification" };
    const sourceSearch = { requirementId, kind: "AUDIT" as const, query: "AUD-1" };
    await expect(searchRequirementSources(context, sourceSearch)).resolves.toMatchObject([
      { id: audit.id, number: "AUD-1", status: "COMPLETED" },
    ]);
    const links = await Promise.all([linkRequirementSource(context, linkInput), linkRequirementSource(context, linkInput)]);
    expect(links.map(link => link.created).sort()).toEqual([false, true]);
    await expect(searchRequirementSources(context, sourceSearch)).resolves.toEqual([]);
    await expect(listRequirementSourceLinks(context, { requirementId }, 10)).resolves.toMatchObject([
      { sourceId: audit.id, sourceKind: "AUDIT", note: linkInput.note },
    ]);
    const noAudit = { ...context, grants: context.grants.filter(grant => grant.permission !== "audit.read") };
    await expect(listRequirementSourceLinks(noAudit, { requirementId }, 10)).resolves.toEqual([]);
    await expect(linkRequirementSource(noAudit, linkInput)).rejects.toThrow("Access denied");
    await expect(linkRequirementSource(context, { ...linkInput, kind: "QA_PLAN" })).rejects.toThrow("Access denied");
    expect(await db.auditEvent.count({ where: { organizationId, action: "REQUIREMENT_SOURCE_LINKED" } })).toBe(1);
    await expect(db.$executeRaw`UPDATE "RequirementSourceLink" SET note = 'Edited' WHERE "requirementId" = ${requirementId}::uuid`)
      .rejects.toThrow(/append-only/);

    await expect(getAuditRecord(context, audit.id)).resolves.toMatchObject({
      status: "COMPLETED", programId, findings: [{ status: "CLOSED", requirementCode: "R-1", requirementId,
        history: [{ reason: "Evidence checked" }, { reason: "Review opened" }] }],
    });
    await expect(getAuditRecord(auditOnly, audit.id)).resolves.toMatchObject({
      programId: null, findings: [{ requirementCode: null, requirementId: null }],
    });

    const supportingBytes = "evidence log";
    const [qaProgram] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "QaPlan" ("organizationId", "planNumber", title, "periodStart", "periodEnd",
        "ownerUserId", "createdByUserId", status)
      VALUES (${organizationId}::uuid, 'QA-SOURCE', 'Synthetic QA source', '2020-01-01', '2020-12-31',
        ${ownerId}::uuid, ${ownerId}::uuid, 'APPROVED')
      RETURNING id
    `;
    const bothSources = { ...context, grants: [...context.grants, { ...scope, permission: "qa.read" }] };
    await expect(linkRequirementSource(bothSources, { ...linkInput, kind: "QA_PLAN", sourceId: qaProgram.id, note: "QA program supports control verification" }))
      .resolves.toMatchObject({ created: true });
    await expect(listRequirementSourceLinks(bothSources, { programId }, 10)).resolves.toEqual(
      expect.arrayContaining([{ sourceKind: "AUDIT", sourceId: audit.id, note: linkInput.note, id: expect.any(String),
        requirementCode: "R-1", number: "AUD-1", title: "Synthetic audit", status: "COMPLETED", createdAt: expect.any(Date) },
      { sourceKind: "QA_PLAN", sourceId: qaProgram.id, note: "QA program supports control verification", id: expect.any(String),
        requirementCode: "R-1", number: "QA-SOURCE", title: "Synthetic QA source", status: "APPROVED", createdAt: expect.any(Date) }]),
    );
    const file = await db.fileObject.create({ data: {
      ...data, uploadedByUserId: ownerId, storageKey: "synthetic-accreditation-evidence",
      originalName: "Evidence.txt", mimeType: "text/plain", sizeBytes: supportingBytes.length, sha256: createHash("sha256").update(supportingBytes).digest("hex"),
    } });
    await db.auditEvent.create({ data: {
      ...data, actorUserId: ownerId, entityType: "FileObject", entityId: file.id,
      action: "EVIDENCE_FILE_UPLOADED_PENDING_SCAN", newHash: file.sha256, metadata: { evidenceDomain: "ACCREDITATION" },
    } });
    const mapping = { ...data, accreditationRequirementId: requirementId, evidenceType: "RECORD" as const,
      description: "Synthetic record", evidenceFileId: file.id };
    await expect(evidence.addEvidence(context, mapping)).rejects.toThrow(/passed malware scanning/);
    await db.fileObject.update({ where: { id: file.id }, data: { status: "AVAILABLE" } });
    await evidence.addEvidence(context, { ...mapping, expiresAt: "2020-01-01T00:00:00Z" });
    await evidence.addEvidence(context, { ...mapping, effectiveAt: "2099-01-01T00:00:00Z" });
    const assessment = { ...data, accreditationRequirementId: requirementId, outcome: "COMPLIANT" as const, rationale: "Reviewed" };
    await expect(evidence.assessRequirement(context, assessment)).rejects.toThrow(/current, available evidence/);
    const mapped = await evidence.addEvidence(context, mapping);
    await evidence.assessRequirement(context, assessment);
    await expect(evidence.listCoverage(context, { ...data, accreditationProgramId: programId })).resolves.toMatchObject([
      { id: requirementId, currentEvidenceCount: 1, evidenceCount: 3, latestOutcome: "COMPLIANT" },
    ]);
    await expect(evidence.detail(context, requirementId)).resolves.toMatchObject({
      evidence: expect.arrayContaining([{ id: mapped.id, state: "CURRENT", file: { name: file.originalName, available: true },
        evidenceType: "RECORD", description: "Synthetic record", effectiveAt: null, expiresAt: null }]),
      assessments: [{ outcome: "COMPLIANT" }],
    });
    await expect(findAccreditationFile(context, requirementId, mapped.id)).resolves.toMatchObject({ id: file.id });
    await expect(findAccreditationFile(context, foreignRequirement.id, mapped.id)).resolves.toBeNull();
    const outsider = { ...context, organizationId: other.organizationId, userId: other.ownerId };
    await expect(listRequirementSourceLinks(outsider, { requirementId }, 10)).resolves.toEqual([]);
    await expect(linkRequirementSource(outsider, linkInput)).rejects.toThrow(/requirement unavailable/);

    await expect(evidence.detail(outsider, requirementId)).resolves.toBeNull();
    await expect(getAuditRecord(outsider, audit.id)).resolves.toBeNull();
    await expect(exportAccreditationCoverage(outsider, programId)).resolves.toBeNull();
    const report = await exportAccreditationCoverage(context, programId);
    expect(report?.csv).toContain("'=Synthetic title");
    const exportAudit = await db.auditEvent.findFirst({ where: { ...data, entityId: programId, action: "ACCREDITATION_COVERAGE_EXPORTED" } });
    expect(exportAudit?.metadata).toMatchObject({ requirementCount: 1, sha256: expect.stringMatching(/^[a-f0-9]{64}$/) });

    const legacy = await db.fileObject.create({ data: {
      ...data, uploadedByUserId: ownerId, storageKey: "restricted-object-key", originalName: "Restricted original name.txt",
      mimeType: "text/plain", sizeBytes: 1, sha256: "b".repeat(64), status: "AVAILABLE",
    } });
    await evidence.addEvidence({ ...context, grants: [...context.grants, { ...scope, permission: "document.read" }] },
      { ...mapping, evidenceFileId: legacy.id, description: "Legacy evidence mapping" });
    await evidence.addEvidence(context, mapping);
    const withoutAuditRead = { ...context, grants: context.grants.filter(grant => grant.permission !== "audit.read") };
    await expect(exportAccreditationInspectionPacket(outsider, programId)).resolves.toBeNull();
    await expect(exportAccreditationInspectionPacket(auditOnly, programId)).rejects.toThrow("Access denied");
    const fixture = {
      OBJECT_STORAGE_ENDPOINT: "https://fixture-storage.example.invalid", OBJECT_STORAGE_REGION: "us-test-1",
      OBJECT_STORAGE_BUCKET: "synthetic-evidence", OBJECT_STORAGE_ACCESS_KEY_ID: "fixture",
      OBJECT_STORAGE_SECRET_ACCESS_KEY: "fixture",
    };
    for (const [name, value] of Object.entries(fixture)) vi.stubEnv(name, value);
    const storage = vi.spyOn(globalThis, "fetch");
    try {
      storage.mockResolvedValueOnce(new Response(supportingBytes));
      const packet = await exportAccreditationInspectionPacket(withoutAuditRead, programId);
      expect(packet?.filename).toContain(programId);
      expect(packet?.bytes.readUInt32LE(0)).toBe(0x04034b50);
      const archive = packet!.bytes.toString("utf8");
      expect(archive).toContain("inspection-summary.html");
      expect(archive).toContain("requirement-coverage.csv");
      expect(archive).toContain("manifest.json");
      expect(archive).toContain(supportingBytes);
      expect(archive).toContain('"state": "RESTRICTED"');
      expect(archive).toContain('"state": "EXPIRED"');
      expect(archive).not.toContain("Restricted original name.txt");
      expect(archive).not.toContain("restricted-object-key");
      expect(archive).not.toContain("Synthetic finding");
      expect(archive).not.toContain(linkInput.note);
      expect(storage).toHaveBeenCalledTimes(1);

      storage.mockResolvedValueOnce(new Response(supportingBytes));
      const withAudits = await exportAccreditationInspectionPacket(context, programId);
      expect(withAudits?.bytes.toString("utf8")).toContain("Synthetic finding");
      expect(withAudits?.bytes.toString("utf8")).toContain(linkInput.note);
      const packetAudit = await db.auditEvent.findFirst({
        where: { ...data, entityId: programId, action: "ACCREDITATION_INSPECTION_PACKET_EXPORTED" },
        orderBy: { occurredAt: "desc" },
      });
      expect(packetAudit?.metadata).toMatchObject({
        includesLinkedAudits: true, evidenceFileIds: [file.id],
        sha256: createHash("sha256").update(withAudits!.bytes).digest("hex"),
      });
      storage.mockResolvedValueOnce(new Response("x".repeat(supportingBytes.length)));
      await expect(exportAccreditationInspectionPacket(context, programId)).rejects.toThrow(/integrity check/);
      storage.mockResolvedValueOnce(new Response(supportingBytes + "!"));
      await expect(exportAccreditationInspectionPacket(context, programId)).rejects.toThrow(/could not be retrieved/);
      storage.mockImplementationOnce(async () => {
        await db.fileObject.update({ where: { id: file.id }, data: { status: "QUARANTINED" } });
        return new Response(supportingBytes);
      });
      await expect(exportAccreditationInspectionPacket(context, programId)).rejects.toThrow(/changed while/);
      expect(await db.auditEvent.count({ where: { ...data, entityId: programId, action: "ACCREDITATION_INSPECTION_PACKET_EXPORTED" } }))
        .toBe(2);
    } finally {
      storage.mockRestore();
      vi.unstubAllEnvs();
    }

  });

  it("derives QA measurement coverage and records an overdue objective review once", async () => {
    const { organizationId, ownerId } = await createTenant();
    const other = await createTenant();
    const context: AuthorizationContext = { organizationId, userId: ownerId, userState: "ACTIVE",
      grants: ["qa.read", "qa.manage", "report.read", "report.export", "management_review.read", "management_review.manage"].map(permission => ({
        permission, scopeType: "ORGANIZATION", scopeId: null,
      })) };
    const [plan] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "QaPlan" ("organizationId", "planNumber", title, "periodStart", "periodEnd", "ownerUserId", "createdByUserId", status)
      VALUES (${organizationId}::uuid, 'QA-SCHEDULE', 'Synthetic QA', '2020-02-15', '2020-03-31',
        ${ownerId}::uuid, ${ownerId}::uuid, 'DRAFT') RETURNING id
    `;
    const [objective] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "QaObjective" ("organizationId", "planId", title, description, phase, "ownerUserId", "reviewDueOn")
      VALUES (${organizationId}::uuid, ${plan.id}::uuid, 'Sample objective', 'Review the synthetic trend',
        'SYSTEM', ${ownerId}::uuid, '2020-02-29') RETURNING id
    `;
    const [indicator] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "QaIndicator" ("organizationId", "planId", "indicatorNumber", title, description, phase,
        "ownerUserId", frequency, "measurementType", "numeratorDefinition", direction, target, "warningThreshold")
      VALUES (${organizationId}::uuid, ${plan.id}::uuid, 'QI-SCHEDULE', 'System QA', 'Scheduled count', 'SYSTEM',
        ${ownerId}::uuid, 'MONTHLY', 'COUNT', 'Exceptions', 'LOWER_IS_BETTER', 1, 3) RETURNING id
    `;
    const notes = { notes: "Trend reviewed <script>example</script>" };
    await expect(getQaMeasurementSchedule(context, indicator.id)).resolves.toBeNull();
    await expect(recordQaObjectiveReview(context, plan.id, objective.id, notes)).rejects.toThrow(/approved plans/);
    expect((await listInspectionReadiness(context,"QA_SCHEDULE")).sections[0].total).toBe(0);
    await db.$executeRaw`UPDATE "QaPlan" SET status = 'APPROVED' WHERE id = ${plan.id}::uuid`;
    await expect(listQaPerformance(context, null, "2020-02-29")).resolves.toMatchObject([{ overdueObjectiveReviews: 0 }]);
    await expect(listQaPerformance(context, null, "2020-03-01")).resolves.toMatchObject([{ overdueObjectiveReviews: 1 }]);
    await recordQaMeasurement(context, indicator.id, {
      periodStart: "2020-02-20", periodEnd: "2020-02-29", numerator: 1, denominator: null, sourceNote: "Legacy partial measurement",
    });
    await expect(getQaMeasurementSchedule(context, indicator.id)).resolves.toMatchObject({ year: 2020, windows: [
      { start: "2020-02-15", end: "2020-02-29", status: "OVERDUE", firstGap: { start: "2020-02-15", end: "2020-02-19" } },
      { start: "2020-03-01", end: "2020-03-31", status: "OVERDUE", missingDays: 31 },
    ] });
    await recordQaMeasurement(context, indicator.id, {
      periodStart: "2020-02-15", periodEnd: "2020-02-19", numerator: 0, denominator: null, sourceNote: "Remaining days",
    });
    await expect(getQaMeasurementSchedule(context, indicator.id, 2020))
      .resolves.toMatchObject({ windows: [{ status: "RECORDED", missingDays: 0 }, { status: "OVERDUE" }] });
    const section=(await listInspectionReadiness(context,"QA_SCHEDULE")).sections[0];
    expect(section).toMatchObject({total:2,overdue:2,items:expect.arrayContaining([
      expect.objectContaining({id:objective.id,parentId:plan.id,secondaryId:null,dueOn:"2020-02-29"}),
      expect.objectContaining({id:indicator.id,parentId:plan.id,secondaryId:indicator.id,dueOn:"2020-03-31"}),
    ])});
    expect(JSON.stringify(section)).not.toContain("Sample objective");
    expect(JSON.stringify(section)).not.toContain("Remaining days");
    const packet=await captureInspectionReadinessPacket(context,randomUUID(),["QA_SCHEDULE"]);
    const bytes=(await exportInspectionReadinessPacket(context,packet.id))!.bytes;
    const noQa={...context,grants:context.grants.filter(g=>g.permission!=="qa.read")};
    await expect(listInspectionReadiness(noQa,"QA_SCHEDULE")).rejects.toThrow("Access denied");
    await expect(exportInspectionReadinessPacket(noQa,packet.id)).resolves.toBeNull();
    expect((await listInspectionReadiness({...context,organizationId:other.organizationId,userId:other.ownerId},"QA_SCHEDULE")).sections[0].total).toBe(0);
    const service=new ManagementReviewService();
    const review=await service.createReview(context,{organizationId,reviewNumber:"QA-SCHEDULE",title:"Synthetic review"});
    const snapshots=await Promise.all([service.addSourceSnapshot(context,{managementReviewId:review.id,source:"QA_SCHEDULE"}),service.addSourceSnapshot(context,{managementReviewId:review.id,source:"QA_SCHEDULE"})]);
    expect(snapshots.map(r=>r.created).sort()).toEqual([false,true]);
    expect((await getManagementReview(context,review.id))?.inputs).toMatchObject([{snapshotSource:"QA_SCHEDULE",summary:expect.stringContaining("Overdue unrecorded objective reviews: 1")}]);
    expect((await getManagementReview(noQa,review.id))?.inputs).toEqual([]);
    await expect(service.addSourceSnapshot(noQa,{managementReviewId:review.id,source:"QA_SCHEDULE"})).rejects.toThrow("Access denied");
    const readOnly = { ...context, grants: context.grants.filter(grant => grant.permission === "qa.read") };
    await expect(recordQaObjectiveReview(readOnly, plan.id, objective.id, notes)).rejects.toThrow();
    const outsider = { ...context, organizationId: other.organizationId, userId: other.ownerId };
    await expect(getQaMeasurementSchedule(outsider, indicator.id)).resolves.toBeNull();
    await expect(recordQaObjectiveReview(outsider, plan.id, objective.id, notes)).rejects.toThrow(/unavailable/);
    const results = await Promise.all([
      recordQaObjectiveReview(context, plan.id, objective.id, notes),
      recordQaObjectiveReview(context, plan.id, objective.id, notes),
    ]);
    expect(results.map(result => result.created).sort()).toEqual([false, true]);
    await expect(recordQaObjectiveReview(context, plan.id, objective.id, { notes: "Different content" })).rejects.toThrow(/already/);
    expect(await db.auditEvent.count({ where: { organizationId, entityId: plan.id, action: "QA_OBJECTIVE_REVIEW_RECORDED" } })).toBe(1);
    await expect(listQaPerformance(context, null, "2020-03-01")).resolves.toMatchObject([{ overdueObjectiveReviews: 0 }]);
    await expect(listQaObjectiveRecords(db, organizationId, plan.id)).resolves.toMatchObject([
      { id: objective.id, review: { reviewer: "Synthetic Owner", notes: notes.notes } },
    ]);
    await expect(db.$executeRaw`UPDATE "QaObjectiveReview" SET notes = 'Altered' WHERE "objectiveId" = ${objective.id}::uuid`)
      .rejects.toThrow(/append-only/);
    expect((await exportQaInspectionEvidence(context, plan.id))?.html).toContain("Trend reviewed &lt;script&gt;example&lt;/script&gt;");
    expect((await listInspectionReadiness(context,"QA_SCHEDULE")).sections[0].total).toBe(1);
    await recordQaMeasurement(context,indicator.id,{periodStart:"2020-03-01",periodEnd:"2020-03-31",numerator:0,denominator:null,sourceNote:"Complete remaining window"});
    expect((await listInspectionReadiness(context,"QA_SCHEDULE")).sections[0].total).toBe(0);
    expect((await exportInspectionReadinessPacket(context,packet.id))?.bytes.equals(bytes)).toBe(true);
    expect(await service.addSourceSnapshot(context,{managementReviewId:review.id,source:"QA_SCHEDULE"})).toMatchObject({created:true});
  });

  it("governs audit and finding assignment history, exact worklists and reporting without duplicate tasks",async()=>{
    const {organizationId,ownerId}=await createTenant(),foreign=await createTenant();
    const other=await db.user.create({data:{organizationId,email:"audit-assignee@example.invalid",firstName:"Audit",lastName:"Reviewer",status:"ACTIVE"}});
    const inactive=await db.user.create({data:{organizationId,email:"inactive-audit@example.invalid",firstName:"Inactive",lastName:"Reviewer",status:"INACTIVE"}});
    const context:AuthorizationContext={organizationId,userId:ownerId,userState:"ACTIVE",grants:["audit.read","audit.manage"].map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};
    const reader={...context,grants:context.grants.filter(g=>g.permission==="audit.read")};
    const reportReader={...reader,grants:[...reader.grants,{permission:"report.read",scopeType:"ORGANIZATION" as const,scopeId:null}]};
    const managerOnly={...context,grants:context.grants.filter(g=>g.permission==="audit.manage")};
    const outsider={...context,organizationId:foreign.organizationId,userId:foreign.ownerId};
    const service=new AuditAccreditationService(),now=new Date("2026-12-30T20:00:00Z"),filter:MyWorkFilter={source:"ALL",priority:"ALL",search:"",page:1};
    const base={organizationId,auditNumber:"AUD-ASSIGNED",title:"Assigned audit",scope:"Private audit scope"};
    const initial={ownerUserId:ownerId,dueOn:"2000-01-01"};
    await expect(service.createAudit(context,{...base,auditNumber:"REJECT-FOREIGN",assignment:{...initial,ownerUserId:foreign.ownerId}})).rejects.toThrow("active user");
    await expect(service.createAudit(managerOnly,{...base,auditNumber:"REJECT-MANAGER",assignment:initial})).rejects.toThrow("Access denied");
    expect((await listAccreditationWork(reader)).audits).toEqual([]);
    expect((await listAccreditationWork(reader)).assignmentOwners).toEqual([]);
    expect((await listAccreditationWork(context)).assignmentOwners.map(u=>u.id).sort()).toEqual([ownerId,other.id].sort());
    const audit=await service.createAudit(context,{...base,assignment:initial});
    const unassigned=await service.createAudit(context,{...base,auditNumber:"AUD-LEGACY",title:"Legacy unassigned"});
    expect((await getAuditRecord(reader,unassigned.id))?.assignmentHistory).toEqual([]);
    expect((await getAuditRecord(reader,audit.id))?.assignmentHistory).toMatchObject([{version:1,ownerUserId:ownerId,dueOn:"2000-01-01"}]);
    expect((await listMyWork(reader,filter,now)).items).toMatchObject([{id:audit.id,source:"INTERNAL_AUDIT",priority:"OVERDUE"}]);
    expect((await listSupervisorWork(context,filter,now)).items).toMatchObject([
      {id:audit.id,priority:"OVERDUE"},{id:unassigned.id,priority:"ATTENTION",stage:"Assignment required"}]);
    expect((await listMyWork(outsider,filter,now)).total).toBe(0);
    await expect(listSupervisorWork(reader,filter,now)).rejects.toThrow("Access denied");
    await service.transitionAudit(context,{organizationId,auditId:audit.id,toStatus:"IN_PROGRESS",reason:"Start audit"});
    const finding=await service.addFinding(context,{organizationId,auditId:audit.id,findingNumber:"F-ASSIGNED",severity:"MAJOR",description:"Private finding text",assignment:{ownerUserId:other.id,dueOn:"2000-01-02"}});
    const missing=await service.addFinding(context,{organizationId,auditId:audit.id,findingNumber:"F-UNASSIGNED",severity:"MINOR",description:"Private unassigned finding"});
    const assignedToOther=await listMyWork({...reader,userId:other.id},filter,now);
    expect(assignedToOther.items).toMatchObject([{id:finding.id,parentId:audit.id,source:"AUDIT_FINDING",priority:"OVERDUE"}]);
    expect(JSON.stringify(await listSupervisorWork(context,filter,now))).not.toMatch(/Private audit scope|Private finding text|Private unassigned finding/);
    expect((await listSupervisorWork(context,filter,now)).sourceCounts).toEqual({INTERNAL_AUDIT:2,AUDIT_FINDING:2});
    await expect(listInspectionReadiness(reader,"AUDITS")).rejects.toThrow("Access denied");
    const readiness=(await listInspectionReadiness(reportReader,"AUDITS")).sections[0];
    expect(readiness).toMatchObject({total:2,overdue:1,items:[{id:finding.id,dueOn:"2000-01-02"},{id:missing.id,issue:"Unclosed audit finding — assignment required",attention:true}]});
    expect(JSON.stringify(readiness)).not.toMatch(/Private|Audit Reviewer|Synthetic Owner/);
    expect((await collectReviewSnapshot(db,reader,"AUDITS")).metrics).toMatchObject({
      "Planned audits":1,"Audits in progress":1,"Unclosed findings":2,"Active audits needing assignment":1,
      "Overdue active audits":1,"Unclosed findings needing assignment":1,"Overdue unclosed findings":1,
    });
    const revision={organizationId,auditId:audit.id,findingId:finding.id,expectedVersion:1,ownerUserId:ownerId,dueOn:"2099-12-31",reason:"New accountable owner"};
    await expect(service.reviseAssignment(reader,revision)).rejects.toThrow("Access denied");
    await expect(service.reviseAssignment(managerOnly,revision)).rejects.toThrow("Access denied");
    await expect(service.reviseAssignment(outsider,{...revision,organizationId:foreign.organizationId})).rejects.toThrow("unavailable");
    await expect(service.reviseAssignment(context,{...revision,auditId:unassigned.id})).rejects.toThrow("unavailable");
    await expect(service.reviseAssignment(context,{...revision,ownerUserId:inactive.id})).rejects.toThrow("active user");
    await expect(service.reviseAssignment(context,{...revision,ownerUserId:foreign.ownerId})).rejects.toThrow("active user");
    await expect(service.reviseAssignment(context,{...revision,ownerUserId:other.id,dueOn:"2000-01-02"})).rejects.toThrow("Change the owner");
    const concurrent=await Promise.allSettled([service.reviseAssignment(context,revision),service.reviseAssignment(context,revision)]);
    expect(concurrent.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    expect(concurrent.filter(r=>r.status==="rejected")).toHaveLength(1);
    expect((await getAuditRecord(reader,audit.id))?.findings.find(f=>f.id===finding.id)?.assignmentHistory).toMatchObject([
      {version:2,ownerUserId:ownerId,dueOn:"2099-12-31",reason:"New accountable owner"},
      {version:1,ownerUserId:other.id,dueOn:"2000-01-02"},
    ]);
    expect((await listMyWork({...reader,userId:other.id},filter,now)).total).toBe(0);
    expect((await listMyWork(reader,{...filter,source:"AUDIT_FINDING"},now)).items).toMatchObject([{id:finding.id,priority:"ATTENTION"}]);
    await expect(db.$executeRaw`UPDATE "AuditWorkAssignment" SET reason='overwrite' WHERE "organizationId"=${organizationId}::uuid AND "findingId"=${finding.id}::uuid`).rejects.toThrow();
    await expect(db.$executeRaw`DELETE FROM "AuditWorkAssignment" WHERE "organizationId"=${organizationId}::uuid AND "auditId"=${audit.id}::uuid`).rejects.toThrow();
    await expect(db.$executeRaw`INSERT INTO "AuditWorkAssignment" ("organizationId","auditId","findingId",version,"ownerUserId","dueOn",reason,"actorUserId")
      VALUES (${organizationId}::uuid,${audit.id}::uuid,${finding.id}::uuid,4,${ownerId}::uuid,'2099-12-30','Skip revision',${ownerId}::uuid)`).rejects.toThrow();
    expect(await db.auditEvent.count({where:{organizationId,action:"AUDIT_WORK_ASSIGNMENT_REVISED"}})).toBe(3);
    await service.reviseAssignment(context,{organizationId,auditId:unassigned.id,expectedVersion:0,ownerUserId:other.id,dueOn:"2099-01-01",reason:"Assign legacy audit"});
    await db.user.update({where:{id:other.id},data:{status:"INACTIVE"}});
    expect((await listSupervisorWork(context,filter,now)).items.find(i=>i.id===unassigned.id)).toMatchObject({priority:"ATTENTION",stage:"Owner unavailable; reassignment required"});
    expect((await getAuditRecord(reader,unassigned.id))?.assignmentHistory[0].ownerActive).toBe(false);
    await expect(service.transitionAudit(context,{organizationId,auditId:audit.id,toStatus:"COMPLETED",reason:"Premature closure"})).rejects.toThrow("findings remain open");
    for(const id of [finding.id,missing.id]){
      await service.transitionFinding(context,{organizationId,auditFindingId:id,toStatus:"UNDER_REVIEW",reason:"Review finding"});
      await service.transitionFinding(context,{organizationId,auditFindingId:id,toStatus:"CLOSED",reason:"Verified finding"});
    }
    await expect(service.reviseAssignment(context,{...revision,expectedVersion:2,dueOn:"2099-12-30"})).rejects.toThrow("no longer open");
    await service.transitionAudit(context,{organizationId,auditId:audit.id,toStatus:"COMPLETED",reason:"Complete audit"});
    await expect(service.reviseAssignment(context,{organizationId,auditId:audit.id,expectedVersion:1,...initial,reason:"Closed audit"})).rejects.toThrow("no longer active");
    await service.transitionAudit(context,{organizationId,auditId:unassigned.id,toStatus:"CANCELLED",reason:"Cancel audit"});
    expect((await listSupervisorWork(context,filter,now)).total).toBe(0);
    expect((await getAuditRecord(reader,audit.id))?.findings.find(f=>f.id===finding.id)?.assignmentHistory).toHaveLength(2);
    expect((await listInspectionReadiness(reportReader,"AUDITS")).sections[0].total).toBe(0);
    expect(await getAuditRecord(outsider,audit.id)).toBeNull();
  },60000);

  it("routes current assigned QA and risk obligations through personal and supervisor queues",async()=>{
    const {organizationId,ownerId}=await createTenant();
    const foreign=await createTenant();
    const other=await db.user.create({data:{organizationId,email:"other-qa@example.invalid",firstName:"Other",lastName:"Reviewer",status:"ACTIVE"}});
    const context:AuthorizationContext={organizationId,userId:ownerId,userState:"ACTIVE",grants:["qa.read","qa.manage","quality_event.read","quality_event.manage"].map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};
    const now=new Date("2024-02-29T13:00:00Z"),filter:MyWorkFilter={source:"ALL",priority:"ALL",search:"",page:1};
    const [plan]=await db.$queryRaw<{id:string}[]>`
      INSERT INTO "QaPlan"("organizationId","planNumber",title,"periodStart","periodEnd","ownerUserId","createdByUserId",status)
      VALUES(${organizationId}::uuid,'QA-WORK','Synthetic QA obligations','2024-02-15','2024-04-02',${ownerId}::uuid,${ownerId}::uuid,'DRAFT') RETURNING id`;
    async function objective(owner:string,title:string,due:string){
      const [row]=await db.$queryRaw<{id:string}[]>`
        INSERT INTO "QaObjective"("organizationId","planId",title,description,phase,"ownerUserId","reviewDueOn")
        VALUES(${organizationId}::uuid,${plan.id}::uuid,${title},'Private source narrative','SYSTEM',${owner}::uuid,${due}::date) RETURNING id`;
      return row.id;
    }
    const due=await objective(ownerId,"Assigned objective","2024-02-29");
    const reviewed=await objective(ownerId,"Previously recorded review","2024-02-28");
    const otherObjective=await objective(other.id,"Other user objective","2024-03-31");
    async function indicator(owner:string,number:string){
      const [row]=await db.$queryRaw<{id:string}[]>`
        INSERT INTO "QaIndicator"("organizationId","planId","indicatorNumber",title,description,phase,"ownerUserId",frequency,
          "measurementType","numeratorDefinition",direction,target,"warningThreshold")
        VALUES(${organizationId}::uuid,${plan.id}::uuid,${number},'Measurement coverage','Private indicator narrative','SYSTEM',
          ${owner}::uuid,'MONTHLY','COUNT','Exceptions','LOWER_IS_BETTER',1,3) RETURNING id`;
      return row.id;
    }
    const mine=await indicator(ownerId,"QI-MINE"),theirs=await indicator(other.id,"QI-OTHER");
    expect((await listMyWork(context,filter,now)).total).toBe(0);
    await db.$executeRaw`UPDATE "QaPlan" SET status='APPROVED' WHERE id=${plan.id}::uuid`;
    await recordQaObjectiveReview(context,plan.id,reviewed,{notes:"Private review evidence"});
    const measure=(id:string,start:string,end:string)=>recordQaMeasurement(context,id,{periodStart:start,periodEnd:end,numerator:0,denominator:null,sourceNote:"Private measurement evidence"});
    await measure(mine,"2024-02-15","2024-02-25");
    await measure(theirs,"2024-02-15","2024-02-29");
    const service=new RiskRegisterService(new PrismaRiskRegisterStore());
    const assessment={likelihood:4,impact:4,controls:"Private risk controls",rationale:"Private rationale",ownerUserId:ownerId,reviewDueAt:"2024-02-28"};
    const risk=await service.create(context,{...assessment,riskNumber:"R-WORK",title:"Assigned risk",process:"Lab",description:"Private risk narrative"});
    const retiring=await service.create(context,{...assessment,riskNumber:"R-RETIRED",title:"Retired risk",process:"Lab",description:"Synthetic risk"});
    await service.revise(context,{...assessment,riskId:retiring.id,expectedRevision:1,disposition:"RETIRED"});
    const first=await listMyWork(context,filter,now);
    expect(first.sourceCounts).toEqual({QA_OBJECTIVE:1,QA_MEASUREMENT:1,RISK_REVIEW:1});
    expect(first.items).toMatchObject([
      {source:"RISK_REVIEW",id:risk.id,priority:"OVERDUE"},
      {source:"QA_MEASUREMENT",id:mine,parentId:plan.id,dueOn:"2024-02-29",priority:"DUE_SOON"},
      {source:"QA_OBJECTIVE",id:due,parentId:plan.id,dueOn:"2024-02-29",priority:"DUE_SOON"},
    ]);
    expect(JSON.stringify(first)).not.toMatch(/Private|QI-OTHER|Other user objective|Retired risk/);
    const alternate=await listMyWork({...context,userId:other.id},filter,now);
    expect(alternate.items).toMatchObject([
      {source:"QA_MEASUREMENT",id:theirs,dueOn:"2024-03-31",priority:"UPCOMING"},
      {source:"QA_OBJECTIVE",id:otherObjective,dueOn:"2024-03-31",priority:"UPCOMING"},
    ]);
    const readOnly={...context,grants:context.grants.filter(g=>g.permission.endsWith(".read"))};
    expect((await listMyWork(readOnly,filter,now)).total).toBe(3);
    await expect(listSupervisorWork(readOnly,filter,now)).rejects.toThrow("Access denied");
    const supervisor=await listSupervisorWork(context,filter,now);
    expect(supervisor.total).toBe(5);
    expect(supervisor.items.filter(i=>i.owner==="Other Reviewer").map(i=>i.id).sort()).toEqual([theirs,otherObjective].sort());
    const [employee]=await db.$queryRaw<{id:string}[]>`INSERT INTO "Employee" ("organizationId","employeeNumber","firstName","lastName") VALUES (${organizationId}::uuid,'QA-REVIEWER','Other','Reviewer') RETURNING id`;
    await db.$executeRaw`INSERT INTO "TrainingEmployeeUserLink" ("organizationId","employeeId","userId","createdByUserId") VALUES (${organizationId}::uuid,${employee.id}::uuid,${other.id}::uuid,${ownerId}::uuid)`;
    const personnel={...context,grants:[...context.grants,{permission:"personnel.read",scopeType:"ORGANIZATION" as const,scopeId:null}]};
    expect((await listSupervisorWork(personnel,{...filter,employeeId:employee.id},now)).items.map(i=>i.id).sort()).toEqual([theirs,otherObjective].sort());
    await expect(listSupervisorWork(context,{...filter,employeeId:employee.id},now)).rejects.toThrow("Access denied");
    const noQa={...context,grants:context.grants.filter(g=>!g.permission.startsWith("qa."))};
    await expect(listMyWork(noQa,{...filter,source:"QA_OBJECTIVE"},now)).rejects.toThrow("Access denied");
    const foreignContext={...context,organizationId:foreign.organizationId,userId:foreign.ownerId};
    expect((await listSupervisorWork(foreignContext,filter,now)).total).toBe(0);
    expect((await listMyWork({...context,grants:context.grants.map(g=>({...g,scopeType:"SITE",scopeId:randomUUID()}))},filter,now)).total).toBe(0);
    await measure(mine,"2024-02-26","2024-02-29");
    await recordQaObjectiveReview(context,plan.id,due,{notes:"Completed objective"});
    await service.revise(context,{...assessment,riskId:risk.id,expectedRevision:1,disposition:"MONITORING",ownerUserId:other.id,reviewDueAt:"2024-04-01"});
    expect((await listMyWork(context,filter,now)).items).toMatchObject([{id:mine,source:"QA_MEASUREMENT",dueOn:"2024-03-31",priority:"UPCOMING"}]);
    expect((await listMyWork({...context,userId:other.id},{...filter,source:"RISK_REVIEW"},now)).items).toMatchObject([{id:risk.id,dueOn:"2024-04-01",priority:"ATTENTION"}]);
    await measure(mine,"2024-03-01","2024-04-02");
    expect((await listMyWork(context,filter,now)).total).toBe(0);
    expect((await service.detail(context,risk.id))?.history).toHaveLength(2);
  },60000);

  it("matches the existing QA schedule calendar for all frequencies, partial coverage and prior-year gaps",async()=>{
    const {organizationId,ownerId}=await createTenant();
    const context:AuthorizationContext={organizationId,userId:ownerId,userState:"ACTIVE",grants:["qa.read","qa.manage"].map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};
    const period={start:"2023-12-27",end:"2024-04-02"};
    const [plan]=await db.$queryRaw<{id:string}[]>`
      INSERT INTO "QaPlan"("organizationId","planNumber",title,"periodStart","periodEnd","ownerUserId","createdByUserId",status)
      VALUES(${organizationId}::uuid,'PARITY','QA calendar parity',${period.start}::date,${period.end}::date,${ownerId}::uuid,${ownerId}::uuid,'DRAFT') RETURNING id`;
    const frequencies:QaFrequency[]=["WEEKLY","MONTHLY","QUARTERLY","ANNUAL"];
    const indicators=await Promise.all(frequencies.map(async frequency=>{
      const [row]=await db.$queryRaw<{id:string}[]>`
        INSERT INTO "QaIndicator"("organizationId","planId","indicatorNumber",title,description,phase,"ownerUserId",frequency,
          "measurementType","numeratorDefinition","denominatorDefinition",direction,target,"warningThreshold")
        VALUES(${organizationId}::uuid,${plan.id}::uuid,${frequency},'Synthetic rate','Synthetic rate','SYSTEM',${ownerId}::uuid,
          ${frequency},'PERCENT','Exceptions','Events','LOWER_IS_BETTER',1,3) RETURNING id`;
      return {frequency,id:row.id};
    }));
    await db.$executeRaw`UPDATE "QaPlan" SET status='APPROVED' WHERE id=${plan.id}::uuid`;
    const ranges=[{start:"2023-12-27",end:"2023-12-31",classification:"NO_DATA"},{start:"2024-01-02",end:"2024-02-29",classification:"MEETS_TARGET"}];
    for(const i of indicators)for(const r of ranges)await recordQaMeasurement(context,i.id,{periodStart:r.start,periodEnd:r.end,numerator:0,denominator:r.classification==="NO_DATA"?0:100,sourceNote:"Synthetic coverage"});
    for(const today of ["2023-12-29","2023-12-31","2024-01-01","2024-01-07","2024-01-31","2024-02-29","2024-03-31","2024-04-02","2024-05-01"]){
      const expected=indicators.flatMap(i=>{
        const windows=[2023,2024].flatMap(year=>expectedQaWindows(period,i.frequency,year));
        const first=reviewQaMeasurementWindows(windows,ranges,today,false).find(w=>w.status==="DUE"||w.status==="OVERDUE");
        return first?[{id:i.id,dueOn:first.end}]:[];
      }).sort((a,b)=>a.id.localeCompare(b.id));
      const actual=await db.$queryRaw<{id:string;dueOn:string}[]>(Prisma.sql`SELECT id,"dueOn"::text FROM (${qaScheduleAttentionQuery(organizationId,today)}) x ORDER BY id`);
      expect(actual, today).toEqual(expected);
    }
  },60000);

  it("governs PT accountability, submission-deadline revisions and exact current work across queues",async()=>{
    const {organizationId,ownerId}=await createTenant(),foreign=await createTenant();
    const reviewer=await db.user.create({data:{organizationId,email:"pt-reviewer@example.invalid",firstName:"PT",lastName:"Reviewer"}});
    const inactive=await db.user.create({data:{organizationId,email:"pt-inactive@example.invalid",firstName:"Inactive",lastName:"Reviewer",status:"INACTIVE"}});
    const scope={scopeType:"ORGANIZATION",scopeId:null} as const;
    const context:AuthorizationContext={organizationId,userId:ownerId,userState:"ACTIVE",grants:["lab_test.read","lab_test.manage"].map(permission=>({...scope,permission}))};
    const reader={...context,grants:[{...scope,permission:"lab_test.read"}]},managerOnly={...context,grants:[{...scope,permission:"lab_test.manage"}]};
    const reporter={...reader,grants:[...reader.grants,{...scope,permission:"report.read"}]};
    const outsider={...context,organizationId:foreign.organizationId,userId:foreign.ownerId};
    const catalog=new LaboratoryTestMethodService(),service=new ProficiencyTestingService();
    const test=await catalog.createTest(context,{organizationId,testCode:"PT-WORK",name:"Synthetic test"});
    const method=await catalog.createMethod(context,{organizationId,laboratoryTestId:test.id,methodCode:"PT-WORK",name:"Synthetic method"});
    const version=await catalog.createMethodVersion(context,{organizationId,laboratoryMethodId:method.id,versionLabel:"1",changeSummary:"Synthetic version"});
    const program=await service.createProgram(context,{organizationId,laboratoryTestId:test.id,laboratoryMethodId:method.id,programCode:"PT-WORK",providerName:"Synthetic provider"});
    const base={organizationId,proficiencyTestingProgramId:program.id,laboratoryMethodVersionId:version.id};
    const initial="2000-01-01T09:00:00.000Z",revised="2099-01-01T09:00:00.000Z",now=new Date("2026-12-30T20:00:00Z");
    const filter:MyWorkFilter={source:"PT_EVENT",priority:"ALL",search:"",page:1};
    await expect(service.createEvent(context,{...base,eventCode:"INVALID",ownerUserId:foreign.ownerId})).rejects.toThrow("active user");
    await expect(service.createEvent(managerOnly,{...base,eventCode:"DENIED",ownerUserId:ownerId})).rejects.toThrow("Access denied");
    expect(await service.assignmentOwners(reader)).toEqual([]);
    expect((await service.assignmentOwners(context)).map(x=>x.id).sort()).toEqual([ownerId,reviewer.id].sort());
    const event=await service.createEvent(context,{...base,eventCode:"ASSIGNED",dueAt:initial,ownerUserId:ownerId});
    const legacy=await service.createEvent(context,{...base,eventCode:"LEGACY"});
    expect((await service.list(reader,organizationId))[0].events).toHaveLength(2);
    expect((await service.eventRecord(reader,event.id))?.assignmentHistory).toMatchObject([{version:1,ownerUserId:ownerId,dueAt:expect.any(String)}]);
    expect((await service.eventRecord(reader,legacy.id))?.assignmentHistory).toEqual([]);
    expect((await listMyWork(reader,filter,now)).items).toMatchObject([{id:event.id,priority:"OVERDUE",dueOn:"2000-01-01"}]);
    expect((await listSupervisorWork(context,filter,now)).items).toMatchObject([{id:event.id,priority:"OVERDUE"},{id:legacy.id,priority:"ATTENTION",stage:"Assignment required"}]);
    await expect(listSupervisorWork(reader,filter,now)).rejects.toThrow("Access denied");
    expect((await listMyWork({...reader,userId:reviewer.id},filter,now)).total).toBe(0);
    expect((await listMyWork(outsider,filter,now)).total).toBe(0);
    expect((await listInspectionReadiness(reporter,"PT")).sections[0]).toMatchObject({total:2,overdue:1});
    expect((await collectReviewSnapshot(db,reader,"PT")).metrics).toMatchObject({"Active PT events needing assignment":1,"PT submissions needing a deadline":1});
    const change={organizationId,proficiencyTestingEventId:event.id,ownerUserId:reviewer.id,expectedVersion:1,dueAt:revised,reason:"New provider deadline"};
    await expect(service.reviseAssignment(reader,change)).rejects.toThrow("Access denied");
    await expect(service.reviseAssignment(managerOnly,change)).rejects.toThrow("Access denied");
    await expect(service.reviseAssignment(outsider,{...change,organizationId:foreign.organizationId})).rejects.toThrow("unavailable");
    await expect(service.reviseAssignment(context,{...change,ownerUserId:inactive.id})).rejects.toThrow("active user");
    const concurrent=await Promise.allSettled([service.reviseAssignment(context,change),service.reviseAssignment(context,change)]);
    expect(concurrent.filter(x=>x.status==="fulfilled")).toHaveLength(1);expect(concurrent.filter(x=>x.status==="rejected")).toHaveLength(1);
    expect((await service.eventRecord(reader,event.id))?.assignmentHistory?.map(x=>x.version)).toEqual([2,1]);
    expect((await listMyWork(reader,filter,now)).total).toBe(0);
    expect((await listMyWork({...reader,userId:reviewer.id},filter,now)).items).toMatchObject([{id:event.id,dueOn:"2099-01-01",priority:"UPCOMING"}]);
    const history=(await service.eventRecord(reader,event.id))?.assignmentHistory??[];
    expect(new Date(history[0].dueAt!).toISOString()).toBe(revised);expect(new Date(history[1].dueAt!).toISOString()).toBe(initial);
    const eventFromList=(await service.list(reader,organizationId))[0].events.find(x=>x.id===event.id);
    expect(new Date(eventFromList!.dueAt!).toISOString()).toBe(revised);
    await expect(db.$executeRaw`UPDATE "ProficiencyTestingEvent" SET "dueAt"='2099-02-01' WHERE id=${event.id}::uuid`).rejects.toThrow();
    await expect(db.$executeRaw`UPDATE "PtEventAssignment" SET reason='overwrite' WHERE "eventId"=${event.id}::uuid`).rejects.toThrow();
    await expect(db.$executeRaw`DELETE FROM "PtEventAssignment" WHERE "eventId"=${event.id}::uuid`).rejects.toThrow();
    await expect(db.$executeRaw`INSERT INTO "PtEventAssignment" ("organizationId","eventId",version,"ownerUserId","dueAt",reason,"actorUserId")
      VALUES (${organizationId}::uuid,${event.id}::uuid,4,${ownerId}::uuid,${revised}::timestamptz,'Skip revision',${ownerId}::uuid)`).rejects.toThrow();
    const input={organizationId,proficiencyTestingEventId:event.id};
    await service.transitionEvent(context,{...input,toStatus:"OPEN",reason:"Open PT event"});
    await service.submitResult(context,{...input,reportedResult:"Private synthetic result",reason:"Submitted"});
    expect((await listMyWork({...reader,userId:reviewer.id},filter,now)).items).toMatchObject([{id:event.id,priority:"WAITING",dueOn:null}]);
    await expect(service.reviseAssignment(context,{...change,expectedVersion:2,ownerUserId:ownerId,dueAt:"2099-02-01T09:00:00Z"})).rejects.toThrow("after submission");
    await expect(db.$executeRaw`INSERT INTO "PtEventAssignment" ("organizationId","eventId",version,"ownerUserId","dueAt",reason,"actorUserId")
      VALUES (${organizationId}::uuid,${event.id}::uuid,3,${ownerId}::uuid,'2099-02-01','Change after submission',${ownerId}::uuid)`).rejects.toThrow();
    await expect(service.reviseAssignment(context,{...change,expectedVersion:2,reason:"No change"})).rejects.toThrow("Change the owner or submission deadline");
    await db.user.update({where:{id:reviewer.id},data:{status:"INACTIVE"}});
    expect((await listMyWork({...reader,userId:reviewer.id},filter,now)).total).toBe(0);
    expect((await listSupervisorWork(context,filter,now)).items.find(x=>x.id===event.id)).toMatchObject({priority:"ATTENTION",stage:"Owner unavailable; reassignment required"});
    await service.reviseAssignment(context,{...input,ownerUserId:ownerId,expectedVersion:2,reason:"Reassign inactive reviewer"});
    await service.scoreEvent(context,{...input,outcome:"SATISFACTORY",scoreSummary:"Private provider summary",reason:"Recorded"});
    expect((await listMyWork(reader,filter,now)).items).toMatchObject([{id:event.id,priority:"ATTENTION",stage:"Scored PT awaiting closure"}]);
    expect(JSON.stringify(await listSupervisorWork(context,filter,now))).not.toMatch(/Private synthetic result|Private provider summary|New provider deadline/);
    expect((await listInspectionReadiness(reporter,"PT")).sections[0].total).toBe(2);
    await service.transitionEvent(context,{...input,toStatus:"CLOSED",reason:"Close verified score"});
    const legacyInput={organizationId,proficiencyTestingEventId:legacy.id,ownerUserId:ownerId};
    await service.reviseAssignment(context,{...legacyInput,expectedVersion:0,reason:"Assign existing event"});
    expect((await listMyWork(reader,filter,now)).items).toMatchObject([{id:legacy.id,priority:"ATTENTION",stage:"Submission deadline not recorded"}]);
    await service.reviseAssignment(context,{...legacyInput,expectedVersion:1,dueAt:revised,reason:"Record provider deadline"});
    expect((await listMyWork(reader,filter,now)).items).toMatchObject([{id:legacy.id,priority:"UPCOMING",dueOn:"2099-01-01"}]);
    expect((await collectReviewSnapshot(db,reader,"PT")).metrics).toMatchObject({"Active PT events needing assignment":0,"PT submissions needing a deadline":0});
    await service.transitionEvent(context,{organizationId,proficiencyTestingEventId:legacy.id,toStatus:"CANCELLED",reason:"Cancel legacy event"});
    expect((await listSupervisorWork(context,filter,now)).total).toBe(0);
    expect((await listInspectionReadiness(reporter,"PT")).sections[0].total).toBe(0);
    expect((await service.eventRecord(reader,event.id))?.assignmentHistory).toHaveLength(3);
    expect(await service.eventRecord(outsider,event.id)).toBeNull();
    expect(await db.auditEvent.count({where:{organizationId,action:"PT_EVENT_ASSIGNMENT_REVISED"}})).toBe(5);
    await expect(service.reviseAssignment(context,{...input,ownerUserId:ownerId,expectedVersion:3,reason:"Terminal"})).rejects.toThrow("no longer active");
  },60000);

  it("keeps validation accountability versioned, permission-scoped and consistent across active work and reports",async()=>{
    const {organizationId,ownerId}=await createTenant(),foreign=await createTenant();
    const reviewer=await db.user.create({data:{organizationId,email:"validation-reviewer@example.invalid",firstName:"Validation",lastName:"Reviewer"}});
    const inactive=await db.user.create({data:{organizationId,email:"validation-inactive@example.invalid",firstName:"Inactive",lastName:"Reviewer",status:"INACTIVE"}});
    const scope={scopeType:"ORGANIZATION",scopeId:null} as const;
    const context:AuthorizationContext={organizationId,userId:ownerId,userState:"ACTIVE",grants:["lab_test.read","lab_test.manage"].map(permission=>({...scope,permission}))};
    const reader={...context,grants:[{...scope,permission:"lab_test.read"}]},managerOnly={...context,grants:[{...scope,permission:"lab_test.manage"}]};
    const reporter={...reader,grants:[...reader.grants,{...scope,permission:"report.read"}]};
    const outsider={...context,organizationId:foreign.organizationId,userId:foreign.ownerId};
    const catalog=new LaboratoryTestMethodService(),service=new LaboratoryValidationService();
    const test=await catalog.createTest(context,{organizationId,testCode:"VAL-WORK",name:"Synthetic test"});
    const method=await catalog.createMethod(context,{organizationId,laboratoryTestId:test.id,methodCode:"VAL-WORK",name:"Synthetic method"});
    const version=await catalog.createMethodVersion(context,{organizationId,laboratoryMethodId:method.id,versionLabel:"1",changeSummary:"Synthetic version"});
    const base={organizationId,laboratoryMethodId:method.id,laboratoryMethodVersionId:version.id,title:"Synthetic validation",objective:"Private objective"};
    const initial="2000-01-01",revised="2099-01-01",now=new Date("2026-12-30T20:00:00Z");
    const filter:MyWorkFilter={source:"VALIDATION_PROJECT",priority:"ALL",search:"",page:1};
    await expect(service.createProject(context,{...base,projectNumber:"INVALID",assignment:{ownerUserId:foreign.ownerId,dueOn:initial}})).rejects.toThrow("active user");
    await expect(service.createProject(managerOnly,{...base,projectNumber:"DENIED",assignment:{ownerUserId:ownerId,dueOn:initial}})).rejects.toThrow("Access denied");
    expect(await service.assignmentOwners(reader)).toEqual([]);
    expect((await service.assignmentOwners(context)).map(x=>x.id).sort()).toEqual([ownerId,reviewer.id].sort());
    const project=await service.createProject(context,{...base,projectNumber:"VAL-ASSIGNED",assignment:{ownerUserId:ownerId,dueOn:initial}});
    const legacy=await service.createProject(context,{...base,projectNumber:"VAL-LEGACY"});
    expect((await service.detail(reader,project.id))?.assignmentHistory).toMatchObject([{version:1,ownerUserId:ownerId,dueOn:initial}]);
    expect((await service.detail(reader,legacy.id))?.assignmentHistory).toEqual([]);
    expect((await listMyWork(reader,filter,now)).items).toMatchObject([{id:project.id,priority:"OVERDUE",dueOn:initial}]);
    expect((await listSupervisorWork(context,filter,now)).items).toMatchObject([{id:project.id,priority:"OVERDUE"},{id:legacy.id,priority:"ATTENTION",stage:"Assignment required"}]);
    await expect(listSupervisorWork(reader,filter,now)).rejects.toThrow("Access denied");
    expect((await listMyWork(outsider,filter,now)).total).toBe(0);
    expect((await listInspectionReadiness(reporter,"VALIDATION")).sections[0]).toMatchObject({total:2,overdue:1});
    expect((await collectReviewSnapshot(db,reader,"VALIDATION")).metrics).toMatchObject({"Active projects needing assignment":1,"Draft projects needing criteria":2,"Overdue active projects":1});
    await expect(collectReviewSnapshot(db,managerOnly,"VALIDATION")).rejects.toThrow("Access denied");
    const input={organizationId,validationProjectId:project.id};
    const change={...input,ownerUserId:reviewer.id,expectedVersion:1,dueOn:revised,reason:"Private reassignment reason"};
    await expect(service.reviseAssignment(reader,change)).rejects.toThrow("Access denied");
    await expect(service.reviseAssignment(managerOnly,change)).rejects.toThrow("Access denied");
    await expect(service.reviseAssignment(outsider,{...change,organizationId:foreign.organizationId})).rejects.toThrow("unavailable");
    await expect(service.reviseAssignment(context,{...change,ownerUserId:inactive.id})).rejects.toThrow("active user");
    const concurrent=await Promise.allSettled([service.reviseAssignment(context,change),service.reviseAssignment(context,change)]);
    expect(concurrent.filter(x=>x.status==="fulfilled")).toHaveLength(1);expect(concurrent.filter(x=>x.status==="rejected")).toHaveLength(1);
    expect((await service.detail(reader,project.id))?.assignmentHistory).toMatchObject([{version:2,dueOn:revised},{version:1,dueOn:initial}]);
    expect((await listMyWork(reader,filter,now)).total).toBe(0);
    const assigned={...reader,userId:reviewer.id};
    expect((await listMyWork(assigned,filter,now)).items).toMatchObject([{id:project.id,dueOn:revised,priority:"ATTENTION",stage:"Prepare acceptance criteria"}]);
    await expect(db.$executeRaw`UPDATE "ValidationProjectAssignment" SET reason='overwrite' WHERE "projectId"=${project.id}::uuid`).rejects.toThrow();
    await expect(db.$executeRaw`DELETE FROM "ValidationProjectAssignment" WHERE "projectId"=${project.id}::uuid`).rejects.toThrow();
    await expect(db.$executeRaw`INSERT INTO "ValidationProjectAssignment" ("organizationId","projectId",version,"ownerUserId","dueOn",reason,"actorUserId")
      VALUES (${organizationId}::uuid,${project.id}::uuid,4,${ownerId}::uuid,${revised}::date,'Skip version',${ownerId}::uuid)`).rejects.toThrow();
    const criterion=await service.addCriterion(context,{...input,criterionCode:"PASS",description:"Private criterion",acceptanceRule:"Synthetic rule"});
    expect((await listMyWork(assigned,filter,now)).items).toMatchObject([{id:project.id,priority:"UPCOMING",stage:"Draft validation ready to start"}]);
    await service.transitionProject(context,{...input,toStatus:"IN_PROGRESS",reason:"Start"});
    expect((await listMyWork(assigned,filter,now)).items).toMatchObject([{id:project.id,stage:"Incomplete acceptance criteria"}]);
    await db.user.update({where:{id:reviewer.id},data:{status:"INACTIVE"}});
    expect((await listMyWork(assigned,filter,now)).total).toBe(0);
    expect((await listSupervisorWork(context,filter,now)).items.find(x=>x.id===project.id)).toMatchObject({stage:"Owner unavailable; reassignment required"});
    await service.reviseAssignment(context,{...change,ownerUserId:ownerId,expectedVersion:2,reason:"Reassign inactive reviewer"});
    await service.recordResult(context,{...input,validationCriterionId:criterion.id,outcome:"PASS",observedResult:"Private result"});
    expect((await listMyWork(reader,filter,now)).items).toMatchObject([{id:project.id,priority:"ATTENTION",stage:"Passing results awaiting completion"}]);
    expect(JSON.stringify(await listSupervisorWork(context,filter,now))).not.toMatch(/Private objective|Private criterion|Private result|Private reassignment reason/);
    expect((await collectReviewSnapshot(db,reader,"VALIDATION")).metrics).toMatchObject({"Passing projects awaiting completion":1});
    await service.transitionProject(context,{...input,toStatus:"COMPLETED",reason:"Complete explicitly"});
    await expect(service.reviseAssignment(context,{...change,expectedVersion:3})).rejects.toThrow("no longer active");
    const legacyInput={organizationId,validationProjectId:legacy.id};
    await service.reviseAssignment(context,{...legacyInput,ownerUserId:ownerId,expectedVersion:0,dueOn:revised,reason:"Assign existing"});
    const failed=await service.addCriterion(context,{...legacyInput,criterionCode:"FAIL",description:"Synthetic",acceptanceRule:"Synthetic"});
    await service.transitionProject(context,{...legacyInput,toStatus:"IN_PROGRESS",reason:"Start"});
    await service.recordResult(context,{...legacyInput,validationCriterionId:failed.id,outcome:"FAIL",observedResult:"Fail"});
    expect((await listMyWork(reader,filter,now)).items).toMatchObject([{id:legacy.id,priority:"ATTENTION",stage:"Failed validation criterion"}]);
    expect((await collectReviewSnapshot(db,reader,"VALIDATION")).metrics).toMatchObject({"Active projects with failed criteria":1});
    await expect(service.transitionProject(context,{...legacyInput,toStatus:"COMPLETED",reason:"Cannot close"})).rejects.toThrow(/failed criteria/);
    await service.transitionProject(context,{...legacyInput,toStatus:"CANCELLED",reason:"Preserve failed validation"});
    expect((await listSupervisorWork(context,filter,now)).total).toBe(0);
    expect((await listInspectionReadiness(reporter,"VALIDATION")).sections[0].total).toBe(0);
    expect((await service.detail(reader,project.id))?.assignmentHistory).toHaveLength(3);
    expect(await service.detail(outsider,project.id)).toBeNull();
    expect(await db.auditEvent.count({where:{organizationId,action:"VALIDATION_PROJECT_ASSIGNMENT_REVISED"}})).toBe(4);
  },60000);

  it("checks PT evidence authorization and links one quality event per unsatisfactory score", async () => {
    const { organizationId, ownerId } = await createTenant();
    const outsider = await createTenant();
    const scope = { scopeType: "ORGANIZATION", scopeId: null } as const;
    const context: AuthorizationContext = { organizationId, userId: ownerId, userState: "ACTIVE",
      grants: ["lab_test.read", "lab_test.manage", "quality_event.read", "quality_event.manage"]
        .map(permission => ({ ...scope, permission })) };
    const other = { ...context, organizationId: outsider.organizationId, userId: outsider.ownerId };
    const labOnly = { ...context, grants: context.grants.filter(grant => grant.permission.startsWith("lab_test.")) };
    const catalog = new LaboratoryTestMethodService();
    const service = new ProficiencyTestingService();
    const test = await catalog.createTest(context, { organizationId, testCode: "TEST", name: "Synthetic test" });
    const method = await catalog.createMethod(context, {
      organizationId, laboratoryTestId: test.id, methodCode: "METHOD", name: "Synthetic method",
    });
    const version = await catalog.createMethodVersion(context, {
      organizationId, laboratoryMethodId: method.id, versionLabel: "1", changeSummary: "Synthetic version",
    });
    const program = await service.createProgram(context, {
      organizationId, laboratoryTestId: test.id, laboratoryMethodId: method.id,
      programCode: "PT-SYNTH", providerName: "Synthetic provider",
    });
    const event = await service.createEvent(context, {
      organizationId, proficiencyTestingProgramId: program.id, eventCode: "PT-1", laboratoryMethodVersionId: version.id,
    });
    const eventInput = { organizationId, proficiencyTestingEventId: event.id };
    const escalation = { severity: "MEDIUM", reason: "Review proficiency testing outcome" };
    await expect(escalatePtEvent(context, event.id, escalation)).rejects.toThrow(/unsatisfactory/);
    await service.transitionEvent(context, { ...eventInput, toStatus: "OPEN", reason: "Start" });

    const file = await db.fileObject.create({ data: {
      organizationId, uploadedByUserId: ownerId, storageKey: "synthetic-pt-upload",
      originalName: "PT evidence.txt", mimeType: "text/plain", sizeBytes: 12, sha256: "a".repeat(64),
    } });
    await db.auditEvent.create({ data: {
      organizationId, actorUserId: ownerId, entityType: "FileObject", entityId: file.id,
      action: "EVIDENCE_FILE_UPLOADED_PENDING_SCAN", newHash: file.sha256, metadata: { evidenceDomain: "PROFICIENCY-TESTING" },
    } });
    await expect(listPtEvidenceFiles(organizationId)).resolves.toMatchObject([{ id: file.id, status: "PENDING_SCAN" }]);
    const result = { ...eventInput, reportedResult: "Synthetic reported result", reason: "Reported", evidenceFileId: file.id };
    await expect(service.submitResult(context, result)).rejects.toThrow(/passed malware scanning/);
    await db.fileObject.update({ where: { id: file.id }, data: { status: "AVAILABLE" } });
    await expect(findLinkedPtFile(context, event.id, file.id)).resolves.toBeNull();
    await service.submitResult(context, result);
    await service.scoreEvent(context, {
      ...eventInput, outcome: "UNSATISFACTORY", scoreSummary: "Synthetic provider assessment",
      reason: "Outcome recorded", evidenceFileId: file.id,
    });
    await expect(escalatePtEvent(labOnly, event.id, escalation)).rejects.toThrow("Access denied");
    await expect(escalatePtEvent(other, event.id, escalation)).rejects.toThrow(/unsatisfactory/);
    const records = await Promise.all([escalatePtEvent(context, event.id, escalation), escalatePtEvent(context, event.id, escalation)]);
    expect(records[0].eventId).toBe(records[1].eventId);
    expect(records.map(record => record.created).sort()).toEqual([false, true]);
    const eventId=records[0].eventId,events=new PrismaQualityEventStore(),capa=new PrismaQualityCapaStore();
    const life={organizationId,eventId,actorUserId:ownerId,reason:"Synthetic investigation"};
    await events.updateLifecycle({...life,status:"INVESTIGATING",ownerUserId:ownerId,dueAt:new Date("2027-01-05"),expectedLifecycleRevision:0});
    await new PrismaQualityInvestigationStore().create({organizationId,eventId,findings:"Synthetic finding",affectedScope:"Synthetic scope",evidenceSummary:null,evidenceFileId:null,
      rootCauseMethod:"FIVE_WHYS",rootCause:"Shared cause",riskLikelihood:2,riskImpact:3,investigatorUserId:ownerId});
    await events.updateLifecycle({...life,status:"ACTION_REQUIRED",expectedLifecycleRevision:3});
    const {id:actionId}=await capa.create({organizationId,eventId,actionType:"CORRECTIVE",description:"Synthetic PT corrective action",ownerUserId:ownerId,dueAt:new Date("2027-01-05"),actorUserId:ownerId});
    await expect(service.transitionEvent(context, { ...eventInput, toStatus: "CLOSED", reason: "Close" })).rejects.toThrow(/signed closure/);
    await service.addFollowUp(context, { ...eventInput, description: "Optional PT evidence", evidenceFileId: file.id });
    await expect(service.transitionEvent(labOnly, { ...eventInput, toStatus: "CLOSED", reason: "Close" })).rejects.toThrow(/signed closure/);
    await expect(service.eventRecord(labOnly,event.id)).resolves.toMatchObject({closureReady:false,qualityEvent:null});

    // A real failed validation result can reuse the same CAPA, but closure of
    // the CAPA must never change a failed result into a passing validation.
    const validation=new LaboratoryValidationService(),follow=new QualityFollowUpService(new PrismaQualityFollowUpStore());
    const project=await validation.createProject(context,{organizationId,projectNumber:"VAL-PT",laboratoryMethodId:method.id,laboratoryMethodVersionId:version.id,title:"Repeat method validation",objective:"Investigate the failure"});
    const projectInput={organizationId,validationProjectId:project.id};
    const failed=await validation.addCriterion(context,{...projectInput,criterionCode:"FAIL-1",description:"Synthetic accuracy",acceptanceRule:"Required result"});
    const passing=await validation.addCriterion(context,{...projectInput,criterionCode:"PASS-1",description:"Synthetic control",acceptanceRule:"Required control"});
    await validation.transitionProject(context,{...projectInput,toStatus:"IN_PROGRESS",reason:"Start"});
    const failedResult=await validation.recordResult(context,{...projectInput,validationCriterionId:failed.id,outcome:"FAIL",observedResult:"Outside acceptance"});
    const passedResult=await validation.recordResult(context,{...projectInput,validationCriterionId:passing.id,outcome:"PASS",observedResult:"Within acceptance"});
    await expect(follow.link(context,{source:"VALIDATION_RESULT",sourceId:passedResult.id,operation:"REUSE",eventId,reason:"Not eligible"})).rejects.toThrow("Only active");
    await expect(follow.options(other,"VALIDATION_RESULT",failedResult.id)).resolves.toBeNull();
    const link={source:"VALIDATION_RESULT",sourceId:failedResult.id,operation:"REUSE",eventId,reason:"Same failure cause"} as const;
    await expect(follow.link(context,link)).resolves.toMatchObject({created:false,linked:true,followUp:{eventId,totalActions:1}});
    await expect(follow.link(context,link)).resolves.toMatchObject({created:false,linked:false});
    await expect(validation.detail(labOnly,project.id)).resolves.toMatchObject({canLinkQualityFollowUp:false,criteria:expect.arrayContaining([expect.objectContaining({result:expect.objectContaining({id:failedResult.id,qualityFollowUp:null})})])});
    await expect(validation.detail(context,project.id)).resolves.toMatchObject({criteria:expect.arrayContaining([expect.objectContaining({result:expect.objectContaining({id:failedResult.id,qualityFollowUp:expect.objectContaining({eventId,totalActions:1,openActions:1,status:"ACTION_REQUIRED",signedClosed:false})})})])});
    const workspace=new QualityEventWorkspaceService(new PrismaQualityEventWorkspaceStore());
    expect((await workspace.read(context,eventId))?.sources).toEqual(expect.arrayContaining([
      expect.objectContaining({source:"PROFICIENCY_TESTING",sourceId:event.id}),
      expect.objectContaining({source:"VALIDATION_RESULT",sourceId:failedResult.id,parentId:project.id}),
    ]));
    await capa.complete({organizationId,eventId,capaActionId:actionId,completionEvidence:"Synthetic corrective work complete",completionEvidenceFileId:null,expectedAssignmentVersion:0,actorUserId:ownerId});
    await capa.verify({organizationId,eventId,capaActionId:actionId,result:"PASS",evidence:"Synthetic verification",evidenceFileId:null,actorUserId:ownerId});
    await events.updateLifecycle({...life,status:"VERIFICATION",expectedLifecycleRevision:4});
    await new PrismaQualityClosureStore().commitClosure({organizationId,eventId,eventNumber:records[0].eventNumber,signerUserId:ownerId,
      closureReason:"Verified",payloadHash:"a".repeat(64),signedAt:new Date(),authenticationValidUntil:new Date(Date.now()+300000)});
    await service.transitionEvent(context, { ...eventInput, toStatus: "CLOSED", reason: "Signed CAPA verified" });
    await expect(validation.transitionProject(context,{...projectInput,toStatus:"COMPLETED",reason:"CAPA closed"})).rejects.toThrow(/failed criteria/);
    await expect(validation.recordResult(context,{...projectInput,validationCriterionId:failed.id,outcome:"PASS",observedResult:"Attempt overwrite"})).rejects.toThrow(/already/);
    await validation.transitionProject(context,{...projectInput,toStatus:"CANCELLED",reason:"Preserve failed validation; repeat separately"});
    await expect(validation.activateValidatedMethod(context,{organizationId,laboratoryMethodId:method.id,reason:"Not passing"})).rejects.toThrow(/completed passing/);

    // A second PT record links the signed event, with NO local investigation or
    // corrective-action write-up. It may close using the central signed record.
    const next=await service.createEvent(context,{organizationId,proficiencyTestingProgramId:program.id,eventCode:"PT-2",laboratoryMethodVersionId:version.id});
    const nextFields={organizationId,proficiencyTestingEventId:next.id};
    await service.transitionEvent(context,{...nextFields,toStatus:"OPEN",reason:"Start"});
    await service.submitResult(context,{...nextFields,reportedResult:"Synthetic result",reason:"Submitted"});
    await service.scoreEvent(context,{...nextFields,outcome:"UNSATISFACTORY",scoreSummary:"Same issue",reason:"Provider score"});
    await follow.link(context,{source:"PROFICIENCY_TESTING",sourceId:next.id,operation:"REUSE",eventId,reason:"Same verified corrective action"});
    await expect(service.eventRecord(labOnly,next.id)).resolves.toMatchObject({closureReady:true,followUps:[],qualityEvent:null});
    await service.transitionEvent(labOnly,{...nextFields,toStatus:"CLOSED",reason:"Verified linked follow-up"});
    await expect(service.eventRecord(context,next.id)).resolves.toMatchObject({status:"CLOSED",followUps:[],qualityEvent:{id:eventId,actions:[{id:actionId,status:"COMPLETED"}]}});


    const expectedFile = { id: file.id, name: file.originalName, available: true };
    await expect(service.eventRecord(context, event.id)).resolves.toMatchObject({
      status: "CLOSED", qualityEvent: { id: records[0].eventId, actions: [{ id: actionId, status: "COMPLETED" }] },
      submission: { evidence: expectedFile }, score: { evidence: expectedFile }, followUps: [{ evidence: expectedFile }],
    });
    await expect(service.eventRecord(labOnly, event.id)).resolves.toMatchObject({ qualityEvent: null, score: { evidence: expectedFile } });
    await expect(service.eventRecord(other, event.id)).resolves.toBeNull();
    await expect(findLinkedPtFile(other, event.id, file.id)).resolves.toBeNull();
    await expect(findLinkedPtFile(context, event.id, file.id)).resolves.toMatchObject({ id: file.id });
    await db.fileObject.update({ where: { id: file.id }, data: { status: "QUARANTINED" } });
    await expect(findLinkedPtFile(context, event.id, file.id)).resolves.toBeNull();
  });

  it("returns all recorded checks newest first only for the requested event and tenant", async () => {
    const store = new PrismaQualityCapaStore();
    const tenant = await createTenant();
    const otherTenant = await createTenant();
    const eventId = await createEvent(tenant, "QE-000001");
    const secondEventId = await createEvent(tenant, "QE-000002");
    const completedAt = new Date("2026-11-01T10:30:00Z");
    const action = await createAction(tenant, eventId, "Reviewed action", completedAt);
    const otherAction = await createAction(tenant, secondEventId, "Separate event action", completedAt);
    const failedAt = new Date("2026-11-02T10:30:00Z");
    const passedAt = new Date("2026-11-03T10:30:00Z");

    await recordCheck(tenant, eventId, action, "FAIL", failedAt);
    await recordCheck(tenant, secondEventId, otherAction, "PASS", passedAt);
    await recordCheck(tenant, eventId, action, "PASS", passedAt);

    const history = await store.listEffectivenessHistory(tenant.organizationId, eventId);
    expect(history).toEqual([
      expect.objectContaining({
        capaActionId: action, result: "PASS", checkedAt: passedAt, checkerName: "Synthetic Owner",
        evidence: "Synthetic effectiveness evidence", evidenceFileId: null,
      }),
      expect.objectContaining({ capaActionId: action, result: "FAIL", checkedAt: failedAt }),
    ]);
    await expect(store.listEffectivenessHistory(otherTenant.organizationId, eventId)).resolves.toEqual([]);
  });

  it("uses current tenant-scoped prerequisites for both readiness and transactional closure", async () => {
    const tenant = await createTenant();
    const otherTenant = await createTenant();
    const eventNumber = "QE-000001";
    const eventId = await createEvent(tenant, eventNumber);
    const store = new PrismaQualityClosureStore();
    const capaStore = new PrismaQualityCapaStore();
    const readiness = () => store.loadReadiness(tenant.organizationId, eventId);
    const sign = () => store.commitClosure({
      organizationId: tenant.organizationId, eventId, eventNumber, signerUserId: tenant.ownerId,
      closureReason: "Synthetic closure", payloadHash: "a".repeat(64),
      signedAt: new Date("2026-11-30T12:00:00Z"), authenticationValidUntil: new Date("2026-11-30T12:05:00Z"),
    });

    await expect(store.loadReadiness(otherTenant.organizationId, eventId)).resolves.toBeNull();
    await expect(readiness()).resolves.toEqual({
      status: "VERIFICATION", hasInvestigation: false, totalActions: 0, openActions: 0, completedWithoutPass: 0,
      nextOpenActionId: null, nextEffectivenessActionId: null,
    });
    await expect(sign()).rejects.toThrow("Investigation evidence is required before closure");
    await db.$executeRaw`
      INSERT INTO "QualityEventInvestigation"
        ("organizationId", "eventId", "sequence", "findings", "affectedScope", "rootCauseMethod",
         "rootCause", "riskLikelihood", "riskImpact", "riskScore", "investigatorUserId")
      VALUES (${tenant.organizationId}::uuid, ${eventId}::uuid, 1, 'Synthetic findings', 'Synthetic scope',
              'FIVE_WHYS', 'Synthetic root cause', 1, 1, 1, ${tenant.ownerId}::uuid)
    `;
    await expect(sign()).rejects.toThrow("At least one CAPA action is required before closure");
    const openAction = await createAction(tenant, eventId, "Pending action", null);
    const completedAction = await createAction(tenant, eventId, "Completed action", new Date("2026-11-02T00:00:00Z"));
    await recordCheck(tenant, eventId, completedAction, "FAIL");

    await expect(readiness()).resolves.toEqual({
      status: "VERIFICATION", hasInvestigation: true, totalActions: 2, openActions: 1, completedWithoutPass: 1,
      nextOpenActionId: openAction, nextEffectivenessActionId: completedAction,
    });
    await expect(sign()).rejects.toThrow("All CAPA actions must be completed before closure");
    await capaStore.complete({
      organizationId: tenant.organizationId, eventId, capaActionId: openAction, completionEvidence: "Synthetic completion",
      completionEvidenceFileId: null, actorUserId: tenant.ownerId,
    });
    await expect(sign()).rejects.toThrow("Every CAPA action requires a passing effectiveness check before closure");
    await recordCheck(tenant, eventId, completedAction, "PASS");
    await expect(capaStore.verify({
      organizationId: tenant.organizationId, eventId, capaActionId: openAction, actorUserId: tenant.ownerId,
      result: "PASS", evidence: "Synthetic passing check", evidenceFileId: null,
    })).resolves.toMatchObject({ result: "PASS", capaActionId: openAction });
    await expect(readiness()).resolves.toEqual({
      status: "VERIFICATION", hasInvestigation: true, totalActions: 2, openActions: 0, completedWithoutPass: 0,
      nextOpenActionId: null, nextEffectivenessActionId: null,
    });
    await expect(sign()).resolves.toEqual({ closureId: expect.any(String), signatureId: expect.any(String) });
    await expect(readiness()).resolves.toMatchObject({ status: "CLOSED" });
    await expect(new PrismaQualityEventStore().listLifecycleHistory(tenant.organizationId, eventId)).resolves.toEqual([
      expect.objectContaining({
        kind: "STATUS", fromValue: "VERIFICATION", toValue: "CLOSED", actorName: "Synthetic Owner",
        reason: "Synthetic closure",
      }),
    ]);

    const closedAction = { organizationId: tenant.organizationId, eventId, actorUserId: tenant.ownerId };
    const historyBefore = await capaStore.listEffectivenessHistory(tenant.organizationId, eventId);
    await expect(capaStore.verify({
      ...closedAction, capaActionId: completedAction, result: "FAIL", evidence: "Synthetic late check", evidenceFileId: null,
    })).rejects.toThrow("CAPA evidence cannot be changed after quality event closure");
    await expect(capaStore.listEffectivenessHistory(tenant.organizationId, eventId)).resolves.toEqual(historyBefore);

    // Older closed records may contain inconsistent CAPA state. Keep those records read-only too.
    const historicalEventId = await createEvent(tenant, "QE-000002", true);
    const historicalActionId = await createAction(tenant, historicalEventId, "Historical open action", null);
    await expect(capaStore.complete({
      ...closedAction, eventId: historicalEventId, capaActionId: historicalActionId,
      completionEvidence: "Synthetic late completion", completionEvidenceFileId: null,
    })).rejects.toThrow("CAPA evidence cannot be changed after quality event closure");
    await expect(capaStore.list(tenant.organizationId, historicalEventId)).resolves.toEqual([
      expect.objectContaining({ id: historicalActionId, status: "OPEN", completionEvidence: null }),
    ]);
  });

  it("returns complete investigation entries in sequence order within their event and tenant", async () => {
    const tenant = await createTenant();
    const otherTenant = await createTenant();
    const eventId = await createEvent(tenant, "QE-000001");
    const secondEventId = await createEvent(tenant, "QE-000002");
    const store = new PrismaQualityInvestigationStore();
    const input = {
      organizationId: tenant.organizationId, eventId, investigatorUserId: tenant.ownerId,
      findings: "Initial finding", affectedScope: "Synthetic intake workflow",
      evidenceSummary: null, evidenceFileId: null, rootCauseMethod: "FIVE_WHYS" as const,
      rootCause: "Incomplete intake instructions", riskLikelihood: 2, riskImpact: 3,
    };
    const first = await store.create(input);
    await store.create({ ...input, eventId: secondEventId });
    const second = await store.create({
      ...input, findings: "A second finding", evidenceSummary: "Synthetic review notes", riskLikelihood: 4,
    });

    await expect(store.list(tenant.organizationId, eventId)).resolves.toEqual([
      expect.objectContaining({
        id: second.id, sequence: 2, investigatorName: "Synthetic Owner", findings: "A second finding",
        affectedScope: input.affectedScope, rootCause: input.rootCause, riskLikelihood: 4, riskImpact: 3,
        riskScore: 12, evidenceSummary: "Synthetic review notes", createdAt: expect.any(Date),
      }),
      expect.objectContaining({ id: first.id, sequence: 1, findings: "Initial finding", riskScore: 6 }),
    ]);
    await expect(store.list(otherTenant.organizationId, eventId)).resolves.toEqual([]);
  });

  it("returns recorded lifecycle changes for the requested event and tenant", async () => {
    const tenant = await createTenant();
    const otherTenant = await createTenant();
    const eventId = await createEvent(tenant, "QE-000001");
    const secondEventId = await createEvent(tenant, "QE-000002");
    const assignee = await db.user.create({ data: {
      organizationId: tenant.organizationId, email: "assignee@example.invalid", firstName: "Assigned", lastName: "Reviewer",
      status: "ACTIVE",
    } });
    const store = new PrismaQualityEventStore();
    const actor = { organizationId: tenant.organizationId, actorUserId: tenant.ownerId };
    await store.updateLifecycle({
      ...actor, eventId, ownerUserId: assignee.id, dueAt: new Date("2026-12-01"), reason: "Assign for review",
    });
    await store.updateLifecycle({ ...actor, eventId: secondEventId, dueAt: new Date("2026-12-04"), reason: "Separate event" });
    await db.user.update({ where: { id: assignee.id }, data: { status: "INACTIVE" } });
    expect((await store.listEvents(tenant.organizationId, "VERIFICATION")).find(event => event.id === eventId))
      .toMatchObject({ ownerName: "Assigned Reviewer" });
    await expect(store.updateLifecycle({
      ...actor, eventId, ownerUserId: null, reason: "Return to the queue",
    })).resolves.toMatchObject({ ownerUserId: null, status: "VERIFICATION", dueAt: new Date("2026-12-01") });
    await expect(store.updateLifecycle({
      ...actor, eventId, dueAt: null, reason: "Remove the previous deadline",
    })).resolves.toMatchObject({ ownerUserId: null, status: "VERIFICATION", dueAt: null });

    const history = await store.listLifecycleHistory(tenant.organizationId, eventId);
    expect(history).toHaveLength(4);
    expect(history).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: "OWNER", fromValue: null, toValue: assignee.id, fromOwnerName: null, toOwnerName: "Assigned Reviewer",
        actorName: "Synthetic Owner", reason: "Assign for review", createdAt: expect.any(Date),
      }),
      expect.objectContaining({
        kind: "OWNER", fromValue: assignee.id, toValue: null, fromOwnerName: "Assigned Reviewer", toOwnerName: null,
        actorName: "Synthetic Owner", reason: "Return to the queue",
      }),
      expect.objectContaining({ kind: "DUE_DATE", fromValue: null, toValue: "2026-12-01", reason: "Assign for review" }),
      expect.objectContaining({ kind: "DUE_DATE", fromValue: "2026-12-01", toValue: null, reason: "Remove the previous deadline" }),
    ]));
    await expect(store.listLifecycleHistory(otherTenant.organizationId, eventId)).resolves.toEqual([]);
  });

  it("returns recorded intake fields only for events in the requested tenant", async () => {
    const tenant = await createTenant();
    const otherTenant = await createTenant();
    const store = new PrismaQualityEventStore();
    const discoveredAt = new Date("2026-11-06T08:45:00Z");
    const report = await store.createEvent({
      organizationId: tenant.organizationId, actorUserId: tenant.ownerId,
      type: "NONCONFORMANCE", severity: "HIGH", source: "MANUAL", summary: "Synthetic incident",
      description: "Original reported description", discoveredAt, ownerUserId: null, dueAt: null,
    });
    await store.updateLifecycle({
      organizationId: tenant.organizationId, actorUserId: tenant.ownerId, eventId: report.id,
      status: "INVESTIGATING", reason: "Begin investigation",
    });

    await expect(store.getIntake(tenant.organizationId, report.id)).resolves.toEqual({
      type: "NONCONFORMANCE", severity: "HIGH", source: "MANUAL", description: "Original reported description",
      reporterName: "Synthetic Owner", discoveredAt, createdAt: report.createdAt,
    });
    await expect(store.getIntake(otherTenant.organizationId, report.id)).resolves.toBeNull();
  });

  it("resolves only available supporting files attached to the selected event", async () => {
    const tenant = await createTenant();
    const otherTenant = await createTenant();
    const eventId = await createEvent(tenant, "QE-000001");
    const otherEventId = await createEvent(tenant, "QE-000002");
    const { organizationId, ownerId } = tenant;

    async function file(name: string, audited: boolean) {
      const uploaded = await db.fileObject.create({ data: {
        organizationId, uploadedByUserId: ownerId, originalName: name, storageKey: `${organizationId}/${randomUUID()}/${name}`,
        mimeType: "text/plain", sizeBytes: 8, sha256: "a".repeat(64), status: "AVAILABLE",
      } });
      if (audited) await db.auditEvent.create({ data: {
        organizationId, actorUserId: ownerId, entityType: "FileObject", entityId: uploaded.id,
        action: "EVIDENCE_FILE_UPLOADED_PENDING_SCAN", newHash: uploaded.sha256, metadata: { evidenceDomain: "QUALITY" },
      } });
      return uploaded;
    }

    const investigationFile = await file("investigation.txt", true);
    const completionFile = await file("legacy.txt", false);
    const effectivenessFile = await file("check.txt", true);
    const unrelatedFile = await file("unrelated.txt", true);
    const action = await createAction(tenant, eventId, "Action requiring evidence", null);
    const capa = new PrismaQualityCapaStore();
    await new PrismaQualityInvestigationStore().create({
      organizationId, eventId, investigatorUserId: ownerId, findings: "Finding", affectedScope: "Synthetic scope",
      evidenceSummary: null, evidenceFileId: investigationFile.id, rootCauseMethod: "FIVE_WHYS", rootCause: "Cause",
      riskLikelihood: 1, riskImpact: 2,
    });
    await capa.complete({
      organizationId, eventId, actorUserId: ownerId, capaActionId: action, completionEvidence: "Complete",
      completionEvidenceFileId: completionFile.id,
    });
    await capa.verify({
      organizationId, eventId, actorUserId: ownerId, capaActionId: action, result: "PASS", evidence: "Verified",
      evidenceFileId: effectivenessFile.id,
    });

    await expect(findQualityEvidenceFile(organizationId, eventId, investigationFile.id, false)).resolves.toMatchObject({ id: investigationFile.id });
    await expect(findQualityEvidenceFile(organizationId, eventId, effectivenessFile.id, false)).resolves.toMatchObject({ id: effectivenessFile.id });
    await expect(findQualityEvidenceFile(organizationId, eventId, completionFile.id, false)).resolves.toBeNull();
    await expect(findQualityEvidenceFile(organizationId, eventId, completionFile.id, true)).resolves.toMatchObject({ id: completionFile.id });
    await expect(findQualityEvidenceFile(organizationId, eventId, unrelatedFile.id, true)).resolves.toBeNull();
    await expect(findQualityEvidenceFile(organizationId, otherEventId, investigationFile.id, true)).resolves.toBeNull();
    await expect(findQualityEvidenceFile(otherTenant.organizationId, eventId, investigationFile.id, true)).resolves.toBeNull();

    await db.fileObject.update({ where: { id: effectivenessFile.id }, data: { status: "QUARANTINED" } });
    await expect(findQualityEvidenceFile(organizationId, eventId, effectivenessFile.id, true)).resolves.toBeNull();
  });
});
