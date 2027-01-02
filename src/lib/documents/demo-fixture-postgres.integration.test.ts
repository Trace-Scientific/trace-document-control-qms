import { describe, expect, it } from "vitest";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { login } from "../security/login";
import { verifyMfaLogin } from "../security/mfa-login-service";
import { encryptTotpSecret } from "../security/mfa-totp-encryption";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { db } from "../db";
import { DocumentCommandService } from "./service";
import { PrismaDocumentLifecycleStore } from "./prisma-store";
import { ApprovalAssignmentConflictError, ApprovalAssignmentService } from "./approval-assignment";
import { PrismaApprovalAssignmentStore } from "./approval-assignment-store";
import { WorkflowReviewService } from "./workflow-review";
import { PrismaWorkflowReviewStore } from "./workflow-review-store";
import { PrismaApprovalSignatureStore } from "../signatures/prisma-store";
import { hashApprovalPayload } from "../signatures/payload";
import { ApprovalSignatureService } from "../signatures/service";
import { hashPassword } from "../security/crypto";
import { DocumentReviewService, ReviewConflictError } from "../reviews/service";
import { PrismaReviewStore } from "../reviews/prisma-store";
import type { AuthorizationContext } from "../security/authorization";

import { AudienceDistributionService, AudienceDistributionConflictError, AudienceDistributionValidationError, DISTRIBUTION_ACTION } from "../acknowledgments/audience-distribution";
import { PrismaAudienceDistributionStore, assignLegacyAudience } from "../acknowledgments/audience-distribution-store";

const expected = "postgresql://trace_qms_test:local_integration_test_only@127.0.0.1:5433/trace_qms_integration_test?schema=public";
const enabled = process.env.RUN_DEMO_FIXTURE_INTEGRATION === "1";
const fixtureRoot = resolve(process.cwd(), "fixtures/demo");

