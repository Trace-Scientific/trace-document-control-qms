import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import type { AuthorizationContext } from "@/lib/security/authorization";
import { GET as getAssessmentReport } from "../assessment-report/route";
import { GET } from "./route";
import { POST as assignTraining } from "../assignments/route";
import { GET as readDueHistory, POST as amendDueDate } from "../lifecycle/route";

const { authenticateRequest } = vi.hoisted(() => ({ authenticateRequest: vi.fn() }));
vi.mock("@/lib/security/authenticated-request", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/security/authenticated-request")>(),
  authenticateRequest,
}));

const enabled = process.env.RUN_DEMO_FIXTURE_INTEGRATION === "1";
const databaseUrl = "postgresql://trace_qms_test:local_integration_test_only@127.0.0.1:5433/trace_qms_integration_test?schema=public";
const start = new Date("2026-01-01T00:00:00Z");
const request = new NextRequest("https://synthetic.example.invalid/api/training/verification-evidence");

async function createTenant() {
  const organization = await db.organization.create({ data: {
    loginCode: `verify-${randomUUID()}`,
    legalName: "Synthetic Training Laboratory",
    displayName: "Synthetic Training Laboratory",
  } });
  const organizationId = organization.id;
  const [manager, author] = await Promise.all(["Manager", "Author"].map(lastName => db.user.create({
    data: { organizationId, email: `${lastName}@example.invalid`, firstName: "Synthetic", lastName, status: "ACTIVE" },
  })));
  const [{ id: employeeId }] = await db.$queryRaw<{ id: string }[]>`
    INSERT INTO "Employee" ("organizationId", "employeeNumber", "firstName", "lastName")
    VALUES (${organizationId}::uuid, 'EMP-1', 'Synthetic', 'Learner')
    RETURNING "id"
  `;
  const [{ id: courseId }] = await db.$queryRaw<{ id: string }[]>`
    INSERT INTO "TrainingCourse" ("organizationId", "code", "title")
    VALUES (${organizationId}::uuid, 'QA-TEST', 'Synthetic course')
    RETURNING "id"
  `;
  const publications = await db.$queryRaw<{ id: string; version: number }[]>`
    WITH reviews AS (
      INSERT INTO "TrainingCourseReview"
        ("organizationId", "courseId", "draftRevision", "status", "submittedByUserId", "decidedByUserId", "decidedAt")
      SELECT ${organizationId}::uuid, ${courseId}::uuid, version, 'APPROVED',
        ${author.id}::uuid, ${manager.id}::uuid, CURRENT_TIMESTAMP
      FROM generate_series(1, 2) AS versions(version)
      RETURNING "id", "draftRevision"
    )
    INSERT INTO "TrainingCoursePublishedVersion"
      ("organizationId", "courseId", "version", "reviewId", "content", "publishedByUserId")
    SELECT ${organizationId}::uuid, ${courseId}::uuid, "draftRevision", "id", '{}'::jsonb, ${manager.id}::uuid
    FROM reviews
    RETURNING "id", "version"
  `;
  const assignedPublication = publications.find(({ version }) => version === 1)!.id;
  const otherPublication = publications.find(({ version }) => version === 2)!.id;
  const context: AuthorizationContext = {
    organizationId, userId: manager.id, userState: "ACTIVE",
    grants: [{ permission: "training.manage", scopeType: "ORGANIZATION", scopeId: null }],
  };
  return { context, employeeId, courseId, assignedPublication, otherPublication };
}

type Fixture = Awaited<ReturnType<typeof createTenant>>;

async function addAssignment(fixture: Fixture, status: "ASSIGNED" | "COMPLETED" = "ASSIGNED") {
  const { context, employeeId, courseId, assignedPublication } = fixture;
  const [{ id }] = await db.$queryRaw<{ id: string }[]>`
    INSERT INTO "TrainingAssignment"
      ("organizationId", "employeeId", "courseId", "publishedVersionId", "assignedAt", "createdByUserId", "status")
    VALUES (${context.organizationId}::uuid, ${employeeId}::uuid, ${courseId}::uuid, ${assignedPublication}::uuid,
      ${start}::date, ${context.userId}::uuid, ${status}::"TrainingAssignmentStatus")
    RETURNING "id"
  `;
  return id;
}

async function addAttempts(fixture: Fixture, assignmentId: string, passed: boolean, submittedAt: Date, count = 1,
  publicationId = fixture.assignedPublication) {
  const { context, employeeId, courseId } = fixture;
  await db.$executeRaw`
    INSERT INTO "TrainingAssessmentAttempt"
      ("organizationId", "assignmentId", "employeeId", "courseId", "publishedVersionId", "submittedByUserId",
       "answers", "questionCount", "correctCount", "scorePercent", "passingScorePercent", "passed", "submittedAt")
    SELECT ${context.organizationId}::uuid, ${assignmentId}::uuid, ${employeeId}::uuid, ${courseId}::uuid,
      ${publicationId}::uuid, ${context.userId}::uuid, '[0]'::jsonb, 1, ${passed ? 1 : 0}::integer,
      ${passed ? 100 : 0}::numeric, 80, ${passed}::boolean, ${submittedAt}::timestamptz + n * interval '1 second'
    FROM generate_series(0, ${count - 1}::integer) AS attempts(n)
  `;
}

