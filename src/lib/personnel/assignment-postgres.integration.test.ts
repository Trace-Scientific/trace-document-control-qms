import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../db";
import { PersonnelEligibilityError } from "./personnel";
import { PrismaPersonnelStore } from "./personnel-store";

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
});
