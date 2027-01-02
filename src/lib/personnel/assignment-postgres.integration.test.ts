import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../db";
import {Prisma} from "@prisma/client";
import {readEvidenceRegister,exportEvidenceRegister} from "./evidence-register";
import {verifyEvidencePage, type EvidenceKind} from "./evidence-register-scope";
import { PersonnelEligibilityError } from "./personnel";
import { PrismaPersonnelStore } from "./personnel-store";

import {readPersonnelRegister,readPersonnelDetail,readPersonnelJobOptions,exportPersonnelRegister,PersonnelNotFound} from "./personnel-register";
import type {AuthorizationContext} from "../security/authorization";
const enabled = process.env.RUN_DEMO_FIXTURE_INTEGRATION === "1";
const disposableUrl = "postgresql://trace_qms_test:local_integration_test_only@127.0.0.1:5433/trace_qms_integration_test?schema=public";

describe.skipIf(!enabled)("Personnel assignment concurrency in PostgreSQL", () => {
  beforeAll(async () => {
    expect(process.env.DATABASE_URL).toBe(disposableUrl);
    const [identity] = await db.$queryRaw<{ name: string; username: string }[]>`
      SELECT current_database() AS name, current_user AS username
    `;
    expect(identity).toEqual({ name: "trace_qms_integration_test", username: "trace_qms_test" });
  });

  afterAll(async () => db.$disconnect());

  it("records one audit event for concurrent duplicates and allows reassignment after the first ends", async () => {
    const store = new PrismaPersonnelStore();
    const organization = await db.organization.create({
      data: {
        loginCode: `job-${randomUUID()}`,
        legalName: "Synthetic personnel tenant",
        displayName: "Synthetic personnel tenant",
      },
    });
    const organizationId = organization.id;
    const actor = await db.user.create({
      data: { organizationId, email: "personnel@example.invalid", firstName: "Synthetic", lastName: "Manager" },
    });
    const actorUserId = actor.id;
    const employee = await store.createEmployee({
      organizationId, actorUserId, userId: null, employeeNumber: "SYNTHETIC-001",
      firstName: "Synthetic", lastName: "Employee", hireDate: null,
    });
    const job = await store.createJobDescription({
      organizationId, actorUserId, code: "DEMO-JOB", title: "Synthetic job", summary: null,
    });
    const assignedAt = new Date("2026-12-05T00:00:00Z");
    const input = {
      organizationId, actorUserId, employeeId: employee.id, jobDescriptionId: job.id,
      siteId: null, departmentId: null, isPrimary: false, assignedAt,
    };

    const results = await Promise.allSettled([store.createAssignment(input), store.createAssignment(input)]);
    const saved = results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
    const rejected = results.flatMap((result) => result.status === "rejected" ? [result.reason] : []);
    expect(saved).toHaveLength(1);
    expect(rejected).toEqual([expect.any(PersonnelEligibilityError)]);
    expect(rejected[0]).toHaveProperty("message", expect.stringContaining("identical active job assignment"));
    expect(await store.listAssignments(organizationId, employee.id)).toHaveLength(1);
    expect(await db.auditEvent.count({ where: { organizationId, action: "EMPLOYEE_JOB_ASSIGNED" } })).toBe(1);

    await store.endAssignment({
      organizationId, actorUserId, assignmentId: saved[0].id, endedAt: assignedAt, reason: "Synthetic reassignment test",
    });
    const replacement = await store.createAssignment(input);
    const history = await store.listAssignments(organizationId, employee.id);
    expect(history).toHaveLength(2);
    expect(history.filter((assignment) => assignment.endedAt === null).map((assignment) => assignment.id))
      .toEqual([replacement.id]);
  });
  it("pages tenant personnel and active/history assignments with exact filters and an audited full CSV",async()=>{
    const createTenant=()=>db.organization.create({data:{loginCode:"register-"+randomUUID(),legalName:"Synthetic register",displayName:"Synthetic register"}});
    const org=await createTenant(),foreign=await createTenant();
    const actor=await db.user.create({data:{organizationId:org.id,email:"register@example.invalid",firstName:"Synthetic",lastName:"Manager"}});
    const context:AuthorizationContext={organizationId:org.id,userId:actor.id,userState:"ACTIVE",grants:["personnel.read","personnel.manage"].map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};
    await db.$executeRaw`
      INSERT INTO "Employee" ("organizationId","employeeNumber","firstName","lastName","status","hireDate")
      SELECT ${org.id}::uuid,'PERSON-'||lpad(n::text,3,'0'),'Synthetic','Person',CASE WHEN n=52 THEN 'INACTIVE'::"EmployeeStatus" ELSE 'ACTIVE'::"EmployeeStatus" END,'2026-01-02'::date FROM generate_series(1,52) n
    `;
    const [employee]=await db.$queryRaw<{id:string}[]>`SELECT id FROM "Employee" WHERE "organizationId"=${org.id}::uuid AND "employeeNumber"='PERSON-001'`;
    const [other]=await db.$queryRaw<{id:string}[]>`INSERT INTO "Employee" ("organizationId","employeeNumber","firstName","lastName") VALUES (${foreign.id}::uuid,'FOREIGN-CANARY','Hidden','Person') RETURNING id`;
    const store=new PrismaPersonnelStore();
    const job=await store.createJobDescription({organizationId:org.id,actorUserId:actor.id,code:"REGISTER-JOB",title:"Synthetic job",summary:"Private narrative"});
    const input={organizationId:org.id,actorUserId:actor.id,employeeId:employee.id,jobDescriptionId:job.id,siteId:null,departmentId:null,isPrimary:true,assignedAt:new Date("2026-02-01T00:00:00Z")};
    const ended=await store.createAssignment(input);
    await store.endAssignment({organizationId:org.id,actorUserId:actor.id,assignmentId:ended.id,endedAt:new Date("2026-02-02T00:00:00Z"),reason:"Synthetic history"});
    const active=await store.createAssignment({...input,assignedAt:new Date("2026-02-03T00:00:00Z")});
    const filters={status:"ALL",assignment:"ALL",query:""} as const;
    const first=await readPersonnelRegister(context,{...filters,page:1}),second=await readPersonnelRegister(context,{...filters,page:2});
    expect(first.counts).toEqual({all:52,active:51,inactive:1,terminated:0});expect(first.rows).toHaveLength(50);expect(second.rows).toHaveLength(2);
    expect(first.rows[0]).toMatchObject({employeeNumber:"PERSON-001",activeAssignmentCount:1,primaryAssignmentCount:1,hireDate:"2026-01-02"});
    expect(first.rows[0]).not.toHaveProperty("userId");expect(new Set([...first.rows,...second.rows].map(r=>r.id)).size).toBe(52);
    expect((await readPersonnelRegister(context,{...filters,assignment:"UNASSIGNED",status:"ACTIVE",page:1})).total).toBe(50);
    expect((await readPersonnelRegister(context,{...filters,assignment:"MISSING_PRIMARY",page:1})).total).toBe(51);
    expect((await readPersonnelRegister(context,{...filters,query:"%",page:1})).total).toBe(0);
    expect((await readPersonnelDetail(context,{detailId:employee.id,view:"ACTIVE",page:1})).rows.map(r=>r.id)).toEqual([active.id]);
    const history=await readPersonnelDetail(context,{detailId:employee.id,view:"ALL",page:1});expect(history.rows.map(r=>r.id)).toEqual([active.id,ended.id]);expect(history.historyCount).toBe(2);
    await db.$executeRaw`
      INSERT INTO "EmployeeJobAssignment" ("organizationId","employeeId","jobDescriptionId","assignedAt","endedAt","createdByUserId")
      SELECT ${org.id}::uuid,${employee.id}::uuid,${job.id}::uuid,'2025-01-01'::date+n,'2025-01-02'::date+n,${actor.id}::uuid FROM generate_series(1,50) n
    `;
    const [historyFirst,historySecond]=await Promise.all([readPersonnelDetail(context,{detailId:employee.id,view:"ALL",page:1}),readPersonnelDetail(context,{detailId:employee.id,view:"ALL",page:2})]);
    expect(historyFirst.total).toBe(52);expect(historyFirst.rows).toHaveLength(50);expect(historySecond.rows).toHaveLength(2);
    expect(new Set([...historyFirst.rows,...historySecond.rows].map(r=>r.id)).size).toBe(52);
    expect(historyFirst.rows[0].id).toBe(active.id);

    await expect(readPersonnelDetail(context,{detailId:other.id,view:"ALL",page:1})).rejects.toBeInstanceOf(PersonnelNotFound);
    expect(await readPersonnelJobOptions(context)).toEqual([{id:job.id,code:job.code,title:job.title}]);
    const readOnly={...context,grants:context.grants.slice(0,1)};
    expect((await readPersonnelRegister(readOnly,{...filters,page:1})).canManage).toBe(false);
    await expect(readPersonnelJobOptions(readOnly)).rejects.toThrow("Access denied");
    await expect(exportPersonnelRegister(readOnly,{...filters,reason:"Inspection"})).rejects.toThrow("Access denied");
    await expect(readPersonnelRegister({...context,grants:[]},{...filters,page:1})).rejects.toThrow("Access denied");
    const exported=await exportPersonnelRegister(context,{...filters,assignment:"MISSING_PRIMARY",reason:"Inspection"});
    expect(exported.csv.trim().split("\r\n")).toHaveLength(52);expect(exported.csv).not.toContain("PERSON-001");expect(exported.csv).not.toContain("FOREIGN-CANARY");
    expect(exported.sha256).toBe(createHash("sha256").update(exported.csv).digest("hex"));
    const audit=await db.auditEvent.findFirstOrThrow({where:{organizationId:org.id,action:"PERSONNEL_REGISTER_EXPORTED"}});
    expect(audit).toMatchObject({reason:"Inspection",newHash:exported.sha256,metadata:{rowCount:51,assignment:"MISSING_PRIMARY",sha256:exported.sha256}});
  });
  it("pages both personnel evidence kinds with actual UTC boundaries, exact renewal links, scope and audited exports",async()=>{
    const createTenant=()=>db.organization.create({data:{loginCode:"evidence-"+randomUUID(),legalName:"Synthetic evidence",displayName:"Synthetic evidence"}});
    const org=await createTenant(),foreign=await createTenant();
    const actor=await db.user.create({data:{organizationId:org.id,email:"evidence@example.invalid",firstName:"Synthetic",lastName:"Manager"}});
    const foreignActor=await db.user.create({data:{organizationId:foreign.id,email:"evidence@example.invalid",firstName:"Synthetic",lastName:"Manager"}});
    const context:AuthorizationContext={organizationId:org.id,userId:actor.id,userState:"ACTIVE",grants:["personnel.read","personnel.manage"].map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};
    const employees=await db.$queryRaw<{id:string;employeeNumber:string}[]>`
      INSERT INTO "Employee" ("organizationId","employeeNumber","firstName","lastName","status") VALUES
      (${org.id}::uuid,'EVIDENCE-ACTIVE','Synthetic','Person','ACTIVE'),(${org.id}::uuid,'EVIDENCE-INACTIVE','Synthetic','Person','INACTIVE')
      RETURNING id,"employeeNumber"
    `;
    const employee=employees.find(e=>e.employeeNumber==="EVIDENCE-ACTIVE")!,inactive=employees.find(e=>e.employeeNumber==="EVIDENCE-INACTIVE")!;
    const [other]=await db.$queryRaw<{id:string}[]>`INSERT INTO "Employee" ("organizationId","employeeNumber","firstName","lastName") VALUES (${foreign.id}::uuid,'FOREIGN-CANARY','Hidden','Person') RETURNING id`;
    const today=Prisma.sql`(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date`;
    for(const kind of ["credential","qualification"] as const satisfies readonly EvidenceKind[]){
      const table=kind==="credential"?Prisma.sql`"EmployeeCredential"`:Prisma.sql`"EmployeeQualification"`;
      const type=kind==="credential"?Prisma.sql`"credentialType"`:Prisma.sql`"qualificationType"`;
      const effective=kind==="credential"?Prisma.sql`"issuedAt"`:Prisma.sql`"qualifiedAt"`;
      const detail=kind==="credential"?Prisma.sql`"issuingAuthority"`:Prisma.sql`"qualificationScope"`;
      await db.$executeRaw(Prisma.sql`
        INSERT INTO ${table} ("organizationId","employeeId",${type},${detail},${effective},"expiresAt","createdByUserId")
        SELECT ${org.id}::uuid,${employee.id}::uuid,'Evidence-'||lpad(n::text,3,'0'),'private-detail',${today}-100,
          CASE WHEN n=1 THEN ${today}-1 WHEN n=52 THEN ${today}+31 ELSE ${today}+30 END,${actor.id}::uuid
        FROM generate_series(1,52) n
      `);
      const [prior]=await db.$queryRaw<{id:string}[]>(Prisma.sql`
        INSERT INTO ${table} ("organizationId","employeeId",${type},${detail},${effective},"expiresAt","createdByUserId")
        VALUES (${org.id}::uuid,${employee.id}::uuid,'Renewable','private-detail',${today}-60,${today}+1,${actor.id}::uuid) RETURNING id
      `);
      const [successor]=await db.$queryRaw<{id:string}[]>(Prisma.sql`
        INSERT INTO ${table} ("organizationId","employeeId",${type},${detail},${effective},"expiresAt","createdByUserId","renewsId")
        VALUES (${org.id}::uuid,${employee.id}::uuid,'Renewable','private-detail',${today}-10,${today}+60,${actor.id}::uuid,${prior.id}::uuid) RETURNING id
      `);
      await db.$executeRaw(Prisma.sql`
        INSERT INTO ${table} ("organizationId","employeeId",${type},${effective},"expiresAt","createdByUserId") VALUES
        (${org.id}::uuid,${inactive.id}::uuid,'Inactive evidence',${today}-60,${today}+1,${actor.id}::uuid),
        (${org.id}::uuid,${employee.id}::uuid,'Future evidence',${today}+1,${today}+30,${actor.id}::uuid),
        (${org.id}::uuid,${employee.id}::uuid,'No expiration',${today}-1,NULL,${actor.id}::uuid)
      `);
      const [foreignEvidence]=await db.$queryRaw<{id:string}[]>(Prisma.sql`
        INSERT INTO ${table} ("organizationId","employeeId",${type},${effective},"expiresAt","createdByUserId")
        VALUES (${foreign.id}::uuid,${other.id}::uuid,'FOREIGN-CANARY',${today}-1,${today}+1,${foreignActor.id}::uuid) RETURNING id
      `);
      const f={kind,view:"DUE" as const,query:""},first=await readEvidenceRegister(context,{...f,page:1}),second=await readEvidenceRegister(context,{...f,page:2});
      expect(first.counts).toEqual({all:57,current:56,due:51});expect(first.rows).toHaveLength(50);expect(second.rows).toHaveLength(1);
      expect(first.rows[0]).toMatchObject({type:"Evidence-001",state:"EXPIRED"});
      expect(first.rows.slice(1).every(r=>r.state==="DUE WITHIN 30 DAYS")).toBe(true);
      expect(new Set([...first.rows,...second.rows].map(r=>r.id)).size).toBe(51);
      expect(verifyEvidencePage(JSON.parse(JSON.stringify(first)),f,1,true).total).toBe(51);
      const current=await readEvidenceRegister(context,{...f,view:"CURRENT",query:"Renewable",page:1});expect(current.rows.map(r=>r.id)).toEqual([successor.id]);
      const old=await readEvidenceRegister(context,{kind,view:"ALL",recordId:prior.id,query:"",page:1});expect(old.rows[0]).toMatchObject({id:prior.id,successorId:successor.id,state:"RENEWED"});
      const fresh=await readEvidenceRegister(context,{kind,view:"ALL",recordId:successor.id,query:"",page:1});expect(fresh.rows[0]).toMatchObject({renewsId:prior.id,state:"IN DATE"});
      expect((await readEvidenceRegister(context,{kind,view:"ALL",recordId:foreignEvidence.id,query:"",page:1})).total).toBe(0);
      expect((await readEvidenceRegister(context,{...f,query:"%",page:1})).total).toBe(0);
      expect((await readEvidenceRegister(context,{...f,employeeId:inactive.id,page:1})).total).toBe(0);
      const readOnly={...context,grants:context.grants.slice(0,1)};
      expect((await readEvidenceRegister(readOnly,{...f,page:1})).canManage).toBe(false);
      await expect(exportEvidenceRegister(readOnly,{...f,reason:"Inspection"})).rejects.toThrow("Access denied");
      await expect(readEvidenceRegister({...context,grants:[]},{...f,page:1})).rejects.toThrow("Access denied");
      const out=await exportEvidenceRegister(context,{...f,reason:"Inspection"});
      expect(out.csv.trim().split("\r\n")).toHaveLength(52);expect(out.csv).not.toContain("private-detail");expect(out.csv).not.toContain("FOREIGN-CANARY");
      expect(out.sha256).toBe(createHash("sha256").update(out.csv).digest("hex"));
      const audit=await db.auditEvent.findFirstOrThrow({where:{organizationId:org.id,action:"PERSONNEL_EVIDENCE_REGISTER_EXPORTED",newHash:out.sha256}});
      expect(audit).toMatchObject({reason:"Inspection",newHash:out.sha256,metadata:{kind,view:"DUE",rowCount:51,sha256:out.sha256}});
    }
  });
});
