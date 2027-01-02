import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "../db";
import type { TrainingAssignmentRecord, TrainingCompletionRecord, TrainingCourseRecord, TrainingStore, TrainingBatchInput, TrainingBatchResult, TrainingDueDateChange, TrainingDueDateInput } from "./training";
import { TrainingEligibilityError, TrainingValidationError } from "./training";

export class PrismaTrainingStore implements TrainingStore {
  async listCourses(organizationId: string): Promise<TrainingCourseRecord[]> {
    return db.$queryRaw<TrainingCourseRecord[]>(Prisma.sql`
      SELECT * FROM "TrainingCourse" WHERE "organizationId" = ${organizationId}::uuid ORDER BY "code"
    `);
  }

  async createCourse(input: { organizationId: string; code: string; title: string; description: string | null; actorUserId: string }): Promise<TrainingCourseRecord> {
    return db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<TrainingCourseRecord[]>(Prisma.sql`
        INSERT INTO "TrainingCourse" ("organizationId", "code", "title", "description")
        VALUES (${input.organizationId}::uuid, ${input.code}, ${input.title}, ${input.description}) RETURNING *
      `);
      const course = rows[0];
      if (!course) throw new TrainingValidationError("Training course could not be created");
      await tx.auditEvent.create({ data: { organizationId: input.organizationId, actorUserId: input.actorUserId, action: "TRAINING_COURSE_CREATED", entityType: "TrainingCourse", entityId: course.id, metadata: { code: course.code, title: course.title } } });
      return course;
    });
  }

  async listAssignments(organizationId: string, employeeId?: string): Promise<TrainingAssignmentRecord[]> {
    return db.$queryRaw<TrainingAssignmentRecord[]>(employeeId ? Prisma.sql`
      SELECT * FROM "TrainingAssignment" WHERE "organizationId" = ${organizationId}::uuid AND "employeeId" = ${employeeId}::uuid ORDER BY "assignedAt" DESC
    ` : Prisma.sql`
      SELECT * FROM "TrainingAssignment" WHERE "organizationId" = ${organizationId}::uuid ORDER BY "assignedAt" DESC
    `);
  }

  async createAssignment(input: { organizationId: string; employeeId: string; courseId: string; assignedAt: Date; dueAt: Date | null; actorUserId: string }): Promise<TrainingAssignmentRecord> {
    return db.$transaction(async (tx) => this.createAssignmentInTransaction(tx, input));
  }

  async createAssignmentBatch(input: TrainingBatchInput): Promise<TrainingBatchResult> {
    const requestDigest = createHash("sha256").update(JSON.stringify({
      courseId: input.courseId, employeeIds: input.employeeIds, assignedAt: input.assignedAt.toISOString(), dueAt: input.dueAt?.toISOString() ?? null,
    })).digest("hex");
    return db.$transaction(async tx => {
      const key = "training-assignment-batch:" + input.organizationId + ":" + input.submissionId;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0)) IS NULL AS locked`;
      const [receipt] = await tx.$queryRaw<{ actorUserId: string; requestDigest: string; result: TrainingBatchResult }[]>`
        SELECT "actorUserId","requestDigest","result" FROM "TrainingAssignmentBatch"
        WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.submissionId}::uuid
      `;
      if (receipt) {
        if (receipt.actorUserId !== input.actorUserId || receipt.requestDigest !== requestDigest)
          throw new TrainingValidationError("Submission already used for a different selection or actor");
        return { ...receipt.result, replayed: true };
      }
      const [course] = await tx.$queryRaw<{ active: boolean }[]>`
        SELECT active FROM "TrainingCourse" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.courseId}::uuid FOR UPDATE
      `;
      if (!course) throw new Error("Access denied");
      if (!course.active) throw new TrainingEligibilityError("Inactive training course cannot be assigned");
      const [published] = await tx.$queryRaw<{ id: string; version: number }[]>`
        SELECT id,version FROM "TrainingCoursePublishedVersion" WHERE "organizationId"=${input.organizationId}::uuid AND "courseId"=${input.courseId}::uuid ORDER BY version DESC LIMIT 1
      `;
      if (!published) throw new TrainingEligibilityError("Publish an approved course version before assigning this course.");
      const employees = await tx.$queryRaw<{ id: string; status: string }[]>`
        SELECT id,status::text FROM "Employee" WHERE "organizationId"=${input.organizationId}::uuid
        AND id IN (SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(input.employeeIds)}::jsonb))
        ORDER BY id FOR SHARE
      `;
      if (employees.length !== input.employeeIds.length) throw new Error("Access denied");
      if (employees.some(employee => employee.status !== "ACTIVE"))
        throw new TrainingEligibilityError("One or more selected employees are no longer active. Refresh and select again.");
      const open = await tx.$queryRaw<{ employeeId: string }[]>`
        SELECT DISTINCT "employeeId" FROM "TrainingAssignment"
        WHERE "organizationId"=${input.organizationId}::uuid AND "courseId"=${input.courseId}::uuid AND status='ASSIGNED'
        AND "employeeId" IN (SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(input.employeeIds)}::jsonb))
      `;
      const skipped = new Set(open.map(row => row.employeeId));
      const missing = input.employeeIds.filter(id => !skipped.has(id));
      const created = await tx.$queryRaw<{ id: string; employeeId: string }[]>`
        INSERT INTO "TrainingAssignment" ("organizationId","employeeId","courseId","publishedVersionId","assignedAt","dueAt","createdByUserId")
        SELECT ${input.organizationId}::uuid,value::uuid,${input.courseId}::uuid,${published.id}::uuid,${input.assignedAt}::date,${input.dueAt}::date,${input.actorUserId}::uuid
        FROM jsonb_array_elements_text(${JSON.stringify(missing)}::jsonb) RETURNING id,"employeeId"
      `;
      if (created.length !== missing.length) throw new TrainingValidationError("Training batch could not be created");
      if (created.length) await tx.auditEvent.createMany({ data: created.map(assignment => ({
        organizationId: input.organizationId, actorUserId: input.actorUserId, action: "TRAINING_ASSIGNED", entityType: "TrainingAssignment", entityId: assignment.id,
        metadata: { batchId: input.submissionId, employeeId: assignment.employeeId, courseId: input.courseId, publishedVersionId: published.id, publishedVersion: published.version, dueAt: input.dueAt?.toISOString() ?? null },
      })) });
      const result: TrainingBatchResult = { id: input.submissionId, createdCount: created.length, skippedCount: skipped.size, createdAssignmentIds: created.map(row => row.id), skippedEmployeeIds: [...skipped].sort(), publishedVersionId: published.id, replayed: false };
      await tx.$executeRaw`
        INSERT INTO "TrainingAssignmentBatch" ("organizationId",id,"courseId","actorUserId","requestDigest",result)
        VALUES (${input.organizationId}::uuid,${input.submissionId}::uuid,${input.courseId}::uuid,${input.actorUserId}::uuid,${requestDigest},${JSON.stringify(result)}::jsonb)
      `;
      await tx.auditEvent.create({ data: { organizationId: input.organizationId, actorUserId: input.actorUserId, action: "TRAINING_ASSIGNMENT_BATCH_RECORDED",
        entityType: "TrainingAssignmentBatch", entityId: input.submissionId, metadata: { courseId: input.courseId, requestDigest, assignedAt: input.assignedAt.toISOString(), dueAt: input.dueAt?.toISOString() ?? null, ...result } } });
      return result;
    }, { maxWait: 5000, timeout: 30000 });
  }

  async listDueDateHistory(organizationId:string,assignmentId:string):Promise<TrainingDueDateChange[]>{
    const [row]=await db.$queryRaw<{id:string}[]>`SELECT id FROM "TrainingAssignment" WHERE "organizationId"=${organizationId}::uuid AND id=${assignmentId}::uuid`;
    if(!row)throw new Error("Access denied");
    return db.$queryRaw<TrainingDueDateChange[]>`
      SELECT c."id",c."version",c."previousDueAt",c."nextDueAt",c."reason",c."createdAt",concat_ws(' ',u."firstName",u."lastName") AS "actorName"
      FROM "TrainingAssignmentDueDateChange" c JOIN "User" u ON u."organizationId"=c."organizationId" AND u.id=c."actorUserId"
      WHERE c."organizationId"=${organizationId}::uuid AND c."assignmentId"=${assignmentId}::uuid ORDER BY c."version" DESC
    `;
  }

  async amendDueDate(input:TrainingDueDateInput):Promise<{id:string;version:number}>{
    return db.$transaction(async tx=>{
      const [assignment]=await tx.$queryRaw<TrainingAssignmentRecord[]>`
        SELECT * FROM "TrainingAssignment" WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.assignmentId}::uuid FOR UPDATE
      `;
      if(!assignment)throw new Error("Access denied");
      // Confirm an exact replay even if the assignment has since been completed.
      const [prior]=await tx.$queryRaw<{id:string;version:number;matches:boolean}[]>`
        SELECT id,version,("actorUserId"=${input.actorUserId}::uuid AND "nextDueAt" IS NOT DISTINCT FROM ${input.dueAt}::date AND reason=${input.reason}) AS matches
        FROM "TrainingAssignmentDueDateChange" WHERE "organizationId"=${input.organizationId}::uuid AND "assignmentId"=${input.assignmentId}::uuid AND version=${input.expectedVersion+1}
      `;
      if(prior?.matches&&assignment.dueDateVersion===prior.version)return {id:prior.id,version:prior.version};
      if(assignment.status!=="ASSIGNED"||assignment.dueDateVersion!==input.expectedVersion)throw new TrainingEligibilityError("Assignment changed or is no longer open. Refresh training.");
      if(input.dueAt&&input.dueAt<assignment.assignedAt)throw new TrainingValidationError("Training due date cannot precede assignment date");
      if((assignment.dueAt?.getTime()??null)===(input.dueAt?.getTime()??null))throw new TrainingValidationError("Choose a changed due date");
      const version=input.expectedVersion+1;
      const [change]=await tx.$queryRaw<{id:string}[]>`
        INSERT INTO "TrainingAssignmentDueDateChange" ("organizationId","assignmentId","version","previousDueAt","nextDueAt","actorUserId","reason")
        VALUES (${input.organizationId}::uuid,${assignment.id}::uuid,${version},${assignment.dueAt}::date,${input.dueAt}::date,${input.actorUserId}::uuid,${input.reason}) RETURNING id
      `;
      await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:input.actorUserId,action:"TRAINING_DUE_DATE_AMENDED",entityType:"TrainingAssignment",entityId:assignment.id,reason:input.reason,
        metadata:{changeId:change.id,version,previousDueAt:assignment.dueAt?.toISOString().slice(0,10)??null,nextDueAt:input.dueAt?.toISOString().slice(0,10)??null,publishedVersionId:assignment.publishedVersionId??null}}});
      return {id:change.id,version};
    });
  }

  async cancelAssignment(input: { organizationId: string; assignmentId: string; reason: string; actorUserId: string }): Promise<TrainingAssignmentRecord> {
    return db.$transaction(async (tx) => {
      const assignment = await this.lockAssignable(tx, input.organizationId, input.assignmentId);
      const rows = await tx.$queryRaw<TrainingAssignmentRecord[]>(Prisma.sql`
        UPDATE "TrainingAssignment"
        SET "status" = 'CANCELLED', "cancelledAt" = CURRENT_TIMESTAMP, "cancelReason" = ${input.reason}, "cancelledByUserId" = ${input.actorUserId}::uuid, "updatedAt" = CURRENT_TIMESTAMP
        WHERE "organizationId" = ${input.organizationId}::uuid AND "id" = ${assignment.id}::uuid
        RETURNING *
      `);
      const cancelled = rows[0];
      if (!cancelled) throw new TrainingValidationError("Training assignment could not be cancelled");
      await tx.auditEvent.create({ data: { organizationId: input.organizationId, actorUserId: input.actorUserId, action: "TRAINING_CANCELLED", entityType: "TrainingAssignment", entityId: cancelled.id, reason: input.reason, metadata: { employeeId: cancelled.employeeId, courseId: cancelled.courseId } } });
      return cancelled;
    });
  }

  async reassignAssignment(input: { organizationId: string; assignmentId: string; assignedAt: Date; dueAt: Date | null; reason: string; actorUserId: string }): Promise<TrainingAssignmentRecord> {
    return db.$transaction(async (tx) => {
      const prior = await this.lockAssignable(tx, input.organizationId, input.assignmentId);
      await tx.$executeRaw(Prisma.sql`
        UPDATE "TrainingAssignment"
        SET "status" = 'CANCELLED', "cancelledAt" = CURRENT_TIMESTAMP, "cancelReason" = ${input.reason}, "cancelledByUserId" = ${input.actorUserId}::uuid, "updatedAt" = CURRENT_TIMESTAMP
        WHERE "organizationId" = ${input.organizationId}::uuid AND "id" = ${prior.id}::uuid
      `);
      const replacement = await this.createAssignmentInTransaction(tx, {
        organizationId: input.organizationId,
        employeeId: prior.employeeId,
        courseId: prior.courseId,
        assignedAt: input.assignedAt,
        dueAt: input.dueAt,
        actorUserId: input.actorUserId,
      }, false);
      await tx.auditEvent.create({ data: { organizationId: input.organizationId, actorUserId: input.actorUserId, action: "TRAINING_REASSIGNED", entityType: "TrainingAssignment", entityId: replacement.id, reason: input.reason, metadata: { priorAssignmentId: prior.id, employeeId: replacement.employeeId, courseId: replacement.courseId, dueAt: replacement.dueAt?.toISOString() ?? null } } });
      return replacement;
    });
  }

  async listCompletions(organizationId: string, employeeId?: string): Promise<TrainingCompletionRecord[]> {
    return db.$queryRaw<TrainingCompletionRecord[]>(employeeId ? Prisma.sql`
      SELECT r.*, f."originalName" AS "evidenceName", f."status"::text AS "evidenceStatus"
      FROM "TrainingRecord" r
      LEFT JOIN "FileObject" f ON f."organizationId" = r."organizationId" AND f."id" = r."fileId"
      WHERE r."organizationId" = ${organizationId}::uuid AND r."employeeId" = ${employeeId}::uuid
      ORDER BY r."completedAt" DESC, r."createdAt" DESC
    ` : Prisma.sql`
      SELECT r.*, f."originalName" AS "evidenceName", f."status"::text AS "evidenceStatus"
      FROM "TrainingRecord" r
      LEFT JOIN "FileObject" f ON f."organizationId" = r."organizationId" AND f."id" = r."fileId"
      WHERE r."organizationId" = ${organizationId}::uuid
      ORDER BY r."completedAt" DESC, r."createdAt" DESC
    `);
  }

  async completeAssignment(input: { organizationId: string; assignmentId: string; completedAt: Date; result: string | null; fileId: string | null; actorUserId: string }): Promise<TrainingCompletionRecord> {
    return db.$transaction(async (tx) => {
      const assignment = await this.lockAssignable(tx, input.organizationId, input.assignmentId);
      if (input.completedAt < assignment.assignedAt) throw new TrainingEligibilityError("Training completion cannot precede the assignment date");
      // Published, version-pinned assignments require a passing recorded attempt
      // from that exact assignment and immutable publication before manager completion.
      // Legacy unpinned assignments retain their existing governed evidence workflow.
      if (assignment.publishedVersionId) {
        const passedAttempts = await tx.$queryRaw<Array<{ id: string; submittedAt: Date }>>(Prisma.sql`
          SELECT "id", "submittedAt" FROM "TrainingAssessmentAttempt"
          WHERE "organizationId" = ${input.organizationId}::uuid
            AND "assignmentId" = ${assignment.id}::uuid
            AND "employeeId" = ${assignment.employeeId}::uuid
            AND "courseId" = ${assignment.courseId}::uuid
            AND "publishedVersionId" = ${assignment.publishedVersionId}::uuid
            AND "passed" = TRUE
          ORDER BY "submittedAt" DESC, "id" DESC LIMIT 1
        `);
        if (!passedAttempts[0]) {
          throw new TrainingEligibilityError("A passing recorded assessment attempt for the assigned published version is required before official completion");
        }
        if (input.completedAt < passedAttempts[0].submittedAt) {
          throw new TrainingEligibilityError("Training completion cannot precede the passing assessment");
        }
      }
      // Demo practice quiz scores are never completion evidence on their own.
      // Require a governed file before a manager can record completion for demo courses.
      const courseRows = await tx.$queryRaw<Array<{ code: string }>>(Prisma.sql`
        SELECT "code" FROM "TrainingCourse"
        WHERE "organizationId" = ${input.organizationId}::uuid AND "id" = ${assignment.courseId}::uuid
      `);
      if (!courseRows[0]) throw new Error("Access denied");
      if (["DEMO-HIPAA", "DEMO-BBP"].includes(courseRows[0].code) && !input.fileId) {
        throw new TrainingEligibilityError("Demo training completion requires a governed evidence file; practice quiz scores are not completion evidence");
      }
      if (input.fileId) {
        const file = await tx.fileObject.findFirst({ where: { organizationId: input.organizationId, id: input.fileId }, select: { status: true } });
        if (!file) throw new Error("Access denied");
        if (file.status !== "AVAILABLE") throw new TrainingEligibilityError("Training evidence file must be AVAILABLE");
      }
      const rows = await tx.$queryRaw<TrainingCompletionRecord[]>(Prisma.sql`
        INSERT INTO "TrainingRecord" ("organizationId", "assignmentId", "employeeId", "courseId", "completedAt", "result", "fileId", "createdByUserId")
        VALUES (${input.organizationId}::uuid, ${assignment.id}::uuid, ${assignment.employeeId}::uuid, ${assignment.courseId}::uuid, ${input.completedAt}, ${input.result}, ${input.fileId}::uuid, ${input.actorUserId}::uuid) RETURNING *
      `);
      const record = rows[0];
      if (!record) throw new TrainingValidationError("Training completion could not be recorded");
      await tx.$executeRaw(Prisma.sql`UPDATE "TrainingAssignment" SET "status" = 'COMPLETED', "updatedAt" = CURRENT_TIMESTAMP WHERE "organizationId" = ${input.organizationId}::uuid AND "id" = ${assignment.id}::uuid`);
      await tx.auditEvent.create({ data: { organizationId: input.organizationId, actorUserId: input.actorUserId, action: "TRAINING_COMPLETED", entityType: "TrainingRecord", entityId: record.id, metadata: { assignmentId: record.assignmentId, employeeId: record.employeeId, courseId: record.courseId, completedAt: record.completedAt.toISOString(), fileId: record.fileId } } });
      return record;
    });
  }

  private async lockAssignable(tx: Prisma.TransactionClient, organizationId: string, assignmentId: string) {
    const assignments = await tx.$queryRaw<Array<TrainingAssignmentRecord>>(Prisma.sql`
      SELECT * FROM "TrainingAssignment" WHERE "organizationId" = ${organizationId}::uuid AND "id" = ${assignmentId}::uuid FOR UPDATE
    `);
    const assignment = assignments[0];
    if (!assignment) throw new Error("Access denied");
    if (assignment.status !== "ASSIGNED") throw new TrainingEligibilityError("Only ASSIGNED training can be changed");
    return assignment;
  }

  private async createAssignmentInTransaction(tx: Prisma.TransactionClient, input: { organizationId: string; employeeId: string; courseId: string; assignedAt: Date; dueAt: Date | null; actorUserId: string }, audit = true): Promise<TrainingAssignmentRecord> {
    const employees = await tx.$queryRaw<Array<{ status: string }>>(Prisma.sql`
      SELECT "status"::text AS "status" FROM "Employee" WHERE "organizationId" = ${input.organizationId}::uuid AND "id" = ${input.employeeId}::uuid
    `);
    if (!employees[0]) throw new Error("Access denied");
    if (employees[0].status === "TERMINATED") throw new TrainingEligibilityError("Training cannot be assigned to a terminated employee");
    const courses = await tx.$queryRaw<Array<{ active: boolean }>>(Prisma.sql`
      SELECT "active" FROM "TrainingCourse" WHERE "organizationId" = ${input.organizationId}::uuid AND "id" = ${input.courseId}::uuid FOR UPDATE
    `);
    if (!courses[0]) throw new Error("Access denied");
    if (!courses[0].active) throw new TrainingEligibilityError("Inactive training course cannot be assigned");

    const duplicate = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT "id" FROM "TrainingAssignment"
      WHERE "organizationId" = ${input.organizationId}::uuid
        AND "employeeId" = ${input.employeeId}::uuid
        AND "courseId" = ${input.courseId}::uuid
        AND "assignedAt" = ${input.assignedAt}
        AND "dueAt" IS NOT DISTINCT FROM ${input.dueAt}
        AND "status" = 'ASSIGNED'
      LIMIT 1
    `);
    if (duplicate.length) {
      throw new TrainingValidationError("An identical active training assignment already exists. Use lifecycle reassign for governed schedule changes instead of duplicating the same assignment.");
    }

    // New assignments must reference an approved, immutable publication.
    // The course lock serializes this lookup with publication creation and prevents version drift.
    const published = await tx.$queryRaw<Array<{ id: string; version: number }>>(Prisma.sql`
      SELECT "id", "version" FROM "TrainingCoursePublishedVersion"
      WHERE "organizationId" = ${input.organizationId}::uuid AND "courseId" = ${input.courseId}::uuid
      ORDER BY "version" DESC LIMIT 1
    `);
    if (!published[0]) throw new TrainingEligibilityError("Publish an approved course version before assigning this course.");

    const rows = await tx.$queryRaw<TrainingAssignmentRecord[]>(Prisma.sql`
      INSERT INTO "TrainingAssignment" ("organizationId", "employeeId", "courseId", "publishedVersionId", "assignedAt", "dueAt", "createdByUserId")
      VALUES (${input.organizationId}::uuid, ${input.employeeId}::uuid, ${input.courseId}::uuid, ${published[0].id}::uuid, ${input.assignedAt}, ${input.dueAt}, ${input.actorUserId}::uuid) RETURNING *
    `);
    const assignment = rows[0];
    if (!assignment) throw new TrainingValidationError("Training assignment could not be created");
    if (audit) await tx.auditEvent.create({ data: { organizationId: input.organizationId, actorUserId: input.actorUserId, action: "TRAINING_ASSIGNED", entityType: "TrainingAssignment", entityId: assignment.id, metadata: { employeeId: assignment.employeeId, courseId: assignment.courseId, publishedVersionId: published[0].id, publishedVersion: published[0].version, dueAt: assignment.dueAt?.toISOString() ?? null } } });
    return assignment;
  }
}
