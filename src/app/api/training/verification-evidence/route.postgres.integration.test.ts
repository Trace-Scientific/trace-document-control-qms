import { createHash, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import type { AuthorizationContext } from "@/lib/security/authorization";
import {GET as getSummary} from "../assignment-summary/route";
import {verifyAssignmentSummary} from "@/lib/training/assignment-summary-scope";
import {GET as getRegister,POST as exportRegister} from "../assignment-register/route";
import { GET as getAssessmentReport } from "../assessment-report/route";
import { GET as evidenceHistory, POST as exportEvidence } from "../evidence-history/route";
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

  it("pages the tenant assignment register, applies exact due and verification scope, and audits complete CSV",async()=>{
    const own=await createTenant(),other=await createTenant(),org=own.context.organizationId;
    const grant=(permission:string)=>({permission,scopeType:"ORGANIZATION" as const,scopeId:null});
    const manager={...own.context,grants:[grant("training.read"),grant("training.manage"),grant("personnel.read")]};
    const viewer={...own.context,grants:[grant("training.read")]};
    const passed=await addAssignment(own),wrongVersion=await addAssignment(own),closed=await addAssignment(own,"COMPLETED"),foreign=await addAssignment(other);
    await addAttempts(own,passed,true,new Date("2026-01-02T00:00:00Z"));
    await addAttempts(own,passed,false,new Date("2026-02-01T00:00:00Z"),205);
    await addAttempts(own,wrongVersion,true,new Date("2026-02-01T00:00:00Z"),1,own.otherPublication);
    await addAttempts(own,closed,true,new Date("2026-02-01T00:00:00Z"));
    await addAttempts(other,foreign,true,new Date("2026-02-01T00:00:00Z"));
    const added=await db.$queryRaw<{id:string;dueAt:Date}[]>`
      INSERT INTO "TrainingAssignment" ("organizationId","employeeId","courseId","publishedVersionId","assignedAt","dueAt","createdByUserId")
      SELECT ${org}::uuid,${own.employeeId}::uuid,${own.courseId}::uuid,${own.assignedPublication}::uuid,
        (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date-100,(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date+day_offset,${own.context.userId}::uuid
      FROM generate_series(-20,31) AS dates(day_offset) RETURNING id,"dueAt"`;
    expect(added).toHaveLength(52);
    const endpoint="https://synthetic.example.invalid/api/training/assignment-register";
    const get=async(query="")=>{const response=await getRegister(new NextRequest(endpoint+query));expect(response.status,await response.clone().text()).toBe(200);return (await response.json()).data;};
    const post=(body:object,origin="https://synthetic.example.invalid")=>exportRegister(new NextRequest(endpoint,{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(body)}));
    authenticateRequest.mockResolvedValue(manager);
    const summaryRequest=new NextRequest("https://synthetic.example.invalid/api/training/assignment-summary");
    const readSummary=async(canManage:boolean)=>{const response=await getSummary(summaryRequest);expect(response.status,await response.clone().text()).toBe(200);return verifyAssignmentSummary((await response.json()).data,canManage);};
    const counts={completed:1,open:54,overdue:20,dueSoon:31,unscheduled:2,scheduled:1};
    expect(await readSummary(true)).toMatchObject({counts,byCourse:[{id:own.courseId,...counts}],byEmployee:[{id:own.employeeId,...counts}],awaitingVerification:1});
    const exactEvidence=(id:string)=>GET(new NextRequest(request.url+"?assignmentId="+id));
    expect((await (await exactEvidence(passed)).json()).data).toMatchObject({attempts:[{assignmentId:passed,passed:true,scorePercent:100}]});
    for(const id of [closed,foreign,wrongVersion])expect((await (await exactEvidence(id)).json()).data).toEqual({attempts:[]});
    expect((await exactEvidence("invalid")).status).toBe(422);
    expect((await GET(new NextRequest(request.url+"?assignmentId="+passed+"&assignmentId="+wrongVersion))).status).toBe(422);
    const p1=await get(),p2=await get("?page=2");
    expect(p1).toMatchObject({total:55,page:1,pageSize:50,hasMore:true,employeeNamesVisible:true,verificationVisible:true});
    expect(p2).toMatchObject({total:55,page:2,hasMore:false});expect(p2.rows).toHaveLength(5);
    const ids=[...p1.rows,...p2.rows].map((r:{id:string})=>r.id);expect(new Set(ids).size).toBe(55);expect(ids).not.toContain(foreign);
    expect(await get("?status=OPEN")).toMatchObject({total:54});
    expect(await get("?status=OPEN&assignmentId="+closed)).toMatchObject({total:0,rows:[]});
    expect(await get("?status=OVERDUE")).toMatchObject({total:20});
    expect(await get("?status=DUE_SOON")).toMatchObject({total:31});
    expect(await get("?status=ASSIGNED")).toMatchObject({total:1});
    expect(await get("?status=UNSCHEDULED")).toMatchObject({total:2});
    expect(await get("?status=COMPLETED")).toMatchObject({total:1});
    expect(await get("?status=AWAITING_VERIFICATION")).toMatchObject({total:1,rows:[{id:passed,hasPassingAssessment:true,publishedVersion:1}]});
    expect(await get("?assignmentId="+wrongVersion)).toMatchObject({total:1,rows:[{id:wrongVersion,hasPassingAssessment:false}]});
    expect(await get("?assignmentId="+foreign)).toMatchObject({total:0,rows:[]});
    expect(await get("?courseId="+own.courseId+"&employeeId="+own.employeeId+"&query=EMP-1%20QA-TEST")).toMatchObject({total:55});
    expect(await get("?query=%25")).toMatchObject({total:0});
    expect(JSON.stringify(p1)).not.toMatch(/"answers"|"content"|"createdByUserId"/);
    expect((await getRegister(new NextRequest(endpoint+"?page=1&page=2"))).status).toBe(422);
    expect((await post({reason:"Inspection"},"https://foreign.example.invalid")).status).toBe(403);
    const out=await post({courseId:own.courseId,reason:"Synthetic register inspection"});
    expect(out.status,await out.clone().text()).toBe(200);
    const csv=await out.text(),sha=createHash("sha256").update(csv).digest("hex");
    expect(out.headers.get("x-content-sha256")).toBe(sha);expect(csv.trimEnd().split("\r\n")).toHaveLength(56);
    expect(csv).toContain(passed);expect(csv).not.toContain(foreign);
    const [receipt]=await db.$queryRaw<{metadata:Record<string,unknown>;reason:string;newHash:string}[]>`
      SELECT metadata,reason,"newHash" FROM "AuditEvent" WHERE "organizationId"=${org}::uuid AND action='TRAINING_ASSIGNMENT_REGISTER_EXPORTED'`;
    expect(receipt).toMatchObject({reason:"Synthetic register inspection",newHash:sha,metadata:{courseId:own.courseId,rowCount:55,sha256:sha}});
    authenticateRequest.mockResolvedValue(viewer);
    expect(await readSummary(false)).toMatchObject({counts,byCourse:[{id:own.courseId,...counts}],byEmployee:[],employeeNamesVisible:false,verificationVisible:false,awaitingVerification:null});
    expect((await exactEvidence(passed)).status).toBe(403);
    expect(await get("?assignmentId="+passed)).toMatchObject({employeeNamesVisible:false,verificationVisible:false,rows:[{employeeLabel:null,hasPassingAssessment:null}]});
    expect(await get("?query=EMP-1")).toMatchObject({total:0});
    expect((await getRegister(new NextRequest(endpoint+"?status=AWAITING_VERIFICATION"))).status).toBe(403);
    expect((await post({reason:"Not allowed"})).status).toBe(403);
    authenticateRequest.mockResolvedValue({...viewer,grants:[{permission:"training.read",scopeType:"SITE",scopeId:randomUUID()}]});
    expect((await getRegister(new NextRequest(endpoint))).status).toBe(403);
    expect((await getSummary(summaryRequest)).status).toBe(403);
    authenticateRequest.mockResolvedValue({...other.context,grants:manager.grants});
    expect(await readSummary(true)).toMatchObject({counts:{completed:0,open:1,overdue:0,dueSoon:0,unscheduled:1,scheduled:0},byCourse:[{id:other.courseId}],byEmployee:[{id:other.employeeId}],awaitingVerification:1});
  },30000);

  it("returns a zero-count summary for an empty or cancelled-only tenant, with no phantom groups",async()=>{
    const own=await createTenant();
    authenticateRequest.mockResolvedValue({...own.context,grants:[...own.context.grants,{permission:"training.read",scopeType:"ORGANIZATION",scopeId:null},{permission:"personnel.read",scopeType:"ORGANIZATION",scopeId:null}]});
    const req=new NextRequest("https://synthetic.example.invalid/api/training/assignment-summary");
    const check=async()=>{const res=await getSummary(req);expect(res.status,await res.clone().text()).toBe(200);expect(verifyAssignmentSummary((await res.json()).data,true)).toMatchObject({counts:{completed:0,open:0,overdue:0,dueSoon:0,unscheduled:0,scheduled:0},byCourse:[],byEmployee:[],awaitingVerification:0});};
    await check();
    // Use the existing audited cancellation workflow instead of direct history mutation.
    const assignmentId=await addAssignment(own);
    const cancellation=await amendDueDate(new NextRequest("https://synthetic.example.invalid/api/training/lifecycle",{
      method:"POST",headers:{Origin:"https://synthetic.example.invalid","Content-Type":"application/json"},
      body:JSON.stringify({action:"cancel",assignmentId,reason:"Synthetic cancelled assignment"}),
    }));
    expect(cancellation.status,await cancellation.clone().text()).toBe(200);
    await check();
    expect((await getSummary(new NextRequest(req.url+"?organizationId="+own.context.organizationId))).status).toBe(422);
  },30000);

  it("reconciles complete paginated assessment and official completion history by exact tenant and assignment",async()=>{
    const own=await createTenant(),other=await createTenant();
    const org=own.context.organizationId;
    const grant=(permission:string)=>({permission,scopeType:"ORGANIZATION" as const,scopeId:null});
    const manager={...own.context,grants:[grant("training.manage"),grant("training.read"),grant("personnel.read")]};
    const viewer={...own.context,grants:[grant("training.read")]};
    const selected=await addAssignment(own),otherAssignment=await addAssignment(other);
    const completed=await addAssignment(own,"COMPLETED"),missing=await addAssignment(own,"COMPLETED"),unavailable=await addAssignment(own,"COMPLETED");
    const day=new Date("2026-02-01T00:00:00.000Z");
    await addAttempts(own,selected,false,day,55);
    await addAttempts(own,selected,true,day,1);
    await addAttempts(own,selected,true,day,1,own.otherPublication);
    await addAttempts(own,completed,true,day);
    await addAttempts(other,otherAssignment,true,day);
    async function file(status:"AVAILABLE"|"ARCHIVED"){
      return db.fileObject.create({data:{organizationId:org,storageKey:"synthetic/"+randomUUID(),originalName:status+"-proof.pdf",
        mimeType:"application/pdf",sizeBytes:1,sha256:"a".repeat(64),status,uploadedByUserId:own.context.userId}});
    }
    const availableFile=await file("AVAILABLE"),archivedFile=await file("ARCHIVED");
    async function record(f:Fixture,assignment:string,fileId:string|null,result:string){
      const [row]=await db.$queryRaw<{id:string}[]>`INSERT INTO "TrainingRecord" ("organizationId","assignmentId","employeeId","courseId","completedAt","result","fileId","createdByUserId")
        VALUES (${f.context.organizationId}::uuid,${assignment}::uuid,${f.employeeId}::uuid,${f.courseId}::uuid,${day},${result},${fileId}::uuid,${f.context.userId}::uuid) RETURNING id`;
      return row.id;
    }
    const first=await record(own,completed,availableFile.id,"=Synthetic 100% completion");
    const second=await record(own,missing,null,"Without attachment");
    const third=await record(own,unavailable,archivedFile.id,"Previously attached");
    const foreignCompleted=await addAssignment(other,"COMPLETED");
    const foreignRecord=await record(other,foreignCompleted,null,"Synthetic other tenant");
    const endpoint="https://synthetic.example.invalid/api/training/evidence-history";
    const get=async(query="")=>{
      const response=await evidenceHistory(new NextRequest(endpoint+query));
      expect(response.status,await response.clone().text()).toBe(200);
      expect(response.headers.get("cache-control")).toContain("no-store");
      return (await response.json()).data as {rows:Record<string,unknown>[];total:number;page:number;pageSize:number;hasMore:boolean;employeeNamesVisible:boolean;observedAt:string};
    };
    authenticateRequest.mockResolvedValue(manager);
    const completions=await get("?kind=COMPLETIONS");
    expect(completions).toMatchObject({total:3,page:1,hasMore:false,employeeNamesVisible:true,observedAt:expect.any(String)});
    expect(completions.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({id:first,assignmentId:completed,assignedVersion:1,attachmentState:"AVAILABLE",fileName:availableFile.originalName,employeeLabel:"EMP-1 · Learner, Synthetic"}),
      expect.objectContaining({id:second,assignmentId:missing,attachmentState:"MISSING",fileName:null}),
      expect.objectContaining({id:third,assignmentId:unavailable,attachmentState:"UNAVAILABLE",fileName:archivedFile.originalName}),
    ]));
    expect(JSON.stringify(completions)).not.toContain(foreignRecord);
    expect(JSON.stringify(completions)).not.toContain(availableFile.id);
    expect(JSON.stringify(completions)).not.toContain(availableFile.storageKey);
    expect(await get("?status=ATTACHED")).toMatchObject({total:2});
    expect(await get("?status=UNAVAILABLE")).toMatchObject({total:1,rows:[{id:third}]});
    expect(await get("?status=MISSING")).toMatchObject({total:1,rows:[{id:second}]});
    expect(await get("?query=100%25%20QA-TEST&start=2026-02-01&end=2026-02-01")).toMatchObject({total:1,rows:[{id:first}]});
    expect(await get("?query=100_")).toMatchObject({total:0});
    expect(await get("?assignmentId="+foreignCompleted)).toMatchObject({total:0,rows:[]});

    const scope="?kind=ASSESSMENTS&assignmentId="+selected;
    const p1=await get(scope),p2=await get(scope+"&page=2");
    expect(p1).toMatchObject({total:57,page:1,pageSize:50,hasMore:true});
    expect(p2).toMatchObject({total:57,page:2,hasMore:false});
    expect(new Set([...p1.rows,...p2.rows].map(row=>row.id)).size).toBe(57);
    expect([...p1.rows,...p2.rows].map(row=>row.assignmentId)).toEqual(Array(57).fill(selected));
    expect(await get(scope+"&status=PASSED")).toMatchObject({total:2,rows:expect.arrayContaining([
      expect.objectContaining({passed:true,bindingStatus:"EXACT",assignedVersion:1,attemptVersion:1}),
      expect.objectContaining({passed:true,bindingStatus:"OTHER_VERSION",assignedVersion:1,attemptVersion:2}),
    ])});
    expect(await get(scope+"&status=OTHER_VERSION")).toMatchObject({total:1,rows:[{attemptVersion:2,bindingStatus:"OTHER_VERSION"}]});
    expect(JSON.stringify(p1)).not.toMatch(/"answers"|"content"|"submittedByUserId"/);
    expect(await get("?kind=ASSESSMENTS&assignmentId="+otherAssignment)).toMatchObject({total:0});
    const post=(body:object,requestOrigin="https://synthetic.example.invalid")=>exportEvidence(new NextRequest(endpoint,{
      method:"POST",headers:{Origin:requestOrigin,"Content-Type":"application/json"},body:JSON.stringify(body),
    }));
    expect((await post({reason:"Inspect"},"https://other.example.invalid")).status).toBe(403);
    expect((await post({reason:"",kind:"ASSESSMENTS"})).status).toBe(422);
    const out=await post({kind:"ASSESSMENTS",assignmentId:selected,reason:"Synthetic assessment inspection"});
    expect(out.status,await out.clone().text()).toBe(200);
    const csv=await out.text(),sha=createHash("sha256").update(csv).digest("hex");
    expect(out.headers.get("x-content-sha256")).toBe(sha);expect(csv.trimEnd().split("\r\n")).toHaveLength(58);
    expect(csv).toContain(selected);expect(csv).not.toContain(otherAssignment);
    const out2=await post({kind:"COMPLETIONS",assignmentId:completed,reason:"Synthetic completion inspection"});
    expect(out2.status,await out2.clone().text()).toBe(200);
    const csv2=await out2.text();expect(csv2).toContain("'=Synthetic 100% completion");expect(csv2).not.toContain(availableFile.id);
    const receipts=await db.$queryRaw<{metadata:Record<string,unknown>;reason:string;newHash:string}[]>`
      SELECT metadata,reason,"newHash" FROM "AuditEvent" WHERE "organizationId"=${org}::uuid AND action='TRAINING_EVIDENCE_HISTORY_EXPORTED'`;
    expect(receipts).toHaveLength(2);
    expect(receipts).toEqual(expect.arrayContaining([
      expect.objectContaining({reason:"Synthetic assessment inspection",newHash:sha,metadata:expect.objectContaining({assignmentId:selected,kind:"ASSESSMENTS",rowCount:57,sha256:sha})}),
      expect.objectContaining({reason:"Synthetic completion inspection",newHash:createHash("sha256").update(csv2).digest("hex"),metadata:expect.objectContaining({assignmentId:completed,kind:"COMPLETIONS",rowCount:1})}),
    ]));
    authenticateRequest.mockResolvedValue(own.context);
    expect(await get(scope+"&status=PASSED")).toMatchObject({employeeNamesVisible:true,rows:expect.arrayContaining([expect.objectContaining({employeeLabel:"Synthetic Learner"})])});
    expect(await get(scope+"&query=EMP-1")).toMatchObject({total:0});
    authenticateRequest.mockResolvedValue(viewer);
    const restricted=await get("?assignmentId="+completed);expect(restricted).toMatchObject({employeeNamesVisible:false,rows:[{employeeId:own.employeeId,employeeLabel:null}]});
    expect(await get("?query=Learner")).toMatchObject({total:0});
    expect((await evidenceHistory(new NextRequest(endpoint+scope))).status).toBe(403);
    expect((await post({reason:"Not permitted"})).status).toBe(403);
    authenticateRequest.mockResolvedValue({...manager,grants:[{permission:"training.read",scopeType:"SITE",scopeId:randomUUID()}]});
    expect((await evidenceHistory(new NextRequest(endpoint))).status).toBe(403);
    authenticateRequest.mockResolvedValue({...other.context,grants:manager.grants});
    expect(await get("?assignmentId="+completed)).toMatchObject({total:0,rows:[]});
  },30000);

  it("requires an organization-wide training management grant", async () => {
    authenticateRequest.mockResolvedValue({
      ...fixture.context, grants: [{ permission: "training.manage", scopeType: "SITE", scopeId: randomUUID() }],
    });
    expect((await GET(request)).status).toBe(403);
  });
});
