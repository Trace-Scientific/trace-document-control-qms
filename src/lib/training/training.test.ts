import { describe, expect, it } from "vitest";
import type { AuthorizationContext } from "../security/authorization";
import { TrainingService, TrainingValidationError, type TrainingStore } from "./training";

const organizationId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";
const employeeId = "33333333-3333-4333-8333-333333333333";
const courseId = "44444444-4444-4444-8444-444444444444";
const assignmentId = "55555555-5555-4555-8555-555555555555";

function context(permission: string): AuthorizationContext {
  return { userId, organizationId, userState: "ACTIVE", grants: [{ permission, scopeType: "ORGANIZATION", scopeId: null }] };
}

function assignment(input: { assignedAt: Date; dueAt: Date | null; actorUserId: string }) {
  return { id: assignmentId, organizationId, employeeId, courseId, assignedAt: input.assignedAt, dueAt: input.dueAt, status: "ASSIGNED" as const, createdByUserId: input.actorUserId, createdAt: new Date(), updatedAt: new Date() };
}

function store(): TrainingStore {
  return {
    async listCourses() { return []; },
    async createCourse(input) { return { id: courseId, organizationId: input.organizationId, code: input.code, title: input.title, description: input.description, active: true, createdAt: new Date(), updatedAt: new Date() }; },
    async listAssignments() { return []; },
    async createAssignment(input) { return assignment(input); },
    async createAssignmentBatch(input) { return { id: input.submissionId, createdCount: input.employeeIds.length, skippedCount: 0, createdAssignmentIds: [], skippedEmployeeIds: [], publishedVersionId: courseId, replayed: false }; },
    async amendDueDate(input) {return {id:assignmentId,version:input.expectedVersion+1};},
    async listDueDateHistory() {return [];},
    async cancelAssignment(input) { return { ...assignment({ assignedAt: new Date(), dueAt: null, actorUserId: input.actorUserId }), status: "CANCELLED" as const, cancelReason: input.reason, cancelledAt: new Date(), cancelledByUserId: input.actorUserId }; },
    async reassignAssignment(input) { return assignment(input); },
    async listCompletions() { return []; },
    async completeAssignment(input) { return { id: "66666666-6666-4666-8666-666666666666", organizationId: input.organizationId, assignmentId: input.assignmentId, employeeId, courseId, completedAt: input.completedAt, result: input.result, fileId: input.fileId, createdByUserId: input.actorUserId, createdAt: new Date() }; },
  };
}

