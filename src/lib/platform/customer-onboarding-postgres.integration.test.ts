import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { NextRequest, type NextResponse } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as listInventory, POST as createMaterial } from "@/app/api/inventory/materials/route";
import { GET as listLaboratoryMethods } from "@/app/api/laboratory/tests-methods/route";
import { GET as listProficiencyPrograms } from "@/app/api/laboratory/proficiency-testing/route";
import { GET as listValidationProjects } from "@/app/api/laboratory/validation/route";
import { GET as readQaCapabilities } from "@/app/api/qa/capabilities/route";
import { GET as listManagementReviews } from "@/app/api/audits/management-reviews/route";
import { GET as clientBilling } from "@/app/api/billing/subscription/route";
import { GET as billingOverview } from "@/app/api/billing/overview/route";
import { GET as billingPaymentSettings } from "@/app/api/billing/payment/route";
import { GET as readAdministration } from "@/app/api/admin/route";
import { POST as administer } from "@/app/api/admin/commands/route";
import { GET as readBillingContactHistory } from "@/app/api/billing/contacts/history/route";
import { GET as readBillingContacts, PUT as saveBillingContacts } from "@/app/api/billing/contacts/route";
import { POST as submitQaPlan } from "@/app/api/qa/plans/route";
import { GET as readQaPlan } from "@/app/api/qa/plans/[planId]/route";
import { POST as createQaIndicator } from "@/app/api/qa/plans/[planId]/indicators/route";
import { GET as listQaMeasurements, POST as recordQaMeasurement } from "@/app/api/qa/indicators/[indicatorId]/measurements/route";
import { GET as readQaSchedule } from "@/app/api/qa/indicators/[indicatorId]/schedule/route";
import { POST as reviewQaObjective } from "@/app/api/qa/plans/[planId]/objectives/[objectiveId]/review/route";
import { POST as escalateQaMeasurement } from "@/app/api/qa/measurements/[measurementId]/quality-event/route";
import type { BillingContact } from "@/lib/billing/client-contact-input";
import { tenantRolePresets } from "@/lib/security/tenant-role-presets";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as startMfaEnrollment } from "@/app/api/auth/mfa/enroll/start/route";
import { POST as confirmMfaEnrollment } from "@/app/api/auth/mfa/enroll/confirm/route";
import { POST as verifyMfa } from "@/app/api/auth/mfa/verify/route";
import { POST as createCustomer } from "@/app/api/platform/customers/route";
import { GET as getOnboardingQueue } from "@/app/api/platform/customers/onboarding-queue/route";
import { CustomerAccountService } from "./customer-accounts";
import type { OnboardingQueue } from "./customer-onboarding-readiness";
import { GET as getOnboarding } from "@/app/api/platform/customers/[customerAccountId]/onboarding/route";
import { POST as provision } from "@/app/api/platform/customers/[customerAccountId]/provision-organization/route";
import { POST as changeStatus } from "@/app/api/platform/customers/[customerAccountId]/status/route";
import { PATCH as saveCommercialTerms } from "@/app/api/platform/catalog/plan-versions/[planVersionId]/commercial-terms/route";
import { GET as getPlatformContext } from "@/app/api/platform/me/route";
import { GET as readLifecycle } from "@/app/api/platform/subscriptions/lifecycle/route";
import { POST as createSubscription } from "@/app/api/platform/subscriptions/route";
import { db } from "@/lib/db";
import { readClientSubscription } from "@/lib/billing/client-subscription";
import { hashPassword } from "@/lib/security/crypto";
import { decryptTotpSecret } from "@/lib/security/mfa-totp-encryption";
import { issueAdministratorEnrollment } from "./administrator-enrollment";
import { authenticatePlatformRequest } from "./authenticated-request";
import { activateFeature } from "./catalog-lifecycle";
import { redeemAdministratorEnrollment } from "./redeem-administrator-enrollment";
import { SubscriptionCatalogService } from "./subscriptions";
import { TraceQmsProposalStore } from "./trace-qms-proposal-store";

const enabled = process.env.RUN_DEMO_FIXTURE_INTEGRATION === "1";
const disposableUrl = "postgresql://trace_qms_test:local_integration_test_only@127.0.0.1:5433/trace_qms_integration_test?schema=public";
const permissionKeys = [
  "platform.organization.manage",
  "platform.organization.read",
  "platform.sales.manage",
  "platform.subscription.manage",
  "platform.subscription.read",
];
const reason = "Synthetic customer onboarding acceptance";

function request(path: string, session?: string, body?: object, method = "POST") {
  const headers = new Headers({ origin: "https://qms.example.test" });
  if (session) headers.set("cookie", `qms_session=${session}`);
  if (body) headers.set("content-type", "application/json");
  return new NextRequest(`https://qms.example.test${path}`, {
    headers,
    ...(body && { method, body: JSON.stringify(body) }),
  });
}

async function dataFrom<T>(response: NextResponse, status: number): Promise<T> {
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(status);
  return body.data;
}

function authenticatorCode(secret: Uint8Array, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", secret).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  return ((digest.readUInt32BE(offset) & 0x7fffffff) % 1000000).toString().padStart(6, "0");
}

