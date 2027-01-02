import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../db";
import { Prisma } from "@prisma/client";
import type { AuthorizationContext } from "../security/authorization";
import { evaluatedCompetencyRequirementQuery } from "./competency-requirement-query";
import { prioritizeCompetencyRequirements,competencyRequirementNeedsAttention } from "./competency-coverage";
import { listInspectionReadiness } from "../reporting/inspection-readiness-store";
import { readinessItemUrl } from "../reporting/inspection-readiness";
import { captureInspectionReadinessPacket,exportInspectionReadinessPacket } from "../reporting/inspection-readiness-packet";
import { ManagementReviewService } from "../audits/management-reviews";
import { getManagementReview } from "../audits/management-review-records";
import { collectReviewSnapshot } from "../audits/management-review-snapshots";
import { PrismaCompetencyStore } from "./competency-store";
import {
  createCompetencyRequirement,
  listCompetencyRequirements,
  retireCompetencyRequirement,
} from "./competency-requirements-store";

const enabled = process.env.RUN_DEMO_FIXTURE_INTEGRATION === "1";
const disposableUrl = "postgresql://trace_qms_test:local_integration_test_only@127.0.0.1:5433/trace_qms_integration_test?schema=public";

describe.skipIf(!enabled)("Competency requirements in migrated PostgreSQL", () => {
  let context: { organizationId: string; actorUserId: string };
  let employeeId: string;
  let endedEmployeeId: string;
  let departmentId: string;
  let jobId: string;
  let programId: string;
  let otherEmployeeId: string;
  let otherOrganizationId: string;

  async function createOrganization() {
    return db.organization.create({ data: {
      loginCode: `matrix-${randomUUID()}`, legalName: "Synthetic matrix tenant", displayName: "Synthetic matrix tenant",
    } });
  }

  async function createEmployee(organizationId: string, employeeNumber: string) {
    const [employee] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "Employee" ("organizationId", "employeeNumber", "firstName", "lastName")
      VALUES (${organizationId}::uuid, ${employeeNumber}, 'Synthetic', 'Employee') RETURNING "id"
    `;
    return employee.id;
  }

  beforeAll(async () => {
    expect(process.env.DATABASE_URL).toBe(disposableUrl);
    const [identity] = await db.$queryRaw<{ name: string; username: string }[]>`
      SELECT current_database() AS name, current_user AS username
    `;
    expect(identity).toEqual({ name: "trace_qms_integration_test", username: "trace_qms_test" });
    const organization = await createOrganization();
    otherOrganizationId = (await createOrganization()).id;
    const actor = await db.user.create({ data: {
      organizationId: organization.id, email: "matrix@example.invalid", firstName: "Synthetic", lastName: "Manager",
    } });
    context = { organizationId: organization.id, actorUserId: actor.id };
    programId = (await new PrismaCompetencyStore().createProgram({
      ...context, code: "MATRIX", title: "Synthetic competency program", description: null, validityDays: 365,
    })).id;
    employeeId = await createEmployee(organization.id, "MATRIX-1");
    endedEmployeeId = await createEmployee(organization.id, "MATRIX-2");
    otherEmployeeId = await createEmployee(otherOrganizationId, "MATRIX-1");
    departmentId = (await db.department.create({ data: { organizationId: organization.id, name: "Synthetic department" } })).id;
    const [job] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "JobDescription" ("organizationId", "code", "title")
      VALUES (${organization.id}::uuid, 'MATRIX', 'Synthetic role') RETURNING "id"
    `;
    jobId = job.id;
    await db.$executeRaw`
      INSERT INTO "EmployeeJobAssignment" ("organizationId", "employeeId", "jobDescriptionId", "departmentId", "assignedAt", "endedAt", "createdByUserId")
      VALUES
        (${organization.id}::uuid, ${employeeId}::uuid, ${jobId}::uuid, ${departmentId}::uuid, '2000-01-01', NULL, ${actor.id}::uuid),
        (${organization.id}::uuid, ${endedEmployeeId}::uuid, ${jobId}::uuid, ${departmentId}::uuid, '2000-01-01', '2000-01-02', ${actor.id}::uuid)
    `;
  });

  afterAll(async () => db.$disconnect());

  it("resolves overlapping rules, surfaces missing initial assessments, and retains recorded outcomes on retirement", async () => {
    const department = await createCompetencyRequirement({ ...context, programId, scope: "DEPARTMENT", targetId: departmentId });
    const job = await createCompetencyRequirement({ ...context, programId, scope: "JOB", targetId: jobId });
    const employee = await createCompetencyRequirement({ ...context, programId, scope: "EMPLOYEE", targetId: employeeId });
    const getView = () => listCompetencyRequirements(context.organizationId, true);

    const initial = await getView();
    expect(initial.rows).toEqual([expect.objectContaining({
      employeeId, programId, assessment: null,
      requirementIds: [department.id, job.id, employee.id].sort(),
    })]);
    expect(initial.targets.DEPARTMENT).toContainEqual({ id: departmentId, label: "Synthetic department" });
    expect(initial.targets.JOB).toContainEqual({ id: jobId, label: "MATRIX · Synthetic role" });
    expect(initial.targets.EMPLOYEE.map((target) => target.id)).toEqual([employeeId, endedEmployeeId]);
    expect((await listCompetencyRequirements(context.organizationId, false)).targets.EMPLOYEE).toEqual([]);

    await db.$executeRaw`
      INSERT INTO "CompetencyAssessment" ("organizationId", "employeeId", "programId", "assessedAt", "outcome", "expiresAt", "assessorUserId")
      VALUES
        (${context.organizationId}::uuid, ${employeeId}::uuid, ${programId}::uuid, '2000-01-02', 'NOT_QUALIFIED', NULL, ${context.actorUserId}::uuid),
        (${context.organizationId}::uuid, ${employeeId}::uuid, ${programId}::uuid, '2000-01-03', 'QUALIFIED', '2001-01-03', ${context.actorUserId}::uuid)
    `;
    await retireCompetencyRequirement({ ...context, requirementId: employee.id, reason: "Role rule provides coverage" });
    expect((await getView()).rows).toEqual([expect.objectContaining({
      employeeId, programId, assessment: expect.objectContaining({ outcome: "QUALIFIED", expiresAt: "2001-01-03" }),
      requirementIds: [department.id, job.id].sort(),
    })]);
    const events = await db.auditEvent.findMany({
      where: { organizationId: context.organizationId, entityType: "CompetencyRequirement", entityId: employee.id },
    });
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "COMPETENCY_REQUIREMENT_CREATED", actorUserId: context.actorUserId }),
      expect.objectContaining({
        action: "COMPETENCY_REQUIREMENT_RETIRED", actorUserId: context.actorUserId,
        metadata: expect.objectContaining({ reason: "Role rule provides coverage" }),
      }),
    ]));
    expect(await listCompetencyRequirements(otherOrganizationId, true)).toMatchObject({ requirements: [], rows: [] });
  });

  it("limits duplicate writes, rejects foreign targets, and rolls back on audit failure", async () => {
    const input = { ...context, programId, scope: "EMPLOYEE" as const, targetId: endedEmployeeId };
    await expect(createCompetencyRequirement({ ...input, targetId: otherEmployeeId })).rejects.toThrow("Access denied");
    await expect(createCompetencyRequirement({ ...input, actorUserId: randomUUID() })).rejects.toThrow();
    const results = await Promise.allSettled([createCompetencyRequirement(input), createCompetencyRequirement(input)]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toEqual([
      expect.objectContaining({ reason: expect.objectContaining({ message: "This requirement already exists." }) }),
    ]);
    const view = await listCompetencyRequirements(context.organizationId, true);
    const [requirement] = view.requirements.filter((rule) => rule.targetId === endedEmployeeId);
    await expect(retireCompetencyRequirement({
      ...context, actorUserId: randomUUID(), requirementId: requirement.id, reason: "Audit transaction test",
    })).rejects.toThrow();
    expect((await listCompetencyRequirements(context.organizationId, true)).requirements).toContainEqual(requirement);
  });
  it("links instrument and reusable test system scope while preserving tenant boundaries", async () => {
    const store = new PrismaCompetencyStore();
    const [instrument] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "Equipment" ("organizationId", "equipmentNumber", "name", "status", "createdByUserId")
      VALUES (${context.organizationId}::uuid, 'MATRIX-EQ', 'Synthetic instrument', 'ACTIVE', ${context.actorUserId}::uuid)
      RETURNING "id"
    `;
    const scopedInput = {
      ...context, code: "SCOPED", title: "Scoped program", description: null, validityDays: null,
      equipmentId: instrument.id, newTestSystem: { code: "MATRIX-TS", name: "Synthetic test system" },
    };
    const program = await store.createProgram(scopedInput);
    await createCompetencyRequirement({ ...context, programId: program.id, scope: "EMPLOYEE", targetId: employeeId });
    const visible = await listCompetencyRequirements(context.organizationId, true, true);
    expect(visible.rows.find((row) => row.programId === program.id)?.programLabel).toContain(
      "Test system: MATRIX-TS · Synthetic test system / Instrument: MATRIX-EQ · Synthetic instrument",
    );
    const hidden = await listCompetencyRequirements(context.organizationId, true);
    expect(hidden.rows.find((row) => row.programId === program.id)?.programLabel).toBe(
      "SCOPED · Scoped program · Test system: MATRIX-TS · Synthetic test system",
    );
    const [link] = await db.$queryRaw<{ testSystemId: string }[]>`
      SELECT "testSystemId" FROM "CompetencyProgram" WHERE "id" = ${program.id}::uuid
    `;
    await expect(store.createProgram({
      ...scopedInput, code: "REUSE", newTestSystem: null, testSystemId: link.testSystemId,
    })).resolves.toMatchObject({ code: "REUSE" });
    await expect(store.createProgram({ ...scopedInput, organizationId: otherOrganizationId })).rejects.toThrow("Access denied");
    await expect(store.createProgram({
      ...scopedInput, organizationId: otherOrganizationId, equipmentId: null, newTestSystem: null, testSystemId: link.testSystemId,
    })).rejects.toThrow("Access denied");
    await expect(store.createProgram({
      ...scopedInput, newTestSystem: { code: "ROLLBACK-TS", name: "Rollback test system" },
    })).rejects.toThrow("This competency program code already exists.");
    const systems = await db.$queryRaw<{ code: string }[]>`
      SELECT "code" FROM "CompetencyTestSystem" WHERE "organizationId" = ${context.organizationId}::uuid
    `;
    expect(systems).toEqual([{ code: "MATRIX-TS" }]);
    expect(await db.auditEvent.findFirst({
      where: { organizationId: context.organizationId, entityId: program.id, action: "COMPETENCY_PROGRAM_CREATED" },
    })).toMatchObject({ metadata: { equipmentId: instrument.id, testSystemId: link.testSystemId } });
  });
  it("projects the requirement start and earlier qualified assessment for a scheduled program", async () => {
    const program = await new PrismaCompetencyStore().createProgram({
      ...context, code: "SCHEDULED", title: "Scheduled program", description: null, validityDays: null,
      initialDueDays: 0, firstReassessmentDays: 180, reassessmentIntervalDays: 365,
    });
    const rule = await createCompetencyRequirement({ ...context, programId: program.id, scope: "EMPLOYEE", targetId: employeeId });
    const [expected] = await db.$queryRaw<{ startDate: string }[]>`
      SELECT ("createdAt" AT TIME ZONE 'UTC')::date::text AS "startDate"
      FROM "CompetencyRequirement" WHERE "id" = ${rule.id}::uuid
    `;
    const getRow = async () => (await listCompetencyRequirements(context.organizationId, false))
      .rows.find((row) => row.programId === program.id);
    expect(await getRow()).toMatchObject({
      requirementEffectiveOn: expected.startDate, initialDueDays: 0, reassessmentIntervalDays: 365,
      assessment: null, lastQualifiedAt: null, lastQualifiedExpiresAt: null, hasMultipleQualifications: false,
    });
    await db.$executeRaw`
      INSERT INTO "CompetencyAssessment" ("organizationId", "employeeId", "programId", "assessedAt", "outcome", "expiresAt", "assessorUserId")
      VALUES
        (${context.organizationId}::uuid, ${employeeId}::uuid, ${program.id}::uuid, '2000-01-04T00:00:00Z', 'QUALIFIED', '2000-10-04', ${context.actorUserId}::uuid),
        (${context.organizationId}::uuid, ${employeeId}::uuid, ${program.id}::uuid, '2000-02-01T00:00:00Z', 'CONDITIONAL', NULL, ${context.actorUserId}::uuid)
    `;
    expect(await getRow()).toMatchObject({
      assessment: { outcome: "CONDITIONAL" }, firstReassessmentDays: 180,
      lastQualifiedAt: "2000-01-04", lastQualifiedExpiresAt: "2000-10-04", hasMultipleQualifications: false,
    });
    await db.$executeRaw`
      INSERT INTO "CompetencyAssessment" ("organizationId", "employeeId", "programId", "assessedAt", "outcome", "assessorUserId")
      VALUES (${context.organizationId}::uuid, ${employeeId}::uuid, ${program.id}::uuid, '2000-02-02T00:00:00Z', 'QUALIFIED', ${context.actorUserId}::uuid)
    `;
    expect(await getRow()).toMatchObject({
      assessment: { outcome: "QUALIFIED" }, lastQualifiedAt: "2000-02-02", hasMultipleQualifications: true,
    });
    expect(await db.auditEvent.findFirst({
      where: { organizationId: context.organizationId, entityId: program.id, action: "COMPETENCY_PROGRAM_CREATED" },
    })).toMatchObject({ metadata: { initialDueDays: 0, firstReassessmentDays: 180, reassessmentIntervalDays: 365 } });
  });
  it("projects exact competency coverage from the same matrix, with stable pages and authorized immutable evidence",async()=>{
    const organizationId=(await createOrganization()).id;
    const userId=(await db.user.create({data:{organizationId,email:"coverage@example.invalid",firstName:"Synthetic",lastName:"Manager"}})).id;
    const actor:AuthorizationContext={organizationId,userId,userState:"ACTIVE",competencyEntitled:true,
      grants:["training.read","personnel.read","report.read","report.export","management_review.read","management_review.manage"].map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};
    const write={organizationId,actorUserId:userId};
    const [clock]=await db.$queryRaw<{today:string}[]>`SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date::text AS today`;
    const today=clock.today;
    const day=(offset:number)=>new Date(Date.parse(today+"T00:00:00Z")+offset*86400000).toISOString().slice(0,10);
    const store=new PrismaCompetencyStore();
    const program=await store.createProgram({...write,code:"PRIVATE-CODE",title:"Private synthetic program",description:null,validityDays:null,initialDueDays:0,firstReassessmentDays:10,reassessmentIntervalDays:365});
    const [job]=await db.$queryRaw<{id:string}[]>`INSERT INTO "JobDescription" ("organizationId",code,title) VALUES(${organizationId}::uuid,'PRIVATE-JOB','Private job') RETURNING id`;
    const employees=await db.$queryRaw<{id:string;employeeNumber:string}[]>`
      INSERT INTO "Employee" ("organizationId","employeeNumber","firstName","lastName")
      SELECT ${organizationId}::uuid,'PRIVATE-'||lpad(n::text,3,'0'),'Private','Employee' FROM generate_series(1,56) n
      RETURNING id,"employeeNumber"`;
    employees.sort((a,b)=>a.employeeNumber.localeCompare(b.employeeNumber));
    const person=(index:number)=>employees[index].id;
    await db.$executeRaw`INSERT INTO "EmployeeJobAssignment" ("organizationId","employeeId","jobDescriptionId","assignedAt","createdByUserId")
      SELECT ${organizationId}::uuid,id,${job.id}::uuid,${day(-400)}::date,${userId}::uuid FROM "Employee" WHERE "organizationId"=${organizationId}::uuid`;
    const jobRule=await createCompetencyRequirement({...write,programId:program.id,scope:"JOB",targetId:job.id});
    const overlapping=await createCompetencyRequirement({...write,programId:program.id,scope:"EMPLOYEE",targetId:person(0)});
    await db.$executeRaw`UPDATE "EmployeeJobAssignment" SET "endedAt"=${today}::date WHERE "organizationId"=${organizationId}::uuid AND "employeeId"=${person(9)}::uuid`;
    await db.$executeRaw`UPDATE "Employee" SET status='INACTIVE' WHERE "organizationId"=${organizationId}::uuid AND id=${person(10)}::uuid`;
    async function assess(index:number,offset:number,outcome:"QUALIFIED"|"NOT_QUALIFIED"|"CONDITIONAL",expiry:number|null){
      await db.$executeRaw`INSERT INTO "CompetencyAssessment" ("organizationId","employeeId","programId","assessedAt","outcome","expiresAt","assessorUserId")
        VALUES(${organizationId}::uuid,${person(index)}::uuid,${program.id}::uuid,${day(offset)}::timestamptz,${outcome}::"CompetencyAssessmentOutcome",${expiry===null?null:day(expiry)}::date,${userId}::uuid)`;
    }
    await assess(1,-40,"QUALIFIED",-1);
    await assess(2,-20,"QUALIFIED",365);
    await assess(3,-5,"QUALIFIED",300);
    await assess(4,-400,"QUALIFIED",-30);await assess(4,-10,"CONDITIONAL",null);
    await assess(5,-400,"QUALIFIED",null);await assess(5,-20,"QUALIFIED",null);
    await assess(6,-4,"NOT_QUALIFIED",null);
    await assess(7,-1,"QUALIFIED",30);
    const matrix=prioritizeCompetencyRequirements((await listCompetencyRequirements(organizationId,false)).rows,today);
    expect(matrix).toHaveLength(54);
    expect(matrix.find(row=>row.employeeId===person(0))?.requirementIds.sort()).toEqual([jobRule.id,overlapping.id].sort());
    expect(matrix.find(row=>row.employeeId===person(2))).toMatchObject({status:"CURRENT",schedule:{overdue:true}});
    expect(matrix.find(row=>row.employeeId===person(5))).toMatchObject({status:"CURRENT",schedule:{overdue:false},assessmentDueSoon:false});
    const sqlRows=await db.$queryRaw<{employeeId:string;programId:string;status:string;dueOn:string|null;overdue:boolean;assessmentDueSoon:boolean;needsAttention:boolean}[]>(Prisma.sql`
      SELECT "employeeId","programId",status,"dueOn"::text,overdue,"assessmentDueSoon","needsAttention"
      FROM (${evaluatedCompetencyRequirementQuery(organizationId,today)}) evaluated`);
    const sortByPair=<T extends {employeeId:string;programId:string}>(rows:T[])=>rows.sort((a,b)=>(a.employeeId+a.programId).localeCompare(b.employeeId+b.programId));
    expect(sortByPair(sqlRows)).toEqual(sortByPair(matrix.map(row=>({employeeId:row.employeeId,programId:row.programId,status:row.status,
      dueOn:row.schedule?.dueOn??null,overdue:row.schedule?.overdue??false,assessmentDueSoon:row.assessmentDueSoon,needsAttention:competencyRequirementNeedsAttention(row)}))));
    const first=(await listInspectionReadiness(actor,"COMPETENCY_COVERAGE",1)).sections[0];
    const second=(await listInspectionReadiness(actor,"COMPETENCY_COVERAGE",2)).sections[0];
    expect([first.total,first.overdue,first.items.length,second.items.length]).toEqual([53,3,50,3]);
    expect(new Set([...first.items,...second.items].map(item=>item.id+":"+item.parentId)).size).toBe(53);
    expect((await listInspectionReadiness(actor,"COMPETENCY_COVERAGE",1)).sections[0].items).toEqual(first.items);
    const selected=[...first.items,...second.items].find(item=>item.parentId===person(0))!;
    expect(selected).toMatchObject({id:program.id,issue:"Initial assessment not recorded",dueOn:today});
    expect(readinessItemUrl("COMPETENCY_COVERAGE",selected)).toContain("competencyProgram="+program.id+"&competencyEmployee="+person(0));
    expect(JSON.stringify(first)).not.toContain("PRIVATE");
    expect(JSON.stringify(first)).not.toContain("Private");
    const restricted={...actor,grants:actor.grants.filter(grant=>grant.permission!=="personnel.read")};
    const noEntitlement={...actor,competencyEntitled:false};
    await expect(listInspectionReadiness(restricted,"COMPETENCY_COVERAGE")).rejects.toThrow("Access denied");
    await expect(listInspectionReadiness(noEntitlement,"COMPETENCY_COVERAGE")).rejects.toThrow("Access denied");
    const foreign={...actor,organizationId:otherOrganizationId};
    expect((await listInspectionReadiness(foreign,"COMPETENCY_COVERAGE")).sections[0].total).toBe(0);
    const receipt=await captureInspectionReadinessPacket(actor,randomUUID(),["COMPETENCY_COVERAGE"]);
    const packet=await exportInspectionReadinessPacket(actor,receipt.id);
    expect(packet?.bytes.toString("utf8")).toContain("3 references omitted by packet limit");
    await expect(exportInspectionReadinessPacket(restricted,receipt.id)).resolves.toBeNull();
    const metrics=(await db.$transaction(tx=>collectReviewSnapshot(tx,actor,"COMPETENCY_COVERAGE"))).metrics;
    expect(metrics).toMatchObject({"Required employee-program pairs":54,"Required pairs needing attention":53,"Past-due assessment deadlines":3});
    const reviewService=new ManagementReviewService();
    const review=await reviewService.createReview(actor,{organizationId,reviewNumber:"COVERAGE",title:"Synthetic review"});
    const snapshots=await Promise.all([reviewService.addSourceSnapshot(actor,{managementReviewId:review.id,source:"COMPETENCY_COVERAGE"}),reviewService.addSourceSnapshot(actor,{managementReviewId:review.id,source:"COMPETENCY_COVERAGE"})]);
    expect(snapshots.map(row=>row.created).sort()).toEqual([false,true]);
    expect((await getManagementReview(actor,review.id))?.inputs).toMatchObject([{snapshotSource:"COMPETENCY_COVERAGE",summary:expect.stringContaining("Required pairs needing attention: 53")}]);
    expect((await getManagementReview(restricted,review.id))?.inputs).toEqual([]);
    expect((await getManagementReview(noEntitlement,review.id))?.inputs).toEqual([]);
    await expect(reviewService.addSourceSnapshot(restricted,{managementReviewId:review.id,source:"COMPETENCY_COVERAGE"})).rejects.toThrow("Access denied");
    await assess(0,-400,"QUALIFIED",null);await assess(0,-1,"QUALIFIED",null);
    expect((await listInspectionReadiness(actor,"COMPETENCY_COVERAGE")).sections[0].total).toBe(52);
    expect((await exportInspectionReadinessPacket(actor,receipt.id))?.bytes.equals(packet!.bytes)).toBe(true);
    expect(await reviewService.addSourceSnapshot(actor,{managementReviewId:review.id,source:"COMPETENCY_COVERAGE"})).toMatchObject({created:true});
  },60000);

});