describe("training service", () => {
  it("authorizes, validates and identifies a due-date amendment before persisting", async () => {
    let calls=0;
    const service=new TrainingService({...store(),async amendDueDate(input){
      calls++;
      expect(input.actorUserId).toBe(userId);
      expect(input.reason).toBe("Reschedule");
      return {id:assignmentId,version:input.expectedVersion+1};
    }});
    const input={organizationId,assignmentId,expectedVersion:0,dueAt:null,reason:" Reschedule "};
    expect(()=>service.amendDueDate(context("training.read"),input)).toThrow("Access denied");
    expect(()=>service.amendDueDate(context("training.manage"),{...input,organizationId:"other"})).toThrow("Access denied");
    expect(()=>service.amendDueDate(context("training.manage"),{...input,reason:" "})).toThrow(TrainingValidationError);
    expect(()=>service.amendDueDate(context("training.manage"),{...input,expectedVersion:-1})).toThrow(TrainingValidationError);
    expect(calls).toBe(0);
    expect(await service.amendDueDate(context("training.manage"),input)).toEqual({id:assignmentId,version:1});
    expect(calls).toBe(1);
    expect(await service.listDueDateHistory(context("training.read"),organizationId,assignmentId)).toEqual([]);
    expect(()=>service.listDueDateHistory(context("training.read"),"other",assignmentId)).toThrow("Access denied");
  });

  it("requires training.read for listings", () => {
    const service = new TrainingService(store());
    expect(() => service.listCourses({ ...context("training.read"), grants: [] }, organizationId)).toThrow("Access denied");
    expect(() => service.listCompletions({ ...context("training.read"), grants: [] }, organizationId)).toThrow("Access denied");
  });

  it("allows completion history with training.read", async () => {
    const service = new TrainingService(store());
    await expect(service.listCompletions(context("training.read"), organizationId)).resolves.toEqual([]);
  });

  it("requires training.manage for course creation", () => {
    const service = new TrainingService(store());
    expect(() => service.createCourse(context("training.read"), { organizationId, code: "TRN-1", title: "Training" })).toThrow("Access denied");
  });

  it("normalizes course fields", async () => {
    const service = new TrainingService(store());
    const result = await service.createCourse(context("training.manage"), { organizationId, code: " TRN-1 ", title: " General Training ", description: " Intro " });
    expect(result.code).toBe("TRN-1");
    expect(result.title).toBe("General Training");
    expect(result.description).toBe("Intro");
  });

  it("rejects due dates before assignment date", () => {
    const service = new TrainingService(store());
    expect(() => service.createAssignment(context("training.manage"), { organizationId, employeeId, courseId, assignedAt: new Date("2026-09-07T00:00:00Z"), dueAt: new Date("2026-09-06T00:00:00Z") })).toThrow(TrainingValidationError);
  });

  it("validates group assignment authority, dates, size and distinct selections, normalizing the request", async () => {
    const service = new TrainingService(store());
    const input = { organizationId, submissionId: assignmentId, employeeIds: [employeeId, userId], courseId, assignedAt: new Date("2026-09-07T00:00:00Z") };
    expect(() => service.createAssignmentBatch(context("training.read"), input)).toThrow("Access denied");
    expect(() => service.createAssignmentBatch(context("training.manage"), { ...input, organizationId: "other-org" })).toThrow("Access denied");
    expect(() => service.createAssignmentBatch(context("training.manage"), { ...input, employeeIds: [] })).toThrow(TrainingValidationError);
    expect(() => service.createAssignmentBatch(context("training.manage"), { ...input, employeeIds: [employeeId, employeeId.toUpperCase()] })).toThrow(TrainingValidationError);
    expect(() => service.createAssignmentBatch(context("training.manage"), { ...input, dueAt: new Date("2026-09-06T00:00:00Z") })).toThrow(TrainingValidationError);
    await expect(service.createAssignmentBatch(context("training.manage"), input)).resolves.toMatchObject({createdCount:2,skippedCount:0,id:assignmentId});
  });

  it("requires a cancellation reason", () => {
    const service = new TrainingService(store());
    expect(() => service.cancelAssignment(context("training.manage"), { organizationId, assignmentId, reason: "   " })).toThrow(TrainingValidationError);
  });

  it("validates reassignment dates", () => {
    const service = new TrainingService(store());
    expect(() => service.reassignAssignment(context("training.manage"), { organizationId, assignmentId, assignedAt: new Date("2026-09-07T00:00:00Z"), dueAt: new Date("2026-09-06T00:00:00Z"), reason: "Schedule correction" })).toThrow(TrainingValidationError);
  });

  it("denies cross-tenant course creation and assignment before store access", () => {
    let called = false;
    const guarded: TrainingStore = {
      ...store(),
      async createCourse(input) { called = true; return store().createCourse(input); },
      async createAssignment(input) { called = true; return store().createAssignment(input); },
    };
    const service = new TrainingService(guarded);
    expect(() => service.createCourse(context("training.manage"), {
      organizationId: "other-org", code: "HIPAA-101", title: "HIPAA",
    })).toThrow("Access denied");
    expect(() => service.createAssignment(context("training.manage"), {
      organizationId: "other-org", employeeId, courseId, assignedAt: new Date("2026-11-19T00:00:00Z"),
    })).toThrow("Access denied");
    expect(called).toBe(false);
  });

  it("rejects invalid course fields and assignment timestamps", () => {
    const service = new TrainingService(store());
    const manager = context("training.manage");
    expect(() => service.createCourse(manager, {
      organizationId, code: " ", title: "HIPAA",
    })).toThrow(TrainingValidationError);
    expect(() => service.createCourse(manager, {
      organizationId, code: "HIPAA-101", title: " ",
    })).toThrow(TrainingValidationError);
    expect(() => service.createCourse(manager, {
      organizationId, code: "HIPAA-101", title: "HIPAA", description: "x".repeat(2001),
    })).toThrow(TrainingValidationError);
    expect(() => service.createAssignment(manager, {
      organizationId, employeeId, courseId, assignedAt: new Date("invalid"),
    })).toThrow(TrainingValidationError);
    expect(() => service.createAssignment(manager, {
      organizationId, employeeId, courseId, assignedAt: new Date("2026-11-19T00:00:00Z"),
      dueAt: new Date("invalid"),
    })).toThrow(TrainingValidationError);
  });

  it("preserves authenticated actor and trimmed reason in governed training reassignment", async () => {
    let received: Parameters<TrainingStore["reassignAssignment"]>[0] | undefined;
    const guarded: TrainingStore = {
      ...store(),
      async reassignAssignment(input) { received = input; return store().reassignAssignment(input); },
    };
    await new TrainingService(guarded).reassignAssignment(context("training.manage"), {
      organizationId, assignmentId, assignedAt: new Date("2026-11-19T00:00:00Z"),
      reason: "  Correct due date  ",
    });
    expect(received).toMatchObject({
      organizationId, assignmentId, actorUserId: userId, reason: "Correct due date", dueAt: null,
    });
  });

  it("requires training.manage for completion", () => {
    const service = new TrainingService(store());
    expect(() => service.completeAssignment(context("training.read"), { organizationId, assignmentId, completedAt: new Date("2026-09-07T12:00:00Z") })).toThrow("Access denied");
  });
  it("supports an isolated synthetic course-to-assignment-to-completion workflow", async () => {
    const courses: Awaited<ReturnType<TrainingStore["listCourses"]>> = [];
    const assignments: Awaited<ReturnType<TrainingStore["listAssignments"]>> = [];
    const completions: Awaited<ReturnType<TrainingStore["listCompletions"]>> = [];
    const backing: TrainingStore = {
      ...store(),
      async listCourses() { return [...courses]; },
      async createCourse(input) {
        const created = await store().createCourse(input);
        courses.push(created);
        return created;
      },
      async listAssignments() { return [...assignments]; },
      async createAssignment(input) {
        const created = assignment(input);
        assignments.push(created);
        return created;
      },
      async listCompletions() { return [...completions]; },
      async completeAssignment(input) {
        const created = await store().completeAssignment(input);
        completions.push(created);
        return created;
      },
    };
    const service = new TrainingService(backing);
    const manager = context("training.manage");
    const reader = context("training.read");
    const course = await service.createCourse(manager, {
      organizationId, code: "DEMO-TRN-HIPAA-001",
      title: "HIPAA Privacy and Security Awareness (Demonstration)",
    });
    const assignedAt = new Date("2026-11-19T10:00:00.000Z");
    const createdAssignment = await service.createAssignment(manager, {
      organizationId, employeeId, courseId: course.id, assignedAt,
      dueAt: new Date("2026-12-19T10:00:00.000Z"),
    });
    const completedAt = new Date("2026-11-20T10:00:00.000Z");
    const completion = await service.completeAssignment(manager, {
      organizationId, assignmentId: createdAssignment.id, completedAt,
    });
    expect(course.code).toBe("DEMO-TRN-HIPAA-001");
    expect(createdAssignment).toMatchObject({ employeeId, courseId: course.id, createdByUserId: userId });
    expect(completion).toMatchObject({ assignmentId: createdAssignment.id, employeeId, courseId: course.id, createdByUserId: userId });
    expect(await service.listCourses(reader, organizationId)).toHaveLength(1);
    expect(await service.listAssignments(reader, organizationId)).toHaveLength(1);
    expect(await service.listCompletions(reader, organizationId)).toHaveLength(1);
  });

});