describe.skipIf(!enabled)("customer onboarding in migrated PostgreSQL", () => {
  beforeAll(async () => {
    expect(process.env.DATABASE_URL).toBe(disposableUrl);
    const [identity] = await db.$queryRaw<{ name: string; username: string }[]>
      `SELECT current_database() AS name, current_user AS username`;
    expect(identity).toEqual({ name: "trace_qms_integration_test", username: "trace_qms_test" });
  });

  afterAll(async () => db.$disconnect());

  it("isolates lab sessions and activates an onboarded customer after administrator enrollment", async () => {
    const suffix = randomUUID();
    const organization = await db.organization.create({ data: {
      loginCode: `uat-${suffix}`, legalName: "Synthetic operator lab", displayName: "Synthetic operator lab",
    } });
    const user = await db.user.create({ data: {
      organizationId: organization.id,
      email: `operator-${suffix}@example.invalid`,
      firstName: "Synthetic",
      lastName: "Operator",
      status: "ACTIVE",
    } });
    const password = randomUUID();
    await db.credential.create({ data: {
      organizationId: organization.id, userId: user.id, passwordHash: hashPassword(password),
    } });
    const [identity] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "PlatformIdentity" ("id", "sourceUserId", "status", "updatedAt")
      VALUES (gen_random_uuid(), ${user.id}::uuid, 'ACTIVE', CURRENT_TIMESTAMP) RETURNING "id"
    `;
    const [membership] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "PlatformMembership" ("id", "identityId", "status", "updatedAt")
      VALUES (gen_random_uuid(), ${identity.id}::uuid, 'ACTIVE', CURRENT_TIMESTAMP) RETURNING "id"
    `;
    const [role] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "PlatformRole" ("id", "name", "updatedAt")
      VALUES (gen_random_uuid(), ${`Onboarding acceptance ${suffix}`}, CURRENT_TIMESTAMP) RETURNING "id"
    `;
    const grants = await db.$executeRaw`
      INSERT INTO "PlatformRolePermission" ("roleId", "permissionId")
      SELECT ${role.id}::uuid, "id" FROM "PlatformPermission" WHERE "key" = ANY(${permissionKeys}::text[])
    `;
    expect(grants).toBe(permissionKeys.length);
    await db.$executeRaw`
      INSERT INTO "PlatformMembershipRole" ("membershipId", "roleId")
      VALUES (${membership.id}::uuid, ${role.id}::uuid)
    `;

    async function signIn(organizationCode: string) {
      const response = await login(request("/api/auth/login", undefined, {
        organizationCode, email: user.email, password,
      }));
      expect(response.status).toBe(200);
      const session = response.cookies.get("qms_session")?.value;
      expect(session).toBeTruthy();
      return session;
    }

    const laboratorySession = await signIn(organization.loginCode);
    const prospect = {
      accountCode: `uat-${suffix}`, legalName: "Synthetic customer lab", displayName: "Synthetic customer lab", reason,
    };
    expect((await createCustomer(request("/api/platform/customers", laboratorySession, prospect))).status).toBe(401);

    const session = await signIn("trace-qms");
    const platformRequest = request("/api/platform/me", session);
    const platformResponse = await getPlatformContext(platformRequest);
    expect(platformResponse.status).toBe(200);
    await expect(platformResponse.json()).resolves.toMatchObject({
      platformMembershipId: membership.id, permissions: permissionKeys,
    });

    type Customer = { id: string; status: string; lockVersion: number; organizationId: string | null };
    const customer = await dataFrom<Customer>(await createCustomer(request("/api/platform/customers", session, prospect)), 201);
    expect(customer).toMatchObject({ status: "PROSPECT", organizationId: null });

    const params = { params: Promise.resolve({ customerAccountId: customer.id }) };
    const path = `/api/platform/customers/${customer.id}`;
    const onboardingProgress = () => getOnboarding(request(`${path}/onboarding`, session), params)
      .then(response => dataFrom<Record<string, unknown>>(response, 200));
    expect((await getOnboarding(request(`${path}/onboarding`, laboratorySession), params)).status).toBe(401);
    expect(await onboardingProgress()).toMatchObject({
      customerStatus: "PROSPECT", laboratoryActive: null, administratorEnrollment: null,
      subscription: "NONE", laboratorySignInRecorded: false, billingContactsRecorded: false,
    });
    const queuePath="/api/platform/customers/onboarding-queue?search="+encodeURIComponent(suffix);
    expect((await getOnboardingQueue(request(queuePath,laboratorySession))).status).toBe(401);
    expect((await getOnboardingQueue(request(queuePath+"&page=0",session))).status).toBe(422);
    const queue=()=>getOnboardingQueue(request(queuePath+"&step=ALL",session)).then(response=>dataFrom<OnboardingQueue>(response,200));
    expect(await queue()).toMatchObject({matched:1,total:1,counts:{CONTRACT:1},rows:[{id:customer.id,lockVersion:0,step:"CONTRACT",progress:{laboratoryActive:null}}]});
    const onboarding = await dataFrom<Customer>(await changeStatus(request(`${path}/status`, session, {
      toStatus: "ONBOARDING", expectedLockVersion: customer.lockVersion, reason,
    }), params), 200);
    expect(onboarding).toMatchObject({ status: "ONBOARDING", organizationId: null });

    const linked = await dataFrom<Customer>(await provision(request(`${path}/provision-organization`, session, {
      loginCode: `customer-${suffix}`, expectedLockVersion: onboarding.lockVersion,
      confirmation: "CREATE_INACTIVE_TENANT", reason,
    }), params), 201);
    if (!linked.organizationId) throw new Error("Provisioning did not link a laboratory");
    const linkedOrganization = await db.organization.findUniqueOrThrow({ where: { id: linked.organizationId } });
    expect(linkedOrganization.active).toBe(false);
    const rejectedActivation = await changeStatus(request(`${path}/status`, session, {
      toStatus: "ACTIVE", expectedLockVersion: linked.lockVersion, reason,
    }), params);
    expect(rejectedActivation.status).toBe(409);
    await expect(rejectedActivation.json()).resolves.toEqual({
      error: "Activate the laboratory organization before marking its customer account active",
    });
    const activationInput = {
      toStatus: "ACTIVE", activateOrganization: true as const, expectedLockVersion: linked.lockVersion, reason,
    };
    const missingEnrollment = await changeStatus(request(`${path}/status`, session, activationInput), params);
    expect(missingEnrollment.status).toBe(409);
    await expect(missingEnrollment.json()).resolves.toEqual({
      error: "Complete first administrator enrollment before activating the laboratory",
    });

    const context = await authenticatePlatformRequest(platformRequest);
    const restricted=await new CustomerAccountService().getOnboardingQueue(
      {...context,grants:["platform.organization.read"]},{search:suffix,status:"ALL",step:"ALL",page:1});
    expect(restricted.rows).toMatchObject([{id:customer.id,progress:{subscription:null,fullUserCapacity:null,limitedUserCapacity:null,siteCapacity:null,billingContactsRecorded:null}}]);
    await expect(new CustomerAccountService().getOnboardingQueue({...context,grants:[]},{search:suffix,status:"ALL",step:"ALL",page:1})).rejects.toThrow("Platform access denied");
    const catalog = new SubscriptionCatalogService();
    const product = await catalog.createProduct(context, { code: prospect.accountCode, name: "Synthetic product", reason });
    const plan = await catalog.createPlan(context, { productId: product.id, code: prospect.accountCode, name: "Synthetic plan", reason });
    const version = await catalog.createPlanVersion(context, { planId: plan.id, reason });
    await catalog.setDraftCommercialTerms(context, {
      planVersionId: version.id, billingCadence: "MONTHLY", currency: "USD", baseAmountCents: 0, includedFullUsers: 2, reason,
    });
    const legacyFeature = await catalog.createFeature(context, {
      productId: product.id, key: `legacy-${suffix}`, name: "Synthetic legacy feature", reason,
    });
    await catalog.setDraftPlanFeature(context, {
      planVersionId: version.id, featureId: legacyFeature.id, enabled: true, reason,
    });
    for (const [key, name] of [["laboratory_operations", "Laboratory operations"], ["quality_events", "Quality"]]) {
      const feature = await catalog.createFeature(context, { productId: product.id, key, name, reason });
      await activateFeature(context, { featureId: feature.id, reason });
      await catalog.setDraftPlanFeature(context, { planVersionId: version.id, featureId: feature.id, enabled: true, reason });
    }
    await catalog.activatePlanVersion(context, { planVersionId: version.id, reason, businessApprovalReason: reason });
    await expect(activateFeature(context, { featureId: legacyFeature.id, reason }))
      .rejects.toThrow("no enabled references on active plan versions");
    const subscription = await dataFrom<{ id: string; status: string }>(await createSubscription(request("/api/platform/subscriptions", session, {
      customerAccountId: customer.id, planVersionId: version.id, startsAt: new Date().toISOString(),
      endsAt: new Date(Date.now() + 86400000).toISOString(), reason,
    })), 201);
    expect(subscription).toMatchObject({ status: "PENDING", customerAccountId: customer.id, planVersionId: version.id });

    const administratorEmail = `admin-${suffix}@example.invalid`;
    const administratorPassword = randomUUID();
    const invitation = await issueAdministratorEnrollment(context, {
      customerAccountId: customer.id, expectedLockVersion: linked.lockVersion, email: administratorEmail,
      firstName: "Synthetic", lastName: "Administrator", reason, replaceOutstanding: false, expectedInvitationId: null,
    });
    expect(await onboardingProgress()).toMatchObject({
      customerStatus: "ONBOARDING", laboratoryActive: false, administratorEnrollment: "PENDING",
      subscription: "PENDING", laboratorySignInRecorded: false, activationAdministratorReady:false,
    });
    expect(await redeemAdministratorEnrollment(invitation.token, administratorPassword)).toBe(true);
    expect(await onboardingProgress()).toMatchObject({administratorEnrollment:"COMPLETED",activationAdministratorReady:true});
    expect((await queue()).rows[0].progress.activationAdministratorReady).toBe(true);
    const administratorLogin = {
      organizationCode: linkedOrganization.loginCode, email: administratorEmail, password: administratorPassword,
    };
    expect((await login(request("/api/auth/login", undefined, administratorLogin))).status).toBe(401);

    const activation = await dataFrom<Customer>(
      await changeStatus(request(`${path}/status`, session, activationInput), params), 200,
    );
    expect(activation).toMatchObject({
      status: "ACTIVE", lockVersion: linked.lockVersion + 1, organizationId: linkedOrganization.id,
    });
    const administratorSignIn = await login(request("/api/auth/login", undefined, administratorLogin));
    expect(administratorSignIn.status).toBe(200);
    const administratorSession = administratorSignIn.cookies.get("qms_session")?.value;
    expect(administratorSession).toBeTruthy();
    expect(await onboardingProgress()).toMatchObject({
      customerStatus: "ACTIVE", laboratoryActive: true, administratorEnrollment: "COMPLETED",
      subscription: "PENDING", laboratorySignInRecorded: true, activeSites: 0, activeDepartments: 0,
    });
    const [persistedSubscription] = await db.$queryRaw<{ status: string }[]>`
      SELECT "status"::text AS "status" FROM "Subscription" WHERE "id" = ${subscription.id}::uuid
    `;
    expect(persistedSubscription.status).toBe("PENDING");

    const audit = await db.$queryRaw<{ action: string }[]>`
      SELECT "action" FROM "PlatformAuditEvent" WHERE "actorMembershipId" = ${membership.id}::uuid
        AND "entityId" IN (${customer.id}::uuid, ${subscription.id}::uuid)
    `;
    expect(audit.map((event) => event.action).sort()).toEqual([
      "customer_account.created", "customer_account.organization_provisioned",
      "customer_account.status_changed", "customer_account.status_changed", "subscription.created",
    ]);
    const [activationAudit] = await db.$queryRaw<{ organizationId: string }[]>`
      SELECT "metadata"->>'activatedOrganizationId' AS "organizationId" FROM "PlatformAuditEvent"
      WHERE "entityId" = ${customer.id}::uuid AND "action" = 'customer_account.status_changed'
        AND "metadata"->>'toStatus' = 'ACTIVE'
    `;
    expect(activationAudit.organizationId).toBe(linkedOrganization.id);

    const moduleRoutes = [
      [listInventory, "/api/inventory/materials"],
      [listLaboratoryMethods, "/api/laboratory/tests-methods"],
      [listProficiencyPrograms, "/api/laboratory/proficiency-testing"],
      [listValidationProjects, "/api/laboratory/validation"],
      [readQaCapabilities, "/api/qa/capabilities"],
      [listManagementReviews, "/api/audits/management-reviews"],
    ] as const;
    const checkModuleAccess = async (status: number) => {
      for (const [handler, route] of moduleRoutes) {
        expect((await handler(request(route, administratorSession))).status, route).toBe(status);
      }
    };
    await checkModuleAccess(403);
    const currentContract = await catalog.transitionSubscription(context, {
      subscriptionId: subscription.id, toStatus: "ACTIVE", expectedLockVersion: 0, reason,
    });
    await checkModuleAccess(200);
    expect(await dataFrom(await readQaCapabilities(request("/api/qa/capabilities", administratorSession)), 200))
      .toMatchObject({ canManage: true, canApprove: false });
    expect(await dataFrom(await listManagementReviews(request("/api/audits/management-reviews", administratorSession)), 200))
      .toMatchObject({ canManage: true });
    expect(await dataFrom(await listValidationProjects(request("/api/laboratory/validation", administratorSession)), 200))
      .toMatchObject({ catalog: { tests: [], methods: [], versions: [] } });
    expect((await clientBilling(request("/api/billing/subscription", administratorSession))).status).toBe(403);
    expect((await getPlatformContext(request("/api/platform/me", administratorSession))).status).toBe(401);
    const material = { materialNumber: "UAT-STARTER-001", name: "Synthetic onboarding material" };
    expect(await dataFrom(await createMaterial(request("/api/inventory/materials", administratorSession, material)), 201))
      .toMatchObject(material);
    const delegateEmail = `delegate-${suffix}@example.invalid`;
    const delegatePassword = randomUUID();
    const adminCommand = (input: object) => administer(request("/api/admin/commands", administratorSession, input));
    const { entityId: delegateId } = await dataFrom<{ entityId: string }>(await adminCommand({
      operation: "CREATE_USER", email: delegateEmail, firstName: "Synthetic", lastName: "Delegate", temporaryPassword: delegatePassword,
    }), 201);
    const delegateSignIn = await login(request("/api/auth/login", undefined, {
      organizationCode: linkedOrganization.loginCode, email: delegateEmail, password: delegatePassword,
    }));
    expect(delegateSignIn.status).toBe(200);
    const delegateSession = delegateSignIn.cookies.get("qms_session")?.value;
    expect(delegateSession).toBeTruthy();

    const createPreset = async (name: string) => {
      const preset = tenantRolePresets.find(role => role.name === name);
      if (!preset) throw new Error(`Unknown role preset: ${name}`);
      const created = await dataFrom<{ entityId: string }>(await adminCommand({
        operation: "PREPARE_ROLE_PRESET", presetName: preset.name,
      }), 201);
      return created.entityId;
    };
    const assignRole = async (roleId: string) => {
      await dataFrom(await adminCommand({
        operation: "ASSIGN_ROLE", userId: delegateId, roleId, scopeType: "ORGANIZATION", scopeId: null,
      }), 201);
    };
    expect((await administer(request("/api/admin/commands", delegateSession, {
      operation: "PREPARE_ROLE_PRESET", presetName: "Quality Events Viewer",
    }))).status).toBe(403);
    const prepared = await Promise.all([createPreset("Quality Events Viewer"), createPreset("Quality Events Viewer")]);
    expect(prepared[0]).toBe(prepared[1]);
    expect(await db.role.count({ where: { organizationId: linkedOrganization.id, name: "Quality Events Viewer" } })).toBe(1);
    expect(await db.userRole.count({ where: { organizationId: linkedOrganization.id, roleId: prepared[0] } })).toBe(0);
    expect(await db.rolePermission.findMany({ where: { roleId: prepared[0] }, select: { permission: { select: { key: true } } } })).toEqual([{ permission: { key: "quality_event.read" } }]);
    expect((await adminCommand({ operation: "CREATE_ROLE", name: "quality events viewer", permissionKeys: ["document.read"] })).status).toBe(409);
    expect((await adminCommand({ operation: "PREPARE_ROLE_PRESET", presetName: "Unknown role" })).status).toBe(409);
    expect((await adminCommand({ operation: "PREPARE_ROLE_PRESET", presetName: "Training Coordinator", permissionKeys: ["administration.manage"] })).status).toBe(400);
    const conflict = await dataFrom<{entityId: string}>(await adminCommand({
      operation: "CREATE_ROLE", name: "Records Coordinator", permissionKeys: ["document.read"],
    }), 201);
    expect((await adminCommand({ operation: "PREPARE_ROLE_PRESET", presetName: "Records Coordinator" })).status).toBe(409);
    expect(await db.rolePermission.count({ where: { roleId: conflict.entityId } })).toBe(1);
    const billingViewer = await createPreset("Billing Viewer");
    const billingContactsOnly = await createPreset("Billing Contacts Only");
    const site = await db.site.create({ data: { organizationId: linkedOrganization.id, name: "Synthetic billing site" } });
    const department = await db.department.create({
      data: { organizationId: linkedOrganization.id, siteId: site.id, name: "Synthetic billing department" },
    });
    for (const [scopeType, scopeId] of [["SITE", site.id], ["DEPARTMENT", department.id]]) {
      const invalidAssignment = await adminCommand({
        operation: "ASSIGN_ROLE", userId: delegateId, roleId: billingContactsOnly, scopeType, scopeId,
      });
      expect(invalidAssignment.status).toBe(409);
      expect(await invalidAssignment.json()).toEqual({ error: "This role requires organization-wide scope." });
    }
    expect((await clientBilling(request("/api/billing/subscription", delegateSession))).status).toBe(403);
    const contacts: BillingContact[] = [{ name: "Synthetic Billing Delegate", email: delegateEmail, phone: null, purpose: "PRIMARY" }];
    const saveContacts = (actor = delegateSession, list = contacts, expectedVersion = 0) =>
      saveBillingContacts(request("/api/billing/contacts", actor, { contacts: list, expectedVersion }, "PUT"));
    expect((await saveContacts()).status).toBe(403);
    expect((await readBillingContactHistory(request("/api/billing/contacts/history", delegateSession))).status).toBe(403);
    await assignRole(billingContactsOnly);
    const duplicateSaves = await Promise.all([saveContacts(), saveContacts()]);
    for (const response of duplicateSaves) {
      expect(await dataFrom(response, 200)).toEqual({ contacts, version: 1 });
    }
    expect(await dataFrom(await saveContacts(), 200)).toEqual({ contacts, version: 1 });
    const changedContacts = contacts.map(contact => ({ ...contact, phone: "555-0100" }));
    expect((await saveContacts(delegateSession, changedContacts)).status).toBe(409);
    const administrator = await db.user.findFirstOrThrow({
      where: { organizationId: linkedOrganization.id, email: administratorEmail },
    });
    await dataFrom(await adminCommand({
      operation: "ASSIGN_ROLE", userId: administrator.id, roleId: billingContactsOnly, scopeType: "ORGANIZATION", scopeId: null,
    }), 201);
    expect((await saveContacts(administratorSession)).status).toBe(409);
    const contactHistory = () => db.$queryRaw`
      SELECT "actorUserId", "version", "previousContacts", "nextContacts" FROM "ClientBillingContactChange"
      WHERE "customerAccountId" = ${customer.id}::uuid ORDER BY "version"
    `;
    expect(await contactHistory()).toEqual([
      { actorUserId: delegateId, version: 1, previousContacts: [], nextContacts: contacts },
    ]);
    expect((await billingOverview(request("/api/billing/overview", delegateSession))).status).toBe(403);
    expect((await clientBilling(request("/api/billing/subscription", delegateSession))).status).toBe(403);
    expect((await billingPaymentSettings(request("/api/billing/payment", delegateSession))).status).toBe(403);
    await assignRole(billingViewer);
    expect(await dataFrom(await clientBilling(request("/api/billing/subscription", delegateSession)),200))
      .toMatchObject({canManageOrganization:false,usage:{activeSites:1,activeDepartments:1}});
    await dataFrom(await adminCommand({operation:"ASSIGN_ROLE",userId:administrator.id,roleId:billingViewer,scopeType:"ORGANIZATION",scopeId:null}),201);
    expect(await dataFrom(await clientBilling(request("/api/billing/subscription",administratorSession)),200))
      .toMatchObject({canManageOrganization:true,usage:{activeSites:1,activeDepartments:1}});
    expect((await getOnboardingQueue(request(queuePath,administratorSession))).status).toBe(401);

    const loadAssignments = async () => {
      const state = await dataFrom<{
        roleAssignments: { userId: string; roleId: string; assignedAt: string }[];
      }>(await readAdministration(request("/api/admin", administratorSession)), 200);
      return state.roleAssignments;
    };
    const initialAssignments = await loadAssignments();
    const originalBillingAssignment = initialAssignments.find(row => row.userId === delegateId && row.roleId === billingViewer)!;
    const removal = {
      operation: "REVOKE_ROLE", userId: delegateId, roleId: billingViewer,
      expectedAssignedAt: originalBillingAssignment.assignedAt, reason: "Billing review assignment completed",
    };
    expect((await administer(request("/api/admin/commands", delegateSession, removal))).status).toBe(403);
    await assignRole(billingViewer);
    const refreshedAssignments = await loadAssignments();
    const currentBillingAssignment = refreshedAssignments.find(row => row.userId === delegateId && row.roleId === billingViewer)!;
    expect(currentBillingAssignment.assignedAt).not.toBe(removal.expectedAssignedAt);
    expect((await adminCommand(removal)).status).toBe(409);
    expect((await clientBilling(request("/api/billing/subscription", delegateSession))).status).toBe(200);
    const currentRemoval = { ...removal, expectedAssignedAt: currentBillingAssignment.assignedAt };
    const results = await Promise.all([adminCommand(currentRemoval), adminCommand(currentRemoval)]);
    expect(results.map(response => response.status).sort()).toEqual([201, 409]);
    expect((await clientBilling(request("/api/billing/subscription", delegateSession))).status).toBe(403);
    expect(await dataFrom(await readBillingContacts(request("/api/billing/contacts", delegateSession)), 200))
      .toMatchObject({ contacts, version: 1 });
    expect(await dataFrom(await saveContacts(administratorSession, changedContacts, 1), 200))
      .toEqual({ contacts: changedContacts, version: 2 });
    expect(await dataFrom(await saveContacts(delegateSession, contacts, 2), 200)).toEqual({ contacts, version: 3 });
    expect((await saveContacts()).status).toBe(409);
    const historyPath="/api/billing/contacts/history";
    const historyPage=await dataFrom<{rows:Record<string,unknown>[];nextBeforeVersion:number|null}>(await readBillingContactHistory(request(historyPath,delegateSession)),200);
    expect(historyPage).toMatchObject({rows:[
      {version:3,changedByYou:true,previousContacts:changedContacts,nextContacts:contacts},
      {version:2,changedByYou:false,previousContacts:contacts,nextContacts:changedContacts},
      {version:1,changedByYou:true,previousContacts:[],nextContacts:contacts},
    ],nextBeforeVersion:null});
    expect(JSON.stringify(historyPage)).not.toContain(delegateId);
    expect(JSON.stringify(historyPage)).not.toContain(administrator.id);
    expect(await dataFrom(await readBillingContactHistory(request(historyPath+"?before=2",delegateSession)),200)).toMatchObject({rows:[{version:1}],nextBeforeVersion:null});
    expect((await readBillingContactHistory(request(historyPath+"?customerAccountId="+customer.id,delegateSession))).status).toBe(400);
    expect((await readBillingContactHistory(request(historyPath+"?before=2&before=3",delegateSession))).status).toBe(400);
    expect((await readBillingContactHistory(request(historyPath,laboratorySession))).status).toBe(403);
    await expect(db.$executeRaw`UPDATE "ClientBillingContactChange" SET "version"=100 WHERE "customerAccountId"=${customer.id}::uuid AND "version"=1`).rejects.toThrow("append-only");

    expect(await contactHistory()).toEqual([
      { actorUserId: delegateId, version: 1, previousContacts: [], nextContacts: contacts },
      { actorUserId: administrator.id, version: 2, previousContacts: contacts, nextContacts: changedContacts },
      { actorUserId: delegateId, version: 3, previousContacts: changedContacts, nextContacts: contacts },
    ]);
    const audits = await db.auditEvent.findMany({
      where: { organizationId: linkedOrganization.id, action: "REVOKE_ROLE", entityId: delegateId },
    });
    expect(audits).toMatchObject([{
      reason: removal.reason, entityType: "UserRole",
      metadata: { roleId: billingViewer, assignedAt: currentRemoval.expectedAssignedAt, scopeType: "ORGANIZATION", scopeId: null },
    }]);

    const documentReviewer = await createPreset("Document Reviewer");
    const reviewerAssignment = {
      operation: "ASSIGN_ROLE", userId: delegateId, roleId: documentReviewer,
      scopeType: "SITE", scopeId: site.id, expectedAssignedAt: null,
    };
    expect((await adminCommand(reviewerAssignment)).status).toBe(201);
    expect((await adminCommand(reviewerAssignment)).status).toBe(409);
    const reviewerRow = (await loadAssignments()).find(row => row.userId === delegateId && row.roleId === documentReviewer)!;
    const updatedScope = {
      ...reviewerAssignment, scopeType: "DEPARTMENT", scopeId: department.id, expectedAssignedAt: reviewerRow.assignedAt,
    };
    expect((await adminCommand(updatedScope)).status).toBe(201);
    const staleScopeUpdate = await adminCommand({ ...updatedScope, scopeType: "ORGANIZATION", scopeId: null });
    expect(staleScopeUpdate.status).toBe(409);
    const currentReviewer = (await loadAssignments()).find(row => row.userId === delegateId && row.roleId === documentReviewer);
    expect(currentReviewer).toMatchObject({ scopeType: "DEPARTMENT", scopeId: department.id });

    const qaPath = "/api/qa/plans";
    const qaApprover = await createPreset("QA Plan Approver");
    expect((await readQaCapabilities(request("/api/qa/capabilities", delegateSession))).status).toBe(403);
    await assignRole(qaApprover);
    expect(await dataFrom(await readQaCapabilities(request("/api/qa/capabilities", delegateSession)), 200))
      .toMatchObject({ canManage: false, canApprove: true });
    const adminCapabilities = await dataFrom<{ userId: string }>(
      await readQaCapabilities(request("/api/qa/capabilities", administratorSession)), 200,
    );
    const ownerUserId = adminCapabilities.userId;
    const annualPlan = await dataFrom<{ id: string }>(await submitQaPlan(request(qaPath, administratorSession, {
      operation: "create", input: {
        planNumber: "QA-UAT-ANNUAL", title: "Synthetic annual QA plan", periodStart: "2025-01-01",
        periodEnd: "2025-12-31", periodType: "ANNUAL", ownerUserId,
      },
    })), 201);
    const qaPlan = await dataFrom<{ id: string }>(await submitQaPlan(request(qaPath, administratorSession, {
      operation: "create", input: {
        planNumber: "QA-DELEGATE-01", title: "Synthetic QA plan", periodStart: "2025-12-01",
        periodEnd: "2025-12-31", periodType: "MONTHLY", ownerUserId, annualPlanId: annualPlan.id,
      },
    })), 201);
    const objective = await dataFrom<{ id: string; lockVersion: number }>(await submitQaPlan(request(qaPath, administratorSession, {
      operation: "add-objective", planId: qaPlan.id, input: {
        title: "Verify QA setup", description: "Synthetic objective", phase: "SYSTEM", ownerUserId,
        reviewDueOn: "2025-12-30", expectedLockVersion: 0,
      },
    })), 201);
    const planPath = `${qaPath}/${qaPlan.id}`;
    const planParams = { params: Promise.resolve({ planId: qaPlan.id }) };
    const indicator = await dataFrom<{ id: string; lockVersion: number }>(await createQaIndicator(
      request(`${planPath}/indicators`, administratorSession, {
        indicatorNumber: "QA-UAT-COUNT", title: "Track exceptions", description: "Monthly exception count",
        phase: "SYSTEM", ownerUserId, frequency: "MONTHLY", measurementType: "COUNT",
        numeratorDefinition: "Exceptions", denominatorDefinition: null, direction: "LOWER_IS_BETTER",
        target: 1, warningThreshold: 3, expectedLockVersion: objective.lockVersion,
      }), planParams,
    ), 201);
    const submittedQa = await dataFrom<{ lockVersion: number }>(await submitQaPlan(request(qaPath, administratorSession, {
      operation: "transition", planId: qaPlan.id, input: { action: "SUBMIT", expectedLockVersion: indicator.lockVersion, reason },
    })), 200);
    const approve = (actorSession?: string) => submitQaPlan(request(qaPath, actorSession, {
      operation: "transition", planId: qaPlan.id, input: { action: "APPROVE", expectedLockVersion: submittedQa.lockVersion, reason },
    }));
    expect((await approve(administratorSession)).status).toBe(403);
    expect(await dataFrom(await approve(delegateSession), 200)).toMatchObject({ status: "APPROVED" });

    const detail = () => readQaPlan(request(planPath, administratorSession), planParams);
    expect(await dataFrom(await detail(), 200)).toMatchObject({
      annualPlanId: annualPlan.id, status: "APPROVED",
      objectives: [{ id: objective.id, reviewStatus: "OVERDUE" }],
    });
    const indicatorPath = `/api/qa/indicators/${indicator.id}`;
    const indicatorParams = { params: Promise.resolve({ indicatorId: indicator.id }) };
    const schedule = () => readQaSchedule(request(`${indicatorPath}/schedule?year=2025`, administratorSession), indicatorParams);
    expect(await dataFrom(await schedule(), 200)).toMatchObject({ windows: [{ status: "OVERDUE" }] });

    const measure = (actorSession?: string) => recordQaMeasurement(
      request(`${indicatorPath}/measurements`, actorSession, {
        periodStart: "2025-12-01", periodEnd: "2025-12-31", numerator: 5, denominator: null,
        sourceNote: "Synthetic monthly measurement",
      }), indicatorParams,
    );
    expect((await measure(delegateSession)).status).toBe(403);
    const measurement = await dataFrom<{ id: string; classification: string }>(await measure(administratorSession), 201);
    expect(measurement.classification).toBe("OUTSIDE_LIMIT");
    expect(await dataFrom(await schedule(), 200)).toMatchObject({ windows: [{ status: "RECORDED", missingDays: 0 }] });

    const reviewPath = `${planPath}/objectives/${objective.id}/review`;
    const reviewParams = { params: Promise.resolve({ planId: qaPlan.id, objectiveId: objective.id }) };
    const review = (actorSession?: string) => reviewQaObjective(request(reviewPath, actorSession, { notes: reason }), reviewParams);
    expect((await review(delegateSession)).status).toBe(403);
    expect(await dataFrom(await review(administratorSession), 201)).toMatchObject({ created: true });
    expect(await dataFrom(await detail(), 200)).toMatchObject({
      objectives: [{ id: objective.id, reviewStatus: "REVIEWED", review: { notes: reason } }],
    });

    const escalate = () => escalateQaMeasurement(
      request(`/api/qa/measurements/${measurement.id}/quality-event`, administratorSession, { severity: "MEDIUM", reason }),
      { params: Promise.resolve({ measurementId: measurement.id }) },
    );
    const event = await dataFrom<{ eventId: string }>(await escalate(), 201);
    expect(await dataFrom(await escalate(), 200)).toMatchObject({ eventId: event.eventId, created: false });
    expect(await dataFrom(await listQaMeasurements(request(`${indicatorPath}/measurements`, administratorSession), indicatorParams), 200))
      .toMatchObject([{ id: measurement.id, qualityEvent: { id: event.eventId } }]);

    await catalog.transitionSubscription(context, {
      subscriptionId: currentContract.id, toStatus: "SUSPENDED", expectedLockVersion: currentContract.lockVersion, reason,
    });
    await checkModuleAccess(403);
    expect((await detail()).status).toBe(403);
    expect((await schedule()).status).toBe(403);

    const packageVersion = await catalog.createPlanVersion(context, { planId: plan.id, reason });
    const packagePath = `/api/platform/catalog/plan-versions/${packageVersion.id}/commercial-terms`;
    const packageRequest = request(packagePath, session, { packageCode: "essential", billingCadence: "MONTHLY", reason }, "PATCH");
    const priced = await dataFrom(await saveCommercialTerms(packageRequest, {
      params: Promise.resolve({ planVersionId: packageVersion.id }),
    }), 200);
    expect(priced).toMatchObject({ status: "DRAFT", baseAmountCents: 23900, includedFullUsers: 10 });
    const approval = { planVersionId: packageVersion.id, reason, businessApprovalReason: reason };
    const documentControl = await catalog.createFeature(context, {
      productId: product.id, key: "document_control", name: "Synthetic Document Control", reason,
    });
    await catalog.setDraftPlanFeature(context, {
      planVersionId: packageVersion.id, featureId: documentControl.id, enabled: true, reason,
    });
    await expect(catalog.activatePlanVersion(context, approval))
      .rejects.toThrow("Enable exactly the selected modules using active catalog features before activation");
    await activateFeature(context, { featureId: documentControl.id, reason });
    await expect(catalog.activatePlanVersion(context, approval)).resolves.toMatchObject({ status: "ACTIVE" });

    const customVersion = await catalog.createPlanVersion(context, { planId: plan.id, reason });
    const customPath = `/api/platform/catalog/plan-versions/${customVersion.id}/commercial-terms`;
    const customRequest = request(customPath, session, {
      packageCode: "custom", billingCadence: "ANNUAL", users: 26, modules: ["training"], additionalSites: 1, reason,
    }, "PATCH");
    const customTerms = await dataFrom(await saveCommercialTerms(customRequest, {
      params: Promise.resolve({ planVersionId: customVersion.id }),
    }), 200);
    expect(customTerms).toMatchObject({
      status: "DRAFT", baseAmountCents: 538920, includedFullUsers: 26,
      commercialMetadata: { traceQmsPricing: { packageCode: "custom", moduleKeys: ["document_control", "training"] } },
    });
    const customApproval = { ...approval, planVersionId: customVersion.id };
    await catalog.setDraftPlanFeature(context, {
      planVersionId: customVersion.id, featureId: documentControl.id, enabled: true, reason,
    });
    await expect(catalog.activatePlanVersion(context, customApproval))
      .rejects.toThrow("Enable exactly the selected modules using active catalog features before activation");
    const training = await catalog.createFeature(context, { productId: product.id, key: "training", name: "Synthetic Training", reason });
    await activateFeature(context, { featureId: training.id, reason });
    await catalog.setDraftPlanFeature(context, { planVersionId: customVersion.id, featureId: training.id, enabled: true, reason });
    await expect(catalog.activatePlanVersion(context, customApproval)).resolves.toMatchObject({ status: "ACTIVE" });
    const [legacy] = await db.$queryRaw<{ planVersionId: string }[]>`
      SELECT "planVersionId" FROM "Subscription" WHERE "id" = ${subscription.id}::uuid
    `;
    expect(legacy.planVersionId).toBe(version.id);

    const proposals = new TraceQmsProposalStore();
    const proposal = await proposals.create(context, {
      customerName: prospect.displayName, package: "essential", users: 10, foundingDiscountPercent: 10,
    });
    const createFromProposal = (planVersionId = packageVersion.id) => createSubscription(request("/api/platform/subscriptions", session, {
      customerAccountId: customer.id, planVersionId, commercialProposalId: proposal.id,
      startsAt: "2028-02-29T12:00:00.000Z", reason,
    }));
    expect((await createFromProposal()).status).toBe(409);
    const submitted = await proposals.transition(context, { proposalId: proposal.id, expectedRevision: 0, action: "SUBMIT", reason });
    const approver = await db.user.create({ data: {
      organizationId: organization.id, email: `approver-${suffix}@example.invalid`,
      firstName: "Synthetic", lastName: "Approver", status: "ACTIVE",
    } });
    const [approverIdentity] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "PlatformIdentity" ("id", "sourceUserId", "status", "updatedAt")
      VALUES (gen_random_uuid(), ${approver.id}::uuid, 'ACTIVE', CURRENT_TIMESTAMP) RETURNING "id"
    `;
    await proposals.transition({ ...context, platformIdentityId: approverIdentity.id }, {
      proposalId: proposal.id, expectedRevision: submitted.revision, action: "APPROVE", reason,
    });
    const mismatchedPlan = await createFromProposal(customVersion.id);
    expect(mismatchedPlan.status).toBe(409);
    await expect(mismatchedPlan.json()).resolves.toEqual({
      error: "The selected plan's active features must match the approved proposal modules",
    });
    const approved = await dataFrom<{ id: string }>(await createFromProposal(), 201);
    expect(approved).toMatchObject({
      commercialProposalId: proposal.id, status: "PENDING",
      contractBaseAmountCents: 21510, contractBillingCadence: "MONTHLY", contractIncludedFullUsers: 10,
      endsAt: "2029-02-28T12:00:00.000Z",
    });
    const duplicate = await createFromProposal();
    expect(duplicate.status).toBe(409);
    await expect(duplicate.json()).resolves.toEqual({ error: "This proposal already has a subscription" });
    await expect(catalog.transitionSubscription(context, {
      subscriptionId: approved.id, toStatus: "ACTIVE", expectedLockVersion: 0,
      planVersionId: customVersion.id, reason,
    })).rejects.toThrow("A subscription linked to an approved proposal keeps its original plan version");
    const renewalProposal = await proposals.create(context, {
      customerName: prospect.displayName, package: "essential", users: 10, foundingDiscountPercent: 0,
    });
    const renewalSubmitted = await proposals.transition(context, {
      proposalId: renewalProposal.id, expectedRevision: 0, action: "SUBMIT", reason,
    });
    await proposals.transition({ ...context, platformIdentityId: approverIdentity.id }, {
      proposalId: renewalProposal.id, expectedRevision: renewalSubmitted.revision, action: "APPROVE", reason,
    });
    const renewalInput = {
      customerAccountId: customer.id, planVersionId: packageVersion.id,
      commercialProposalId: renewalProposal.id, predecessorSubscriptionId: approved.id,
      startsAt: "2029-02-28T12:00:00.000Z", reason,
    };
    await expect(catalog.createSubscription(context, { ...renewalInput, startsAt: new Date(renewalInput.startsAt) }))
      .rejects.toThrow("Renewal must follow an eligible contract");
    await catalog.transitionSubscription(context, {
      subscriptionId: approved.id, toStatus: "ACTIVE", expectedLockVersion: 0, reason,
    });
    await expect(catalog.createSubscription(context, { ...renewalInput, startsAt: new Date("2029-03-01T12:00:00Z") }))
      .rejects.toThrow("Renewal must follow an eligible contract");
    const successor = await dataFrom<{ id: string }>(await createSubscription(request(
      "/api/platform/subscriptions", session, renewalInput,
    )), 201);
    expect(successor).toMatchObject({
      predecessorSubscriptionId: approved.id, commercialProposalId: renewalProposal.id,
      status: "PENDING", startsAt: renewalInput.startsAt, endsAt: "2030-02-28T12:00:00.000Z",
      contractBaseAmountCents: 23900,
    });
    const renewalSnapshot = () => db.$transaction(tx => readClientSubscription(tx, {
      customerAccountId: customer.id, organizationId: linkedOrganization.id,
    }, new Date("2028-03-01T12:00:00Z")));
    const upcoming = await renewalSnapshot();
    expect(upcoming.subscription).toMatchObject({
      status: "ACTIVE", baseAmountCents: 21510, renewalDateSource: "SUCCESSOR_CONTRACT",
      renewalContract: { status: "PENDING", startsAt: new Date(renewalInput.startsAt),
        baseAmountCents: 23900, includedFullUsers: 10, contractedModules: [{ key: "document_control" }] },
    });
    expect(JSON.stringify(upcoming.subscription?.renewalContract)).not.toContain(successor.id);
    expect(JSON.stringify(upcoming.subscription?.renewalContract)).not.toContain(renewalProposal.id);
    const duplicateRenewal = await createSubscription(request("/api/platform/subscriptions", session, renewalInput));
    expect(duplicateRenewal.status).toBe(409);
    const [original] = await db.$queryRaw<{ status: string; contractBaseAmountCents: number; endsAt: Date }[]>`
      SELECT "status"::text AS "status", "contractBaseAmountCents", "endsAt"
      FROM "Subscription" WHERE "id" = ${approved.id}::uuid
    `;
    expect(original).toMatchObject({ status: "ACTIVE", contractBaseAmountCents: 21510,
      endsAt: new Date(renewalInput.startsAt) });
    const [renewalAudit] = await db.$queryRaw<{ predecessor: string }[]>`
      SELECT "metadata"->>'predecessorSubscriptionId' AS "predecessor"
      FROM "PlatformAuditEvent" WHERE "entityId" = ${successor.id}::uuid AND "action" = 'subscription.created'
    `;
    expect(renewalAudit.predecessor).toBe(approved.id);
    async function approvedReplacementProposal() {
      const draft = await proposals.create(context, {
        customerName: prospect.displayName, package: "essential", users: 10, foundingDiscountPercent: 0,
      });
      const submitted = await proposals.transition(context, { proposalId: draft.id, expectedRevision: 0, action: "SUBMIT", reason });
      await proposals.transition({ ...context, platformIdentityId: approverIdentity.id }, {
        proposalId: draft.id, expectedRevision: submitted.revision, action: "APPROVE", reason,
      });
      return draft.id;
    }
    const newProposal = await approvedReplacementProposal();
    const replacementInput = { ...renewalInput, commercialProposalId: newProposal, replacesCancelledSuccessorId: successor.id };
    const createReplacement = (body: object) => createSubscription(request("/api/platform/subscriptions", session, body));
    expect((await createReplacement(replacementInput)).status).toBe(409);
    await catalog.transitionSubscription(context, { subscriptionId: successor.id, toStatus: "CANCELLED", expectedLockVersion: 0, reason });
    expect((await renewalSnapshot()).subscription?.renewalContract).toBeNull();
    const [eligibility] = await db.$queryRaw<{ replaceable: boolean }[]>`
      SELECT subscription_cancelled_successor_replaceable(${successor.id}::uuid) AS "replaceable"
    `;
    expect(eligibility.replaceable).toBe(true);
    expect((await createReplacement({ ...replacementInput, replacesCancelledSuccessorId: undefined })).status).toBe(409);
    expect((await createReplacement({ ...replacementInput, replacesCancelledSuccessorId: approved.id })).status).toBe(409);
    expect((await createReplacement({ ...replacementInput, commercialProposalId: renewalProposal.id })).status).toBe(409);
    const attempts=await Promise.all([createReplacement(replacementInput),createReplacement(replacementInput)]);
    expect(attempts.map(r=>r.status).sort()).toEqual([201,409]);
    const replacement=await dataFrom<{ id:string }>(attempts.find(r=>r.status===201)!,201);
    expect(replacement).toMatchObject({ status:"PENDING", predecessorSubscriptionId:approved.id,
      replacesCancelledSuccessorId:successor.id, commercialProposalId:newProposal });
    expect((await renewalSnapshot()).subscription?.renewalContract).toMatchObject({ status: "PENDING", baseAmountCents: 23900 });
    const history=await db.$queryRaw<{ id:string;status:string }[]>`
      SELECT "id","status"::text FROM "Subscription" WHERE "predecessorSubscriptionId"=${approved.id}::uuid ORDER BY "createdAt"
    `;
    expect(history).toEqual([{id:successor.id,status:"CANCELLED"},{id:replacement.id,status:"PENDING"}]);
    const [replacementAudit]=await db.$queryRaw<{replacement:string}[]>`
      SELECT "metadata"->>'replacesCancelledSuccessorId' AS "replacement" FROM "PlatformAuditEvent"
      WHERE "entityId"=${replacement.id}::uuid AND "action"='subscription.created'
    `;
    expect(replacementAudit.replacement).toBe(successor.id);
    await expect(db.$executeRaw`UPDATE "Subscription" SET "status"='PENDING' WHERE "id"=${successor.id}::uuid`).rejects.toThrow();
    await expect(db.$executeRaw`UPDATE "Subscription" SET "replacesCancelledSuccessorId"=NULL WHERE "id"=${replacement.id}::uuid`).rejects.toThrow();
    await catalog.transitionSubscription(context, { subscriptionId: replacement.id, toStatus:"ACTIVE", expectedLockVersion:0, reason });
    await catalog.transitionSubscription(context, { subscriptionId: replacement.id, toStatus:"CANCELLED", expectedLockVersion:1, reason });
    const unsafeProposal=await approvedReplacementProposal();
    expect((await createReplacement({...replacementInput,commercialProposalId:unsafeProposal,replacesCancelledSuccessorId:replacement.id})).status).toBe(409);
    const [unsafe]=await db.$queryRaw<{replaceable:boolean}[]>`SELECT subscription_cancelled_successor_replaceable(${replacement.id}::uuid) AS "replaceable"`;
    expect(unsafe.replaceable).toBe(false);

    const lifecyclePath="/api/platform/subscriptions/lifecycle?view=all&customerAccountId="+customer.id;
    expect((await readLifecycle(request(lifecyclePath,laboratorySession))).status).toBe(401);
    expect((await readLifecycle(request(lifecyclePath+"&horizon=60&horizon=90",session))).status).toBe(400);
    expect((await readLifecycle(request("/api/platform/subscriptions/lifecycle?customerAccountId="+randomUUID(),session))).status).toBe(404);
    const lifecycleResponse=await readLifecycle(request(lifecyclePath,session));
    expect(lifecycleResponse.status).toBe(200);
    expect(lifecycleResponse.headers.get("cache-control")).toBe("private, no-store");
    const lifecycle=(await lifecycleResponse.json()).data;
    expect(lifecycle).toMatchObject({total:1,accounts:1,rows:[{customerAccountId:customer.id,primaryContact:true}]});
    expect(JSON.stringify(lifecycle)).not.toContain(delegateEmail);
    const exported=await readLifecycle(request(lifecyclePath+"&format=csv",session));
    expect(exported.status).toBe(200);
    const csv=await exported.text();
    expect(csv).toContain(prospect.displayName);
    expect(csv).not.toContain(delegateEmail);
    const [lifecycleAudit]=await db.$queryRaw<{metadata:{sha256:string;rowCount:number}}[]>`
      SELECT "metadata" FROM "PlatformAuditEvent" WHERE "entityId"=${customer.id}::uuid AND "action"='billing.lifecycle.exported'
    `;
    expect(lifecycleAudit.metadata).toMatchObject({sha256:createHash("sha256").update(csv).digest("hex"),rowCount:1});


    const encryptionKeyBase64 = randomBytes(32).toString("base64");
    vi.stubEnv("QMS_MFA_ENROLLMENT_ENABLED", "true");
    vi.stubEnv("QMS_MFA_TOTP_ENCRYPTION_KEY", encryptionKeyBase64);
    vi.stubEnv("QMS_PUBLIC_ORIGIN", "https://qms.example.test");
    try {
      const body = { password, scope: "PLATFORM" };
      const start = (token?: string) => startMfaEnrollment(request("/api/auth/mfa/enroll/start", token, body));
      expect((await start(laboratorySession)).status).toBe(403);
      const enrolled = await start(session);
      expect(enrolled.status).toBe(200);
      expect(enrolled.headers.get("cache-control")).toBe("no-store");
      expect(await enrolled.json()).toMatchObject({ data: { provisioningUri: expect.stringMatching(/^otpauth:\/\/totp\//) } });

      const factor = await db.mfaTotpFactor.findUniqueOrThrow({
        where: { organizationId_userId: { organizationId: organization.id, userId: user.id } },
      });
      const secret = decryptTotpSecret({
        organizationId: organization.id, userId: user.id, encryptedSecret: factor.encryptedSecret,
        keyVersion: factor.keyVersion, encryptionKeyBase64,
      });
      // Freeze only the application clock after the database has created the factor.
      const now = new Date(Math.max(Date.now(), factor.enrolledAt.getTime()));
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(now);
      const step = Math.floor(now.getTime() / 30000);
      const enrollmentCode = authenticatorCode(secret, step);
      const loginCode = authenticatorCode(secret, step + 1);
      secret.fill(0);

      const confirm = (token?: string) => confirmMfaEnrollment(request("/api/auth/mfa/enroll/confirm", token, {
        ...body, code: enrollmentCode,
      }));
      expect((await confirm(laboratorySession)).status).toBe(403);
      expect((await confirm(session)).status).toBe(200);
      expect((await getPlatformContext(platformRequest)).status).toBe(401);
      const audit = await db.$queryRaw<{ actorMembershipId: string }[]>`
        SELECT "actorMembershipId" FROM "PlatformAuditEvent"
        WHERE "entityId"=${identity.id}::uuid AND "action"='security.mfa.enrolled'
      `;
      expect(audit).toEqual([{ actorMembershipId: membership.id }]);

      const passwordPhase = await login(request("/api/auth/login", undefined, {
        organizationCode: "trace-qms", email: user.email, password,
      }));
      expect(passwordPhase.cookies.get("qms_session")).toBeUndefined();
      const challenge = await dataFrom<{ mfaRequired: boolean; challengeToken: string }>(passwordPhase, 200);
      expect(challenge.mfaRequired).toBe(true);
      const verify = () => verifyMfa(request("/api/auth/mfa/verify", undefined, {
        challengeToken: challenge.challengeToken, code: loginCode,
      }));
      await db.$executeRaw`UPDATE "PlatformMembership" SET "status"='INACTIVE' WHERE "id"=${membership.id}::uuid`;
      expect((await verify()).status).toBe(401);
      await db.$executeRaw`UPDATE "PlatformMembership" SET "status"='ACTIVE' WHERE "id"=${membership.id}::uuid`;
      const verified = await verify();
      expect(verified.status).toBe(200);
      const mfaSession = verified.cookies.get("qms_session")?.value;
      expect(mfaSession).toBeTruthy();
      expect((await getPlatformContext(request("/api/platform/me", mfaSession))).status).toBe(200);
      expect((await readQaCapabilities(request("/api/qa/capabilities", mfaSession))).status).toBe(401);
      expect((await verify()).status).toBe(401);
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }

  }, 15_000);
});