describe.skipIf(!enabled)("demo fixtures through real service and migrated PostgreSQL", () => {
  it("deduplicates mixed acknowledgment audiences, rejects stale previews and recovers exact receipts", async () => {
    expect(process.env.DATABASE_URL).toBe(expected);
    const [identity] = await db.$queryRaw<{ name: string; username: string }[]>`
      SELECT current_database() AS name, current_user AS username
    `;
    expect(identity).toEqual({ name: "trace_qms_integration_test", username: "trace_qms_test" });
    const suffix = randomBytes(8).toString("hex");
    const tenant = (key: string) => db.organization.create({ data: {
      loginCode: `distribution-${key}-${suffix}`, legalName: "Synthetic distribution lab", displayName: "Synthetic distribution lab",
    } });
    const org = await tenant("main");
    const outside = await tenant("off");
    const organizationId = org.id;
    const user = (key: string) => db.user.create({ data: { organizationId,
      email: `dist-${key}-${suffix}@example.invalid`, firstName: "Synthetic", lastName: key, status: "ACTIVE",
    } });
    const [manager, overlap, existing, siteOnly, deptOnly, scoped, inactive, late, otherManager] = await Promise.all(
      ["manager", "overlap", "existing", "site", "department", "scoped", "inactive", "late", "other-manager"].map(user));
    await db.user.update({ where: { id: inactive.id }, data: { status: "INACTIVE" } });
    const permission = await db.permission.upsert({ where: { key: "document.acknowledge" },
      create: { key: "document.acknowledge" }, update: {} });
    const role = (name: string) => db.role.create({ data: { organizationId, name,
      permissions: { create: { permissionId: permission.id } } } });
    const a = await role("Synthetic audience");
    const b = await role("Synthetic generic recipient");
    await db.userRole.createMany({ data: [
      ...[overlap, existing, scoped, inactive].map(u => ({ organizationId, userId: u.id, roleId: a.id })),
      ...[siteOnly, deptOnly, late].map(u => ({ organizationId, userId: u.id, roleId: b.id })),
    ] });
    const site = await db.site.create({ data: { organizationId, name: "Synthetic site" } });
    const dept = await db.department.create({ data: { organizationId, siteId: site.id, name: "Synthetic department" } });
    const outsideSite = await db.site.create({ data: { organizationId: outside.id, name: "Outside site" } });
    await db.$executeRaw`UPDATE "UserRole" SET "scopeType"='SITE', "scopeId"=${site.id}::uuid
      WHERE "organizationId"=${organizationId}::uuid AND "userId"=${scoped.id}::uuid`;
    const addSiteMember = (id: string) => db.$executeRaw`INSERT INTO "UserSiteMembership" ("organizationId","userId","siteId")
      VALUES (${organizationId}::uuid,${id}::uuid,${site.id}::uuid)`;
    for (const u of [overlap, siteOnly, scoped, inactive]) await addSiteMember(u.id);
    for (const u of [overlap, deptOnly]) await db.$executeRaw`INSERT INTO "UserDepartmentMembership" ("organizationId","userId","departmentId")
      VALUES (${organizationId}::uuid,${u.id}::uuid,${dept.id}::uuid)`;
    const type = await db.documentType.create({ data: { organizationId, code: "DIST", name: "Synthetic SOP" } });
    const document = await db.document.create({ data: { organizationId, documentTypeId: type.id, documentNumber: "DIST-001", title: "Synthetic distribution" } });
    const version = await db.documentVersion.create({ data: {
      organizationId, documentId: document.id, status: "EFFECTIVE", versionNumber: 1, revisionLabel: "1.0",
      authoredByUserId: manager.id, effectiveAt: new Date("2026-01-01"), contentHash: "d".repeat(64), changeSummary: "Synthetic",
    } });
    await db.document.update({ where: { id: document.id }, data: { currentVersionId: version.id } });
    const oldDue = new Date("2026-02-05T12:00:00Z");
    const prior = await db.acknowledgmentAssignment.create({ data: {
      organizationId, documentId: document.id, documentVersionId: version.id, assignedToUserId: existing.id,
      assignedByUserId: manager.id, dueAt: oldDue,
    } });
    const context: AuthorizationContext = { organizationId, userId: manager.id, userState: "ACTIVE",
      grants: [{ permission: "document.distribute", scopeType: "ORGANIZATION", scopeId: null }] };
    const service = new AudienceDistributionService(new PrismaAudienceDistributionStore(), () => new Date("2026-02-01T00:00:00Z"));
    const command = { organizationId, versionId: version.id, dueAt: new Date("2026-02-10T12:00:00Z"),
      audiences: [{ type: "ROLE" as const, id: a.id }, { type: "SITE" as const, id: site.id }, { type: "DEPARTMENT" as const, id: dept.id }] };
    const options = await service.listOptions(context);
    expect(options.documents).toMatchObject([{ versionId: version.id }]);
    for (const audience of command.audiences) expect(options.audiences.find(row => row.id === audience.id)?.memberCount).toBe(2);
    expect(options.audiences.some(row => row.id === outsideSite.id)).toBe(false);
    await expect(service.preview(context, { ...command, audiences: [{ type: "SITE", id: outsideSite.id }] })).rejects.toThrow(AudienceDistributionValidationError);
    const preview = await service.preview(context, command);
    expect(preview).toMatchObject({ uniqueRecipients: 4, overlappingMemberships: 2, skippedExisting: 1, newAssignments: 3 });
    await addSiteMember(late.id);
    await expect(service.assign(context, { ...command, previewDigest: preview.previewDigest, submissionId: randomUUID() })).rejects.toThrow(AudienceDistributionConflictError);
    const assignments = () => db.acknowledgmentAssignment.findMany({ where: { organizationId, documentVersionId: version.id } });
    expect(await assignments()).toHaveLength(1);
    const fresh = await service.preview(context, command);
    expect(fresh).toMatchObject({ uniqueRecipients: 5, overlappingMemberships: 2, skippedExisting: 1, newAssignments: 4 });
    const confirmation = { ...command, previewDigest: fresh.previewDigest, submissionId: randomUUID() };
    const results = await Promise.all([service.assign(context, confirmation), service.assign(context, confirmation)]);
    expect(results.map(r => r.replayed).sort()).toEqual([false, true]);
    for (const receipt of results) expect(receipt).toMatchObject({ submissionId: confirmation.submissionId, created: 4, skippedExisting: 1 });
    expect((await assignments()).map(row => row.assignedToUserId).sort()).toEqual([overlap, existing, siteOnly, deptOnly, late].map(u => u.id).sort());
    expect(await db.acknowledgmentAssignment.findUniqueOrThrow({ where: { id: prior.id } })).toMatchObject({ dueAt: oldDue });
    expect(await db.auditEvent.count({ where: { organizationId, action: DISTRIBUTION_ACTION, entityId: version.id } })).toBe(1);
    await expect(service.assign(context, { ...confirmation, dueAt: new Date("2026-02-11") })).rejects.toThrow(AudienceDistributionConflictError);
    await expect(service.assign({ ...context, userId: otherManager.id }, confirmation)).rejects.toThrow(AudienceDistributionConflictError);
    await expect(service.assign(context, { ...confirmation, submissionId: randomUUID() })).rejects.toThrow(AudienceDistributionConflictError);
    const laterService = new AudienceDistributionService(new PrismaAudienceDistributionStore(), () => new Date("2026-02-12"));
    await expect(laterService.assign(context, confirmation)).resolves.toMatchObject({ replayed: true, created: 4 });
    expect((await service.listOptions(context)).recentReceipts).toMatchObject([{ submissionId: confirmation.submissionId, created: 4 }]);
    expect((await service.listOptions({ ...context, userId: otherManager.id })).recentReceipts).toEqual([]);
    await expect(assignLegacyAudience({ organizationId, audience: command.audiences[0], versionId: version.id,
      dueAt: command.dueAt, assignedAt: new Date("2026-02-01"), assignedByUserId: manager.id })).resolves.toMatchObject({ created: 0, skippedExisting: 2 });
    expect(await assignments()).toHaveLength(5);
  }, 60000);

  it("lists only the signed-in reviewer's pending periodic reviews and saves an authorized outcome", async () => {
    expect(process.env.DATABASE_URL).toBe(expected);
    const [identity] = await db.$queryRaw<{ name: string; username: string }[]>`
      SELECT current_database() AS name, current_user AS username
    `;
    expect(identity).toEqual({ name: "trace_qms_integration_test", username: "trace_qms_test" });
    const suffix = randomBytes(8).toString("hex");
    async function tenant(key: string) {
      return db.organization.create({ data: {
        loginCode: `periodic-${key}-${suffix}`, legalName: "Synthetic review lab", displayName: "Synthetic review lab",
      } });
    }
    async function reviewer(organizationId: string, key: string) {
      return db.user.create({ data: {
        organizationId, email: `${key}-${suffix}@example.invalid`, firstName: "Synthetic", lastName: "Reviewer",
      } });
    }
    const organization = await tenant("primary");
    const outsider = await tenant("other");
    const mine = await reviewer(organization.id, "mine");
    const other = await reviewer(organization.id, "other");
    const external = await reviewer(outsider.id, "external");
    async function assignTask(organizationId: string, userId: string, code: string) {
      const type = await db.documentType.create({ data: { organizationId, code, name: "Synthetic SOP", reviewMonths: 12 } });
      const document = await db.document.create({ data: {
        organizationId, documentTypeId: type.id, documentNumber: code, title: "Synthetic periodic review",
      } });
      const version = await db.documentVersion.create({ data: {
        organizationId, documentId: document.id, status: "EFFECTIVE", versionNumber: 1, revisionLabel: "1.0",
        authoredByUserId: userId, effectiveAt: new Date("2026-01-01"), contentHash: "b".repeat(64), changeSummary: "Synthetic",
      } });
      await db.document.update({ where: { id: document.id }, data: { currentVersionId: version.id } });
      return db.documentReviewTask.create({ data: {
        organizationId, documentId: document.id, documentVersionId: version.id, assignedToUserId: userId, dueAt: new Date("2026-01-31"),
      } });
    }
    const ownTask = await assignTask(organization.id, mine.id, "MY-REVIEW");
    const otherTask = await assignTask(organization.id, other.id, "OTHER-REVIEW");
    const externalTask = await assignTask(outsider.id, external.id, "EXT-REVIEW");
    const context: AuthorizationContext = { organizationId: organization.id, userId: mine.id, userState: "ACTIVE",
      grants: [{ permission: "document.review.complete", scopeType: "ORGANIZATION", scopeId: null }] };
    const service = new DocumentReviewService(new PrismaReviewStore(), () => new Date("2026-02-01T00:00:00Z"));
    await expect(service.listMine(context)).resolves.toMatchObject([{ id: ownTask.id, reviewState: "OVERDUE" }]);
    await expect(service.listOutstanding(context, organization.id)).rejects.toThrow("Access denied");
    await expect(service.listMine({ ...context, grants: [] })).rejects.toThrow("Access denied");
    const command = { organizationId: organization.id, outcome: "REVISION_REQUIRED" as const, comments: "Synthetic review requiring a revision" };
    await expect(service.complete(context, { ...command, taskId: otherTask.id })).rejects.toThrow(ReviewConflictError);
    await expect(service.complete(context, { ...command, taskId: externalTask.id })).rejects.toThrow(ReviewConflictError);
    await expect(service.complete(context, { ...command, taskId: ownTask.id })).resolves.toEqual({ completed: true });
    await expect(service.listMine(context)).resolves.toEqual([]);
    expect(await db.auditEvent.count({ where: { organizationId: organization.id, entityId: ownTask.id, reason: command.comments } })).toBe(1);

    const permissionKey = "document.review.complete";
    await db.permission.createMany({ data: { key: permissionKey }, skipDuplicates: true });
    const permission = await db.permission.findUniqueOrThrow({ where: { key: permissionKey } });
    const scoped = await reviewer(organization.id, "site-scope");
    const inactive = await reviewer(organization.id, "inactive");
    await db.user.update({ where: { id: inactive.id }, data: { status: "INACTIVE" } });
    const site = await db.site.create({ data: { organizationId: organization.id, name: "Synthetic site" } });
    const role = await db.role.create({ data: {
      organizationId: organization.id, name: "Synthetic periodic reviewer",
      permissions: { create: { permissionId: permission.id } },
    } });
    const outsideRole = await db.role.create({ data: {
      organizationId: outsider.id, name: "Synthetic periodic reviewer",
      permissions: { create: { permissionId: permission.id } },
    } });
    await db.userRole.createMany({ data: [
      ...[mine, other, scoped, inactive].map(user => ({ organizationId: organization.id, roleId: role.id, userId: user.id })),
      { organizationId: outsider.id, roleId: outsideRole.id, userId: external.id },
    ] });
    await db.$executeRaw`
      UPDATE "UserRole" SET "scopeType"='SITE', "scopeId"=${site.id}::uuid
      WHERE "organizationId"=${organization.id}::uuid AND "userId"=${scoped.id}::uuid
    `;
    const manager: AuthorizationContext = { ...context,
      grants: [{ permission: "document.review.manage", scopeType: "ORGANIZATION", scopeId: null }],
    };
    await expect(service.listEligibleReviewers(context)).rejects.toThrow("Access denied");
    const eligible = await service.listEligibleReviewers(manager);
    expect(eligible.map(user => user.id).sort()).toEqual([mine.id, other.id].sort());
    const assignment = { organizationId: organization.id, taskId: otherTask.id,
      expectedAssignedToUserId: other.id, reason: "Synthetic assignment coverage" };
    await expect(service.assign(manager, { ...assignment, assignedToUserId: external.id })).rejects.toThrow(ReviewConflictError);
    await expect(service.assign(manager, { ...assignment, assignedToUserId: scoped.id })).rejects.toThrow(ReviewConflictError);
    await expect(service.assign(manager, { ...assignment, assignedToUserId: mine.id })).resolves.toEqual({ assigned: true });
    await expect(service.assign(manager, { ...assignment, assignedToUserId: other.id })).rejects.toThrow(ReviewConflictError);
    await expect(service.listMine(context)).resolves.toMatchObject([{ id: otherTask.id }]);
    expect(await db.auditEvent.count({ where: { organizationId: organization.id, entityId: otherTask.id, reason: assignment.reason } })).toBe(1);
    // Exercise the real migrated notice uniqueness and organization scope
    // against disposable fixtures only, with no delivery worker.
    await db.permission.createMany({data:{key:"document.review.manage"},skipDuplicates:true});
    const managePermission=await db.permission.findUniqueOrThrow({where:{key:"document.review.manage"}});
    const managerRole=await db.role.create({data:{organizationId:organization.id,name:"Synthetic review managers",
      permissions:{create:{permissionId:managePermission.id}}}});
    await db.userRole.createMany({data:[mine,other,scoped,inactive].map(user=>({organizationId:organization.id,roleId:managerRole.id,userId:user.id}))});
    await db.$executeRaw`UPDATE "UserRole" SET "scopeType"='SITE',"scopeId"=${site.id}::uuid
      WHERE "organizationId"=${organization.id}::uuid AND "roleId"=${managerRole.id}::uuid AND "userId"=${scoped.id}::uuid`;
    const monitorAt=(date:string)=>new DocumentReviewService(new PrismaReviewStore(),()=>new Date(date)).monitor(manager,organization.id);
    expect((await monitorAt("2026-01-15T12:00:00Z")).reminded).toBe(1);
    expect((await monitorAt("2026-01-15T12:00:00Z")).reminded).toBe(0);
    expect((await monitorAt("2026-01-31T23:59:59Z")).escalated).toBe(0);
    expect((await monitorAt("2026-02-01T00:00:00Z")).escalated).toBe(1);
    expect((await monitorAt("2026-02-01T00:00:00Z")).escalated).toBe(0);
    for(const templateKey of ["DOCUMENT_REVIEW_DUE_SOON","DOCUMENT_REVIEW_OVERDUE"]){
      const notices=await db.notificationOutbox.findMany({where:{organizationId:organization.id,templateKey},select:{recipientUserId:true}});
      expect(notices.map(notice=>notice.recipientUserId).sort()).toEqual([mine.id,other.id].sort());
    }

  });

  it("guards final approval reassignment revisions, eligible scope, audit and signature handoff", async () => {
    expect(process.env.DATABASE_URL).toBe(expected);
    const [identity] = await db.$queryRaw<{ name: string; username: string }[]>`
      SELECT current_database() AS name, current_user AS username
    `;
    expect(identity).toEqual({ name: "trace_qms_integration_test", username: "trace_qms_test" });
    const suffix = randomBytes(8).toString("hex");
    const organization = await db.organization.create({ data: {
      loginCode: `approval-reassign-${suffix}`, legalName: "Synthetic approval lab", displayName: "Synthetic approval lab",
    } });
    const outsider = await db.organization.create({ data: {
      loginCode: `approval-outside-${suffix}`, legalName: "Other synthetic lab", displayName: "Other synthetic lab",
    } });
    const organizationId = organization.id;
    const makeUser = (key: string, orgId = organizationId) => db.user.create({ data: {
      organizationId: orgId, email: `${key}-${suffix}@example.invalid`,
      firstName: "Synthetic", lastName: key, status: "ACTIVE",
    } });
    const [manager, author, first, second, third, scoped, external] = await Promise.all([
      makeUser("Manager"), makeUser("Author"), makeUser("First"), makeUser("Second"),
      makeUser("Third"), makeUser("Scoped"), makeUser("External", outsider.id),
    ]);
    const permission = await db.permission.upsert({
      where: { key: "document.approve" }, update: {}, create: { key: "document.approve" },
    });
    const role = await db.role.create({ data: {
      organizationId, name: "Synthetic approver", permissions: { create: { permissionId: permission.id } },
    } });
    await db.userRole.createMany({ data: [manager, author, first, second, third, scoped].map(user => ({
      organizationId, userId: user.id, roleId: role.id,
    })) });
    const site = await db.site.create({ data: { organizationId, name: "Synthetic site" } });
    await db.$executeRaw`UPDATE "UserRole" SET "scopeType"='SITE', "scopeId"=${site.id}::uuid
      WHERE "organizationId"=${organizationId}::uuid AND "userId"=${scoped.id}::uuid`;
    const type = await db.documentType.create({ data: {
      organizationId, code: "SOP", name: "Synthetic SOP", reviewMonths: 12,
    } });
    const document = await db.document.create({ data: {
      organizationId, documentTypeId: type.id, documentNumber: "SOP-001", title: "Synthetic approval workflow",
    } });
    const version = await db.documentVersion.create({ data: {
      organizationId, documentId: document.id, status: "IN_REVIEW", versionNumber: 1, revisionLabel: "1.0",
      authoredByUserId: author.id, contentHash: "c".repeat(64), changeSummary: "Synthetic",
    } });
    const definition = await db.workflowDefinition.create({ data: {
      organizationId, key: "document-approval", version: 1, name: "Synthetic workflow", active: true, definition: {},
    } });
    const workflow = await db.workflowInstance.create({ data: {
      organizationId, workflowDefinitionId: definition.id, entityType: "DocumentVersion", entityId: version.id,
      state: "APPROVAL", status: "ACTIVE",
    } });
    const task = await db.workflowTask.create({ data: {
      organizationId, workflowInstanceId: workflow.id, stepKey: "APPROVAL", status: "IN_PROGRESS", assigneeUserId: first.id,
    } });
    const context: AuthorizationContext = { organizationId, userId: manager.id, userState: "ACTIVE",
      grants: [{ permission: "document.review.manage", scopeType: "ORGANIZATION", scopeId: null }] };
    const service = new ApprovalAssignmentService(new PrismaApprovalAssignmentStore());
    const initial = await service.list(context, organizationId);
    expect(initial.tasks).toMatchObject([{ id: task.id, authoredByUserId: author.id, assigneeUserId: first.id, assignmentRevision: 0 }]);
    expect(initial.approvers.map(user => user.id).sort()).toEqual([manager, author, first, second, third].map(user => user.id).sort());
    const command = { organizationId, workflowTaskId: task.id, expectedAssigneeUserId: first.id,
      expectedAssignmentRevision: 0, reason: "Synthetic controlled reassignment" };
    for (const ineligible of [scoped.id, external.id, author.id]) {
      await expect(service.assign(context, { ...command, approverUserId: ineligible })).rejects.toBeInstanceOf(ApprovalAssignmentConflictError);
    }
    await expect(service.list({ ...context, organizationId: outsider.id }, outsider.id)).resolves.toMatchObject({ tasks: [] });
    await expect(service.assign(context, { ...command, organizationId: outsider.id, approverUserId: second.id })).rejects.toThrow("Access denied");
    const attempts = await Promise.allSettled([
      service.assign(context, { ...command, approverUserId: second.id }),
      service.assign(context, { ...command, approverUserId: third.id }),
    ]);
    expect(attempts.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const changed = (await service.list(context, organizationId)).tasks[0];
    expect(changed.assignmentRevision).toBe(1);
    expect([second.id, third.id]).toContain(changed.assigneeUserId);
    await expect(service.assign(context, { ...command, approverUserId: second.id })).rejects.toBeInstanceOf(ApprovalAssignmentConflictError);
    await expect(service.assign(context, { ...command, expectedAssigneeUserId: changed.assigneeUserId,
      expectedAssignmentRevision: 1, approverUserId: first.id })).resolves.toEqual({ assigned: true });
    // A → B → A must not make the initial revision valid again.
    await expect(service.assign(context, { ...command, approverUserId: second.id })).rejects.toBeInstanceOf(ApprovalAssignmentConflictError);
    await expect(service.assign(context, { ...command, expectedAssignmentRevision: 2,
      approverUserId: changed.assigneeUserId! })).resolves.toEqual({ assigned: true });
    const row = (await service.list(context, organizationId)).tasks[0];
    expect(row.assignmentRevision).toBe(3);
    const history = await db.auditEvent.findMany({ where: {
      organizationId, entityId: task.id, action: "DOCUMENT_APPROVAL_ASSIGNED",
    } });
    expect(history).toHaveLength(3);
    expect(history.map(event => event.metadata)).toEqual(expect.arrayContaining([
      expect.objectContaining({ previousAssignmentRevision: 0, assignmentRevision: 1, previousAssigneeUserId: first.id }),
      expect.objectContaining({ previousAssignmentRevision: 1, assignmentRevision: 2, approverUserId: first.id }),
      expect.objectContaining({ previousAssignmentRevision: 2, assignmentRevision: 3, approverUserId: changed.assigneeUserId }),
    ]));
    expect(history.every(event => event.actorUserId === manager.id && event.reason === command.reason)).toBe(true);
    expect(await db.notificationOutbox.count({ where: { organizationId,
      templateKey: "DOCUMENT_APPROVAL_ASSIGNED", recipientUserId: changed.assigneeUserId } })).toBe(2);

    // The replaced approver cannot sign and the failure rolls back the version.
    const signedAt = new Date();
    const payload = { organizationId, signerUserId: first.id, documentId: document.id,
      documentVersionId: version.id, revisionLabel: version.revisionLabel, contentHash: version.contentHash!, signedAt };
    await expect(new PrismaApprovalSignatureStore().commitApproval({
      ...payload, expectedLockVersion: version.lockVersion, payloadHash: hashApprovalPayload(payload),
      authenticationValidUntil: new Date(signedAt.getTime() + 300_000),
    })).rejects.toThrow("Signer is not eligible for the active workflow task");
    expect(await db.documentVersion.findUniqueOrThrow({ where: { id: version.id }, select: { status: true, lockVersion: true } }))
      .toEqual({ status: "IN_REVIEW", lockVersion: version.lockVersion });
    expect(await db.electronicSignature.count({ where: { organizationId } })).toBe(0);
  });

  it("completes password-to-TOTP-to-session login against disposable migrated PostgreSQL", async () => {
    expect(process.env.DATABASE_URL).toBe(expected);
    const identity = await db.$queryRaw<Array<{ name: string; username: string }>>`SELECT current_database() AS name, current_user AS username`;
    expect(identity[0]).toMatchObject({ name: "trace_qms_integration_test", username: "trace_qms_test" });
    const now = new Date("2026-11-13T12:00:00.000Z");
    const password = "synthetic-mfa-test-password";
    const encryptionKeyBase64 = randomBytes(32).toString("base64");
    const previousKey = process.env.QMS_MFA_TOTP_ENCRYPTION_KEY;
    process.env.QMS_MFA_TOTP_ENCRYPTION_KEY = encryptionKeyBase64;
    try {
      const org = await db.organization.create({ data: {
        loginCode: "synthetic-mfa-login-integration",
        legalName: "Synthetic MFA Integration Laboratory",
        displayName: "Synthetic MFA Integration Laboratory", active: true,
      } });
      const user = await db.user.create({ data: {
        organizationId: org.id, email: "mfa-integration@example.invalid",
        firstName: "Synthetic", lastName: "MFA", status: "ACTIVE", mfaEnabled: true,
      } });
      await db.credential.create({ data: {
        organizationId: org.id, userId: user.id, passwordHash: hashPassword(password),
      } });
      const secret = randomBytes(20);
      await db.mfaTotpFactor.create({ data: {
        organizationId: org.id, userId: user.id, keyVersion: "v1",
        encryptedSecret: encryptTotpSecret({
          secret, organizationId: org.id, userId: user.id, keyVersion: "v1", encryptionKeyBase64,
        }), verifiedAt: now,
      } });
      const challenge = await login({
        organizationCode: org.loginCode, email: user.email, password, now,
      });
      expect(challenge.mfaRequired).toBe(true);
      if (!challenge.mfaRequired) throw new Error("Expected MFA challenge");
      expect(await db.session.count({ where: { userId: user.id } })).toBe(0);
      const counter = Buffer.alloc(8);
      counter.writeBigUInt64BE(BigInt(Math.floor(now.getTime() / 30000)));
      const digest = createHmac("sha1", secret).update(counter).digest();
      const offset = digest[digest.length - 1] & 15;
      const code = ((digest.readUInt32BE(offset) & 0x7fffffff) % 1000000).toString().padStart(6, "0");
      const session = await verifyMfaLogin({ challengeToken: challenge.challengeToken, code, now });
      expect(session?.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(await db.session.count({ where: { userId: user.id } })).toBe(1);
      expect(await verifyMfaLogin({ challengeToken: challenge.challengeToken, code, now })).toBeNull();
      expect(await db.session.count({ where: { userId: user.id } })).toBe(1);
      expect(await db.authenticationEvent.count({ where: {
        userId: user.id, eventType: "LOGIN", outcome: "SUCCESS", method: "MFA",
      } })).toBe(1);
    } finally {
      if (previousKey === undefined) delete process.env.QMS_MFA_TOTP_ENCRYPTION_KEY;
      else process.env.QMS_MFA_TOTP_ENCRYPTION_KEY = previousKey;
    }
  });

  it("denies bidirectional cross-tenant reads and draft overwrites without changing either tenant", async () => {
    expect(process.env.DATABASE_URL).toBe(expected);
    const identity = await db.$queryRaw<Array<{ name: string; username: string }>>`SELECT current_database() AS name, current_user AS username`;
    expect(identity[0]).toMatchObject({ name: "trace_qms_integration_test", username: "trace_qms_test" });

    const service = new DocumentCommandService(new PrismaDocumentLifecycleStore());
    const store = new PrismaDocumentLifecycleStore();
    const tenants: Array<{ org: { id: string }; actor: { id: string }; version: { id: string } }> = [];
    for (const code of ["synthetic-isolation-a", "synthetic-isolation-b"]) {
      const org = await db.organization.create({ data: {
        loginCode: code, legalName: code, displayName: code, active: false,
      } });
      const actor = await db.user.create({ data: {
        organizationId: org.id, email: `${code}@example.invalid`,
        firstName: "Synthetic", lastName: "Tester", status: "ACTIVE",
      } });
      const type = await db.documentType.create({ data: {
        organizationId: org.id, code: "ISO", name: "Synthetic isolation",
      } });
      const context: AuthorizationContext = {
        userId: actor.id, organizationId: org.id, userState: "ACTIVE",
        grants: [{ permission: "document.create", scopeType: "ORGANIZATION", scopeId: null }],
      };
      const version = await service.createDraft(context, {
        organizationId: org.id, documentTypeId: type.id,
        documentNumber: "ISO-001", title: "Synthetic isolation fixture",
        versionNumber: 1, revisionLabel: "0.1",
        contentHash: "a".repeat(64), contentText: `Synthetic content for ${code}`,
        changeSummary: "Disposable test fixture",
      });
      tenants.push({ org, actor, version });
    }

    const snapshot = async () => Promise.all(tenants.map(async ({ org, version }) => ({
      documents: await db.document.count({ where: { organizationId: org.id } }),
      versions: await db.documentVersion.count({ where: { organizationId: org.id } }),
      audits: await db.auditEvent.count({ where: { organizationId: org.id } }),
      record: await db.documentVersion.findUniqueOrThrow({
        where: { id: version.id },
        select: { status: true, lockVersion: true, contentText: true, contentHash: true },
      }),
    })));
    const before = await snapshot();
    for (const [index, tenant] of tenants.entries()) {
      const other = tenants[1 - index];
      expect(await store.findVersion(tenant.org.id, tenant.version.id)).toMatchObject({
        id: tenant.version.id, organizationId: tenant.org.id,
      });
      expect(await store.findVersion(tenant.org.id, other.version.id)).toBeNull();
      expect(await store.updateDraft({
        organizationId: tenant.org.id,
        versionId: other.version.id,
        actorUserId: tenant.actor.id,
        expectedLockVersion: 0,
        contentText: "Forbidden cross-tenant change",
        contentHash: "b".repeat(64),
        changeSummary: "Must not persist",
        occurredAt: new Date(),
      })).toBe(false);
      expect(await snapshot()).toEqual(before);
      const foreignSubmitter: AuthorizationContext = {
        userId: tenant.actor.id, organizationId: tenant.org.id, userState: "ACTIVE",
        grants: [{ permission: "document.submit", scopeType: "ORGANIZATION", scopeId: null }],
      };
      await expect(service.transition(foreignSubmitter, {
        organizationId: other.org.id,
        versionId: other.version.id,
        command: "SUBMIT",
        expectedLockVersion: 0,
        approverUserId: tenant.actor.id,
      })).rejects.toThrow("Access denied");
      expect(await snapshot()).toEqual(before);
    }
  });

  it("creates six synthetic drafts and authentic audit records in a disposable database", async () => {
    expect(process.env.DATABASE_URL).toBe(expected);
    const identity = await db.$queryRaw<Array<{ name: string; username: string }>>`SELECT current_database() AS name, current_user AS username`;
    expect(identity[0]).toMatchObject({ name: "trace_qms_integration_test", username: "trace_qms_test" });
    const manifest = JSON.parse(readFileSync(resolve(fixtureRoot, "manifest.json"), "utf8")) as {
      documents: Array<{ id: string; title: string; revision: string; path: string }>;
    };
    const org = await db.organization.create({ data: {
      loginCode: "fixture-service-smoke-isolated",
      legalName: "Synthetic Service Test Laboratory",
      displayName: "Synthetic Service Test Laboratory",
      active: false,
    } });
    const actor = await db.user.create({ data: {
      organizationId: org.id, email: "fixture-service-author@example.invalid",
      firstName: "Synthetic", lastName: "Author", status: "ACTIVE",
    } });
    const type = await db.documentType.create({ data: {
      organizationId: org.id, code: "DEMO", name: "Synthetic Demonstration",
    } });
    const context: AuthorizationContext = {
      userId: actor.id, organizationId: org.id, userState: "ACTIVE",
      grants: [{ permission: "document.create", scopeType: "ORGANIZATION", scopeId: null }],
    };
    const service = new DocumentCommandService(new PrismaDocumentLifecycleStore());
    const ids: string[] = [];
    for (const item of manifest.documents) {
      const contentText = readFileSync(resolve(fixtureRoot, item.path), "utf8");
      const created = await service.createDraft(context, {
        organizationId: org.id, documentTypeId: type.id,
        documentNumber: item.id, title: item.title + " — DEMO",
        versionNumber: 1, revisionLabel: item.revision,
        contentHash: createHash("sha256").update(contentText).digest("hex"),
        contentText, changeSummary: "Initial synthetic demo draft",
      });
      expect(created.status).toBe("DRAFT");
      ids.push(created.id);
    }
    expect(ids).toHaveLength(6);
    expect(await db.document.count({ where: { organizationId: org.id } })).toBe(6);
    expect(await db.documentVersion.count({ where: { organizationId: org.id, status: "DRAFT" } })).toBe(6);
    const audits = await db.auditEvent.findMany({ where: {
      organizationId: org.id, action: "DOCUMENT_DRAFT_CREATED",
    } });
    expect(audits).toHaveLength(6);
    expect(new Set(audits.map((event) => event.entityId))).toEqual(new Set(ids));
    expect(audits.every((event) => event.actorUserId === actor.id)).toBe(true);
    expect(audits.every((event) => event.entityType === "DocumentVersion")).toBe(true);
    const versions = await db.documentVersion.findMany({
      where: { organizationId: org.id },
      select: { id: true, documentId: true, contentHash: true, contentText: true, status: true },
    });
    expect(versions).toHaveLength(6);
    for (const version of versions) {
      expect(version.status).toBe("DRAFT");
      expect(version.contentText).toContain("SYNTHETIC — DEMONSTRATION ONLY — NOT FOR LABORATORY USE");
      expect(createHash("sha256").update(version.contentText ?? "").digest("hex")).toBe(version.contentHash);
      const audit = audits.find((event) => event.entityId === version.id);
      expect(audit).toBeDefined();
      expect(audit?.metadata).toMatchObject({
        documentId: version.documentId,
        contentHash: version.contentHash,
      });
    }
    const otherOrg = await db.organization.create({ data: {
      loginCode: "fixture-service-other-isolated", legalName: "Other Synthetic Lab",
      displayName: "Other Synthetic Lab", active: false,
    } });
    expect(await db.document.count({ where: { organizationId: otherOrg.id } })).toBe(0);
    // Capture both tenant states before either rejected attempt.
    // Both directions must preserve documents, versions and audit events.
    const readTenantCounts = async () => ({
      orgDocuments: await db.document.count({ where: { organizationId: org.id } }),
      otherDocuments: await db.document.count({ where: { organizationId: otherOrg.id } }),
      orgVersions: await db.documentVersion.count({ where: { organizationId: org.id } }),
      otherVersions: await db.documentVersion.count({ where: { organizationId: otherOrg.id } }),
      orgAudits: await db.auditEvent.count({ where: { organizationId: org.id } }),
      otherAudits: await db.auditEvent.count({ where: { organizationId: otherOrg.id } }),
    });
    const crossTenantCountsBefore = await readTenantCounts();
    // Direct Prisma-store mutation must also be tenant-scoped, even when a
    // caller supplies a valid version ID from another organization.
    const forbiddenUpdate = await new PrismaDocumentLifecycleStore().updateDraft({
      organizationId: otherOrg.id,
      versionId: ids[0],
      actorUserId: actor.id,
      expectedLockVersion: 0,
      contentText: "Forbidden cross-tenant overwrite",
      contentHash: "c".repeat(64),
      changeSummary: "Must not be applied",
      occurredAt: new Date(),
    });
    expect(forbiddenUpdate).toBe(false);
    expect(await db.documentVersion.findUniqueOrThrow({
      where: { id: ids[0] },
      select: { status: true, lockVersion: true, contentHash: true },
    })).toMatchObject({
      status: "DRAFT", lockVersion: 0,
      contentHash: versions.find((version) => version.id === ids[0])!.contentHash,
    });
    expect(await readTenantCounts()).toEqual(crossTenantCountsBefore);
    await expect(service.createDraft({ ...context, organizationId: otherOrg.id }, {
      organizationId: org.id, documentTypeId: type.id,
      documentNumber: "CROSS-TENANT", title: "Forbidden",
      versionNumber: 1, revisionLabel: "0.1",
      contentHash: "a".repeat(64), contentText: "Synthetic denied",
      changeSummary: "Denied",
    })).rejects.toThrow("Access denied");
    expect(await readTenantCounts()).toEqual(crossTenantCountsBefore);
    await expect(service.createDraft(context, {
      organizationId: otherOrg.id, documentTypeId: type.id,
      documentNumber: "CROSS-TENANT-REVERSE", title: "Forbidden reverse direction",
      versionNumber: 1, revisionLabel: "0.1",
      contentHash: "b".repeat(64), contentText: "Synthetic denied",
      changeSummary: "Denied",
    })).rejects.toThrow("Access denied");
    expect(await readTenantCounts()).toEqual(crossTenantCountsBefore);
    expect(await db.document.count({ where: { organizationId: org.id } })).toBe(6);
    // A real store transition must fail atomically when the approval workflow is absent.
    const submitter: AuthorizationContext = {
      ...context,
      grants: [{ permission: "document.submit", scopeType: "ORGANIZATION", scopeId: null }],
    };
    await expect(service.transition(submitter, {
      organizationId: org.id,
      versionId: ids[0],
      command: "SUBMIT",
      expectedLockVersion: 0,
      approverUserId: actor.id,
    })).rejects.toThrow("An active document-approval workflow is required");
    const unchanged = await db.documentVersion.findUniqueOrThrow({
      where: { id: ids[0] },
      select: { status: true, lockVersion: true },
    });
    expect(unchanged).toEqual({ status: "DRAFT", lockVersion: 0 });
    expect(await db.workflowInstance.count({ where: { organizationId: org.id } })).toBe(0);
    expect(await db.auditEvent.count({ where: { organizationId: org.id } })).toBe(6);
    // Approval must be routed through electronic signatures, never the generic command.
    const approverContext: AuthorizationContext = {
      ...context,
      grants: [{ permission: "document.approve", scopeType: "ORGANIZATION", scopeId: null }],
    };
    await expect(service.transition(approverContext, {
      organizationId: org.id,
      versionId: ids[0],
      command: "APPROVE",
      expectedLockVersion: 0,
    })).rejects.toThrow("Electronic signature is required for approval");
    expect(await db.documentVersion.findUniqueOrThrow({
      where: { id: ids[0] },
      select: { status: true, lockVersion: true },
    })).toEqual({ status: "DRAFT", lockVersion: 0 });
    expect(await db.auditEvent.count({ where: { organizationId: org.id } })).toBe(6);
    // A direct approval command cannot create a workflow, signature, or
    // notification as a side effect of the mandatory e-signature denial.
    expect(await db.workflowInstance.count({ where: { organizationId: org.id } })).toBe(0);
    expect(await db.workflowTask.count({ where: { organizationId: org.id } })).toBe(0);
    expect(await db.notificationOutbox.count({ where: { organizationId: org.id } })).toBe(0);
    expect(await db.auditEvent.count({ where: { organizationId: otherOrg.id } })).toBe(0);
    // Real tenant-scoped store reads must not disclose another tenant's document.
    const store = new PrismaDocumentLifecycleStore();
    expect(await store.findVersion(otherOrg.id, ids[0])).toBeNull();
    expect(await store.findVersion(org.id, ids[0])).toMatchObject({
      id: ids[0], organizationId: org.id, status: "DRAFT",
    });
    // Optimistic concurrency must reject stale commands before any workflow writes.
    await expect(service.transition(submitter, {
      organizationId: org.id,
      versionId: ids[0],
      command: "SUBMIT",
      expectedLockVersion: 1,
      approverUserId: actor.id,
    })).rejects.toThrow("The document version changed; reload before retrying");
    // Cross-tenant submission is rejected before the database transition path.
    await expect(service.transition({
      ...submitter, organizationId: otherOrg.id,
    }, {
      organizationId: org.id,
      versionId: ids[0],
      command: "SUBMIT",
      expectedLockVersion: 0,
      approverUserId: actor.id,
    })).rejects.toThrow("Access denied");
    expect(await db.workflowInstance.count({ where: { organizationId: org.id } })).toBe(0);
    expect(await db.notificationOutbox.count({ where: { organizationId: org.id } })).toBe(0);
    expect(await db.auditEvent.count({ where: { organizationId: org.id } })).toBe(6);
    // A publisher with permission cannot bypass signature approval by trying to
    // make a draft effective. The state machine must reject before DB writes.
    const earlyPublisher: AuthorizationContext = {
      ...context,
      grants: [{ permission: "document.make_effective", scopeType: "ORGANIZATION", scopeId: null }],
    };
    await expect(service.transition(earlyPublisher, {
      organizationId: org.id, versionId: ids[0],
      command: "MAKE_EFFECTIVE", expectedLockVersion: 0,
    })).rejects.toThrow("Invalid document transition: DRAFT cannot MAKE_EFFECTIVE");
    expect(await db.documentVersion.findUniqueOrThrow({
      where: { id: ids[0] }, select: { status: true, lockVersion: true },
    })).toEqual({ status: "DRAFT", lockVersion: 0 });
    expect(await db.documentReviewTask.count({ where: { organizationId: org.id } })).toBe(0);
    // Positive-path submission persists review tasks, approval separation and audit atomically.
    const reviewer = await db.user.create({ data: {
      organizationId: org.id, email: "fixture-reviewer@example.invalid",
      firstName: "Synthetic", lastName: "Reviewer", status: "ACTIVE",
    } });
    const finalApprover = await db.user.create({ data: {
      organizationId: org.id, email: "fixture-approver@example.invalid",
      firstName: "Synthetic", lastName: "Approver", status: "ACTIVE",
    } });
    const reviewPermission = await db.permission.upsert({
      where: { key: "document.review" }, update: {},
      create: { key: "document.review" },
    });
    const approvalPermission = await db.permission.upsert({
      where: { key: "document.approve" }, update: {},
      create: { key: "document.approve" },
    });
    const reviewRole = await db.role.create({ data: {
      organizationId: org.id, name: "Synthetic reviewer",
    } });
    const approvalRole = await db.role.create({ data: {
      organizationId: org.id, name: "Synthetic approver",
    } });
    await db.rolePermission.createMany({ data: [
      { roleId: reviewRole.id, permissionId: reviewPermission.id },
      { roleId: approvalRole.id, permissionId: approvalPermission.id },
    ] });
    await db.userRole.createMany({ data: [
      { organizationId: org.id, userId: reviewer.id, roleId: reviewRole.id },
      { organizationId: org.id, userId: finalApprover.id, roleId: approvalRole.id },
    ] });
    await db.workflowDefinition.create({ data: {
      organizationId: org.id, key: "document-approval", version: 1,
      name: "Synthetic document approval", active: true, definition: {},
    } });
    const dueAt = new Date(Date.now() + 7 * 86_400_000);
    const submitted = await service.transition(submitter, {
      organizationId: org.id, versionId: ids[0], command: "SUBMIT",
      expectedLockVersion: 0, assigneeUserIds: [reviewer.id],
      approverUserId: finalApprover.id, dueAt,
      comment: "Synthetic review assignment",
    });
    expect(submitted).toMatchObject({ status: "IN_REVIEW", lockVersion: 1 });
    expect(await db.documentVersion.findUniqueOrThrow({
      where: { id: ids[0] }, select: { status: true, lockVersion: true },
    })).toEqual({ status: "IN_REVIEW", lockVersion: 1 });
    const workflow = await db.workflowInstance.findFirstOrThrow({
      where: { organizationId: org.id, entityId: ids[0] },
    });
    expect(workflow.state).toBe("REVIEW");
    const tasks = await db.workflowTask.findMany({
      where: { organizationId: org.id, workflowInstanceId: workflow.id },
    });
    expect(tasks).toHaveLength(2);
    expect(tasks).toEqual(expect.arrayContaining([
      expect.objectContaining({ stepKey: "REVIEW_1", assigneeUserId: reviewer.id, status: "IN_PROGRESS" }),
      expect.objectContaining({ stepKey: "APPROVAL", assigneeUserId: finalApprover.id, status: "PENDING" }),
    ]));
    expect(await db.notificationOutbox.count({
      where: { organizationId: org.id, recipientUserId: reviewer.id },
    })).toBe(1);
    const submitAudit = await db.auditEvent.findFirstOrThrow({
      where: { organizationId: org.id, entityId: ids[0], action: "DOCUMENT_VERSION_SUBMIT" },
    });
    expect(submitAudit.actorUserId).toBe(actor.id);
    expect(submitAudit.metadata).toMatchObject({
      from: "DRAFT", to: "IN_REVIEW", approverUserId: finalApprover.id,
    });
    await expect(service.transition(submitter, {
      organizationId: org.id, versionId: ids[0], command: "SUBMIT",
      expectedLockVersion: 0, approverUserId: finalApprover.id,
    })).rejects.toThrow("The document version changed; reload before retrying");
    expect(await db.workflowInstance.count({ where: { organizationId: org.id } })).toBe(1);
    // A submitted version is not yet approved: publication is forbidden
    // even for an otherwise authorized publisher.
    await expect(service.transition(earlyPublisher, {
      organizationId: org.id, versionId: ids[0],
      command: "MAKE_EFFECTIVE", expectedLockVersion: 1,
    })).rejects.toThrow("Invalid document transition: IN_REVIEW cannot MAKE_EFFECTIVE");
    expect(await db.documentVersion.findUniqueOrThrow({
      where: { id: ids[0] }, select: { status: true, lockVersion: true },
    })).toEqual({ status: "IN_REVIEW", lockVersion: 1 });
    expect(await db.documentReviewTask.count({ where: { organizationId: org.id } })).toBe(0);
    // Signing before the review task advances to APPROVAL must roll back every write.
    const pendingSignature = {
      organizationId: org.id,
      signerUserId: finalApprover.id,
      documentId: submitted.documentId,
      documentVersionId: ids[0],
      revisionLabel: manifest.documents[0].revision,
      contentHash: versions.find((version) => version.id === ids[0])!.contentHash,
      signedAt: new Date(),
    };
    await expect(new PrismaApprovalSignatureStore().commitApproval({
      ...pendingSignature,
      expectedLockVersion: 1,
      payloadHash: hashApprovalPayload(pendingSignature),
      authenticationValidUntil: new Date(Date.now() + 300_000),
    })).rejects.toThrow("An active review workflow is required");
    expect(await db.documentVersion.findUniqueOrThrow({
      where: { id: ids[0] }, select: { status: true, lockVersion: true },
    })).toEqual({ status: "IN_REVIEW", lockVersion: 1 });
    expect(await db.electronicSignature.count({ where: { organizationId: org.id } })).toBe(0);
    expect(await db.authenticationEvent.count({ where: { organizationId: org.id } })).toBe(0);
    expect(await db.auditEvent.count({
      where: { organizationId: org.id, action: "DOCUMENT_VERSION_APPROVED_WITH_SIGNATURE" },
    })).toBe(0);
    // Complete review through the real authorization, service and Prisma
    // transaction path rather than directly manipulating workflow rows.
    const reviewerContext: AuthorizationContext = {
      userId: reviewer.id, organizationId: org.id, userState: "ACTIVE",
      grants: [{ permission: "document.review", scopeType: "ORGANIZATION", scopeId: null }],
    };
    const reviewService = new WorkflowReviewService(new PrismaWorkflowReviewStore());
    const reviewTask = tasks.find((task) => task.stepKey === "REVIEW_1");
    expect(reviewTask).toBeDefined();
    const reviewDecision = {
      organizationId: org.id, taskId: reviewTask!.id,
      decision: "ACCEPT" as const, comment: "Synthetic reviewer accepted the controlled document",
    };
    // Snapshot the actionable task and workflow before unauthorized attempts.
    // A denial must not complete the task, advance approval, or append audit.
    const readReviewState = async () => ({
      task: await db.workflowTask.findUniqueOrThrow({
        where: { id: reviewTask!.id },
        select: { status: true, decision: true, comments: true },
      }),
      workflow: await db.workflowInstance.findUniqueOrThrow({
        where: { id: workflow.id }, select: { state: true, status: true },
      }),
      orgAudits: await db.auditEvent.count({ where: { organizationId: org.id } }),
      otherAudits: await db.auditEvent.count({ where: { organizationId: otherOrg.id } }),
      orgNotifications: await db.notificationOutbox.count({ where: { organizationId: org.id } }),
      otherNotifications: await db.notificationOutbox.count({ where: { organizationId: otherOrg.id } }),
    });
    const reviewStateBeforeDenials = await readReviewState();
    // Final approval permission does not confer technical review authority.
    const approverOnlyContext: AuthorizationContext = {
      userId: finalApprover.id, organizationId: org.id, userState: "ACTIVE",
      grants: [{ permission: "document.approve", scopeType: "ORGANIZATION", scopeId: null }],
    };
    await expect(reviewService.decide(approverOnlyContext, reviewDecision))
      .rejects.toThrow("Access denied");
    expect(await readReviewState()).toEqual(reviewStateBeforeDenials);
    await expect(reviewService.decide({
      ...reviewerContext, grants: [],
    }, reviewDecision)).rejects.toThrow("Access denied");
    await expect(reviewService.decide({
      ...reviewerContext, organizationId: otherOrg.id,
    }, reviewDecision)).rejects.toThrow("Access denied");
    await expect(reviewService.decide(reviewerContext, {
      ...reviewDecision, comment: " ",
    })).rejects.toThrow("A reviewer comment is required");
    expect(await readReviewState()).toEqual(reviewStateBeforeDenials);

    expect(await reviewService.decide(reviewerContext, reviewDecision))
      .toEqual({ result: "AWAITING_APPROVAL" });
    expect(await db.workflowTask.findUniqueOrThrow({
      where: { id: reviewTask!.id },
      select: { status: true, decision: true, comments: true },
    })).toEqual({
      status: "COMPLETED", decision: "ACCEPT", comments: reviewDecision.comment,
    });
    expect(await db.workflowTask.count({
      where: {
        organizationId: org.id, workflowInstanceId: workflow.id,
        stepKey: "APPROVAL", status: "IN_PROGRESS",
      },
    })).toBe(1);
    expect(await db.workflowInstance.findUniqueOrThrow({
      where: { id: workflow.id }, select: { state: true, status: true },
    })).toEqual({ state: "APPROVAL", status: "ACTIVE" });
    expect(await db.auditEvent.count({
      where: {
        organizationId: org.id, entityId: ids[0],
        action: "DOCUMENT_REVIEW_STAGES_COMPLETED",
      },
    })).toBe(1);
    await expect(reviewService.decide(reviewerContext, reviewDecision))
      .rejects.toThrow("The review task is no longer actionable");
    // Governed correction regression: preserve the completed first review,
    // cancel only the mistaken final review, and activate existing approval.
    const mistakenReviewer = await db.user.create({ data: {
      organizationId: org.id, email: "fixture-mistaken-reviewer@example.invalid",
      firstName: "Synthetic", lastName: "Mistaken", status: "ACTIVE",
    } });
    await db.userRole.create({ data: {
      organizationId: org.id, userId: mistakenReviewer.id, roleId: reviewRole.id,
    } });
    const correctionSubmission = await service.transition(submitter, {
      organizationId: org.id, versionId: ids[2], command: "SUBMIT",
      expectedLockVersion: 0,
      assigneeUserIds: [reviewer.id, mistakenReviewer.id],
      approverUserId: finalApprover.id, dueAt,
      comment: "Synthetic two-stage correction regression",
    });
    expect(correctionSubmission.status).toBe("IN_REVIEW");
    const correctionWorkflow = await db.workflowInstance.findFirstOrThrow({
      where: { organizationId: org.id, entityId: ids[2] },
    });
    const correctionTasks = await db.workflowTask.findMany({
      where: { organizationId: org.id, workflowInstanceId: correctionWorkflow.id },
    });
    const firstStage = correctionTasks.find((task) => task.stepKey === "REVIEW_1")!;
    const mistakenStage = correctionTasks.find((task) => task.stepKey === "REVIEW_2")!;
    const approvalStage = correctionTasks.find((task) => task.stepKey === "APPROVAL")!;
    expect(await reviewService.decide(reviewerContext, {
      organizationId: org.id, taskId: firstStage.id,
      decision: "ACCEPT", comment: "Verified technical review remains immutable",
    })).toEqual({ result: "NEXT_REVIEW" });
    const managerContext: AuthorizationContext = {
      userId: actor.id, organizationId: org.id, userState: "ACTIVE",
      grants: [{ permission: "document.review.manage", scopeType: "ORGANIZATION", scopeId: null }],
    };
    const correction = {
      organizationId: org.id, taskId: mistakenStage.id,
      reason: "Synthetic accidental second reviewer",
    };
    await expect(reviewService.correctLastReview({
      ...managerContext, grants: [],
    }, correction)).rejects.toThrow("Access denied");
    await expect(reviewService.correctLastReview({
      ...managerContext, organizationId: otherOrg.id,
    }, correction)).rejects.toThrow("Access denied");
    expect(await reviewService.correctLastReview(managerContext, correction))
      .toEqual({ result: "AWAITING_APPROVAL" });
    expect(await db.workflowTask.findUniqueOrThrow({
      where: { id: firstStage.id },
      select: { status: true, decision: true, comments: true },
    })).toEqual({
      status: "COMPLETED", decision: "ACCEPT",
      comments: "Verified technical review remains immutable",
    });
    expect(await db.workflowTask.findUniqueOrThrow({
      where: { id: mistakenStage.id }, select: { status: true },
    })).toEqual({ status: "CANCELLED" });
    expect(await db.workflowTask.findUniqueOrThrow({
      where: { id: approvalStage.id }, select: { status: true, assigneeUserId: true },
    })).toEqual({ status: "IN_PROGRESS", assigneeUserId: finalApprover.id });
    expect(await db.workflowInstance.findUniqueOrThrow({
      where: { id: correctionWorkflow.id }, select: { state: true },
    })).toEqual({ state: "APPROVAL" });
    const correctionAudit = await db.auditEvent.findFirstOrThrow({
      where: {
        organizationId: org.id, entityId: ids[2],
        action: "DOCUMENT_REVIEW_ASSIGNMENT_CORRECTED",
      },
    });
    expect(correctionAudit).toMatchObject({
      actorUserId: actor.id, reason: correction.reason,
    });
    expect(correctionAudit.metadata).toMatchObject({
      cancelledTaskId: mistakenStage.id,
      activatedApprovalTaskId: approvalStage.id,
    });
    // Correction must enqueue exactly one approval notification for the existing approver.
    const correctedApprovalNotifications = await db.notificationOutbox.findMany({
      where: {
        organizationId: org.id,
        recipientUserId: finalApprover.id,
        eventKey: `document-approval-ready:corrected:${approvalStage.id}`,
      },
      select: { templateKey: true, payload: true },
    });
    expect(correctedApprovalNotifications).toHaveLength(1);
    expect(correctedApprovalNotifications[0]).toMatchObject({
      templateKey: "DOCUMENT_APPROVAL_ASSIGNED",
      payload: { documentVersionId: ids[2], taskId: approvalStage.id },
    });
    expect(await db.notificationOutbox.count({
      where: {
        organizationId: otherOrg.id,
        eventKey: `document-approval-ready:corrected:${approvalStage.id}`,
      },
    })).toBe(0);
    await expect(reviewService.correctLastReview(managerContext, correction))
      .rejects.toThrow("The review task is no longer actionable");
    expect(await db.auditEvent.count({ where: {
      organizationId: org.id, entityId: ids[2],
      action: "DOCUMENT_REVIEW_ASSIGNMENT_CORRECTED",
    } })).toBe(1);
    // A completed correction cannot be overwritten by a late review decision.
    await expect(reviewService.decide({
      ...reviewerContext, userId: mistakenReviewer.id,
    }, {
      organizationId: org.id, taskId: mistakenStage.id,
      decision: "ACCEPT", comment: "Late conflicting decision",
    })).rejects.toThrow("The review task is no longer actionable");
    expect(await db.workflowTask.findUniqueOrThrow({
      where: { id: firstStage.id }, select: { status: true },
    })).toEqual({ status: "COMPLETED" });
    // Concurrent correction and reviewer decision must not both succeed.
    const concurrentSubmitted = await service.transition(submitter, {
      organizationId: org.id, versionId: ids[3], command: "SUBMIT",
      expectedLockVersion: 0,
      assigneeUserIds: [reviewer.id, mistakenReviewer.id],
      approverUserId: finalApprover.id, dueAt,
      comment: "Concurrent correction regression",
    });
    expect(concurrentSubmitted.status).toBe("IN_REVIEW");
    const concurrentWorkflow = await db.workflowInstance.findFirstOrThrow({
      where: { organizationId: org.id, entityId: ids[3] },
    });
    const concurrentTasks = await db.workflowTask.findMany({
      where: { organizationId: org.id, workflowInstanceId: concurrentWorkflow.id },
    });
    const concurrentFirst = concurrentTasks.find((task) => task.stepKey === "REVIEW_1")!;
    const concurrentSecond = concurrentTasks.find((task) => task.stepKey === "REVIEW_2")!;
    expect(await reviewService.decide(reviewerContext, {
      organizationId: org.id, taskId: concurrentFirst.id,
      decision: "ACCEPT", comment: "First stage completed before race",
    })).toEqual({ result: "NEXT_REVIEW" });
    const competing = await Promise.allSettled([
      reviewService.correctLastReview(managerContext, {
        organizationId: org.id, taskId: concurrentSecond.id,
        reason: "Competing correction",
      }),
      reviewService.decide({
        ...reviewerContext, userId: mistakenReviewer.id,
      }, {
        organizationId: org.id, taskId: concurrentSecond.id,
        decision: "ACCEPT", comment: "Competing reviewer decision",
      }),
    ]);
    const succeeded = competing.filter((result) =>
      result.status === "fulfilled" && result.value.result === "AWAITING_APPROVAL"
    );
    expect(succeeded).toHaveLength(1);
    const concurrentSecondAfter = await db.workflowTask.findUniqueOrThrow({
      where: { id: concurrentSecond.id }, select: { status: true },
    });
    expect(["CANCELLED", "COMPLETED"]).toContain(concurrentSecondAfter.status);
    expect(await db.workflowTask.count({ where: {
      organizationId: org.id, workflowInstanceId: concurrentWorkflow.id,
      stepKey: "APPROVAL", status: "IN_PROGRESS",
    } })).toBe(1);
    expect(await db.auditEvent.count({ where: {
      organizationId: org.id, entityId: ids[3],
      action: { in: ["DOCUMENT_REVIEW_ASSIGNMENT_CORRECTED", "DOCUMENT_REVIEW_STAGES_COMPLETED"] },
    } })).toBe(1);
    // The real service must verify the signer password and explicit signature
    // confirmation before the Prisma store is allowed to persist approval.
    const signingPassword = "Synthetic-approval-password-2026!";
    await db.credential.create({ data: {
      organizationId: org.id, userId: finalApprover.id,
      passwordHash: hashPassword(signingPassword),
    } });
    const signatureService = new ApprovalSignatureService(new PrismaApprovalSignatureStore());
    const signingContext: AuthorizationContext = {
      userId: finalApprover.id, organizationId: org.id, userState: "ACTIVE",
      grants: [{ permission: "document.approve", scopeType: "ORGANIZATION", scopeId: null }],
    };
    // Reviewer-only permissions must never authorize a final approval,
    // even when the caller supplies the document version and a fixture password.
    const signaturesBeforeReviewerDenial = await db.electronicSignature.count({
      where: { organizationId: org.id },
    });
    const approvalAuditsBeforeReviewerDenial = await db.auditEvent.count({
      where: { organizationId: org.id, entityId: ids[0],
        action: "DOCUMENT_VERSION_APPROVED_WITH_SIGNATURE" },
    });
    await expect(signatureService.signApproval(reviewerContext, {
      organizationId: org.id, versionId: ids[0], expectedLockVersion: 1,
      password: signingPassword, confirmed: true,
    })).rejects.toThrow("Access denied");
    expect(await db.electronicSignature.count({
      where: { organizationId: org.id },
    })).toBe(signaturesBeforeReviewerDenial);
    expect(await db.auditEvent.count({
      where: { organizationId: org.id, entityId: ids[0],
        action: "DOCUMENT_VERSION_APPROVED_WITH_SIGNATURE" },
    })).toBe(approvalAuditsBeforeReviewerDenial);
    expect(await db.documentVersion.findUniqueOrThrow({
      where: { id: ids[0] }, select: { status: true, lockVersion: true },
    })).toEqual({ status: "IN_REVIEW", lockVersion: 1 });
    await expect(signatureService.signApproval(signingContext, {
      organizationId: org.id, versionId: ids[0], expectedLockVersion: 1,
      password: signingPassword, confirmed: false,
    })).rejects.toThrow("Signature meaning must be confirmed");
    await expect(signatureService.signApproval(signingContext, {
      organizationId: org.id, versionId: ids[0], expectedLockVersion: 1,
      password: "Incorrect-synthetic-password", confirmed: true,
    })).rejects.toThrow("Reauthentication failed");
    expect(await db.electronicSignature.count({ where: { organizationId: org.id } })).toBe(0);
    expect(await db.authenticationEvent.count({
      where: { organizationId: org.id, outcome: "FAILURE" },
    })).toBe(1);
    await expect(signatureService.signApproval({
      ...signingContext, organizationId: otherOrg.id,
    }, {
      organizationId: org.id, versionId: ids[0], expectedLockVersion: 1,
      password: signingPassword, confirmed: true,
    })).rejects.toThrow("Access denied");
    const signedAt = new Date();
    const approvalPayload = { ...pendingSignature, signedAt };
    const payloadHash = hashApprovalPayload(approvalPayload);
    const approved = await signatureService.signApproval(signingContext, {
      organizationId: org.id, versionId: ids[0], expectedLockVersion: 1,
      password: signingPassword, confirmed: true,
    });
    expect(approved?.signatureId).toBeTruthy();
    expect(await db.documentVersion.findUniqueOrThrow({
      where: { id: ids[0] }, select: { status: true, lockVersion: true },
    })).toEqual({ status: "APPROVED", lockVersion: 2 });
    const signature = await db.electronicSignature.findFirstOrThrow({
      where: { organizationId: org.id, documentVersionId: ids[0] },
    });
    expect(signature).toMatchObject({
      id: approved.signatureId, signerUserId: finalApprover.id,
      workflowInstanceId: workflow.id, meaning: "APPROVED",
    });
    const auth = await db.authenticationEvent.findUniqueOrThrow({
      where: { id: signature.authenticationEventId },
    });
    expect(auth).toMatchObject({
      organizationId: org.id, userId: finalApprover.id,
      eventType: "REAUTHENTICATION", outcome: "SUCCESS",
    });
    const approvalAudit = await db.auditEvent.findFirstOrThrow({
      where: { organizationId: org.id, entityId: ids[0], action: "DOCUMENT_VERSION_APPROVED_WITH_SIGNATURE" },
    });
    expect(approvalAudit.actorUserId).toBe(finalApprover.id);
    expect(approvalAudit.metadata).toMatchObject({
      signatureId: signature.id, authenticationEventId: auth.id, payloadHash: signature.payloadHash,
    });
    expect(await db.workflowInstance.findUniqueOrThrow({
      where: { id: workflow.id }, select: { state: true, status: true },
    })).toMatchObject({ state: "APPROVED", status: "COMPLETED" });
    expect(await db.workflowTask.count({
      where: { organizationId: org.id, workflowInstanceId: workflow.id, status: "COMPLETED" },
    })).toBe(2);
    // Service-level replay must be rejected before attempting another signature.
    await expect(signatureService.signApproval(signingContext, {
      organizationId: org.id, versionId: ids[0], expectedLockVersion: 1,
      password: signingPassword, confirmed: true,
    })).rejects.toThrow("Document is not awaiting approval");
    await expect(signatureService.signApproval(signingContext, {
      organizationId: org.id, versionId: ids[0], expectedLockVersion: 2,
      password: signingPassword, confirmed: true,
    })).rejects.toThrow("Document is not awaiting approval");
    // A different tenant's signer cannot read or sign the approved document.
    await expect(signatureService.signApproval({
      ...signingContext, organizationId: otherOrg.id,
    }, {
      organizationId: otherOrg.id, versionId: ids[0], expectedLockVersion: 2,
      password: signingPassword, confirmed: true,
    })).rejects.toThrow("Access denied");
    expect(await db.electronicSignature.count({
      where: { organizationId: org.id, documentVersionId: ids[0] },
    })).toBe(1);
    // A duplicate approval must not create another signature or authentication event.
    expect(await new PrismaApprovalSignatureStore().commitApproval({
      ...approvalPayload, expectedLockVersion: 1, payloadHash,
      authenticationValidUntil: new Date(signedAt.getTime() + 300_000),
    })).toBeNull();
    expect(await db.electronicSignature.count({ where: { organizationId: org.id } })).toBe(1);
    expect(await db.authenticationEvent.count({ where: { organizationId: org.id } })).toBe(2);
    // Effective publication requires a configured review interval; failed
    // publication must not change document state or create a review task.
    const effectiveContext: AuthorizationContext = {
      userId: actor.id, organizationId: org.id, userState: "ACTIVE",
      grants: [{ permission: "document.make_effective", scopeType: "ORGANIZATION", scopeId: null }],
    };
    const publishedEvents: Array<{ eventName: string; eventId: string }> = [];
    const effectiveService = new DocumentCommandService(
      new PrismaDocumentLifecycleStore(), () => new Date(),
      async (event) => { publishedEvents.push({ eventName: event.eventName, eventId: event.eventId }); return []; },
    );
    await expect(effectiveService.transition(effectiveContext, {
      organizationId: org.id, versionId: ids[0],
      command: "MAKE_EFFECTIVE", expectedLockVersion: 2,
    })).rejects.toThrow("A positive review interval is required");
    expect(await db.documentVersion.findUniqueOrThrow({
      where: { id: ids[0] }, select: { status: true, lockVersion: true },
    })).toEqual({ status: "APPROVED", lockVersion: 2 });
    expect(await db.documentReviewTask.count({ where: { organizationId: org.id } })).toBe(0);
    expect(publishedEvents).toHaveLength(0);
    // Publication authorization and tenant boundaries must be enforced before
    // any version mutation or outbound publication event.
    await expect(effectiveService.transition({
      ...effectiveContext, grants: [],
    }, {
      organizationId: org.id, versionId: ids[0],
      command: "MAKE_EFFECTIVE", expectedLockVersion: 2,
    })).rejects.toThrow("Access denied");
    await expect(effectiveService.transition({
      ...effectiveContext, organizationId: otherOrg.id,
    }, {
      organizationId: org.id, versionId: ids[0],
      command: "MAKE_EFFECTIVE", expectedLockVersion: 2,
    })).rejects.toThrow("Access denied");
    expect(publishedEvents).toHaveLength(0);
    expect(await db.documentVersion.findUniqueOrThrow({
      where: { id: ids[0] }, select: { status: true, lockVersion: true },
    })).toEqual({ status: "APPROVED", lockVersion: 2 });
    await db.documentType.update({ where: { id: type.id }, data: { reviewMonths: 12 } });
    const effective = await effectiveService.transition(effectiveContext, {
      organizationId: org.id, versionId: ids[0],
      command: "MAKE_EFFECTIVE", expectedLockVersion: 2,
    });
    expect(effective).toMatchObject({ status: "EFFECTIVE", lockVersion: 3 });
    const effectiveVersion = await db.documentVersion.findUniqueOrThrow({
      where: { id: ids[0] },
    });
    expect(effectiveVersion.status).toBe("EFFECTIVE");
    expect(effectiveVersion.effectiveAt).toBeInstanceOf(Date);
    expect(effectiveVersion.reviewDueAt).toBeInstanceOf(Date);
    expect(await db.document.findUniqueOrThrow({
      where: { id: submitted.documentId }, select: { currentVersionId: true, lifecycleState: true },
    })).toMatchObject({ currentVersionId: ids[0], lifecycleState: "ACTIVE" });
    expect(await db.documentReviewTask.count({
      where: { organizationId: org.id, documentVersionId: ids[0], status: "PENDING" },
    })).toBe(1);
    expect(await db.auditEvent.count({
      where: { organizationId: org.id, entityId: ids[0], action: "DOCUMENT_VERSION_MAKE_EFFECTIVE" },
    })).toBe(1);
    expect(publishedEvents).toEqual([{
      eventName: "document.effective", eventId: `document.effective:${ids[0]}`,
    }]);
    await expect(effectiveService.transition(effectiveContext, {
      organizationId: org.id, versionId: ids[0],
      command: "MAKE_EFFECTIVE", expectedLockVersion: 2,
    })).rejects.toThrow("The document version changed; reload before retrying");
    expect(publishedEvents).toHaveLength(1);
    // Successor revisions must be created only from the current effective
    // version, remain drafts, and preserve the published original.
    const revisionContext: AuthorizationContext = {
      userId: actor.id, organizationId: org.id, userState: "ACTIVE",
      grants: [{ permission: "document.revise", scopeType: "ORGANIZATION", scopeId: null }],
    };
    const revisionText = "SYNTHETIC DEMONSTRATION ONLY — NOT FOR LABORATORY USE\\nRevised controlled procedure.";
    const revisionInput = {
      organizationId: org.id, sourceVersionId: ids[0],
      revisionLabel: "2.0",
      contentText: revisionText,
      contentHash: createHash("sha256").update(revisionText).digest("hex"),
      changeSummary: "Synthetic revision demonstration",
    };
    await expect(service.createRevision({
      ...revisionContext, grants: [],
    }, revisionInput)).rejects.toThrow("Access denied");
    await expect(service.createRevision({
      ...revisionContext, organizationId: otherOrg.id,
    }, revisionInput)).rejects.toThrow("Access denied");
    const successor = await service.createRevision(revisionContext, revisionInput);
    expect(successor).toMatchObject({
      organizationId: org.id, documentId: submitted.documentId,
      versionNumber: 2, revisionLabel: "2.0", status: "DRAFT",
      contentHash: revisionInput.contentHash,
    });
    expect(await db.document.findUniqueOrThrow({
      where: { id: submitted.documentId },
      select: { currentVersionId: true, lifecycleState: true },
    })).toEqual({ currentVersionId: ids[0], lifecycleState: "ACTIVE" });
    expect(await db.documentVersion.findUniqueOrThrow({
      where: { id: ids[0] }, select: { status: true, lockVersion: true },
    })).toEqual({ status: "EFFECTIVE", lockVersion: 3 });
    const successorAudit = await db.auditEvent.findFirstOrThrow({
      where: {
        organizationId: org.id, entityId: successor.id,
        action: "DOCUMENT_SUCCESSOR_REVISION_CREATED",
      },
    });
    expect(successorAudit.metadata).toMatchObject({
      documentId: submitted.documentId, sourceVersionId: ids[0],
      versionNumber: 2, revisionLabel: "2.0",
    });
    await expect(service.createRevision(revisionContext, revisionInput))
      .rejects.toThrow("Complete the existing in-process revision first");
    expect(await db.documentVersion.count({
      where: { organizationId: org.id, documentId: submitted.documentId },
    })).toBe(2);
    // Retirement is restricted, requires a reason, and atomically clears the
    // active pointer and cancels the pending periodic-review task.
    const retireContext: AuthorizationContext = {
      userId: actor.id, organizationId: org.id, userState: "ACTIVE",
      grants: [{ permission: "document.retire", scopeType: "ORGANIZATION", scopeId: null }],
    };
    await expect(effectiveService.transition({
      ...retireContext, grants: [],
    }, {
      organizationId: org.id, versionId: ids[0],
      command: "RETIRE", expectedLockVersion: 3, reason: "Synthetic retirement",
    })).rejects.toThrow("Access denied");
    await expect(effectiveService.transition({
      ...retireContext, organizationId: otherOrg.id,
    }, {
      organizationId: org.id, versionId: ids[0],
      command: "RETIRE", expectedLockVersion: 3, reason: "Synthetic retirement",
    })).rejects.toThrow("Access denied");
    await expect(effectiveService.transition(retireContext, {
      organizationId: org.id, versionId: ids[0],
      command: "RETIRE", expectedLockVersion: 3,
    })).rejects.toThrow("A retirement reason is required");
    expect(await db.documentReviewTask.count({
      where: { organizationId: org.id, documentVersionId: ids[0], status: "PENDING" },
    })).toBe(1);
    expect(await db.documentVersion.findUniqueOrThrow({
      where: { id: ids[0] }, select: { status: true, lockVersion: true },
    })).toEqual({ status: "EFFECTIVE", lockVersion: 3 });
    const retired = await effectiveService.transition(retireContext, {
      organizationId: org.id, versionId: ids[0],
      command: "RETIRE", expectedLockVersion: 3, reason: "Synthetic retirement",
    });
    expect(retired).toMatchObject({ status: "RETIRED", lockVersion: 4 });
    expect(await db.document.findUniqueOrThrow({
      where: { id: submitted.documentId },
      select: { currentVersionId: true, lifecycleState: true },
    })).toEqual({ currentVersionId: null, lifecycleState: "RETIRED" });
    expect(await db.documentReviewTask.count({
      where: { organizationId: org.id, documentVersionId: ids[0], status: "CANCELLED" },
    })).toBe(1);
    const retireAudit = await db.auditEvent.findFirstOrThrow({
      where: { organizationId: org.id, entityId: ids[0], action: "DOCUMENT_VERSION_RETIRE" },
    });
    expect(retireAudit).toMatchObject({
      actorUserId: actor.id, reason: "Synthetic retirement",
    });
    expect(retireAudit.metadata).toMatchObject({ from: "EFFECTIVE", to: "RETIRED" });
    await expect(effectiveService.transition(retireContext, {
      organizationId: org.id, versionId: ids[0],
      command: "RETIRE", expectedLockVersion: 3, reason: "Replay",
    })).rejects.toThrow("The document version changed; reload before retrying");
    expect(await db.auditEvent.count({
      where: { organizationId: org.id, entityId: ids[0], action: "DOCUMENT_VERSION_RETIRE" },
    })).toBe(1);
    expect(publishedEvents).toHaveLength(1);
    // Retired source versions are no longer eligible for successor creation.
    // A pre-existing draft remains historical work, but cannot be published
    // directly or used to create another successor.
    await expect(service.createRevision(revisionContext, revisionInput))
      .rejects.toThrow("The current effective version is required to create a successor revision");
    await expect(service.createRevision(revisionContext, {
      ...revisionInput, sourceVersionId: successor.id,
    })).rejects.toThrow("The current effective version is required to create a successor revision");
    expect(await db.documentVersion.findUniqueOrThrow({
      where: { id: successor.id },
      select: { status: true, versionNumber: true, documentId: true },
    })).toEqual({
      status: "DRAFT", versionNumber: 2, documentId: submitted.documentId,
    });
    expect(await db.documentVersion.count({
      where: { organizationId: org.id, documentId: submitted.documentId },
    })).toBe(2);
    expect(await db.auditEvent.count({
      where: { organizationId: org.id, action: "DOCUMENT_SUCCESSOR_REVISION_CREATED" },
    })).toBe(1);
    // End-to-end supersession: only the original published source is seeded;
    // create the replacement through the real revision, review and signature services.
    const supersessionSource = await db.documentVersion.findUniqueOrThrow({
      where: { id: ids[1] },
    });
    await db.documentVersion.update({
      where: { id: ids[1] },
      data: { status: "EFFECTIVE", lockVersion: 3, effectiveAt: new Date() },
    });
    await db.document.update({
      where: { id: supersessionSource.documentId },
      data: { currentVersionId: ids[1], lifecycleState: "ACTIVE" },
    });
    const supersessionText = "SYNTHETIC — DEMONSTRATION ONLY — NOT FOR LABORATORY USE\\nReplacement revision.";
    const supersessionSuccessor = await service.createRevision(revisionContext, {
      organizationId: org.id, sourceVersionId: ids[1],
      revisionLabel: "2.0", contentText: supersessionText,
      contentHash: createHash("sha256").update(supersessionText).digest("hex"),
      changeSummary: "Synthetic successor with complete approval ceremony",
    });
    expect(supersessionSuccessor).toMatchObject({
      status: "DRAFT", versionNumber: 2, lockVersion: 0,
    });
    expect(await service.transition(submitter, {
      organizationId: org.id, versionId: supersessionSuccessor.id,
      command: "SUBMIT", expectedLockVersion: 0,
      assigneeUserIds: [reviewer.id], approverUserId: finalApprover.id,
      dueAt, comment: "Review synthetic replacement",
    })).toMatchObject({ status: "IN_REVIEW", lockVersion: 1 });
    const replacementReview = await db.workflowTask.findFirstOrThrow({
      where: {
        organizationId: org.id, stepKey: "REVIEW_1",
        workflow: { entityId: supersessionSuccessor.id },
      },
    });
    expect(await reviewService.decide(reviewerContext, {
      organizationId: org.id, taskId: replacementReview.id,
      decision: "ACCEPT", comment: "Replacement reviewed and accepted",
    })).toEqual({ result: "AWAITING_APPROVAL" });
    const replacementApproval = await signatureService.signApproval(signingContext, {
      organizationId: org.id, versionId: supersessionSuccessor.id,
      expectedLockVersion: 1, password: signingPassword, confirmed: true,
    });
    expect(replacementApproval.signatureId).toBeTruthy();
    expect(await db.documentVersion.findUniqueOrThrow({
      where: { id: supersessionSuccessor.id },
      select: { status: true, lockVersion: true },
    })).toEqual({ status: "APPROVED", lockVersion: 2 });
    expect(await db.electronicSignature.count({
      where: { organizationId: org.id, documentVersionId: supersessionSuccessor.id },
    })).toBe(1);
    const publishedBeforeSupersession = publishedEvents.length;
    const publishedSuccessor = await effectiveService.transition(effectiveContext, {
      organizationId: org.id, versionId: supersessionSuccessor.id,
      command: "MAKE_EFFECTIVE", expectedLockVersion: 2,
    });
    expect(publishedSuccessor).toMatchObject({ status: "EFFECTIVE", lockVersion: 3 });
    const previousPublishedVersion = await db.documentVersion.findUniqueOrThrow({
      where: { id: ids[1] },
      select: { status: true, lockVersion: true, supersededAt: true },
    });
    expect(previousPublishedVersion).toMatchObject({
      status: "SUPERSEDED", lockVersion: 4,
    });
    expect(previousPublishedVersion.supersededAt).toBeInstanceOf(Date);
    expect(await db.document.findUniqueOrThrow({
      where: { id: supersessionSource.documentId },
      select: { currentVersionId: true, lifecycleState: true },
    })).toEqual({
      currentVersionId: supersessionSuccessor.id, lifecycleState: "ACTIVE",
    });
    expect(await db.documentVersion.findUniqueOrThrow({
      where: { id: supersessionSuccessor.id },
      select: { status: true, lockVersion: true },
    })).toEqual({ status: "EFFECTIVE", lockVersion: 3 });
    expect(await db.documentReviewTask.count({
      where: {
        organizationId: org.id, documentVersionId: supersessionSuccessor.id,
        status: "PENDING",
      },
    })).toBe(1);
    expect(await db.auditEvent.count({
      where: {
        organizationId: org.id, entityId: supersessionSuccessor.id,
        action: "DOCUMENT_VERSION_MAKE_EFFECTIVE",
      },
    })).toBe(1);
    expect(publishedEvents).toHaveLength(publishedBeforeSupersession + 1);
    await expect(effectiveService.transition(effectiveContext, {
      organizationId: org.id, versionId: supersessionSuccessor.id,
      command: "MAKE_EFFECTIVE", expectedLockVersion: 2,
    })).rejects.toThrow("The document version changed; reload before retrying");
    expect(publishedEvents).toHaveLength(publishedBeforeSupersession + 1);
    // The superseded version is immutable through the public lifecycle API;
    // neither a second publication nor retirement may rewrite its history.
    await expect(effectiveService.transition(effectiveContext, {
      organizationId: org.id, versionId: ids[1],
      command: "MAKE_EFFECTIVE", expectedLockVersion: 4,
    })).rejects.toThrow("Invalid document transition");
    await expect(effectiveService.transition(retireContext, {
      organizationId: org.id, versionId: ids[1],
      command: "RETIRE", expectedLockVersion: 4,
      reason: "Attempt to retire superseded historical version",
    })).rejects.toThrow("Invalid document transition");
    expect(await db.documentVersion.findUniqueOrThrow({
      where: { id: ids[1] },
      select: { status: true, lockVersion: true, supersededAt: true },
    })).toEqual(previousPublishedVersion);
    expect(await db.document.findUniqueOrThrow({
      where: { id: supersessionSource.documentId },
      select: { currentVersionId: true, lifecycleState: true },
    })).toEqual({
      currentVersionId: supersessionSuccessor.id, lifecycleState: "ACTIVE",
    });
    expect(await db.auditEvent.count({
      where: {
        organizationId: org.id, entityId: ids[1],
        action: { in: ["DOCUMENT_VERSION_RETIRE", "DOCUMENT_VERSION_MAKE_EFFECTIVE"] },
      },
    })).toBe(0);
    expect(publishedEvents).toHaveLength(publishedBeforeSupersession + 1);
    // CI destroys this entire disposable PostgreSQL service after the job.
  }, 60000);
});