describe.skipIf(!enabled)("training verification evidence in migrated PostgreSQL", () => {
  let fixture: Fixture;

  beforeAll(async () => {
    expect(process.env.DATABASE_URL).toBe(databaseUrl);
    fixture = await createTenant();
  });
  afterAll(async () => db.$disconnect());

  it("changes deadlines without resetting published training or assessment evidence", async () => {
    const own = await createTenant();
    const other = await createTenant();
    const assignmentId = await addAssignment(own);
    await addAttempts(own,assignmentId,true,new Date("2026-01-02T12:00:00Z"));
    const context = {...own.context,grants:[...own.context.grants,{permission:"training.read" as const,scopeType:"ORGANIZATION" as const,scopeId:null}]};
    authenticateRequest.mockResolvedValue(context);
    const endpoint="https://synthetic.example.invalid/api/training/lifecycle";
    const requestBody={action:"amend-due-date",assignmentId,expectedVersion:0,dueAt:"2026-02-01",reason:"Instructor extended deadline"};
    const submit=(body:object,origin="https://synthetic.example.invalid")=>amendDueDate(new NextRequest(endpoint,{
      method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(body),
    }));
    const history=()=>readDueHistory(new NextRequest(endpoint+"?assignmentId="+assignmentId));
    expect((await submit(requestBody,"https://other.example.invalid")).status).toBe(403);
    expect((await submit({...requestBody,assignmentId:await addAssignment(other)})).status).toBe(403);
    expect((await submit({...requestBody,dueAt:"2025-12-31"})).status).toBe(409);
    const response=await submit(requestBody);
    expect(response.status,await response.clone().text()).toBe(200);
    const receipt=(await response.json()).data;
    expect(receipt).toMatchObject({version:1});
    expect((await (await submit(requestBody)).json()).data).toEqual(receipt);
    expect((await submit({...requestBody,dueAt:"2026-03-01"})).status).toBe(409);
    await expect(db.$executeRaw`UPDATE "TrainingAssignment" SET "dueAt"='2026-03-01' WHERE id=${assignmentId}::uuid`).rejects.toThrow();
    const cleared=await submit({...requestBody,expectedVersion:1,dueAt:null,reason:"Remove fixed deadline"});
    expect(cleared.status,await cleared.clone().text()).toBe(200);
    const [assignment]=await db.$queryRaw<{status:string;dueAt:Date|null;dueDateVersion:number;publishedVersionId:string;attempts:number}[]>`
      SELECT a.status,a."dueAt",a."dueDateVersion",a."publishedVersionId",(SELECT count(*)::int FROM "TrainingAssessmentAttempt" t WHERE t."assignmentId"=a.id) AS attempts
      FROM "TrainingAssignment" a WHERE a.id=${assignmentId}::uuid
    `;
    expect(assignment).toMatchObject({status:"ASSIGNED",dueAt:null,dueDateVersion:2,publishedVersionId:own.assignedPublication,attempts:1});
    expect((await (await history()).json()).data).toMatchObject([{version:2,nextDueAt:null},{version:1,previousDueAt:null,reason:requestBody.reason}]);
    await expect(db.$executeRaw`DELETE FROM "TrainingAssignmentDueDateChange" WHERE id=${receipt.id}::uuid`).rejects.toThrow();
    const [audit]=await db.$queryRaw<{count:number}[]>`SELECT count(*)::int AS count FROM "AuditEvent" WHERE "entityId"=${assignmentId}::uuid AND action='TRAINING_DUE_DATE_AMENDED'`;
    expect(audit.count).toBe(2);
    authenticateRequest.mockResolvedValue({...context,grants:context.grants.filter(grant=>grant.permission==="training.read")});
    expect((await history()).status).toBe(200);
    expect((await submit({...requestBody,expectedVersion:2})).status).toBe(403);
    authenticateRequest.mockResolvedValue({...other.context,grants:context.grants});
    expect((await history()).status).toBe(403);
  });

  it("assigns a group atomically, skips existing open assignments and replays exactly once", async () => {
    const own = await createTenant();
    const outsider = await createTenant();
    const {context,employeeId,courseId} = own;
    const org = context.organizationId;
    const [{id:second},{id:third}] = await db.$queryRaw<{id:string}[]>`
      INSERT INTO "Employee" ("organizationId","employeeNumber","firstName","lastName")
      VALUES (${org}::uuid,'BATCH-2','Synthetic','Second'),(${org}::uuid,'BATCH-3','Synthetic','Third') RETURNING id
    `;
    const prior = await addAssignment(own);
    authenticateRequest.mockResolvedValue(context);
    const endpoint="https://synthetic.example.invalid/api/training/assignments";
    const submissionId=randomUUID();
    const payload={submissionId,courseId,employeeIds:[employeeId,second,third],assignedAt:"2026-01-02",dueAt:"2026-02-01"};
    const submit=(body:object,origin="https://synthetic.example.invalid")=>assignTraining(new NextRequest(endpoint,{
      method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(body),
    }));
    expect((await submit(payload,"https://other.example.invalid")).status).toBe(403);
    expect((await submit({...payload,employeeIds:[second,outsider.employeeId]})).status).toBe(403);
    const competing=await Promise.all([submit(payload),submit(payload)]);
    expect(competing.map(result=>result.status).sort()).toEqual([200,201]);
    const response=competing.find(result=>result.status===201)!;
    expect(response.status).toBe(201);
    const receipt=(await response.json()).data;
    expect(receipt).toMatchObject({id:submissionId,createdCount:2,skippedCount:1,skippedEmployeeIds:[employeeId],publishedVersionId:own.otherPublication,replayed:false});
    expect(receipt.createdAssignmentIds).toHaveLength(2);
    const replay=await submit({...payload,employeeIds:[third,employeeId,second]});
    expect(replay.status).toBe(200);
    expect((await replay.json()).data).toEqual({...receipt,replayed:true});
    expect((await submit({...payload,dueAt:"2026-03-01"})).status).toBe(409);
    const repeat=await submit({...payload,submissionId:randomUUID()});
    expect(repeat.status).toBe(201);
    expect((await repeat.json()).data).toMatchObject({createdCount:0,skippedCount:3});
    const rows=await db.$queryRaw<{id:string;publishedVersionId:string}[]>`SELECT id,"publishedVersionId" FROM "TrainingAssignment" WHERE "organizationId"=${org}::uuid ORDER BY id`;
    expect(rows).toHaveLength(3);
    expect(rows.find(row=>row.id===prior)?.publishedVersionId).toBe(own.assignedPublication);
    expect(rows.filter(row=>row.id!==prior).every(row=>row.publishedVersionId===own.otherPublication)).toBe(true);
    const [audit]=await db.$queryRaw<{count:number}[]>`SELECT count(*)::int AS count FROM "AuditEvent" WHERE "organizationId"=${org}::uuid AND action='TRAINING_ASSIGNED'`;
    expect(audit.count).toBe(2);
    await expect(db.$executeRaw`DELETE FROM "TrainingAssignmentBatch" WHERE "organizationId"=${org}::uuid AND id=${submissionId}::uuid`).rejects.toThrow();
  });

  it("finds the passing attempt outside the recent report and excludes other versions, closed items, and other tenants", async () => {
    const eligible = await addAssignment(fixture);
    const failed = await addAssignment(fixture);
    const completed = await addAssignment(fixture, "COMPLETED");
    const otherTenant = await createTenant();
    const otherAssignment = await addAssignment(otherTenant);
    const priorPass = new Date("2026-01-02T00:00:00Z");
    const later = new Date("2026-02-01T00:00:00Z");
    await addAttempts(fixture, eligible, true, priorPass);
    await addAttempts(fixture, eligible, false, later, 205);
    await addAttempts(fixture, failed, false, later);
    await addAttempts(fixture, failed, true, later, 1, fixture.otherPublication);
    await addAttempts(fixture, completed, true, later);
    await addAttempts(otherTenant, otherAssignment, true, later);

    authenticateRequest.mockResolvedValue(fixture.context);
    const report = await getAssessmentReport(new NextRequest("https://synthetic.example.invalid/api/training/assessment-report?limit=200"));
    expect(report.status).toBe(200);
    const recent = (await report.json()).data.attempts;
    expect(recent).toHaveLength(200);
    expect(recent).not.toContainEqual(expect.objectContaining({ assignmentId: eligible, passed: true }));

    const response = await GET(request);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const { data } = await response.json();
    expect(data.attempts).toHaveLength(2);
    expect(data.attempts).toEqual(expect.arrayContaining([
      { assignmentId: eligible, submittedAt: priorPass.toISOString(), passed: true, scorePercent: 100 },
      { assignmentId: failed, submittedAt: later.toISOString(), passed: false, scorePercent: 0 },
    ]));
  });

  it("requires an organization-wide training management grant", async () => {
    authenticateRequest.mockResolvedValue({
      ...fixture.context, grants: [{ permission: "training.manage", scopeType: "SITE", scopeId: randomUUID() }],
    });
    expect((await GET(request)).status).toBe(403);
  });
});
