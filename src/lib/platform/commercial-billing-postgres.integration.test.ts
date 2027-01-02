import {verifyFinancialExport,financialExportPaths as exportPaths,financialExportHeaders as receiptHeaders} from "@/lib/billing/client-financial-export-scope";
import { assertBillingHistoryPage, verifyBillingHistoryCsv, verifyBillingOverview } from "@/components/client-billing-history-observation";
import {sendSupportSubmission,supportSubmissionBody} from "@/lib/help/support-submission";
import { GET as readCollectionQueue, POST as postCollectionReview } from "@/app/api/platform/invoices/collections/route";
import type { CollectionReport, CollectionHistory } from "./invoice-collections";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as readAccountingOperations, PATCH as recoverAccountingJob, POST as recordAccountingDecision } from "@/app/api/platform/accounting/quickbooks/operations/route";
import { GET as readLocalAccounting, POST as recordLocalAccounting } from "@/app/api/platform/accounting/quickbooks/reconciliation/route";
import type { ReconciliationReport } from "./quickbooks-local-reconciliation";
import { GET as listAccountingStatements, POST as mutateAccountingStatements } from "@/app/api/platform/accounting/quickbooks/statements/route";
import type { StatementPreview, StatementDetail } from "./quickbooks-statement-comparison";
import { GET as getPeriodCloseout, POST as postPeriodCloseout } from "@/app/api/platform/accounting/quickbooks/closeout/route";
import type { CloseoutPreview, CloseoutRecord, CloseoutOversight } from "./quickbooks-period-closeout";
import { GET as getCases, POST as postCases } from "@/app/api/platform/accounting/quickbooks/cases/route";
import { GET as getRehearsals, POST as postRehearsals } from "@/app/api/platform/accounting/quickbooks/rehearsals/route";
import type { CaseDetail } from "./quickbooks-exception-cases";
import type { CorrectionSnapshot } from "./quickbooks-correction-rehearsal";
import { GET as getRemediation, POST as postRemediation } from "@/app/api/platform/accounting/quickbooks/remediation/route";
import { GET as getFinancialControls } from "@/app/api/platform/accounting/quickbooks/financial-controls/route";
import type { RemediationPreview } from "./quickbooks-remediation";
import type { FinancialControls } from "./quickbooks-financial-controls";
import { GET as readAccountingWorklist } from "@/app/api/platform/accounting/quickbooks/worklist/route";
import type { AccountingEvent, AccountingEventCursor } from "./quickbooks-audit-events";
import { GET as readCreditObservations, POST as mutateCreditObservations } from "@/app/api/platform/accounting/quickbooks/credit-observations/route";
import { registerQuickBooksSandboxConnection } from "./quickbooks-credentials";
import { saveQuickBooksTaxConfiguration } from "./quickbooks-tax-configuration";
import { GET as readTaxRevisions, POST as recordTaxRevision } from "@/app/api/platform/accounting/quickbooks/tax-revisions/route";
import { inspectQuickBooksInvoiceExport } from "./quickbooks-invoice-preparation";
import { GET as readPaymentApprovals, POST as approveOrVerifyPayment, PATCH as mutatePaymentApproval } from "@/app/api/platform/accounting/quickbooks/payments/route";
import { queueQuickBooksInvoiceExport } from "./quickbooks-invoice-export";
import { executeInvoiceAdoption } from "./quickbooks-invoice-adoption-execution";
import { GET as readCustomerBillingContacts } from "@/app/api/platform/customers/[customerAccountId]/billing-contacts/route";
import { GET as getOnboarding } from "@/app/api/platform/customers/[customerAccountId]/onboarding/route";
import { POST as changeCustomerStatus } from "@/app/api/platform/customers/[customerAccountId]/status/route";
import { PATCH as changeSubscriptionStatus } from "@/app/api/platform/subscriptions/[subscriptionId]/route";
import { GET as readAdministration } from "@/app/api/admin/route";
import { GET as invoiceSchedule } from "@/app/api/platform/subscriptions/[subscriptionId]/billing-schedule/route";
import type { InvoiceBillingSchedule } from "./invoice-billing-schedule";
import { GET as readCapacity, PATCH as updateCapacity } from "@/app/api/platform/subscriptions/[subscriptionId]/capacity/route";
import { POST as administer } from "@/app/api/admin/commands/route";
import { PATCH as bulkClassify } from "@/app/api/platform/customers/[customerAccountId]/licenses/bulk/route";
import { GET as download } from "@/app/api/billing/download/route";
import { GET as platformInvoiceDocument } from "@/app/api/platform/invoices/[invoiceId]/document/route";
import { GET as invoicePayments, PATCH as reversePayment, POST as postPayment } from "@/app/api/platform/invoices/payments/route";
import { GET as invoiceCredits, PATCH as reverseCredit, POST as postCredit } from "@/app/api/platform/invoices/credits/route";
import { GET as platformInvoiceRegister, PATCH as changeInvoiceStatus, POST as postDraftInvoice } from "@/app/api/platform/invoices/route";
import { receivablesAgingColumns } from "./receivables-aging";
import { GET as platformAging } from "@/app/api/platform/invoices/aging/route";
import { GET as overview } from "@/app/api/billing/overview/route";
import { GET as readPlatformAudit } from "@/app/api/platform/audit/route";
import { GET as platformActivity } from "@/app/api/platform/customers/[customerAccountId]/billing-activity/route";
import { GET as clientReconciliation } from "@/app/api/billing/reconciliation/route";
import { GET as clientInvoiceActivity } from "@/app/api/billing/invoices/[invoiceId]/activity/route";
import { GET as platformLifecycle } from "@/app/api/platform/subscriptions/lifecycle/route";
import { GET as platformReconciliation } from "@/app/api/platform/customers/[customerAccountId]/billing-reconciliation/route";
import { GET as platformStatement } from "@/app/api/platform/customers/[customerAccountId]/billing-statement/route";
import { GET as statementPreview } from "@/app/api/billing/statement/route";
import { GET as readClientBillingRequests, POST as exportClientBillingRequests } from "@/app/api/billing/requests/route";
import { GET as listHelpRequests, POST as submitHelpRequest } from "@/app/api/help/support-requests/route";
import { GET as readBillingWorklist, POST as recordBillingFollowUp } from "@/app/api/platform/support/billing-worklist/route";
import { GET as readHelpIntake, POST as actOnHelpIntake } from "@/app/api/platform/support/intake/route";
import { GET as recommendedHelp } from "@/app/api/help/recommendations/route";
import { GET as publishedHelp } from "@/app/api/help/articles/[slug]/route";
import { HelpContentService } from "./help-content";
import { getManualSourceManifest } from "@/lib/platform/manual-source-manifest";
import { GET as previewManual, POST as assembleManual } from "@/app/api/platform/help/manuals/assemble-reviewed-draft/route";
import { POST as publishManual } from "@/app/api/platform/help/manual-releases/[releaseId]/publish/route";
import { CONTROLLED_USER_MANUAL } from "./controlled-user-manual";
import { GET as readHelpBaseline, POST as changeHelpBaseline } from "@/app/api/platform/help/reviewed-baseline/route";
import { GET as clientHistory } from "@/app/api/billing/history/route";
import { GET as exportBillingHistory } from "@/app/api/billing/history/export/route";
import { GET as clientInvoice } from "@/app/api/billing/invoices/[invoiceId]/route";
import { GET as clientSettlement } from "@/app/api/billing/transactions/[kind]/[id]/route";
import { GET as clientSeatAmendments } from "@/app/api/billing/subscription/amendments/route";
import { POST as archiveFile } from "@/app/api/files/[id]/route";
import { lockOrganizationRetention } from "@/lib/retention/record-projection";
import { PrismaRetentionStore,readQualityRecordRetentionDetail } from "@/lib/retention/prisma-store";
import { RetentionService } from "@/lib/retention/service";
import { PrismaRecordStore } from "@/lib/records/record-store";
import { RecordService } from "@/lib/records/records";
import { GET as readSelectedRetention, POST as mutateSelectedRetention } from "@/app/api/records/[recordId]/retention/route";
import {verifyRecordPage,verifyRecordRetention,recordRegisterFilters} from "@/lib/records/register-scope";
import { readRecordRegister, readRecordTypeOptions, exportRecordRegister, recordRegisterPage, recordRegisterExportInput } from "@/lib/records/register";
import { GET as clientContracts } from "@/app/api/billing/subscription/contracts/route";
import { GET as clientSchedule } from "@/app/api/billing/subscription/contracts/[subscriptionId]/schedule/route";
import type { ClientScheduleResult } from "@/lib/billing/client-contract-schedule";
import { GET as clientSubscription } from "@/app/api/billing/subscription/route";
import { POST as activate } from "@/app/api/platform/subscriptions/[subscriptionId]/seat-amendments/activate/route";
import { POST as cancel } from "@/app/api/platform/subscriptions/[subscriptionId]/seat-amendments/cancel/route";
import { GET as history, PATCH as decide, POST as propose } from "@/app/api/platform/subscriptions/[subscriptionId]/seat-amendments/route";
import { db } from "@/lib/db";
import { registerHostedSandboxPersistenceTests } from "../billing/hosted-payment-postgres.integration-suite";
import { canOpenClientBilling } from "@/lib/billing/client-authorization";
import { login, LoginRejectedError } from "@/lib/security/login";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { authenticatePlatformRequest, PlatformAuthenticationRequiredError } from "./authenticated-request";
import type { PlatformAuthorizationContext } from "./authorization";
import { CustomerAccountService } from "./customer-accounts";
import { issueAdministratorEnrollment } from "./administrator-enrollment";
import { redeemAdministratorEnrollment } from "./redeem-administrator-enrollment";
import { requireTenantFeatureEntitlement, resolveCustomerEntitlement, SubscriptionCatalogService } from "./subscriptions";

vi.mock("./authenticated-request", async importOriginal => ({
  ...await importOriginal<typeof import("./authenticated-request")>(),
  authenticatePlatformRequest: vi.fn(),
}));
vi.mock("@/lib/security/authenticated-request", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/security/authenticated-request")>(),
  authenticateRequest: vi.fn(),
}));

const enabled = process.env.RUN_DEMO_FIXTURE_INTEGRATION === "1";
const disposableUrl = "postgresql://trace_qms_test:local_integration_test_only@127.0.0.1:5433/trace_qms_integration_test?schema=public";
const origin = "https://qms.example.test";
const reason = "Synthetic billing integration";
const service = new SubscriptionCatalogService();
const platformActors = new Map<string, PlatformAuthorizationContext>();
const labActors = new Map<string, { organizationId: string; userId: string }>();

function month(offset: number) {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
}

function req(path: string, actor?: string, body?: object, method = "POST", requestOrigin = origin) {
  const headers = new Headers({ origin: requestOrigin });
  if (actor) headers.set("x-test-actor", actor);
  if (body) headers.set("content-type", "application/json");
  return new NextRequest(origin + path, { headers, ...(body && { method, body: JSON.stringify(body) }) });
}

async function data<T>(response: Response, status: number): Promise<T> {
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(status);
  return body.data;
}

async function administrationPermission() {
  const key = "administration.manage";
  await db.permission.createMany({ data: { key }, skipDuplicates: true });
  return db.permission.findUniqueOrThrow({ where: { key } });
}

async function customer(includedFullUsers = 10, {
  includedSites = null,
  onboarding = false,
}: { includedSites?: number | null; onboarding?: boolean } = {}) {
  const customerAccountId = randomUUID();
  const subscriptionId = randomUUID();
  const productId = randomUUID();
  const planId = randomUUID();
  const planVersionId = randomUUID();
  const org = await db.organization.create({ data: { loginCode: `uat-${customerAccountId}`, legalName: "Synthetic lab", displayName: "Synthetic lab" } });
  const user = await db.user.create({ data: {
    organizationId: org.id, email: `${org.id}@example.invalid`, firstName: "Synthetic", lastName: "Viewer", status: "ACTIVE",
  } });
  const role = await db.role.create({ data: { organizationId: org.id, name: "Billing viewer" } });
  const permission = await db.permission.upsert({ where: { key: "billing.read" }, create: { key: "billing.read" }, update: {} });
  await db.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } });
  await db.$executeRaw`
    INSERT INTO "UserRole" ("organizationId","userId","roleId","scopeType")
    VALUES (${org.id}::uuid,${user.id}::uuid,${role.id}::uuid,'ORGANIZATION')
  `;
  await db.$executeRaw`
    INSERT INTO "CustomerAccount" ("id","organizationId","accountCode","legalName","displayName","status","updatedAt")
    VALUES (${customerAccountId}::uuid,${org.id}::uuid,${customerAccountId},'Synthetic lab','Synthetic lab',${onboarding ? 'ONBOARDING' : 'ACTIVE'}::"CustomerAccountStatus",now())
  `;
  await db.$executeRaw`INSERT INTO "Product" ("id","code","name") VALUES (${productId}::uuid,${productId},'Synthetic')`;
  await db.$executeRaw`INSERT INTO "Plan" ("id","productId","code","name") VALUES (${planId}::uuid,${productId}::uuid,${planId},'Synthetic')`;
  await db.$executeRaw`
    INSERT INTO "PlanVersion" ("id","planId","version","status","billingCadence","currency","baseAmountCents","includedFullUsers")
    VALUES (${planVersionId}::uuid,${planId}::uuid,1,'ACTIVE','MONTHLY','USD',50000,${includedFullUsers})
  `;
  await db.$executeRaw`
    INSERT INTO "Subscription" ("id","customerAccountId","planVersionId","status","startsAt","endsAt","contractIncludedSites")
    VALUES (${subscriptionId}::uuid,${customerAccountId}::uuid,${planVersionId}::uuid,${onboarding ? 'PENDING' : 'ACTIVE'}::"SubscriptionStatus",
      ${month(-3)},${month(6)},${includedSites})
  `;
  labActors.set(customerAccountId, { organizationId: org.id, userId: user.id });
  return { customerAccountId, subscriptionId, planVersionId, productId, params: { params: Promise.resolve({ subscriptionId }) } };
}

async function platformActor(label: string, grants: PlatformAuthorizationContext["grants"]) {
  const organization = await db.organization.create({ data: { loginCode: `uat-${randomUUID()}`, legalName: "Synthetic operators", displayName: "Synthetic operators" } });
  const user = await db.user.create({ data: {
    organizationId: organization.id, email: `${organization.id}@example.invalid`, firstName: "Synthetic", lastName: label, status: "ACTIVE",
  } });
  const platformIdentityId = randomUUID();
  const platformMembershipId = randomUUID();
  await db.$executeRaw`
    INSERT INTO "PlatformIdentity" ("id","sourceUserId","status","updatedAt")
    VALUES (${platformIdentityId}::uuid,${user.id}::uuid,'ACTIVE',now())
  `;
  await db.$executeRaw`
    INSERT INTO "PlatformMembership" ("id","identityId","status","updatedAt")
    VALUES (${platformMembershipId}::uuid,${platformIdentityId}::uuid,'ACTIVE',now())
  `;
  const context = { platformIdentityId, platformMembershipId, identityStatus: "ACTIVE", membershipStatus: "ACTIVE", grants } as const;
  platformActors.set(label, context);
  return context;
}

// Seed an approval recorded before its effective date so time-sensitive activation can run against the database clock.
async function pastApproval(subscriptionId: string, effectiveAt = month(-1)) {
  const amendmentId = randomUUID();
  await db.$executeRaw`
    INSERT INTO "SubscriptionSeatAmendment" ("id","subscriptionId","createdByIdentityId","expectedLockVersion",
      "currentAllowance","requestedAllowance","rateCents","currentRecurringCents","revisedRecurringCents","currency","cadence","effectiveAt","reason")
    VALUES (${amendmentId}::uuid,${subscriptionId}::uuid,${platformActors.get("proposer")!.platformIdentityId}::uuid,
      0,10,15,800,50000,54000,'USD','MONTHLY',${effectiveAt},${reason})
  `;
  await db.$executeRaw`
    INSERT INTO "SubscriptionSeatAmendmentDecision" ("amendmentId","creatorIdentityId","actorIdentityId","decision","reason")
    SELECT "id","createdByIdentityId",${platformActors.get("reviewer")!.platformIdentityId}::uuid,'APPROVED',${reason}
    FROM "SubscriptionSeatAmendment" WHERE "id"=${amendmentId}::uuid
  `;
  return amendmentId;
}

describe.skipIf(!enabled)("commercial billing in migrated PostgreSQL", () => {
  let reviewer: PlatformAuthorizationContext;
  beforeAll(async () => {
    expect(process.env.DATABASE_URL).toBe(disposableUrl);
    const [identity] = await db.$queryRaw<{ name: string; username: string }[]>`
      SELECT current_database() AS name, current_user AS username
    `;
    expect(identity).toEqual({ name: "trace_qms_integration_test", username: "trace_qms_test" });
    await platformActor("proposer", ["platform.subscription.manage", "platform.subscription.read"]);
    reviewer = await platformActor("reviewer", ["platform.subscription.manage", "platform.subscription.read", "platform.organization.manage", "platform.organization.read"]);
    await platformActor("viewer", ["platform.subscription.read"]);
    await platformActor("customer-viewer", ["platform.organization.read"]);
    vi.mocked(authenticatePlatformRequest).mockImplementation(async request => {
      const actor = platformActors.get(request.headers.get("x-test-actor") ?? "");
      if (!actor) throw new PlatformAuthenticationRequiredError();
      return actor;
    });
    vi.mocked(authenticateRequest).mockImplementation(async request => {
      const actor = labActors.get(request.headers.get("x-test-actor") ?? "");
      if (!actor) throw new AuthenticationRequiredError();
      return { ...actor, userState: "ACTIVE", grants: [{ permission: "administration.manage", scopeType: "ORGANIZATION", scopeId: null }] };
    });
  });
  afterAll(() => db.$disconnect());

  it("reads all matching regulated records beyond the old register limit and exports audited metadata only", async () => {
    const mine=await customer(), other=await customer();
    const actor=labActors.get(mine.customerAccountId)!, foreign=labActors.get(other.customerAccountId)!;
    const type=randomUUID(), foreignType=randomUUID();
    for(const [tenant,typeId] of [[actor,type],[foreign,foreignType]] as const) {
      await db.$executeRaw`INSERT INTO "RecordType" ("id","organizationId","code","name")
        VALUES (${typeId}::uuid,${tenant.organizationId}::uuid,'SYNTH','Synthetic register')`;
      await db.$executeRaw`INSERT INTO "QualityRecord" ("organizationId","recordTypeId","recordNumber","title","createdByUserId","occurredAt","createdAt")
        SELECT ${tenant.organizationId}::uuid,${typeId}::uuid,'REG-'||n,'=Synthetic 100% register',${tenant.userId}::uuid,
          '2026-11-01T23:59:59Z'::timestamptz,'2026-11-02T12:00:00Z'::timestamptz
        FROM generate_series(1,260) AS n`;
    }
    const context={...actor,userState:"ACTIVE" as const,grants:["record.read","record.export"].map(permission=>({permission,scopeType:"ORGANIZATION" as const,scopeId:null}))};
    const filter={query:"100%",recordTypeId:type,status:"ACTIVE",start:"2026-11-01",end:"2026-11-01"};
    const first=await readRecordRegister(context,recordRegisterPage.parse(filter));
    expect(first).toMatchObject({total:260,page:1,pageSize:50,hasMore:true,capabilities:{canArchive:false,canExport:true,canManageRetention:false}});
    const verified=verifyRecordPage(JSON.parse(JSON.stringify(first)),recordRegisterFilters.parse(filter),1,first.capabilities);
    expect(verified.rows.every(r=>!r.hasFile&&!r.fileAvailable)).toBe(true);
    expect(JSON.stringify(verified)).not.toContain('"fileId"');
    expect(await readRecordTypeOptions(context)).toEqual([{id:type,code:"SYNTH",name:"Synthetic register",active:true}]);
    const exact=recordRegisterFilters.parse({recordId:first.rows[0].id});
    const actual=await readRecordRegister(context,recordRegisterPage.parse(exact));
    expect(verifyRecordPage(JSON.parse(JSON.stringify(actual)),exact,1,actual.capabilities).rows.map(r=>r.id)).toEqual([first.rows[0].id]);
    const foreignScope=recordRegisterPage.parse({recordId:first.rows[0].id});
    expect((await readRecordRegister({...foreign,userState:"ACTIVE",grants:context.grants},foreignScope)).rows).toEqual([]);
    const last=await readRecordRegister(context,recordRegisterPage.parse({...filter,page:6}));
    expect(last).toMatchObject({total:260,hasMore:false});
    expect(last.rows).toHaveLength(10);
    expect(last.rows.some(row=>first.rows.some(start=>start.id===row.id))).toBe(false);
    expect((await readRecordRegister(context,recordRegisterPage.parse({...filter,recordTypeId:foreignType}))).total).toBe(0);
    const input=recordRegisterExportInput.parse({...filter,reason:"Synthetic inspection preparation"});
    await expect(exportRecordRegister({...context,grants:context.grants.slice(0,1)},input)).rejects.toThrow("Access denied");
    const output=await exportRecordRegister(context,input);
    expect(output.rowCount).toBe(260);
    expect(output.csv).toContain("'=Synthetic 100% register");
    expect(output.csv).not.toContain(actor.userId);
    expect(output.csv).not.toContain(foreign.organizationId);
    const [event]=await db.$queryRaw<{newHash:string;metadata:Record<string,unknown>}[]>
      `SELECT "newHash","metadata" FROM "AuditEvent" WHERE "organizationId"=${actor.organizationId}::uuid AND "action"='QUALITY_RECORD_REGISTER_EXPORTED'`;
    expect(event).toMatchObject({newHash:output.sha256,metadata:{rowCount:260,sha256:output.sha256,status:"ACTIVE"}});
    expect(event.metadata).not.toHaveProperty("query");
  });

  it("shares exact quality record retention observations, hold controls, audited exports and archive decisions",async()=>{
    const mine=await customer(),other=await customer();
    const actor=labActors.get(mine.customerAccountId)!,foreign=labActors.get(other.customerAccountId)!;
    const grants=["record.read","record.archive","record.export","administration.manage"].map(permission=>({permission,scopeType:"ORGANIZATION" as const,scopeId:null}));
    const context={...actor,userState:"ACTIVE" as const,grants},external={...foreign,userState:"ACTIVE" as const,grants};
    const reader={...context,grants:grants.filter(g=>g.permission!=="administration.manage")};
    const type=randomUUID(),uncoveredType=randomUUID(),foreignType=randomUUID();
    for(const [tenant,id,code] of [[actor,type,"SYNTH"],[actor,uncoveredType,"MISC"],[foreign,foreignType,"SYNTH"]] as const)
      await db.$executeRaw`INSERT INTO "RecordType" ("id","organizationId","code","name") VALUES (${id}::uuid,${tenant.organizationId}::uuid,${code},'Synthetic policy type')`;
    async function seed(tenant:typeof actor,typeId:string,number:string,days:number){
      const id=randomUUID();await db.$executeRaw`INSERT INTO "QualityRecord" ("id","organizationId","recordTypeId","recordNumber","title","createdByUserId","createdAt")
        VALUES(${id}::uuid,${tenant.organizationId}::uuid,${typeId}::uuid,${number},'Synthetic',${tenant.userId}::uuid,CURRENT_TIMESTAMP-${days}*interval '24 hours')`;
      return id;
    }
    const old=await seed(actor,type,"OLD",40),fresh=await seed(actor,type,"FRESH",2),held=await seed(actor,type,"HELD",40);
    const uncovered=await seed(actor,uncoveredType,"UNCOVERED",5),foreignRecord=await seed(foreign,foreignType,"FOREIGN",40);
    const retention=new RetentionService(new PrismaRetentionStore()),records=new RecordService(new PrismaRecordStore());
    const policy={organizationId:actor.organizationId,recordType:"QualityRecord:SYNTH",retentionDays:30};
    // Nullable jurisdiction is still unique for application callers; competing writes
    // serialize without a schema migration or destructive legacy deduplication.
    const policies=await Promise.allSettled([retention.createPolicy(context,policy),retention.createPolicy(context,policy)]);
    const successful=policies.filter(p=>p.status==="fulfilled");
    expect(successful).toHaveLength(1);const specific=successful[0].value.id;
    expect(await db.retentionPolicy.count({where:{organizationId:actor.organizationId,recordType:policy.recordType}})).toBe(1);
    await expect(retention.createPolicy(context,{...policy,recordType:"QualityRecord:UNKNOWN"})).rejects.toThrow(/unavailable/);
    await expect(retention.createHold(context,{organizationId:actor.organizationId,entityType:"QualityRecord",entityId:foreignRecord,reason:"Foreign"})).rejects.toThrow("Access denied");
    const holdInput={organizationId:actor.organizationId,entityType:"QualityRecord" as const,entityId:held,reason:"Private preservation narrative"};
    const attempts=await Promise.allSettled([retention.createHold(context,holdInput),retention.createHold(context,holdInput)]);
    const accepted=attempts.filter(p=>p.status==="fulfilled");expect(accepted).toHaveLength(1);
    const holdId=accepted[0].value.id;
    const read=async(retentionFilter:string)=>readRecordRegister(reader,recordRegisterPage.parse({retention:retentionFilter}));
    expect(await read("HELD")).toMatchObject({total:1,rows:[{id:held,retentionState:"HELD",activeHoldCount:1,retentionPolicyCount:1}]});
    expect(await read("RETAINED")).toMatchObject({total:1,rows:[{id:fresh}]});
    expect(await read("ELIGIBLE")).toMatchObject({total:1,rows:[{id:old}]});
    expect(await read("NO_POLICY")).toMatchObject({total:1,rows:[{id:uncovered,retentionEligibleAt:null}]});
    expect(JSON.stringify(await read("ALL"))).not.toMatch(/Private preservation narrative|activeHoldIds|retentionPolicyIds/);
    const exported=await exportRecordRegister(reader,recordRegisterExportInput.parse({retention:"HELD",reason:"Synthetic inspection"}));
    expect(exported.rowCount).toBe(1);expect(exported.csv).toContain('"HELD","1","1"');
    expect(exported.csv).not.toContain(holdId);expect(exported.csv).not.toContain("Private preservation narrative");
    expect(await db.auditEvent.findFirst({where:{organizationId:actor.organizationId,action:"QUALITY_RECORD_REGISTER_EXPORTED"}}))
      .toMatchObject({newHash:exported.sha256,metadata:{retention:"HELD",rowCount:1,observedAt:expect.stringMatching(/Z$/)}});
    const detail=await readQualityRecordRetentionDetail(context,held);
    expect(verifyRecordRetention(JSON.parse(JSON.stringify(detail)),held).activeHoldIds).toEqual([holdId]);
    expect(detail).toMatchObject({state:"HELD",activeHolds:[{id:holdId,reason:holdInput.reason}],policies:[{id:specific,retentionDays:30}]});
    await expect(readQualityRecordRetentionDetail(reader,held)).rejects.toThrow("Access denied");
    await expect(readQualityRecordRetentionDetail(external,held)).rejects.toThrow("Access denied");
    const general=await retention.createPolicy(context,{...policy,recordType:"QualityRecord",retentionDays:10});
    expect(await read("RETAINED")).toMatchObject({total:2});
    expect(await readQualityRecordRetentionDetail(context,fresh)).toMatchObject({state:"RETAINED",policies:[{id:specific,retentionDays:30},{id:general.id,retentionDays:10}]});
    const archive=(recordId:string)=>records.archiveRecord(context,{organizationId:actor.organizationId,recordId,reason:"Synthetic governed archive"});
    await expect(archive(held)).rejects.toThrow(/active legal hold/);
    await expect(archive(fresh)).rejects.toThrow(/Retention period/);
    await expect(archive(old)).resolves.toMatchObject({status:"ARCHIVED"});
    // Selected-record endpoint cannot release a sibling's hold even for an admin.
    const path="/api/records/"+held+"/retention",params={params:Promise.resolve({recordId:held})};
    vi.mocked(authenticateRequest).mockResolvedValueOnce(context);
    const get=await readSelectedRetention(req(path,mine.customerAccountId),params);expect(get.status).toBe(200);
    vi.mocked(authenticateRequest).mockResolvedValueOnce(context);
    const wrong=await mutateSelectedRetention(req(path,mine.customerAccountId,{operation:"RELEASE_HOLD",holdId,reason:"Wrong target"}),{params:Promise.resolve({recordId:fresh})});
    expect(wrong.status).toBe(409);
    const release={organizationId:actor.organizationId,holdId,reason:"Synthetic authorized release",expectedRecordId:held};
    const outcomes=await Promise.allSettled([retention.releaseHold(context,release),retention.releaseHold(context,release)]);
    expect(outcomes.filter(p=>p.status==="fulfilled")).toHaveLength(1);
    expect(await db.auditEvent.count({where:{organizationId:actor.organizationId,entityId:holdId,action:"LEGAL_HOLD_RELEASED"}})).toBe(1);
    expect(await read("HELD")).toMatchObject({total:0});
    expect(await archive(held)).toMatchObject({status:"ARCHIVED"});
    // Complete hold history pagination remains tenant-scoped and defaults do not
    // hide an older active hold beneath more recent released observations.
    await db.$executeRaw`INSERT INTO "QualityRecord" ("organizationId","recordTypeId","recordNumber","title","createdByUserId")
      SELECT ${actor.organizationId}::uuid,${type}::uuid,'PAGE-'||n,'Synthetic',${actor.userId}::uuid FROM generate_series(1,51) AS n`;
    await db.$executeRaw`INSERT INTO "LegalHold" ("id","organizationId","entityType","entityId","reason","createdByUserId")
      SELECT gen_random_uuid(),q."organizationId",'QualityRecord',q.id,'Synthetic paging',${actor.userId}::uuid
      FROM "QualityRecord" q WHERE q."organizationId"=${actor.organizationId}::uuid AND q."recordNumber" LIKE 'PAGE-%'`;
    const first=await retention.list(context,actor.organizationId,{holdStatus:"ACTIVE",page:1}),second=await retention.list(context,actor.organizationId,{holdStatus:"ACTIVE",page:2});
    expect(first).toMatchObject({holdTotal:51,pageSize:50,hasMore:true});expect(second).toMatchObject({holdTotal:51,hasMore:false});
    expect(second.holds).toHaveLength(1);expect(first.holds.some(h=>h.id===second.holds[0].id)).toBe(false);
    expect(await retention.list(context,actor.organizationId,{holdStatus:"RELEASED",page:1})).toMatchObject({holdTotal:1,holds:[{id:holdId}]});
    expect(await retention.list(external,foreign.organizationId,{holdStatus:"ALL",page:1})).toMatchObject({holdTotal:0});
    await retention.setPolicyActive(context,{organizationId:actor.organizationId,policyId:specific,active:false});
    await retention.setPolicyActive(context,{organizationId:actor.organizationId,policyId:general.id,active:false});
    expect(await read("NO_POLICY")).toMatchObject({total:4});
    // Logical file archival keeps record-linked evidence available even when the
    // record itself is archived. An in-flight hold also wins before an archive
    // that is waiting on the same tenant retention lock.
    async function file(){
      return db.fileObject.create({data:{organizationId:actor.organizationId,storageKey:"synthetic/"+randomUUID(),originalName:"synthetic.txt",
        mimeType:"text/plain",sizeBytes:10,sha256:"a".repeat(64),status:"AVAILABLE",uploadedByUserId:actor.userId}});
    }
    const attachment=await file(),standalone=await file();
    await db.$executeRaw`UPDATE "QualityRecord" SET "fileId"=${attachment.id}::uuid WHERE id=${old}::uuid AND "organizationId"=${actor.organizationId}::uuid`;
    const fileActor={...context,grants:[...grants,{permission:"document.delete",scopeType:"ORGANIZATION" as const,scopeId:null}]};
    const archiveExactFile=(id:string,requestOrigin=origin)=>{
      vi.mocked(authenticateRequest).mockResolvedValueOnce(fileActor);
      return archiveFile(req("/api/files/"+id,mine.customerAccountId,undefined,"POST",requestOrigin),{params:Promise.resolve({id})});
    };
    expect((await archiveExactFile(attachment.id)).status).toBe(409);
    expect((await db.fileObject.findUniqueOrThrow({where:{id:attachment.id}})).status).toBe("AVAILABLE");
    expect((await archiveExactFile(standalone.id,"https://foreign.invalid")).status).toBe(403);
    let pendingArchive:Promise<Response>|undefined;
    const heldFile=await db.$transaction(async tx=>{
      await lockOrganizationRetention(tx,actor.organizationId);
      pendingArchive=archiveExactFile(standalone.id);
      return tx.legalHold.create({data:{organizationId:actor.organizationId,entityType:"FileObject",entityId:standalone.id,
        reason:"Synthetic simultaneous preservation",createdByUserId:actor.userId}});
    });
    expect((await pendingArchive!).status).toBe(409);
    expect((await db.fileObject.findUniqueOrThrow({where:{id:standalone.id}})).status).toBe("AVAILABLE");
    await retention.releaseHold(context,{organizationId:actor.organizationId,holdId:heldFile.id,reason:"Synthetic release"});
    expect((await archiveExactFile(standalone.id)).status).toBe(200);
    expect((await archiveExactFile(standalone.id)).status).toBe(409);
    expect(await db.auditEvent.count({where:{organizationId:actor.organizationId,entityId:standalone.id,action:"FILE_ARCHIVED"}})).toBe(1);
  },30000);

  it("records billing questions in customer support history and the authorized platform intake queue", async () => {
    const first = await customer();
    const other = await customer();
    const actor = labActors.get(first.customerAccountId)!;
    await platformActor("support", ["platform.support.request"]);
    const path = "/api/help/support-requests";
    const input = {
      subject: "Payment instructions", description: "Please send the available payment instructions.",
      category: "BILLING", priority: "NORMAL", pageContext: "billing", browserFamily: "Chrome",
    };

    expect((await submitHelpRequest(req(path, undefined, input))).status).toBe(401);
    const submitted = await data<{ id: string }>(await submitHelpRequest(req(path, first.customerAccountId, input)), 201);
    expect(await data(await listHelpRequests(req(path, first.customerAccountId)), 200)).toEqual([
      expect.objectContaining({ id: submitted.id, subject: input.subject, category: "BILLING", status: "OPEN" }),
    ]);
    expect(await data(await listHelpRequests(req(path, other.customerAccountId)), 200)).toEqual([]);
    expect(await db.auditEvent.findFirst({
      where: { organizationId: actor.organizationId, actorUserId: actor.userId, entityId: submitted.id },
    })).toMatchObject({
      action: "HELP_SUPPORT_REQUEST_SUBMITTED",
      metadata: { category: "BILLING", pageContext: "billing" },
    });

    const intakePath = "/api/platform/support/intake?status=OPEN";
    expect((await readHelpIntake(req(intakePath, "viewer"))).status).toBe(403);
    expect(await data(await readHelpIntake(req(intakePath, "support")), 200)).toEqual([
      expect.objectContaining({ id: submitted.id, category: "BILLING", pageContext: "billing", organizationId: actor.organizationId }),
    ]);
  });

  it("resolves billing requests to the linked commercial account only for authorized support operators", async () => {
    const first = await customer();
    const other = await customer();
    const requestPath = "/api/help/support-requests";
    const input = {
      subject: "Payment instructions", description: "Please send the available payment instructions.",
      category: "BILLING", priority: "NORMAL", pageContext: "billing",
    };
    const submit = async (actor: string, category = "BILLING") =>
      data<{ id: string }>(await submitHelpRequest(req(requestPath, actor, { ...input, category })), 201);
    const selectedRequest = await submit(first.customerAccountId);
    const otherRequest = await submit(other.customerAccountId);
    const generalRequest = await submit(first.customerAccountId, "GENERAL");
    await platformActor("billing-support", ["platform.support.request", "platform.subscription.read", "platform.organization.read"]);
    await platformActor("support-without-organization", ["platform.support.request", "platform.subscription.read"]);
    await platformActor("support-without-subscription", ["platform.support.request", "platform.organization.read"]);
    const resolve = (id: string, actor = "billing-support") =>
      readHelpIntake(req(`/api/platform/support/intake?view=billing-customer&id=${id}`, actor));

    const found = await resolve(selectedRequest.id);
    expect(found.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await data(found, 200)).toEqual({
      id: first.customerAccountId, organizationId: labActors.get(first.customerAccountId)!.organizationId,
      accountCode: first.customerAccountId, legalName: "Synthetic lab", displayName: "Synthetic lab", status: "ACTIVE", billingInvoiceId: null,
    });
    expect(await data(await resolve(otherRequest.id), 200)).toMatchObject({ id: other.customerAccountId });
    expect((await resolve(generalRequest.id)).status).toBe(404);
    expect((await resolve(randomUUID())).status).toBe(404);
    expect((await resolve("invalid")).status).toBe(400);
    expect((await resolve(selectedRequest.id, "reviewer")).status).toBe(403);
    expect((await resolve(selectedRequest.id, "support-without-organization")).status).toBe(403);
    expect((await resolve(selectedRequest.id, "support-without-subscription")).status).toBe(403);
    expect((await resolve(selectedRequest.id, first.customerAccountId)).status).toBe(401);

    const unlinkedOrganization = await db.organization.create({ data: {
      loginCode: `uat-${randomUUID()}`, legalName: "Synthetic unlinked lab", displayName: "Synthetic unlinked lab",
    } });
    const user = await db.user.create({ data: {
      organizationId: unlinkedOrganization.id, email: `${unlinkedOrganization.id}@example.invalid`,
      firstName: "Synthetic", lastName: "Requester", status: "ACTIVE",
    } });
    labActors.set(unlinkedOrganization.id, { organizationId: unlinkedOrganization.id, userId: user.id });
    const unlinked = await submit(unlinkedOrganization.id);
    expect((await resolve(unlinked.id)).status).toBe(404);
  });

  it("tracks revision-bound internal billing follow-up, scoped worklists, late SLAs and audited exports", async () => {
    const first=await customer(), other=await customer();
    const alice=await platformActor("billing-followup-alice",["platform.support.request","platform.subscription.read"]);
    const bob=await platformActor("billing-followup-bob",["platform.support.request","platform.subscription.read"]);
    const supportOnly=await platformActor("billing-followup-support-only",["platform.support.request"]);
    // This service and its database guard use persisted grants, not only the mocked authorization context.
    for(const actor of [alice,bob,supportOnly]){
      const roleId=randomUUID();
      await db.$executeRaw`INSERT INTO "PlatformRole" ("id","name","updatedAt") VALUES (${roleId}::uuid,${roleId},CURRENT_TIMESTAMP)`;
      await db.$executeRaw`INSERT INTO "PlatformMembershipRole" ("membershipId","roleId") VALUES (${actor.platformMembershipId}::uuid,${roleId}::uuid)`;
      for(const permission of actor.grants)await db.$executeRaw`
        INSERT INTO "PlatformRolePermission" ("roleId","permissionId")
        SELECT ${roleId}::uuid,"id" FROM "PlatformPermission" WHERE "key"=${permission}
      `;
    }
    const label="billing-followup-alice",peer="billing-followup-bob",base="/api/platform/support/billing-worklist";
    const input={subject:"Synthetic confidential question",description:"Synthetic private customer message.",category:"BILLING",priority:"HIGH"};
    const submitted=await data<{id:string}>(await submitHelpRequest(req("/api/help/support-requests",first.customerAccountId,input)),201);
    const otherRequest=await data<{id:string}>(await submitHelpRequest(req("/api/help/support-requests",other.customerAccountId,input)),201);
    const general=await data<{id:string}>(await submitHelpRequest(req("/api/help/support-requests",first.customerAccountId,{...input,category:"GENERAL"})),201);
    const read=(query="",actor=label)=>readBillingWorklist(req(base+query,actor));
    expect((await read("","billing-followup-support-only")).status).toBe(403);
    expect((await read("",first.customerAccountId)).status).toBe(401);
    expect((await read("?focus=MINE&focus=ALL")).status).toBe(400);
    expect((await read("?requestId="+general.id)).status).toBe(404);
    const owners=await data<Array<{platformIdentityId:string;billingEligible:boolean}>>(await readHelpIntake(req("/api/platform/support/intake?view=billing-owners",label)),200);
    expect(owners).toEqual(expect.arrayContaining([expect.objectContaining({platformIdentityId:alice.platformIdentityId,billingEligible:true})]));
    expect(owners.some(o=>o.platformIdentityId===supportOnly.platformIdentityId)).toBe(false);
    expect((await read("?format=csv&page=1")).status).toBe(400);
    expect(await data(await read("?focus=MINE"),200)).toMatchObject({total:0,items:[]});
    const due=new Date(Date.now()+3600000).toISOString();
    const assign=(ownerId:string,revision:number|undefined,actor=label,requestOrigin=origin)=>actOnHelpIntake(req(
      "/api/platform/support/intake?id="+submitted.id,actor,{action:"ASSIGN",assignedToIdentityId:ownerId,
        expectedAssignmentRevision:revision,responseDueAt:due,closureDueAt:due,reason},"POST",requestOrigin));
    expect((await assign(alice.platformIdentityId,undefined)).status).toBe(409);
    expect((await assign(supportOnly.platformIdentityId,0)).status).toBe(400);
    expect((await assign(alice.platformIdentityId,0,label,"https://foreign.example.test")).status).toBe(403);
    expect((await assign(alice.platformIdentityId,0)).status).toBe(200);
    expect((await assign(bob.platformIdentityId,0)).status).toBe(409);
    const mine=await data<{items:Array<{id:string;assignmentRevision:number}>; total:number}>(await read("?focus=MINE"),200);
    expect(mine).toMatchObject({total:1,items:[{id:submitted.id,assignmentRevision:1,canFollowUp:true,followUpSequence:0}]});
    const unassigned=await data<{items:Array<{id:string}>}>(await read("?focus=UNASSIGNED"),200);
    expect(unassigned.items.some(item=>item.id===otherRequest.id)).toBe(true);
    await db.$executeRaw`UPDATE "HelpSupportRequest" SET "responseDueAt"=CURRENT_TIMESTAMP-INTERVAL '1 hour' WHERE "id"=${otherRequest.id}::uuid`;
    const overdue=await data<{items:Array<{id:string}>}>(await read("?focus=OVERDUE"),200);
    expect(overdue.items.some(item=>item.id===otherRequest.id)).toBe(true);
    const command={requestId:submitted.id,assignmentRevision:1,expectedSequence:0,submissionKey:randomUUID(),
      outcome:"WAITING_INTERNAL",nextFollowUpAt:due,reason:"Synthetic private internal follow-up."};
    const record=(body:object=command,actor=label,requestOrigin=origin)=>recordBillingFollowUp(req(base,actor,body,"POST",requestOrigin));
    expect((await record(command,peer)).status).toBe(409);
    expect((await record(command,label,"https://foreign.example.test")).status).toBe(403);
    const [one,two]=await Promise.all([record(),record()]);
    const created=await data<{id:string;sequence:number}>(one,200);
    expect(await data(two,200)).toEqual(created);
    expect((await record({...command,reason:"Changed"})).status).toBe(409);
    expect((await record({...command,submissionKey:randomUUID()})).status).toBe(409);
    expect(await data(await read("?requestId="+submitted.id),200)).toMatchObject([{id:created.id,sequence:1,assignmentRevision:1,reason:command.reason}]);
    await expect(db.$executeRaw`UPDATE "BillingSupportFollowUp" SET "reason"='Changed' WHERE "id"=${created.id}::uuid`).rejects.toThrow("append-only");
    expect((await assign(bob.platformIdentityId,1)).status).toBe(200);
    expect((await record({...command,submissionKey:randomUUID(),expectedSequence:1})).status).toBe(409);
    expect(await data(await read("?focus=MINE",peer),200)).toMatchObject({total:1,items:[{id:submitted.id,assignmentRevision:2,followUpSequence:0,canFollowUp:true}]});
    const newCommand={...command,submissionKey:randomUUID(),assignmentRevision:2,outcome:"READY_TO_RESOLVE"};
    expect((await record(newCommand,peer)).status).toBe(200);
    // Complete immutable history remains accessible beyond the latest 20.
    for(let sequence=1;sequence<=20;sequence++){
      expect((await record({...newCommand,submissionKey:randomUUID(),expectedSequence:sequence},peer)).status).toBe(200);
    }
    const firstHistoryResponse=await read("?requestId="+submitted.id,peer);
    expect(firstHistoryResponse.status).toBe(200);
    const firstHistory=await firstHistoryResponse.json() as {data:{id:string;assignmentRevision:number;sequence:number}[];nextBefore:string|null};
    expect(firstHistory.data).toHaveLength(20);
    expect(firstHistory.data[0]).toMatchObject({assignmentRevision:2,sequence:21});
    expect(firstHistory.nextBefore).toBe(firstHistory.data.at(-1)?.id);
    const secondHistoryResponse=await read("?requestId="+submitted.id+"&before="+firstHistory.nextBefore,peer);
    expect(secondHistoryResponse.status).toBe(200);
    const secondHistory=await secondHistoryResponse.json() as typeof firstHistory;
    expect(secondHistory).toMatchObject({data:[{assignmentRevision:2,sequence:1},{assignmentRevision:1,sequence:1}],nextBefore:null});
    expect(new Set([...firstHistory.data,...secondHistory.data].map(row=>row.id)).size).toBe(22);
    expect((await read("?requestId="+otherRequest.id+"&before="+firstHistory.nextBefore,peer)).status).toBe(404);
    expect((await read("?requestId="+submitted.id+"&before="+randomUUID(),peer)).status).toBe(404);
    expect((await read("?requestId="+submitted.id+"&before="+firstHistory.nextBefore+"&page=2",peer)).status).toBe(400);
    expect((await read("?requestId="+submitted.id+"&before="+firstHistory.nextBefore,"billing-followup-support-only")).status).toBe(403);

    expect(await data(await read("?focus=FOLLOW_UP_DUE",peer),200)).toMatchObject({total:0,items:[]});
    await expect(db.$executeRaw`UPDATE "HelpSupportRequest" SET "assignmentRevision"=9 WHERE "id"=${submitted.id}::uuid`).rejects.toThrow("database managed");
    const tenant=labActors.get(first.customerAccountId)!;
    expect(await db.notificationOutbox.count({where:{organizationId:tenant.organizationId,recipientUserId:tenant.userId}})).toBe(0);
    const customerHistory=await data(await listHelpRequests(req("/api/help/support-requests?id="+submitted.id,first.customerAccountId)),200);
    expect(JSON.stringify(customerHistory)).not.toContain(command.reason);
    expect(JSON.stringify(customerHistory)).not.toContain("assignmentRevision");

    // An acknowledged response's original target is not editable by reassignment.
    expect((await actOnHelpIntake(req("/api/platform/support/intake?id="+submitted.id,peer,{action:"ACKNOWLEDGE",reason}))).status).toBe(200);
    expect((await actOnHelpIntake(req("/api/platform/support/intake?id="+submitted.id,peer,{
      action:"ASSIGN",assignedToIdentityId:alice.platformIdentityId,expectedAssignmentRevision:2,
      responseDueAt:new Date(Date.now()+7200000).toISOString(),closureDueAt:null,reason
    }))).status).toBe(409);
    // Simulate a historical target and late completion using the disposable database only.
    await db.$executeRaw`UPDATE "HelpSupportRequest" SET "responseDueAt"=CURRENT_TIMESTAMP-INTERVAL '2 hours',
      "closureDueAt"=CURRENT_TIMESTAMP-INTERVAL '1 hour',"acknowledgedAt"=CURRENT_TIMESTAMP-INTERVAL '30 minutes',
      "closedAt"=CURRENT_TIMESTAMP,"status"='CLOSED' WHERE "id"=${submitted.id}::uuid`;
    expect(await data(await read("?status=CLOSED&focus=MINE",peer),200)).toMatchObject({total:1,items:[{id:submitted.id,responseSlaState:"LATE",closureSlaState:"LATE",canFollowUp:false}]});
    expect((await record({...newCommand,submissionKey:randomUUID(),expectedSequence:1},peer)).status).toBe(409);
    const csvResponse=await read("?status=CLOSED&focus=MINE&format=csv",peer);
    expect(csvResponse.status).toBe(200);
    expect(csvResponse.headers.get("cache-control")).toBe("private, no-store");
    const csv=await csvResponse.text();
    expect(csv).toContain(submitted.id);expect(csv).not.toContain(otherRequest.id);
    expect(csv).not.toContain(command.reason);expect(csv).not.toContain(input.description);expect(csv).not.toContain(input.subject);
    const audit=await db.$queryRaw<{metadata:Record<string,unknown>}[]>`
      SELECT "metadata" FROM "PlatformAuditEvent" WHERE "actorIdentityId"=${bob.platformIdentityId}::uuid AND "action"='billing.support.worklist.exported'
    `;
    expect(audit).toMatchObject([{metadata:{rowCount:1,status:"CLOSED",focus:"MINE",sha256:createHash("sha256").update(csv).digest("hex")}}]);
    const events=await db.$queryRaw<{count:number}[]>`SELECT count(*)::int AS "count" FROM "PlatformAuditEvent"
      WHERE "entityId"=${submitted.id}::uuid AND "action"='billing.support.followup.recorded'`;
    expect(events[0].count).toBe(22);
    await db.$executeRaw`INSERT INTO "HelpSupportRequest" ("id","organizationId","submittedByUserId","subject","description","category","priority",
      "assignedToIdentityId","assignedAt") SELECT gen_random_uuid(),${tenant.organizationId}::uuid,${tenant.userId}::uuid,
        'Synthetic pagination','Synthetic pagination fixture.','BILLING','NORMAL',${alice.platformIdentityId}::uuid,CURRENT_TIMESTAMP FROM generate_series(1,51)`;
    const page1=await data<{items:Array<{id:string}>;total:number}>(await read("?focus=MINE&page=1"),200);
    const page2=await data<{items:Array<{id:string}>;total:number}>(await read("?focus=MINE&page=2"),200);
    expect(page1.total).toBe(51);expect(page1.items).toHaveLength(50);expect(page2.items).toHaveLength(1);
    expect(page1.items.some(item=>item.id===page2.items[0].id)).toBe(false);
  },15000);

  it("publishes one billing resolution atomically and exposes it only to the requester", async () => {
    const customerFixture = await customer();
    const otherCustomer = await customer();
    const requester = labActors.get(customerFixture.customerAccountId)!;
    const colleague = await db.user.create({ data: {
      organizationId: requester.organizationId, email: `${randomUUID()}@example.invalid`,
      firstName: "Synthetic", lastName: "Colleague", status: "ACTIVE",
    } });
    labActors.set(colleague.id, { organizationId: requester.organizationId, userId: colleague.id });
    await platformActor("billing-resolver", ["platform.support.request", "platform.subscription.read"]);
    await platformActor("billing-resolver-peer", ["platform.support.request", "platform.subscription.read"]);
    const path = "/api/help/support-requests";
    const input = {
      subject: "Payment instructions", description: "Please send the available payment instructions.",
      category: "BILLING", priority: "NORMAL",
    };
    const submitted = await data<{ id: string }>(await submitHelpRequest(req(path, customerFixture.customerAccountId, input)), 201);
    const general = await data<{ id: string }>(await submitHelpRequest(req(path, customerFixture.customerAccountId, { ...input, category: "GENERAL" })), 201);
    const message = "We reviewed your question. Please contact your authorized billing representative.";
    const resolve = (id = submitted.id, actor = "billing-resolver", text = message, requestOrigin = origin) =>
      actOnHelpIntake(req(`/api/platform/support/intake?id=${id}`, actor, { action: "RESOLVE_BILLING", message: text }, "POST", requestOrigin));
    expect((await resolve(submitted.id, "support")).status).toBe(403);
    expect((await resolve(submitted.id, "viewer")).status).toBe(403);
    expect((await resolve(submitted.id, "billing-resolver", message, "https://foreign.example.test")).status).toBe(403);
    expect((await resolve(general.id)).status).toBe(409);

    const outcomes = await Promise.all([resolve(), resolve()]);
    expect(outcomes.map(response => response.status)).toEqual([200, 200]);
    expect((await resolve(submitted.id, "billing-resolver", message + " Changed.")).status).toBe(409);
    expect((await resolve(submitted.id, "billing-resolver-peer")).status).toBe(409);
    const history = await data(await listHelpRequests(req(path, customerFixture.customerAccountId)), 200);
    expect(history).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: submitted.id, status: "CLOSED", customerResolution: message }),
      expect.objectContaining({ id: general.id, status: "OPEN", customerResolution: null }),
    ]));
    expect(await data(await listHelpRequests(req(path, colleague.id)), 200)).toEqual([]);
    expect(await data(await listHelpRequests(req(path, otherCustomer.customerAccountId)), 200)).toEqual([]);

    const exactPath = `${path}?id=${submitted.id}`;
    const readExact = (actor?: string, url = exactPath) => listHelpRequests(req(url, actor));
    const focused = await readExact(customerFixture.customerAccountId);
    expect(focused.headers.get("Cache-Control")).toBe("no-store");
    expect(await data(focused, 200)).toEqual([
      expect.objectContaining({ id: submitted.id, customerResolution: message }),
    ]);
    for (const actor of [colleague.id, otherCustomer.customerAccountId]) {
      expect((await readExact(actor)).status).toBe(404);
    }
    expect((await readExact(customerFixture.customerAccountId, `${path}?id=${randomUUID()}`)).status).toBe(404);
    expect((await readExact(customerFixture.customerAccountId, `${path}?id=invalid`)).status).toBe(400);
    expect((await readExact()).status).toBe(401);

    await db.$executeRaw`
      INSERT INTO "HelpSupportRequest" ("id", "organizationId", "submittedByUserId", "subject", "description", "category", "priority", "submittedAt")
      SELECT gen_random_uuid(), ${requester.organizationId}::uuid, ${requester.userId}::uuid,
        'Synthetic newer support request', 'Synthetic request history fixture.', 'GENERAL', 'NORMAL', CURRENT_TIMESTAMP + INTERVAL '1 second'
      FROM generate_series(1, 100)
    `;
    const recent = await data<{ id: string }[]>(await listHelpRequests(req(path, customerFixture.customerAccountId)), 200);
    expect(recent).toHaveLength(100);
    expect(recent.some(item => item.id === submitted.id)).toBe(false);
    expect(await data(await readExact(customerFixture.customerAccountId), 200)).toEqual([
      expect.objectContaining({ id: submitted.id, customerResolution: message }),
    ]);

    const events = await db.$queryRaw<{ metadata: Record<string, unknown> }[]>`
      SELECT "metadata" FROM "PlatformAuditEvent" WHERE "entityId" = ${submitted.id}::uuid
    `;
    expect(events).toEqual([{ metadata: { customerResolutionPublished: true, targetOrganizationId: requester.organizationId, status: "CLOSED" } }]);
    const notifications = await db.notificationOutbox.findMany({ where: {
      organizationId: requester.organizationId, recipientUserId: requester.userId,
      eventKey: `help-support-request:${submitted.id}:status:closed`,
    } });
    expect(notifications).toHaveLength(1);
    expect(notifications[0].channel).toBe("IN_APP");
    expect(JSON.stringify(notifications[0].payload)).not.toContain(message);
    await expect(db.$executeRaw`UPDATE "BillingSupportResolution" SET "message" = 'Changed' WHERE "requestId" = ${submitted.id}::uuid`).rejects.toThrow("append-only");
  });

  it("attaches only tenant-authorized issued invoices to billing support requests", async () => {
    await platformActor("invoice-support", ["platform.support.request"]);
    await platformActor("invoice-support-billing", ["platform.support.request", "platform.subscription.read", "platform.organization.read"]);
    const first = await customer();
    const other = await customer();
    const fixture = await service.createDraftInvoice(reviewer, { subscriptionId: first.subscriptionId, periodStartsAt: month(-2), reason });
    const draft = await service.createDraftInvoice(reviewer, { subscriptionId: first.subscriptionId, periodStartsAt: month(-1), reason });
    await service.transitionInvoice(reviewer, {
      invoiceId: fixture.id, action: "ISSUE", expectedStatus: "DRAFT", dueAt: new Date(Date.now() + 864000000), reason,
    });
    const tenant = labActors.get(first.customerAccountId)!;
    const colleague = await db.user.create({ data: {
      organizationId: tenant.organizationId, email: `${randomUUID()}@example.invalid`,
      firstName: "Synthetic", lastName: "No billing role", status: "ACTIVE",
    } });
    labActors.set(colleague.id, { organizationId: tenant.organizationId, userId: colleague.id });
    const input = {
      subject: "Payment instructions", description: "Please send available payment instructions.",
      category: "BILLING", priority: "NORMAL", billingInvoiceId: fixture.id,
    };
    const submit = (actor: string, body = input, requestOrigin = origin) =>
      submitHelpRequest(req("/api/help/support-requests", actor, body, "POST", requestOrigin));

    expect((await submit(other.customerAccountId)).status).toBe(404);
    expect((await submit(colleague.id)).status).toBe(404);
    expect((await submit(first.customerAccountId, { ...input, billingInvoiceId: draft.id })).status).toBe(404);
    expect((await submit(first.customerAccountId, { ...input, billingInvoiceId: randomUUID() })).status).toBe(404);
    expect((await submit(first.customerAccountId, { ...input, category: "GENERAL" })).status).toBe(400);
    expect((await submit(first.customerAccountId, input, "https://foreign.example.test")).status).toBe(403);

    const submitted = await data<{ id: string }>(await submit(first.customerAccountId), 201);
    const references = await db.$queryRaw<{ billingInvoiceId: string }[]>`
      SELECT "billingInvoiceId" FROM "HelpSupportRequest" WHERE "organizationId" = ${tenant.organizationId}::uuid
    `;
    expect(references).toEqual([{ billingInvoiceId: fixture.id }]);
    const ownRequest = (actor: string, id = submitted.id) => listHelpRequests(req("/api/help/support-requests?id=" + id, actor));
    expect(await data(await ownRequest(first.customerAccountId), 200)).toMatchObject([
      { id: submitted.id, billingInvoice: { id: fixture.id, number: fixture.invoiceNumber } },
    ]);
    expect((await ownRequest(colleague.id)).status).toBe(404);
    expect((await ownRequest(other.customerAccountId)).status).toBe(404);
    expect(await db.auditEvent.findFirst({ where: {
      organizationId: tenant.organizationId, actorUserId: tenant.userId, entityId: submitted.id,
    } })).toMatchObject({ metadata: { category: "BILLING", billingInvoiceId: fixture.id } });

    const intake = "/api/platform/support/intake?status=OPEN";
    type Intake = { id: string; billingInvoiceNumber: string | null };
    const support = await data<Intake[]>(await readHelpIntake(req(intake, "invoice-support")), 200);
    expect(support.find(item => item.id === submitted.id)?.billingInvoiceNumber).toBeNull();
    const billing = await data<Intake[]>(await readHelpIntake(req(intake, "invoice-support-billing")), 200);
    expect(billing.find(item => item.id === submitted.id)?.billingInvoiceNumber).toBe(fixture.invoiceNumber);
    const resolved = await readHelpIntake(req(`/api/platform/support/intake?view=billing-customer&id=${submitted.id}`, "invoice-support-billing"));
    expect(await data(resolved, 200)).toMatchObject({ id: first.customerAccountId, billingInvoiceId: fixture.id });

    const readRegister = (customerId: string) => platformInvoiceRegister(req(
      `/api/platform/invoices?customerAccountId=${customerId}&invoiceId=${fixture.id}`, "invoice-support-billing",
    ));
    expect(await data(await readRegister(first.customerAccountId), 200)).toMatchObject([{ id: fixture.id }]);
    expect(await data(await readRegister(other.customerAccountId), 200)).toEqual([]);

    const staleRequest = randomUUID();
    const otherTenant = labActors.get(other.customerAccountId)!;
    await db.$executeRaw`
      INSERT INTO "HelpSupportRequest" ("id","organizationId","submittedByUserId","subject","description","category","priority","billingInvoiceId")
      VALUES (${staleRequest}::uuid,${otherTenant.organizationId}::uuid,${otherTenant.userId}::uuid,
              'Synthetic stale account binding','Synthetic mismatch for invoice linkage validation.','BILLING','NORMAL',${fixture.id}::uuid)
    `;
    expect((await readHelpIntake(req(
      `/api/platform/support/intake?view=billing-customer&id=${staleRequest}`, "invoice-support-billing",
    ))).status).toBe(404);
    const afterStale = await data<Intake[]>(await readHelpIntake(req(intake, "invoice-support-billing")), 200);
    expect(afterStale.find(item => item.id === staleRequest)?.billingInvoiceNumber).toBeNull();
    const staleHistory = await data<Record<string, unknown>[]>(await ownRequest(other.customerAccountId, staleRequest), 200);
    expect(staleHistory[0]).not.toHaveProperty("billingInvoice");
    // The collection review uses the same invoice-filtered support worklist.
    const scoped = "/api/platform/support/billing-worklist?invoiceId="+fixture.id;
    expect(await data(await readBillingWorklist(req(scoped,"invoice-support-billing")),200)).toMatchObject({total:1,items:[{id:submitted.id,billingInvoiceNumber:fixture.invoiceNumber}]});
    expect((await readBillingWorklist(req(scoped,"invoice-support"))).status).toBe(403);
    expect((await readBillingWorklist(req(scoped,"viewer"))).status).toBe(403);
    expect((await readBillingWorklist(req(scoped+"&invoiceId="+draft.id,"invoice-support-billing"))).status).toBe(400);
    const exported=await readBillingWorklist(req(scoped+"&format=csv","invoice-support-billing"));
    expect(exported.status).toBe(200);
    const csv=await exported.text();
    expect(csv).toContain(submitted.id);
    expect(csv).not.toContain(staleRequest);
    expect(csv).not.toContain(input.description);
    const audits=await db.$queryRaw<{metadata:Record<string,unknown>}[]>`SELECT "metadata" FROM "PlatformAuditEvent" WHERE "action"='billing.support.worklist.exported'
      AND "metadata"->>'invoiceId'=${fixture.id}`;
    expect(audits).toMatchObject([{metadata:{invoiceId:fixture.id,rowCount:1}}]);
    const invoiceHistory=(actor:string,id=fixture.id)=>listHelpRequests(req("/api/help/support-requests?invoiceId="+id,actor));
    expect(await data(await invoiceHistory(first.customerAccountId),200)).toMatchObject([{id:submitted.id,billingInvoice:{id:fixture.id}}]);
    expect((await invoiceHistory(other.customerAccountId)).status).toBe(404);
    expect((await invoiceHistory(colleague.id)).status).toBe(403);
    expect((await invoiceHistory(first.customerAccountId,draft.id)).status).toBe(404);
    expect((await invoiceHistory(first.customerAccountId,randomUUID())).status).toBe(404);
    expect((await listHelpRequests(req("/api/help/support-requests?invoiceId="+fixture.id+"&id="+submitted.id,first.customerAccountId))).status).toBe(400);
    await db.$executeRaw`
      UPDATE "UserRole" SET "scopeType" = 'SITE', "scopeId" = ${randomUUID()}::uuid
      WHERE "organizationId" = ${tenant.organizationId}::uuid AND "userId" = ${tenant.userId}::uuid
    `;
    const revokedHistory = await data<Record<string, unknown>[]>(await ownRequest(first.customerAccountId), 200);
    expect(revokedHistory[0]).toMatchObject({ id: submitted.id });
    expect(revokedHistory[0]).not.toHaveProperty("billingInvoice");
    expect((await invoiceHistory(first.customerAccountId)).status).toBe(403);
  });

  it("paginates requester-owned invoice history without losing tied timestamps or crossing scope", async () => {
    const first = await customer();
    const other = await customer();
    const tenant = labActors.get(first.customerAccountId)!;
    const invoice = await service.createDraftInvoice(reviewer, { subscriptionId: first.subscriptionId, periodStartsAt: month(-2), reason });
    await service.transitionInvoice(reviewer, {
      invoiceId: invoice.id, action: "ISSUE", expectedStatus: "DRAFT", dueAt: new Date(Date.now() + 864000000), reason,
    });
    const ids = Array.from({ length: 103 }, () => randomUUID()).sort();
    // Equal timestamps force the UUID tie-breaker across page boundaries.
    await db.$executeRaw`
      INSERT INTO "HelpSupportRequest" ("id","organizationId","submittedByUserId","subject","description","category","priority","billingInvoiceId","submittedAt")
      SELECT id::uuid,${tenant.organizationId}::uuid,${tenant.userId}::uuid,'Synthetic invoice question',
        'Synthetic pagination history fixture.','BILLING','NORMAL',${invoice.id}::uuid,'2026-12-01T12:00:00Z'::timestamptz
      FROM unnest(${ids}::text[]) AS id
    `;
    const unrelated = randomUUID();
    await db.$executeRaw`
      INSERT INTO "HelpSupportRequest" ("id","organizationId","submittedByUserId","subject","description","category","priority","submittedAt")
      VALUES (${unrelated}::uuid,${tenant.organizationId}::uuid,${tenant.userId}::uuid,'Synthetic general question','Synthetic separate history fixture.','GENERAL','NORMAL','2026-12-02T12:00:00Z'::timestamptz)
    `;
    const path = "/api/help/support-requests?invoiceId=" + invoice.id;
    const firstPage = await listHelpRequests(req(path, first.customerAccountId));
    expect(firstPage.status).toBe(200);
    const page = await firstPage.json();
    expect(page.data.map((item: { id: string }) => item.id)).toEqual(ids.slice(0, 100));
    expect(page.nextBefore).toBe(ids[99]);
    const lastPage = await listHelpRequests(req(path + "&before=" + page.nextBefore, first.customerAccountId));
    expect(lastPage.status).toBe(200);
    const last = await lastPage.json();
    expect(last.data.map((item: { id: string }) => item.id)).toEqual(ids.slice(100));
    expect(last.nextBefore).toBeNull();
    expect((await listHelpRequests(req(path + "&before=" + unrelated, first.customerAccountId))).status).toBe(404);
    expect((await listHelpRequests(req("/api/help/support-requests?before=" + page.nextBefore, other.customerAccountId))).status).toBe(404);
    expect((await listHelpRequests(req("/api/help/support-requests?before=" + page.nextBefore + "&id=" + ids[0], first.customerAccountId))).status).toBe(400);
    expect((await listHelpRequests(req(path + "&before=invalid", first.customerAccountId))).status).toBe(400);
    const all = await listHelpRequests(req("/api/help/support-requests", first.customerAccountId));
    expect(all.status).toBe(200);
    const allPage = await all.json();
    expect(allPage.data).toHaveLength(100);
    expect(allPage.data[0].id).toBe(unrelated);
    expect(allPage.nextBefore).toBe(ids[98]);
  });

  it("consolidates requester-owned billing requests, exact invoice scope, status counts and role-safe invoice navigation",async()=>{
    const first=await customer(),foreign=await customer(),onboarding=await customer(10,{onboarding:true});
    const actor=labActors.get(first.customerAccountId)!,foreignActor=labActors.get(foreign.customerAccountId)!;
    const role=await db.role.findFirstOrThrow({where:{organizationId:actor.organizationId,name:"Billing viewer"}});
    const peer=await db.user.create({data:{organizationId:actor.organizationId,email:`${randomUUID()}@example.invalid`,firstName:"Synthetic",lastName:"Peer",status:"ACTIVE"}});
    labActors.set(peer.id,{organizationId:actor.organizationId,userId:peer.id});
    await db.$executeRaw`INSERT INTO "UserRole" ("organizationId","userId","roleId","scopeType")
      VALUES (${actor.organizationId}::uuid,${peer.id}::uuid,${role.id}::uuid,'ORGANIZATION')`;
    const invoice=await service.createDraftInvoice(reviewer,{subscriptionId:first.subscriptionId,periodStartsAt:month(-2),reason});
    const draft=await service.createDraftInvoice(reviewer,{subscriptionId:first.subscriptionId,periodStartsAt:month(-1),reason});
    await service.transitionInvoice(reviewer,{invoiceId:invoice.id,action:"ISSUE",expectedStatus:"DRAFT",dueAt:new Date(Date.now()+864000000),reason});
    const invoiceNumber=(await db.$queryRaw<{number:string}[]>`SELECT "invoiceNumber"::text AS number FROM "CommercialInvoice" WHERE id=${invoice.id}::uuid`)[0].number;
    const ids=Array.from({length:51},()=>randomUUID()).sort();
    // Tied UTC submission timestamps must use an exact stable UUID tie-breaker.
    await db.$executeRaw`INSERT INTO "HelpSupportRequest" ("id","organizationId","submittedByUserId","subject","description","category","priority","billingInvoiceId","submittedAt")
      SELECT id::uuid,${actor.organizationId}::uuid,${actor.userId}::uuid,'Synthetic invoice question','Private request description.','BILLING','NORMAL',${invoice.id}::uuid,'2026-12-01T12:00:00Z'::timestamptz FROM unnest(${ids}::text[]) id`;
    const create=(subject:string,category="BILLING",who:string=first.customerAccountId)=>submitHelpRequest(req("/api/help/support-requests",who,
      {subject,description:"Private separate request description.",category,priority:"NORMAL"}));
    const closed=await data<{id:string}>(await create("Payment follow-up"),201),ack=await data<{id:string}>(await create("Literal % question"),201);
    const general=await data<{id:string}>(await create("Unrelated request","GENERAL"),201),peerRequest=await data<{id:string}>(await create("Peer billing request","BILLING",peer.id),201);
    await platformActor("client-worklist-resolver",["platform.support.request","platform.subscription.read"]);
    const message="Published synthetic response.";
    expect((await actOnHelpIntake(req("/api/platform/support/intake?id="+closed.id,"client-worklist-resolver",{action:"RESOLVE_BILLING",message}))).status).toBe(200);
    expect((await actOnHelpIntake(req("/api/platform/support/intake?id="+ack.id,"client-worklist-resolver",{action:"ACKNOWLEDGE",reason:"Private internal acknowledgement"}))).status).toBe(200);
    const auditBefore=await db.auditEvent.count({where:{organizationId:actor.organizationId}});
    type Worklist={items:Array<{id:string;subject:string;billingInvoice?:{id:string;number:string};customerResolution:string|null;status:string}>;
      counts:{open:number;acknowledged:number;closed:number;total:number};matched:number;page:number;pageSize:number;invoice:{id:string;number:string}|null};
    const path="/api/billing/requests",read=(query="",who:string=first.customerAccountId)=>readClientBillingRequests(req(path+query,who));
    const all=await read();expect(all.headers.get("cache-control")).toBe("private, no-store");
    const page=await data<Worklist>(all,200);
    expect(page).toMatchObject({counts:{open:51,acknowledged:1,closed:1,total:53},matched:53,page:1,pageSize:25,invoice:null});
    expect(page.items).toHaveLength(25);expect(page.items.map(x=>x.id)).not.toContain(general.id);expect(page.items.map(x=>x.id)).not.toContain(peerRequest.id);
    const active=await data<Worklist>(await read("?status=ACTIVE"),200);expect(active.matched).toBe(52);expect(active.items.some(x=>x.id===closed.id)).toBe(false);
    const closedPage=await data<Worklist>(await read("?status=CLOSED"),200);
    expect(closedPage).toMatchObject({matched:1,items:[{id:closed.id,status:"CLOSED",customerResolution:message}]});
    expect(JSON.stringify([page,closedPage])).not.toMatch(/Private request description|Private separate request description|Private internal acknowledgement|assignedToIdentityId/);
    const closedDetail=await data(await read("?requestId="+closed.id),200);
    expect(closedDetail).toMatchObject({id:closed.id,description:"Private separate request description.",status:"CLOSED",customerResolution:message});
    expect(JSON.stringify(closedDetail)).not.toMatch(/Private internal acknowledgement|assignedToIdentityId|browserFamily|correlationId|submissionKey|organizationId|submittedByUserId/);
    expect((await read("?requestId="+general.id)).status).toBe(404);
    expect((await read("?requestId="+peerRequest.id)).status).toBe(404);
    expect((await read("?requestId="+closed.id,peer.id)).status).toBe(404);
    expect((await read("?requestId="+closed.id,foreign.customerAccountId)).status).toBe(404);
    const invoiceDetail=await data(await read("?requestId="+ids[0]+"&invoiceId="+invoice.id),200);
    expect(invoiceDetail).toMatchObject({id:ids[0],description:"Private request description.",billingInvoice:{id:invoice.id,number:invoiceNumber}});
    expect((await read("?requestId="+closed.id+"&invoiceId="+invoice.id)).status).toBe(404);

    const exactBase="?invoiceId="+invoice.id;
    const p1=await data<Worklist>(await read(exactBase),200),p2=await data<Worklist>(await read(exactBase+"&page=2"),200),p3=await data<Worklist>(await read(exactBase+"&page=3"),200);
    expect(p1).toMatchObject({counts:{open:51,acknowledged:0,closed:0,total:51},matched:51,invoice:{id:invoice.id,number:invoiceNumber}});
    expect([...p1.items,...p2.items,...p3.items].map(x=>x.id)).toEqual(ids);
    expect((await data<Worklist>(await read(exactBase+"&page=4"),200)).items).toEqual([]);
    expect((await data<Worklist>(await read("?search="+encodeURIComponent(invoiceNumber)),200)).matched).toBe(51);
    expect((await data<Worklist>(await read("?search=%25"),200)).items).toMatchObject([{id:ack.id}]);
    expect((await data<Worklist>(await read("?search="+ids[0]),200)).items).toMatchObject([{id:ids[0]}]);
    expect((await data<Worklist>(await read("?search="+ids[0].slice(0,8)),200)).items).toMatchObject([{id:ids[0]}]);
    expect((await data<Worklist>(await read("?status=ACKNOWLEDGED"),200)).items).toMatchObject([{id:ack.id}]);
    expect((await data<Worklist>(await read("",peer.id),200)).items).toMatchObject([{id:peerRequest.id}]);
    expect((await data<Worklist>(await read("",foreign.customerAccountId),200)).matched).toBe(0);
    expect((await read(exactBase,foreign.customerAccountId)).status).toBe(404);
    expect((await read("?invoiceId="+draft.id)).status).toBe(404);
    expect((await read("",onboarding.customerAccountId)).status).toBe(403);
    expect((await readClientBillingRequests(req(path))).status).toBe(401);
    const stale=randomUUID();
    await db.$executeRaw`INSERT INTO "HelpSupportRequest" ("id","organizationId","submittedByUserId","subject","description","category","priority","billingInvoiceId")
      VALUES (${stale}::uuid,${foreignActor.organizationId}::uuid,${foreignActor.userId}::uuid,'Synthetic stale binding','Synthetic history fixture.','BILLING','NORMAL',${invoice.id}::uuid)`;
    const stalePage=await data<Worklist>(await read("",foreign.customerAccountId),200);
    expect(stalePage.items).toMatchObject([{id:stale}]);expect(stalePage.items[0]).not.toHaveProperty("billingInvoice");
    expect((await data<Worklist>(await read("?search="+encodeURIComponent(invoiceNumber),foreign.customerAccountId),200)).matched).toBe(0);
    expect(await db.auditEvent.count({where:{organizationId:actor.organizationId}})).toBe(auditBefore);
    const exportRequests=(body:object,who:string=first.customerAccountId)=>exportClientBillingRequests(req(path,who,{reason,...body}));
    const dated={invoiceId:invoice.id,start:"2026-12-01",end:"2026-12-01"};
    expect((await data<Worklist>(await read(exactBase+"&start=2026-12-01&end=2026-12-01"),200)).matched).toBe(51);
    expect((await data<Worklist>(await read(exactBase+"&start=2026-12-02"),200)).matched).toBe(0);
    const exported=await exportRequests(dated);
    expect(exported.status).toBe(200);expect(exported.headers.get("x-row-count")).toBe("51");
    const csv=await exported.text(),sha256=createHash("sha256").update(csv).digest("hex");
    expect(exported.headers.get("x-content-sha256")).toBe(sha256);
    expect(csv.trimEnd().split("\r\n")).toHaveLength(52);
    for(const id of ids)expect(csv).toContain(id);
    for(const excluded of [general.id,peerRequest.id,closed.id,message,"Private request description"])expect(csv).not.toContain(excluded);
    expect(await db.auditEvent.findMany({where:{organizationId:actor.organizationId,action:"BILLING_REQUEST_REGISTER_EXPORTED"}})).toMatchObject([{actorUserId:actor.userId,reason,newHash:sha256,metadata:{rowCount:51,start:dated.start,end:dated.end,invoiceId:invoice.id,invoiceReferencesVisible:true,sha256}}]);
    expect((await exportRequests(dated,foreign.customerAccountId)).status).toBe(404);
    const whole=await exportRequests({status:"CLOSED"});expect(whole.status).toBe(200);
    const wholeCsv=await whole.text();expect(wholeCsv).toContain(closed.id);expect(wholeCsv).not.toContain(message);expect(wholeCsv).not.toContain("Private separate request description");
    // Settings-only staff may track their own requests, but never gain invoice read.
    const contacts=await db.permission.upsert({where:{key:"billing.contacts.manage"},create:{key:"billing.contacts.manage"},update:{}});
    await db.rolePermission.deleteMany({where:{roleId:role.id}});
    await db.rolePermission.create({data:{roleId:role.id,permissionId:contacts.id}});
    const contactsView=await data<Worklist>(await read(),200);
    expect(contactsView.matched).toBe(53);expect(contactsView.items.every(x=>!x.billingInvoice)).toBe(true);
    const redactedDetail=await data(await read("?requestId="+ids[0]),200);
    expect(redactedDetail).toMatchObject({id:ids[0],description:"Private request description."});
    expect(redactedDetail).not.toHaveProperty("billingInvoice");expect(redactedDetail).not.toHaveProperty("billingTransaction");
    expect((await read("?requestId="+ids[0]+"&invoiceId="+invoice.id)).status).toBe(403);

    expect((await read(exactBase)).status).toBe(403);
    expect((await exportRequests(dated)).status).toBe(403);
    const redactedExport=await exportRequests({});
    expect(redactedExport.status).toBe(200);expect(redactedExport.headers.get("x-row-count")).toBe("53");
    const redactedCsv=await redactedExport.text();expect(redactedCsv).not.toContain(invoice.id);expect(redactedCsv).not.toContain(peerRequest.id);expect(redactedCsv).not.toContain(message);
    expect((await data<Worklist>(await read("?search="+encodeURIComponent(invoiceNumber)),200)).matched).toBe(0);
    await db.$executeRaw`UPDATE "UserRole" SET "scopeType"='SITE',"scopeId"=${randomUUID()}::uuid WHERE "organizationId"=${actor.organizationId}::uuid AND "userId"=${actor.userId}::uuid`;
    expect((await read()).status).toBe(403);expect((await exportRequests({})).status).toBe(403);
    // The existing Help Center still allows requesters to see their own response
    // after financial access is revoked; no invoice metadata is returned there.
    const help=await data(await listHelpRequests(req("/api/help/support-requests?id="+closed.id,first.customerAccountId)),200);
    expect(help).toMatchObject([{id:closed.id,customerResolution:message}]);
  },30000);

  it("deduplicates concurrent support submissions for the same requester and preserves the original audit", async () => {
    const first = await customer();
    const other = await customer();
    const requester = labActors.get(first.customerAccountId)!;
    const peer = await db.user.create({ data: {
      organizationId: requester.organizationId, email: `${randomUUID()}@example.invalid`,
      firstName: "Synthetic", lastName: "Peer", status: "ACTIVE",
    } });
    labActors.set(peer.id, { organizationId: requester.organizationId, userId: peer.id });
    const details = {
      subject: "Payment instructions", description: "Please send available payment instructions.",
      category: "BILLING", priority: "NORMAL", pageContext: "billing", submissionKey: randomUUID(),
    };
    const path = "/api/help/support-requests";
    const submit = (actor: string = first.customerAccountId, body = details, requestOrigin = origin) =>
      submitHelpRequest(req(path, actor, body, "POST", requestOrigin));
    expect((await submit(first.customerAccountId, details, "https://foreign.example.test")).status).toBe(403);
    const outcomes = await Promise.all([submit(), submit()]);
    expect(outcomes.map(response => response.status).sort()).toEqual([200, 201]);
    const records = await Promise.all(outcomes.map(response => data<{ id: string; status: string }>(response, response.status)));
    expect(records[0]).toEqual(records[1]);
    expect((await submit(first.customerAccountId, { ...details, description: "This is a different support question." })).status).toBe(409);
    expect((await submit(first.customerAccountId, { ...details, pageContext: "help" })).status).toBe(409);
    expect(await data(await submit(), 200)).toEqual(records[0]);
    expect(await data(await submit(peer.id), 201)).not.toEqual(records[0]);
    expect(await data(await submit(other.customerAccountId), 201)).not.toEqual(records[0]);
    expect(await data(await listHelpRequests(req(path, first.customerAccountId)), 200)).toMatchObject([{ id: records[0].id }]);
    expect(await db.auditEvent.count({ where: {
      organizationId: requester.organizationId, actorUserId: requester.userId,
      entityId: records[0].id, action: "HELP_SUPPORT_REQUEST_SUBMITTED",
    } })).toBe(1);

    const invoice = await service.createDraftInvoice(reviewer, { subscriptionId: first.subscriptionId, periodStartsAt: month(-1), reason });
    await service.transitionInvoice(reviewer, {
      invoiceId: invoice.id, action: "ISSUE", expectedStatus: "DRAFT", dueAt: new Date(Date.now() + 864000000), reason,
    });
    const linked = { ...details, submissionKey: randomUUID(), billingInvoiceId: invoice.id };
    const original = await data(await submit(first.customerAccountId, linked), 201);
    expect(await data(await submit(first.customerAccountId, linked), 200)).toEqual(original);
    const withoutInvoice = { ...details, submissionKey: linked.submissionKey };
    expect((await submit(first.customerAccountId, withoutInvoice)).status).toBe(409);
  });

  it("shows only the selected customer's current billing contacts to platform billing readers", async () => {
    const first = await customer();
    const second = await customer();
    const empty = await customer();
    const contacts = [
      [{ name: "Synthetic primary", email: "primary@example.invalid", phone: null, purpose: "PRIMARY" }],
      [{ name: "Synthetic payables", email: "payables@example.invalid", phone: "555-0100", purpose: "ACCOUNTS_PAYABLE" }],
    ];
    const updatedAt = new Date("2026-12-01T12:00:00.000Z");
    await db.$executeRaw`
      INSERT INTO "ClientBillingContacts" ("customerAccountId","contacts","version","updatedAt")
      VALUES
        (${first.customerAccountId}::uuid,${JSON.stringify(contacts[0])}::jsonb,1,${updatedAt}),
        (${second.customerAccountId}::uuid,${JSON.stringify(contacts[1])}::jsonb,1,${updatedAt})
    `;
    function read(customerAccountId: string, actor?: string) {
      return readCustomerBillingContacts(req(`/api/platform/customers/${customerAccountId}/billing-contacts`, actor), {
        params: Promise.resolve({ customerAccountId }),
      });
    }
    const firstResponse = await read(first.customerAccountId, "viewer");
    expect(firstResponse.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await data(firstResponse, 200)).toEqual({ contacts: contacts[0], updatedAt: updatedAt.toISOString() });
    expect(await data(await read(second.customerAccountId, "viewer"), 200)).toEqual({ contacts: contacts[1], updatedAt: updatedAt.toISOString() });
    expect(await data(await read(empty.customerAccountId, "viewer"), 200)).toEqual({ contacts: [], updatedAt: null });
    expect((await read(randomUUID(), "viewer")).status).toBe(404);
    expect((await read("invalid", "viewer")).status).toBe(422);
    expect((await read(first.customerAccountId, "customer-viewer")).status).toBe(403);
    expect((await read(first.customerAccountId, first.customerAccountId)).status).toBe(401);
    expect((await read(first.customerAccountId)).status).toBe(401);
  });

  it("publishes exact reviewed Help updates while preserving article history and protected revisions", async () => {
    const { customerAccountId } = await customer();
    const editor = await platformActor("help-editor", ["platform.help.manage"]);
    const billingReader = labActors.get(customerAccountId)!;
    const context = {
      ...billingReader, userState: "ACTIVE" as const,
      grants: [
        { permission: "billing.read", scopeType: "ORGANIZATION" as const, scopeId: null },
        { permission: "billing.contacts.manage", scopeType: "ORGANIZATION" as const, scopeId: null },
      ],
    };
    const help = new HelpContentService();
    const baselinePath = "/api/platform/help/reviewed-baseline";
    const editBaseline = (action: "assemble" | "publish", actor = "help-editor") =>
      changeHelpBaseline(req(baselinePath, actor, { action, reason, expectedSourceDigest: getManualSourceManifest().sourceDigest }));
    const contactsSlug = "billing-contacts-and-access";
    const category = await help.createCategory(editor, { code: "SYNTHETIC_BILLING_HELP", name: "Synthetic Help", reason });
    const legacy = await help.createArticle(editor, {
      categoryId: category.id, slug: contactsSlug, title: "Billing contacts and access",
      summary: "Synthetic legacy summary", body: "Synthetic legacy billing guidance.",
      changeSummary: "Synthetic legacy baseline", reason,
    });
    const legacyRelease = await help.publishArticleRevision(editor, {
      articleId: legacy.id, revisionId: legacy.revision.id, expectedLockVersion: 1, reason,
    });

    expect((await editBaseline("publish", "viewer")).status).toBe(403);
    expect((await editBaseline("publish")).status).toBe(409);
    expect((await readHelpBaseline(req(baselinePath + "?slug=" + contactsSlug, "viewer"))).status).toBe(403);
    const preview = await readHelpBaseline(req(baselinePath + "?slug=" + contactsSlug, "help-editor"));
    expect(preview.headers.get("cache-control")).toBe("private, no-store");
    expect(preview.headers.get("X-Trace-Documentation-Source")).toBe(getManualSourceManifest().sourceDigest);
    expect(await data(preview, 200)).toMatchObject({
      slug: contactsSlug, body: expect.stringContaining("Billing Contact Manager includes read access"),
    });
    expect(await data(await editBaseline("assemble"), 200)).toMatchObject({
      created: expect.any(Number), revised: expect.any(Number),
    });
    expect(await data(await editBaseline("assemble"), 200)).toMatchObject({ created: 0, revised: 0 });
    const statuses = () => readHelpBaseline(req(baselinePath, "help-editor"));
    expect(await data(await statuses(), 200)).toEqual(expect.arrayContaining([expect.objectContaining({
      slug: contactsSlug, published: true, publicationState: "READY", publishedRevisionNumber: 1, reviewedRevisionNumber: 2,
    })]));
    expect(await help.getPublishedArticle(contactsSlug)).toMatchObject({ body: "Synthetic legacy billing guidance." });
    await expect(help.addArticleRevision(editor, {
      articleId: legacy.id, expectedLockVersion: legacyRelease.lockVersion, reason, body: "Stale edit", changeSummary: "Stale draft",
    })).rejects.toThrow("Help content changed");
    const slug = "billing-and-subscriptions";
    const helpRoute = () => publishedHelp(req("/help/articles/" + slug, customerAccountId), { params: Promise.resolve({ slug }) });
    const recommendations = () => {
      vi.mocked(authenticateRequest).mockResolvedValueOnce(context);
      return recommendedHelp(req("/help/recommendations?context=billing", customerAccountId));
    };
    expect((await helpRoute()).status).toBe(404);
    expect(await data(await recommendations(), 200)).toEqual([
      expect.objectContaining({ key: "billing-contacts", articleSlug: contactsSlug }),
    ]);

    const [article] = await db.$queryRaw<{ id: string; revisionId: string; lockVersion: number }[]>`
      SELECT ha."id",ha."lockVersion",har."id" AS "revisionId"
      FROM "HelpArticle" ha JOIN "HelpArticleRevision" har ON har."articleId"=ha."id"
      WHERE ha."slug"=${slug} ORDER BY har."revisionNumber" DESC LIMIT 1
    `;
    await new HelpContentService().publishArticleRevision(editor, {
      articleId: article.id, revisionId: article.revisionId, expectedLockVersion: article.lockVersion, reason,
    });
    const response = await recommendations();
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await data(response, 200)).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: "billing", articleSlug: slug }),
      expect.objectContaining({ key: "billing-contacts", articleSlug: contactsSlug }),
    ]));
    expect(await data(await helpRoute(), 200)).toMatchObject({
      slug, body: expect.stringContaining("The history CSV includes all rows matching the applied filters"),
    });

    const [archived, newer] = await Promise.all(["quality-events", "equipment-operations"].map(async (articleSlug) => {
      const [row] = await db.$queryRaw<{ id: string; lockVersion: number }[]>`
        SELECT "id","lockVersion" FROM "HelpArticle" WHERE "slug"=${articleSlug}
      `;
      return { ...row, slug: articleSlug };
    }));
    await help.archiveArticle(editor, { articleId: archived.id, expectedLockVersion: archived.lockVersion, reason });
    const newerRevision = await help.addArticleRevision(editor, {
      articleId: newer.id, expectedLockVersion: newer.lockVersion, reason,
      body: "Synthetic independently released operating guidance.", changeSummary: "Synthetic independent edit",
    });
    await help.publishArticleRevision(editor, {
      articleId: newer.id, revisionId: newerRevision.id, expectedLockVersion: newer.lockVersion + 1, reason,
    });
    const readyStates = await data<{ slug: string; publicationState: string }[]>(await statuses(), 200);
    expect(readyStates).toEqual(expect.arrayContaining([
      expect.objectContaining({ slug: archived.slug, publicationState: "ARCHIVED" }),
      expect.objectContaining({ slug: newer.slug, publicationState: "NEWER_PUBLISHED" }),
      expect.objectContaining({ slug, publicationState: "CURRENT" }),
    ]));
    const released = await data<{ published: number }>(await editBaseline("publish"), 200);
    expect(released.published).toBe(readyStates.filter((row) => row.publicationState === "READY").length);
    expect(await data(await editBaseline("publish"), 200)).toEqual({ published: 0, sourceDigest: getManualSourceManifest().sourceDigest });
    await expect(help.getPublishedArticle(archived.slug)).rejects.toThrow("Published help article not found");
    expect(await help.getPublishedArticle(newer.slug)).toMatchObject({ body: "Synthetic independently released operating guidance." });
    const reviewed = await help.getPublishedArticle(contactsSlug);
    expect(reviewed).toMatchObject({ revisionNumber: 2, body: expect.stringContaining("Billing Contact Manager includes read access") });
    const history = await db.$queryRaw<{ action: string; revisionNumber: number; actorIdentityId: string; reason: string }[]>`
      SELECT event."action", revision."revisionNumber", event."actorIdentityId", event."reason"
      FROM "HelpArticleEvent" event
      JOIN "HelpArticleRevision" revision ON revision."id"=event."revisionId"
      WHERE event."articleId"=${legacy.id}::uuid
      ORDER BY revision."revisionNumber", event."action"
    `;
    expect(history.map(({ action, revisionNumber }) => [action, revisionNumber])).toEqual([
      ["CREATED", 1], ["PUBLISHED", 1], ["PUBLISHED", 2], ["REVISION_CREATED", 2],
    ]);
    expect(history.every((event) => event.actorIdentityId === editor.platformIdentityId && event.reason === reason)).toBe(true);
    const [audit] = await db.$queryRaw<{ metadata: unknown }[]>`
      SELECT "metadata" FROM "PlatformAuditEvent" WHERE "entityId"=${legacy.id}::uuid
      AND "action"='help.article.published' AND "metadata"->>'source'='reviewed-launch-baseline'
    `;
    expect(audit.metadata).toMatchObject({ slug: contactsSlug, previousRevisionId: legacy.revision.id, revisionNumber: 2 });
  });

  it("assembles later manual versions and publishes only the reviewed release at its effective date", async () => {
    const help = new HelpContentService();
    const editor = await platformActor("manual-editor", ["platform.help.manage"]);
    const assemble = (actor: string, version?: string) => assembleManual(req(
      "/api/platform/help/manuals/assemble-reviewed-draft", actor, { reason, version, expectedSourceDigest: getManualSourceManifest().sourceDigest },
    ));
    const publish = (actor: string, releaseId: string, expectedLockVersion: number, effectiveAt?: string) => publishManual(
      req(`/api/platform/help/manual-releases/${releaseId}/publish`, actor, { reason, expectedLockVersion, effectiveAt }),
      { params: Promise.resolve({ releaseId }) },
    );
    const releaseLock = async (id: string) => {
      const [row] = await db.$queryRaw<{ lockVersion: number }[]>`
        SELECT "lockVersion" FROM "UserManualRelease" WHERE "id" = ${id}::uuid
      `;
      return row.lockVersion;
    };
    const manualCode = CONTROLLED_USER_MANUAL.code;

    const previewPath = "/api/platform/help/manuals/assemble-reviewed-draft";
    expect((await previewManual(req(previewPath, "viewer"))).status).toBe(403);
    const candidate = await previewManual(req(previewPath, "manual-editor"));
    expect(candidate.headers.get("cache-control")).toBe("no-store");
    expect(await data(candidate, 200)).toEqual(getManualSourceManifest());
    expect((await assembleManual(req(previewPath, "manual-editor", { reason, version:"1.0", expectedSourceDigest:"0".repeat(64) }))).status).toBe(409);
    expect((await assemble("viewer", "1.0")).status).toBe(403);
    expect((await assemble("manual-editor", "01.0")).status).toBe(409);
    const initial = await data<{ releaseId: string; sectionRevisionIds: string[]; version: string }>(
      await assemble("manual-editor"), 201,
    );
    expect(initial.version).toBe("0.1");
    const [section] = await db.$queryRaw<{ id: string }[]>`
      SELECT "sectionId" AS "id" FROM "UserManualSectionRevision" WHERE "id" = ${initial.sectionRevisionIds[0]}::uuid
    `;
    const earlierBody = "Synthetic wording from the first reviewed release.";
    const revision = await help.addManualSectionRevision(editor, {
      sectionId: section.id, body: earlierBody, changeSummary: "Synthetic initial release wording", reason,
    });
    const initialLock = await releaseLock(initial.releaseId);
    const composition = await help.setManualReleaseSections(editor, {
      releaseId: initial.releaseId,
      sectionRevisionIds: [revision.id, ...initial.sectionRevisionIds.slice(1)],
      expectedLockVersion: initialLock,
      reason,
    });
    const nextDate = month(1).toISOString();
    const firstDate = month(-1).toISOString();
    expect((await publish("viewer", initial.releaseId, composition.lockVersion, firstDate)).status).toBe(403);
    expect((await publish("manual-editor", initial.releaseId, initialLock, firstDate)).status).toBe(409);
    expect((await publish("manual-editor", initial.releaseId, composition.lockVersion)).status).toBe(409);
    expect(await data(await publish("manual-editor", initial.releaseId, composition.lockVersion, firstDate), 200))
      .toMatchObject({ status: "PUBLISHED", effectiveAt: firstDate });
    const original = await help.getPublishedManualRelease(manualCode, initial.version);
    expect(original.sections).toMatchObject(expect.arrayContaining([expect.objectContaining({ body: earlierBody })]));
    expect((await assemble("manual-editor")).status).toBe(409);

    const subsequent = await data<{ releaseId: string }>(await assemble("manual-editor", "1.0"), 201);
    expect(subsequent).toMatchObject({
      version: "1.0", status: "DRAFT", effectiveAt: null, sectionRevisionIds: initial.sectionRevisionIds, changed: true,
    });
    const subsequentLock = await releaseLock(subsequent.releaseId);
    expect(await data(await assemble("manual-editor", "1.0"), 201)).toMatchObject({ changed: false });
    expect(await releaseLock(subsequent.releaseId)).toBe(subsequentLock);
    expect(await data(await publish("manual-editor", subsequent.releaseId, subsequentLock, nextDate), 200))
      .toMatchObject({ status: "PUBLISHED", effectiveAt: nextDate });
    await expect(help.getPublishedManualRelease(manualCode, "1.0")).rejects.toThrow("Published manual release not found");
    expect(await help.getPublishedManualRelease(manualCode, initial.version)).toEqual(original);

    const events = await db.$queryRaw<{ action: string; metadata: object; actorIdentityId: string; reason: string }[]>`
      SELECT "action","metadata","actorIdentityId","reason" FROM "PlatformAuditEvent"
      WHERE "entityId" = ${subsequent.releaseId}::uuid
    `;
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        action: "manual.reviewed_draft.assembled", actorIdentityId: editor.platformIdentityId, reason,
        metadata: expect.objectContaining({ version: "1.0", sectionRevisionIds: initial.sectionRevisionIds }),
      }),
      expect.objectContaining({
        action: "manual.release.published", actorIdentityId: editor.platformIdentityId, reason,
        metadata: { effectiveAt: nextDate },
      }),
    ]));
    expect(events).toHaveLength(2);
  });

  it("lists only historically contracted customer subscriptions, with complete counts and audited exact export scope",async()=>{
    const mine=await customer(),other=await customer(),{customerAccountId,subscriptionId,planVersionId}=mine;
    const actor=labActors.get(customerAccountId)!;
    const create=async(status:string,start:number,end:number)=>{
      const id=randomUUID();
      await db.$executeRaw`INSERT INTO "Subscription" ("id","customerAccountId","planVersionId","status","startsAt","endsAt",
        "contractCurrency","contractBaseAmountCents","contractIncludedFullUsers","contractIncludedSites","contractTermsNote")
        VALUES (${id}::uuid,${customerAccountId}::uuid,${planVersionId}::uuid,${status}::"SubscriptionStatus",
          ${month(start)},${month(end)},'USD',42000,12,2,'Private internal contract note')`;
      return id;
    };
    const expired=await create("EXPIRED",-5,-4),cancelled=await create("ACTIVE",-7,-6),pending=await create("PENDING",6,7),neverActivated=await create("PENDING",7,8);
    await service.transitionSubscription(reviewer,{subscriptionId:cancelled,toStatus:"CANCELLED",expectedLockVersion:0,reason:"Private activated cancellation reason"});
    await service.transitionSubscription(reviewer,{subscriptionId:neverActivated,toStatus:"CANCELLED",expectedLockVersion:0,reason:"Private unactivated cancellation reason"});
    const oldIds:string[]=[];
    for(let n=0;n<25;n++)oldIds.push(await create("EXPIRED",-10-n,-9-n));
    const endpoint="/api/billing/subscription/contracts";
    const list=async(query="",account=customerAccountId)=>data<{rows:Record<string,unknown>[];total:number;page:number;pageSize:number;hasMore:boolean;observedAt:string}>(await clientContracts(req(endpoint+query,account)),200);
    const first=await list(),second=await list("?page=2");
    expect(first).toMatchObject({total:28,page:1,pageSize:25,hasMore:true,filters:{status:"ALL",start:null,end:null}});expect(second).toMatchObject({total:28,page:2,pageSize:25,hasMore:false});
    const rows=[...first.rows,...second.rows];expect(rows).toHaveLength(28);
    expect(new Set(rows.map(row=>row.id))).toEqual(new Set([subscriptionId,expired,cancelled,...oldIds]));
    expect(rows.find(row=>row.id===subscriptionId)).toMatchObject({status:"ACTIVE",termState:"CURRENT",baseAmountCents:50000,includedFullUsers:10,planVersion:1,activatedAt:null});
    expect(rows.find(row=>row.id===cancelled)).toMatchObject({status:"CANCELLED",termState:"ENDED",baseAmountCents:42000,includedFullUsers:12,includedSites:2});
    expect(JSON.stringify(rows)).not.toMatch(/Private internal|Private activated|Private unactivated|contractTermsNote|actorIdentityId|commercialProposalId/);
    expect(rows.map(row=>row.id)).not.toContain(pending);expect(rows.map(row=>row.id)).not.toContain(neverActivated);
    expect(await list("?status=CANCELLED")).toMatchObject({total:1,rows:[{id:cancelled}]});
    const day=month(-5).toISOString().slice(0,10);
    expect(await list("?status=EXPIRED&start="+day+"&end="+day)).toMatchObject({total:1,rows:[{id:expired}],filters:{status:"EXPIRED",start:day,end:day}});
    expect(await list("",other.customerAccountId)).toMatchObject({total:1,rows:[{id:other.subscriptionId}]});
    expect((await clientContracts(req(endpoint))).status).toBe(401);
    for(const q of ["?customerAccountId="+other.customerAccountId,"?status=PENDING","?status=ACTIVE&status=ALL","?format=csv&page=1"])
      expect((await clientContracts(req(endpoint+q,customerAccountId))).status).toBe(400);
    const exportResponse=await clientContracts(req(endpoint+"?status=CANCELLED&format=csv",customerAccountId));
    expect(exportResponse.status).toBe(200);expect(exportResponse.headers.get("cache-control")).toBe("private, no-store");
    const verified=await verifyFinancialExport(exportResponse.clone(),exportPaths.contracts+"?status=CANCELLED&format=csv");
    expect(verified.recordCount).toBe(2);
    await expect(verifyFinancialExport(exportResponse.clone(),exportPaths.contracts+"?status=ACTIVE&format=csv")).rejects.toThrow();
    const csv=await exportResponse.text();expect(csv.trimEnd().split("\r\n")).toHaveLength(2);expect(csv).toContain(cancelled);expect(csv).not.toContain(neverActivated);
    const receipts=await db.$queryRaw<{metadata:Record<string,unknown>}[]>`SELECT metadata FROM "AuditEvent" WHERE "organizationId"=${actor.organizationId}::uuid
      AND action='BILLING_DOCUMENT_EXPORTED' AND metadata->>'kind'='subscription-contract-history'`;
    expect(receipts).toMatchObject([{metadata:{status:"CANCELLED",rowCount:1,sha256:createHash("sha256").update(csv).digest("hex"),observedAt:expect.any(String)}}]);
    await db.$executeRaw`DELETE FROM "UserRole" WHERE "organizationId"=${actor.organizationId}::uuid AND "userId"=${actor.userId}::uuid`;
    expect((await clientContracts(req(endpoint,customerAccountId))).status).toBe(403);
    expect((await clientContracts(req(endpoint+"?format=csv",customerAccountId))).status).toBe(403);
  },30000);

  it("reads exact contract schedules and approved amendments without exposing unissued invoices or other customers",async()=>{
    const mine=await customer(),other=await customer(),{customerAccountId,subscriptionId,planVersionId,params}=mine;
    const actor=labActors.get(customerAccountId)!;
    const issued=await service.createDraftInvoice(reviewer,{subscriptionId,periodStartsAt:month(-3),reason});
    const draft=await service.createDraftInvoice(reviewer,{subscriptionId,periodStartsAt:month(-2),reason});
    const voidDraft=await service.createDraftInvoice(reviewer,{subscriptionId,periodStartsAt:month(-1),reason});
    const dueAt=new Date(Date.now()+864000000);
    await service.transitionInvoice(reviewer,{invoiceId:issued.id,action:"ISSUE",expectedStatus:"DRAFT",dueAt,reason});
    await service.transitionInvoice(reviewer,{invoiceId:voidDraft.id,action:"VOID",expectedStatus:"DRAFT",reason});
    const activatedId=await pastApproval(subscriptionId);
    expect((await activate(req("/activate","reviewer",{amendmentId:activatedId}),params)).status).toBe(200);
    const voidIssued=await service.createDraftInvoice(reviewer,{subscriptionId,periodStartsAt:month(0),reason});
    await service.transitionInvoice(reviewer,{invoiceId:voidIssued.id,action:"ISSUE",expectedStatus:"DRAFT",dueAt,reason});
    await service.transitionInvoice(reviewer,{invoiceId:voidIssued.id,action:"VOID",expectedStatus:"ISSUED",reason});
    const proposed=await data<{id:string}>(await propose(req("/amendments","proposer",{
      requestedAllowance:20,rateCents:800,effectiveAt:month(1).toISOString(),expectedLockVersion:1,reason,
    }),params),201);
    expect((await decide(req("/amendments","reviewer",{amendmentId:proposed.id,decision:"APPROVED",reason},"PATCH"),params)).status).toBe(200);

    const create=async(status:string,start:number,end:number)=>{
      const id=randomUUID();
      await db.$executeRaw`INSERT INTO "Subscription" ("id","customerAccountId","planVersionId","status","startsAt","endsAt")
        VALUES (${id}::uuid,${customerAccountId}::uuid,${planVersionId}::uuid,${status}::"SubscriptionStatus",${month(start)},${month(end)})`;
      return id;
    };
    const historical=await create("ACTIVE",-6,-4),historicalApproval=await pastApproval(historical,month(-5));
    const pending=await create("PENDING",6,7),cancelled=await create("PENDING",7,8);
    await service.transitionSubscription(reviewer,{subscriptionId:cancelled,toStatus:"CANCELLED",expectedLockVersion:0,reason});
    const schedule=(id:string,query="",account=customerAccountId)=>clientSchedule(req("/api/billing/subscription/contracts/"+id+"/schedule"+query,account),{params:Promise.resolve({subscriptionId:id})});
    const current=await data<ClientScheduleResult>(await schedule(subscriptionId),200);
    expect(current).toMatchObject({contract:{id:subscriptionId,status:"ACTIVE",termState:"CURRENT"},complete:true,total:9,periodCount:9,page:1,pageSize:25,hasMore:false,observedAt:expect.any(String)});
    const at=(offset:number)=>current.rows.find(p=>p.startsAt===month(offset).toISOString());
    expect(at(-3)).toMatchObject({calculatedBaseAmountCents:50000,pricingStatus:"CALCULATED",issuedInvoices:[{id:issued.id,status:"ISSUED",coverage:"EXACT"}]});
    expect(at(-2)).toMatchObject({calculatedBaseAmountCents:50000,issuedInvoices:[]});
    expect(at(-1)).toMatchObject({calculatedBaseAmountCents:54000,issuedInvoices:[]});
    expect(at(0)).toMatchObject({calculatedBaseAmountCents:54000,issuedInvoices:[{id:voidIssued.id,status:"VOIDED",coverage:"EXACT"}]});
    expect(at(1)).toMatchObject({calculatedBaseAmountCents:null,pricingStatus:"REVIEW_REQUIRED",issuedInvoices:[]});
    expect(current.rows.flatMap(p=>p.issuedInvoices.map(i=>i.id))).not.toContain(draft.id);
    expect(current.rows.flatMap(p=>p.issuedInvoices.map(i=>i.id))).not.toContain(voidDraft.id);
    const invoiceDetail=(id:string,account=customerAccountId)=>clientInvoice(req("/api/billing/invoices/"+id,account),{params:Promise.resolve({invoiceId:id})});
    for(const inv of [issued,voidIssued]){
      const response=await invoiceDetail(inv.id);expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(await data(response,200)).toMatchObject({id:inv.id,contract:{id:subscriptionId,status:"ACTIVE",planVersion:1,baseAmountCents:54000}});
      expect((await invoiceDetail(inv.id,other.customerAccountId)).status).toBe(404);
    }
    expect((await invoiceDetail(draft.id)).status).toBe(404);
    expect((await invoiceDetail(voidDraft.id)).status).toBe(404);

    expect(JSON.stringify(current)).not.toContain(reason);
    expect(await data(await schedule(subscriptionId,"?invoices=WITH_HISTORY"),200)).toMatchObject({total:2,rows:[{issuedInvoices:[{id:issued.id}]},{issuedInvoices:[{id:voidIssued.id}]}]});
    const day=month(1).toISOString().slice(0,10);
    expect(await data(await schedule(subscriptionId,"?window=CURRENT_FUTURE&start="+day+"&end="+day),200)).toMatchObject({total:1,rows:[{startsAt:month(1).toISOString(),pricingStatus:"REVIEW_REQUIRED"}]});
    expect(await data(await schedule(historical),200)).toMatchObject({contract:{id:historical,termState:"ENDED"},total:2});
    for(const id of [other.subscriptionId,pending,cancelled,randomUUID()]){
      expect((await schedule(id)).status).toBe(404);
      expect((await schedule(id,"?format=csv")).status).toBe(404);
    }
    expect((await schedule(subscriptionId,"",other.customerAccountId)).status).toBe(404);
    for(const query of ["?format=csv&page=1","?page=6","?window=ENDED&window=ALL","?customerAccountId="+other.customerAccountId])
      expect((await schedule(subscriptionId,query)).status).toBe(400);

    const amendments="/api/billing/subscription/amendments";
    const exact=async(id:string,query="")=>clientSeatAmendments(req(amendments+"?subscriptionId="+id+query,customerAccountId));
    expect(await data(await clientSeatAmendments(req(amendments,customerAccountId)),200)).toMatchObject({total:3});
    expect(await data(await exact(subscriptionId),200)).toMatchObject({total:2,summary:{total:2,pending:1,activated:1,cancelled:0},observedAt:expect.any(String),filters:{status:"ALL",subscriptionId,start:null,end:null},rows:[{id:proposed.id,subscriptionId},{id:activatedId,subscriptionId}]});
    expect(await data(await exact(historical),200)).toMatchObject({total:1,rows:[{id:historicalApproval}]});
    for(const id of [other.subscriptionId,pending,cancelled])expect((await exact(id)).status).toBe(404);
    const exported=await schedule(subscriptionId,"?invoices=WITH_HISTORY&format=csv");
    expect(exported.status).toBe(200);expect(exported.headers.get("cache-control")).toBe("private, no-store");
    expect((await verifyFinancialExport(exported.clone(),exportPaths.schedule(subscriptionId)+"?invoices=WITH_HISTORY&format=csv")).recordCount).toBe(3);
    await expect(verifyFinancialExport(exported.clone(),exportPaths.schedule(other.subscriptionId)+"?invoices=WITH_HISTORY&format=csv")).rejects.toThrow();
    const csv=await exported.text();expect(csv.trimEnd().split("\r\n")).toHaveLength(3);expect(csv).toContain(subscriptionId);
    expect(csv).not.toContain(reason);expect(csv).not.toContain(other.subscriptionId);
    const amendmentExport=await exact(subscriptionId,"&status=ACTIVATED&format=csv");
    expect(amendmentExport.status).toBe(200);
    expect((await verifyFinancialExport(amendmentExport.clone(),exportPaths.amendments+"?subscriptionId="+subscriptionId+"&status=ACTIVATED&format=csv")).recordCount).toBe(2);
    const amendmentCsv=await amendmentExport.text();expect(amendmentCsv.trimEnd().split("\r\n")).toHaveLength(2);expect(amendmentCsv).toContain(subscriptionId);
    expect(amendmentCsv).not.toContain(historical);expect(amendmentCsv).not.toContain(reason);
    const receipts=await db.$queryRaw<{metadata:Record<string,unknown>}[]>`SELECT metadata FROM "AuditEvent" WHERE "organizationId"=${actor.organizationId}::uuid
      AND action='BILLING_DOCUMENT_EXPORTED' AND metadata->>'kind' IN ('contract-billing-schedule','seat-amendments')`;
    expect(receipts).toHaveLength(2);
    expect(receipts).toEqual(expect.arrayContaining([
      expect.objectContaining({metadata:expect.objectContaining({kind:"contract-billing-schedule",subscriptionId,invoices:"WITH_HISTORY",rowCount:2,complete:true,sha256:createHash("sha256").update(csv).digest("hex")})}),
      expect.objectContaining({metadata:expect.objectContaining({kind:"seat-amendments",subscriptionId,status:"ACTIVATED",rowCount:1,sha256:createHash("sha256").update(amendmentCsv).digest("hex")})}),
    ]));
    await db.$executeRaw`DELETE FROM "UserRole" WHERE "organizationId"=${actor.organizationId}::uuid AND "userId"=${actor.userId}::uuid`;
    expect((await schedule(subscriptionId)).status).toBe(403);
    expect((await schedule(subscriptionId,"?format=csv")).status).toBe(403);
    expect((await exact(subscriptionId)).status).toBe(403);
    expect((await invoiceDetail(issued.id)).status).toBe(403);
  },30000);

  it("uses the same effective module decisions in customer billing and tenant access checks", async () => {
    const mine = await customer();
    const other = await customer();
    const org = labActors.get(mine.customerAccountId)!.organizationId;
    const otherOrg = labActors.get(other.customerAccountId)!.organizationId;
    const operator = await platformActor("entitlement-operator", ["platform.entitlement.manage"]);
    const included = { id: randomUUID(), key: "synthetic-included-" + randomUUID() };
    const extra = { id: randomUUID(), key: "synthetic-extra-" + randomUUID() };
    await db.$executeRaw`
      INSERT INTO "Feature" ("id","productId","key","name","status") VALUES
      (${included.id}::uuid,${mine.productId}::uuid,${included.key},'Included module','ACTIVE'),
      (${extra.id}::uuid,${mine.productId}::uuid,${extra.key},'Additional module','ACTIVE')
    `;
    await db.$executeRaw`
      INSERT INTO "PlanFeature" ("planVersionId","featureId") VALUES (${mine.planVersionId}::uuid,${included.id}::uuid)
    `;

    type Module = { key: string; entitled: boolean; source: string };
    const billing = async (actor: string) => data<{ effectiveModules: Module[]; subscription: { contractedModules: { key: string }[] } }>(
      await clientSubscription(req("/subscription", actor)), 200,
    );
    const expectDecision = async (key: string, source: string, entitled: boolean) => {
      const result = await resolveCustomerEntitlement(org, key);
      expect(result).toMatchObject({ customerAccountId: mine.customerAccountId, source, entitled });
      const entry = (await billing(mine.customerAccountId)).effectiveModules.find((module) => module.key === key);
      if (source === "NONE") expect(entry).toBeUndefined();
      else expect(entry).toMatchObject({ key, source, entitled });
      return result;
    };

    expect(await expectDecision(included.key, "PLAN", true)).toMatchObject({
      subscriptionId: mine.subscriptionId, planVersionId: mine.planVersionId,
    });
    await expectDecision(extra.key, "NONE", false);
    await service.createEntitlementOverride(operator, {
      customerAccountId: mine.customerAccountId, featureId: included.id, decision: "DISABLE", effectiveFrom: month(1), effectiveTo: month(2), reason,
    });
    await expectDecision(included.key, "PLAN", true);

    const disabled = await service.createEntitlementOverride(operator, {
      customerAccountId: mine.customerAccountId, featureId: included.id, decision: "DISABLE",
      effectiveFrom: month(-1), effectiveTo: month(2), reason,
    });
    await service.createEntitlementOverride(operator, {
      customerAccountId: mine.customerAccountId, featureId: extra.id, decision: "ENABLE", effectiveFrom: month(-1), reason,
    });
    expect(await expectDecision(included.key, "OVERRIDE_DISABLE", false)).toMatchObject({ subscriptionId: null, planVersionId: null });
    expect(await resolveCustomerEntitlement(org, included.key, month(2))).toMatchObject({ source: "PLAN" });
    expect(await expectDecision(extra.key, "OVERRIDE_ENABLE", true)).toMatchObject({ subscriptionId: null, planVersionId: null });
    await expect(requireTenantFeatureEntitlement(org, included.key)).rejects.toThrow();
    await expect(requireTenantFeatureEntitlement(org, extra.key)).resolves.toMatchObject({ entitled: true });
    expect(await resolveCustomerEntitlement(otherOrg, extra.key)).toMatchObject({ source: "NONE", entitled: false });
    expect((await billing(other.customerAccountId)).effectiveModules).toEqual([]);
    expect((await billing(mine.customerAccountId)).subscription.contractedModules).toEqual([
      expect.objectContaining({ key: included.key }),
    ]);

    await service.revokeEntitlementOverride(operator, { overrideId: disabled.id, reason });
    await expectDecision(included.key, "PLAN", true);
    await db.$executeRaw`UPDATE "Subscription" SET "status"='SUSPENDED' WHERE "id"=${mine.subscriptionId}::uuid`;
    await expectDecision(included.key, "NONE", false);
    await expectDecision(extra.key, "OVERRIDE_ENABLE", true);

    // Seed conflicting decisions recorded at the same timestamp by a bulk import.
    const tiedDisableId = randomUUID();
    await db.$executeRaw`
      INSERT INTO "EntitlementOverride" ("id","customerAccountId","featureId","decision","effectiveFrom","reason","createdByIdentityId","createdByMembershipId","createdAt")
      VALUES
      (gen_random_uuid(),${mine.customerAccountId}::uuid,${extra.id}::uuid,'ENABLE',${month(-1)},${reason},${operator.platformIdentityId}::uuid,${operator.platformMembershipId}::uuid,CURRENT_TIMESTAMP),
      (${tiedDisableId}::uuid,${mine.customerAccountId}::uuid,${extra.id}::uuid,'DISABLE',${month(-1)},${reason},${operator.platformIdentityId}::uuid,${operator.platformMembershipId}::uuid,CURRENT_TIMESTAMP)
    `;
    await expectDecision(extra.key, "OVERRIDE_DISABLE", false);
    await service.revokeEntitlementOverride(operator, { overrideId: tiedDisableId, reason });
    await expectDecision(extra.key, "OVERRIDE_ENABLE", true);
  });

  it("registers synthetic sandbox credentials and records tax setup in the connection history", async () => {
    vi.stubEnv("QBO_SANDBOX_AUTHORIZATION_ENABLED", "true");
    vi.stubEnv("QBO_SANDBOX_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
    vi.stubEnv("QBO_SANDBOX_KEY_VERSION", "test-v1");
    try {
      const realm = BigInt("0x" + randomUUID().replaceAll("-", "")).toString();
      const accessToken = randomUUID();
      const refreshToken = randomUUID();
      const now = Date.now();
      const { id } = await registerQuickBooksSandboxConnection(reviewer, realm, {
        accessToken, refreshToken, accessExpiresAt: new Date(now + 3_600_000),
        refreshExpiresAt: new Date(now + 86_400_000),
      });
      await saveQuickBooksTaxConfiguration(reviewer, { connectionId: id, treatment: "TAX_REVIEW_REQUIRED", reason });
      const stored = await db.$queryRaw<{ encryptedAccessToken: string; encryptedRefreshToken: string }[]>`
        SELECT "encryptedAccessToken","encryptedRefreshToken" FROM "CommercialAccountingCredential"
        WHERE "connectionId"=${id}::uuid
      `;
      expect(stored).toHaveLength(1);
      expect(stored[0].encryptedAccessToken).not.toContain(accessToken);
      expect(stored[0].encryptedRefreshToken).not.toContain(refreshToken);
      const response = await readAccountingOperations(req("/accounting/operations?connectionId=" + id, "viewer"));
      expect(response.status).toBe(200);
      const serialized = await response.text();
      for (const token of [accessToken, refreshToken, stored[0].encryptedAccessToken, stored[0].encryptedRefreshToken]) {
        expect(serialized).not.toContain(token);
      }
      const { data: snapshot } = JSON.parse(serialized);
      expect(snapshot.connection.status).toBe("CREDENTIALS_AVAILABLE");
      expect(snapshot.events.map((event: AccountingEvent) => event.action).sort()).toEqual([
        "accounting.connection.registered", "accounting.tax.configured",
      ]);
      expect(snapshot.events.every((event: AccountingEvent) =>
        event.platformIdentityId === reviewer.platformIdentityId && event.actorMembershipId === reviewer.platformMembershipId,
      )).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("recovers a sandbox lease once and pages attributable accounting history", async () => {
    const connection = randomUUID();
    const other = randomUUID();
    const production = randomUUID();
    const job = randomUUID();
    await db.$executeRaw`
      INSERT INTO "CommercialAccountingConnection" ("id","provider","environment","realmId")
      VALUES (${connection}::uuid,'QUICKBOOKS_ONLINE','SANDBOX',${connection}),
        (${other}::uuid,'QUICKBOOKS_ONLINE','SANDBOX',${other}),
        (${production}::uuid,'QUICKBOOKS_ONLINE','PRODUCTION',${production})
    `;
    await db.$executeRaw`
      INSERT INTO "CommercialAccountingSyncJob" ("id","connectionId","operation","sourceKey","status","leaseExpiresAt","attemptCount")
      VALUES (${job}::uuid,${connection}::uuid,'CUSTOMER_EXPORT',${job},'PROCESSING',now()-interval '1 hour',1)
    `;
    // A timestamp tie spans the page boundary. Connection events historically use the entity ID.
    await db.$executeRaw`
      INSERT INTO "PlatformAuditEvent" ("id","action","entityType","entityId","occurredAt","metadata")
      SELECT gen_random_uuid(),'accounting.connection.registered','CommercialAccountingConnection',${connection}::uuid,
        '2026-01-01T00:00:00Z', '{}'::jsonb FROM generate_series(1,55)
    `;
    await db.$executeRaw`
      INSERT INTO "PlatformAuditEvent" ("id","action","entityType","entityId","metadata")
      VALUES (gen_random_uuid(),'accounting.connection.registered','CommercialAccountingConnection',${other}::uuid,
        jsonb_build_object('connectionId',${connection}::text)),
        (gen_random_uuid(),'security.synthetic.event','CommercialAccountingConnection',${connection}::uuid,'{}'::jsonb)
    `;
    const path = "/accounting/operations";
    const recover = (actor: string) => recoverAccountingJob(req(path, actor, {
      connectionId: connection, jobId: job, reason, action: "RECOVER_EXPIRED", confirmed: true,
    }, "PATCH"));
    vi.stubEnv("QBO_SANDBOX_AUTHORIZATION_ENABLED", "true");
    vi.stubEnv("QBO_SANDBOX_REDIRECT_URI", origin + "/oauth");
    try {
      expect((await recover("viewer")).status).toBe(403);
      const attempts = await Promise.all([recover("reviewer"), recover("reviewer")]);
      expect(attempts.map(response => response.status).sort()).toEqual([200, 409]);
      const recovered = attempts.find(response => response.status === 200)!;
      expect(await data(recovered, 200)).toEqual({ id: job, status: "REVIEW_REQUIRED", retryEnabled: false });
    } finally {
      vi.unstubAllEnvs();
    }

    const read = (id: string, actor?: string, cursor?: AccountingEventCursor) => {
      const params = new URLSearchParams({ connectionId: id });
      if (cursor) {
        params.set("before", cursor.occurredAt);
        params.set("beforeId", cursor.id);
      }
      return readAccountingOperations(req(path + "?" + params, actor));
    };
    expect((await read(connection)).status).toBe(401);
    expect((await read(connection, "customer-viewer")).status).toBe(403);
    expect((await read(production, "viewer")).status).toBe(404);
    expect((await readAccountingOperations(req(path + "?connectionId=" + connection + "&beforeId=" + job, "viewer"))).status).toBe(422);
    const overview = await read(connection.toUpperCase(), "viewer");
    expect(overview.headers.get("Cache-Control")).toBe("private, no-store");
    const first = await data<{ events: AccountingEvent[]; nextEventCursor: AccountingEventCursor | null; jobs: unknown[] }>(overview, 200);
    expect(first.jobs).toMatchObject([{ id: job, status: "REVIEW_REQUIRED", attemptCount: 1 }]);
    expect(first.events).toHaveLength(50);
    expect(first.events[0]).toMatchObject({
      action: "accounting.sync.lease.recovered", entityId: job, reason,
      platformIdentityId: reviewer.platformIdentityId, actorMembershipId: reviewer.platformMembershipId,
    });
    if (!first.nextEventCursor) throw new Error("Missing accounting event cursor");
    const second = await data<{ events: AccountingEvent[]; nextCursor: AccountingEventCursor | null }>(
      await read(connection, "viewer", first.nextEventCursor), 200,
    );
    expect(second.events).toHaveLength(6);
    expect(second.nextCursor).toBeNull();
    const registrations = [...first.events.slice(1), ...second.events];
    expect(new Set(registrations.map(event => event.id)).size).toBe(55);
    expect(registrations.every(event => event.entityId === connection && event.action === "accounting.connection.registered")).toBe(true);
    expect((await read(production, "viewer", first.nextEventCursor)).status).toBe(404);
    expect((await read(connection, "customer-viewer", first.nextEventCursor)).status).toBe(403);
    const otherPage = await data<{ events: AccountingEvent[] }>(await read(other, "viewer"), 200);
    expect(otherPage.events).toMatchObject([{ entityId: other }]);
    expect(otherPage.events).toHaveLength(1);
  });

  it("preserves credit observations, separates review, and never treats acknowledgement as execution approval", async () => {
    vi.stubEnv("QBO_SANDBOX_AUTHORIZATION_ENABLED","true");
    vi.stubEnv("QBO_SANDBOX_REDIRECT_URI",origin+"/oauth");
    vi.stubEnv("QBO_SANDBOX_ENCRYPTION_KEY",randomBytes(32).toString("base64"));
    vi.stubEnv("QBO_SANDBOX_KEY_VERSION","test-v1");
    vi.stubEnv("QBO_SANDBOX_CREDIT_IMPORT_ENABLED","false");
    try {
      const preparer=await platformActor("credit-preparer",["platform.subscription.read","platform.subscription.manage"]);
      const independent=await platformActor("credit-independent",["platform.subscription.read","platform.subscription.manage"]);
      for(const actor of [preparer,independent]){
        const roleId=randomUUID();
        await db.$executeRaw`INSERT INTO "PlatformRole" ("id","name","updatedAt") VALUES (${roleId}::uuid,${roleId},CURRENT_TIMESTAMP)`;
        await db.$executeRaw`INSERT INTO "PlatformMembershipRole" ("membershipId","roleId") VALUES (${actor.platformMembershipId}::uuid,${roleId}::uuid)`;
        for(const permission of actor.grants)await db.$executeRaw`INSERT INTO "PlatformRolePermission" ("roleId","permissionId")
          SELECT ${roleId}::uuid,"id" FROM "PlatformPermission" WHERE "key"=${permission}`;
      }
      const {customerAccountId,subscriptionId}=await customer();
      const invoice=await service.createDraftInvoice(reviewer,{subscriptionId,periodStartsAt:month(-2),reason});
      await service.transitionInvoice(reviewer,{invoiceId:invoice.id,expectedStatus:"DRAFT",action:"ISSUE",dueAt:new Date(Date.now()+86400000),reason});
      const realm=BigInt("0x"+randomUUID().replaceAll("-","")).toString();
      const now=Date.now();
      const {id:connectionId}=await registerQuickBooksSandboxConnection(reviewer,realm,{
        accessToken:randomUUID(),refreshToken:randomUUID(),accessExpiresAt:new Date(now+3600000),refreshExpiresAt:new Date(now+86400000),
      });
      await db.$executeRaw`INSERT INTO "CommercialAccountingCustomerMap" ("connectionId","customerAccountId","externalCustomerId") VALUES (${connectionId}::uuid,${customerAccountId}::uuid,'11')`;
      await db.$executeRaw`INSERT INTO "CommercialAccountingInvoiceMap" ("connectionId","invoiceId","externalInvoiceId") VALUES (${connectionId}::uuid,${invoice.id}::uuid,'22')`;
      let version="1";
      const providerFetch=vi.fn<typeof fetch>().mockImplementation(async input=>{
        const url=new URL(String(input));
        expect(url.origin).toBe("https://sandbox-quickbooks.api.intuit.com");
        if(url.pathname==="/v3/company/"+realm+"/creditmemo/33")return Response.json({CreditMemo:{
          Id:"33",SyncToken:version,TxnDate:new Date(now).toISOString().slice(0,10),TotalAmt:100,Balance:0,RemainingCredit:0,
          CustomerRef:{value:"11"},CurrencyRef:{value:"USD"},LinkedTxn:[{TxnId:"22",TxnType:"Invoice"}],Line:[],
        }});
        expect(url.pathname).toBe("/v3/company/"+realm+"/payment/44");
        return Response.json({Payment:{Id:"44",SyncToken:"1",CustomerRef:{value:"11"},CurrencyRef:{value:"USD"},TotalAmt:0,UnappliedAmt:0,
          Line:[{Amount:100,LinkedTxn:[{TxnId:"33",TxnType:"CreditMemo"}]},{Amount:100,LinkedTxn:[{TxnId:"22",TxnType:"Invoice"}]}]}});
      });
      vi.stubGlobal("fetch",providerFetch);
      const path="/accounting/quickbooks/credit-observations";
      const ids={connectionId,externalCreditMemoId:"33",externalApplicationId:"44"};
      const request=(payload:object,actor="credit-preparer",requestOrigin=origin)=>mutateCreditObservations(req(path,actor,payload,"POST",requestOrigin));
      const list=(view:string)=>readCreditObservations(req(path+"?connectionId="+connectionId+"&view="+view,"viewer",undefined,"GET"));
      const preview=async()=>data<{evidenceDigest:string;snapshot:object}>(await request({...ids,action:"PREVIEW"}),200);
      const first=await preview();
      expect(first.snapshot).toMatchObject({providerValidationRequired:true,preparationEligible:false,executionEnabled:false,local:{invoiceId:invoice.id,customerMatches:true},blockers:expect.arrayContaining(["PROVIDER_APPLICATION_VALIDATION_REQUIRED"])});
      const record={...ids,action:"RECORD",submissionId:randomUUID(),expectedDigest:first.evidenceDigest,reason,confirmed:true};
      expect((await request(record,"viewer")).status).toBe(403);
      expect((await request(record,"credit-preparer","https://other.example.invalid")).status).toBe(403);
      expect((await request(record,"reviewer")).status).toBe(403); // Mock-only grant is not a durable accounting role.
      const saved=await data<{id:string}>(await request(record),201);
      const calls=providerFetch.mock.calls.length;
      expect(await data(await request(record),200)).toMatchObject({id:saved.id,replayed:true});
      expect(providerFetch.mock.calls.length).toBe(calls);
      expect((await request({...record,submissionId:randomUUID()})).status).toBe(409);
      const decision={action:"DECIDE",connectionId,observationId:saved.id,expectedDigest:first.evidenceDigest,decision:"ACKNOWLEDGED",dueAt:null,reason,confirmed:true};
      expect((await request(decision)).status).toBe(409);
      version="2";
      expect((await request(decision,"credit-independent")).status).toBe(409);
      const followUp={...decision,decision:"FOLLOW_UP_REQUIRED",dueAt:"2099-01-01"};
      expect((await request(followUp,"credit-independent")).status).toBe(201);
      expect(await data(await list("follow-up"),200)).toMatchObject({rows:[{id:saved.id,decision:"FOLLOW_UP_REQUIRED"}],executionEnabled:false});
      const second=await preview();
      const revised=await data<{id:string}>(await request({...record,submissionId:randomUUID(),expectedDigest:second.evidenceDigest}),201);
      const acknowledge={...decision,observationId:revised.id,expectedDigest:second.evidenceDigest};
      expect((await request(acknowledge,"credit-independent")).status).toBe(201);
      version="3";
      expect((await request(acknowledge,"credit-independent")).status).toBe(200);
      expect(await data(await list("all"),200)).toMatchObject({rows:[{id:revised.id,sequence:2,decision:"ACKNOWLEDGED"},{id:saved.id,sequence:1,decision:"FOLLOW_UP_REQUIRED"}],executionEnabled:false});
      expect(await data(await list("follow-up"),200)).toMatchObject({rows:[]});
      const [ledger]=await db.$queryRaw<{count:number}[]>`SELECT count(*)::int AS count FROM "CommercialInvoiceCredit" WHERE "invoiceId"=${invoice.id}::uuid`;
      expect(ledger.count).toBe(0);
      await expect(db.$executeRaw`DELETE FROM "CommercialAccountingCreditObservationDecision" WHERE "observationId"=${saved.id}::uuid`).rejects.toThrow();
    } finally {vi.unstubAllGlobals();vi.unstubAllEnvs();}
  });

  it("withdraws only unposted sandbox payment approvals and requires a new verified snapshot", async () => {
    vi.stubEnv("QBO_SANDBOX_AUTHORIZATION_ENABLED", "true");
    vi.stubEnv("QBO_SANDBOX_REDIRECT_URI", origin + "/oauth");
    vi.stubEnv("QBO_SANDBOX_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
    vi.stubEnv("QBO_SANDBOX_KEY_VERSION", "test-v1");
    vi.stubEnv("QBO_SANDBOX_PAYMENT_IMPORT_ENABLED", "false");
    try {
      const { customerAccountId, subscriptionId } = await customer();
      const invoice = await service.createDraftInvoice(reviewer, { subscriptionId, periodStartsAt: month(-2), reason });
      await service.transitionInvoice(reviewer, { invoiceId: invoice.id, expectedStatus: "DRAFT", action: "ISSUE", dueAt: new Date(Date.now()+86400000), reason });
      const realm = BigInt("0x" + randomUUID().replaceAll("-", "")).toString();
      const now = Date.now();
      const { id: connectionId } = await registerQuickBooksSandboxConnection(reviewer, realm, {
        accessToken: randomUUID(), refreshToken: randomUUID(), accessExpiresAt: new Date(now+3600000), refreshExpiresAt: new Date(now+86400000),
      });
      await db.$executeRaw`INSERT INTO "CommercialAccountingCustomerMap" ("connectionId","customerAccountId","externalCustomerId") VALUES (${connectionId}::uuid,${customerAccountId}::uuid,'11')`;
      await db.$executeRaw`INSERT INTO "CommercialAccountingInvoiceMap" ("connectionId","invoiceId","externalInvoiceId") VALUES (${connectionId}::uuid,${invoice.id}::uuid,'22')`;
      const transactionDate = new Date(now).toISOString().slice(0,10);
      let version = "1";
      const providerFetch = vi.fn<typeof fetch>().mockImplementation(async input => {
        const url = new URL(String(input));
        expect(url.origin).toBe("https://sandbox-quickbooks.api.intuit.com");
        expect(url.pathname).toBe("/v3/company/" + realm + "/payment/33");
        return Response.json({ Payment: { Id: "33", SyncToken: version, TxnDate: transactionDate, TotalAmt: 100, UnappliedAmt: 0,
          CustomerRef: {value:"11"}, CurrencyRef:{value:"USD"}, Line:[{Amount:100,LinkedTxn:[{TxnId:"22",TxnType:"Invoice"}]}] } });
      });
      vi.stubGlobal("fetch",providerFetch);
      const path="/accounting/quickbooks/payments";
      const approve = (expectedPreviousApprovalId: string|null = null, expectedVersion = version) => approveOrVerifyPayment(req(path,"reviewer",{
        action:"APPROVE",connectionId,externalPaymentId:"33",expectedPreviousApprovalId,expectedVersion,expectedCustomerId:"11",expectedDate:transactionDate,
        expectedAmountCents:10000,expectedAllocations:[{externalInvoiceId:"22",invoiceId:invoice.id,amountCents:10000}],approvalReason:reason,confirmed:true,
      }));
      const withdraw = (approvalId: string, actor="reviewer", requestOrigin=origin, c=connectionId) =>
        mutatePaymentApproval(req(path,actor,{action:"WITHDRAW",connectionId:c,approvalId,reason,confirmed:true},"PATCH",requestOrigin));
      const read = () => readPaymentApprovals(req(path+"?connectionId="+connectionId,"viewer",undefined,"GET"));
      const {id: first} = await data<{id:string}>(await approve(),201);
      const calls = providerFetch.mock.calls.length;
      expect((await withdraw(first,"viewer")).status).toBe(403);
      expect((await withdraw(first,"reviewer","https://other.example.test")).status).toBe(403);
      expect((await withdraw(first,"reviewer",origin,randomUUID())).status).toBe(404);
      expect(await data(await withdraw(first),200)).toMatchObject({id:first,status:"WITHDRAWN"});
      expect(await data(await withdraw(first),200)).toMatchObject({id:first,status:"WITHDRAWN"});
      expect(providerFetch.mock.calls.length).toBe(calls);
      await expect(db.$executeRaw`UPDATE "CommercialAccountingPaymentApproval" SET withdrawn=false WHERE id=${first}::uuid`).rejects.toThrow();
      await expect(db.$executeRaw`DELETE FROM "CommercialAccountingPaymentApprovalWithdrawal" WHERE "approvalId"=${first}::uuid`).rejects.toThrow();
      // Execution remains disabled in normal operation. Enable only inside this disposable
      // test with a fake provider and verify that the old snapshot cannot post.
      const execute = (approvalId:string) => mutatePaymentApproval(req(path,"reviewer",{action:"EXECUTE",approvalId,confirmed:true},"PATCH"));
      expect((await execute(first)).status).toBe(403);
      vi.stubEnv("QBO_SANDBOX_PAYMENT_IMPORT_ENABLED","true");
      expect((await execute(first)).status).toBe(409);
      expect(providerFetch.mock.calls.length).toBe(calls);
      await expect(db.$executeRaw`INSERT INTO "CommercialPayment" ("invoiceId","amountCents","receivedAt","method","reference","reason","createdByIdentityId")
        VALUES (${invoice.id}::uuid,10000,CURRENT_TIMESTAMP,'OTHER','QBO:'||${first}::text,${reason},${reviewer.platformIdentityId}::uuid)`).rejects.toThrow();
      version="2";
      expect((await approve()).status).toBe(409);
      const {id: second} = await data<{id:string}>(await approve(first),201);
      expect((await approve(first)).status).toBe(409);
      expect(await data(await read(),200)).toMatchObject([
        {id:second,revision:2,previousApprovalId:first,status:"APPROVED",canWithdraw:true,postedCount:0},
        {id:first,revision:1,status:"WITHDRAWN",canWithdraw:false,postedCount:0,withdrawalReason:reason},
      ]);
      expect(await data(await execute(second),200)).toMatchObject({id:second,status:"SUCCEEDED",allocationCount:1});
      expect((await withdraw(second)).status).toBe(409);
      expect(await data(await read(),200)).toMatchObject([
        {id:second,status:"SUCCEEDED",postedCount:1,canWithdraw:false},{id:first,status:"WITHDRAWN",postedCount:0},
      ]);
      const [audit] = await db.$queryRaw<{count:number}[]>`SELECT count(*)::int AS count FROM "PlatformAuditEvent" WHERE "entityId"=${first}::uuid AND action='accounting.payment.reconciliation.withdrawn'`;
      expect(audit.count).toBe(1);
    } finally { vi.unstubAllGlobals(); vi.unstubAllEnvs(); }
  });

  it("revises sandbox tax setup before evidence and binds invoice approval to the immutable revision", async () => {
    vi.stubEnv("QBO_SANDBOX_AUTHORIZATION_ENABLED", "true");
    vi.stubEnv("QBO_SANDBOX_REDIRECT_URI", origin + "/oauth");
    vi.stubEnv("QBO_SANDBOX_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
    vi.stubEnv("QBO_SANDBOX_KEY_VERSION", "test-v1");
    try {
      const realm = BigInt("0x" + randomUUID().replaceAll("-", "")).toString();
      const now = Date.now();
      const { id: connectionId } = await registerQuickBooksSandboxConnection(reviewer, realm, {
        accessToken: randomUUID(), refreshToken: randomUUID(),
        accessExpiresAt: new Date(now + 3_600_000), refreshExpiresAt: new Date(now + 86_400_000),
      });
      const path = "/accounting/quickbooks/tax-revisions";
      const code = { id: "33", name: "Synthetic non-taxable" };
      const providerFetch = vi.fn<typeof fetch>().mockImplementation(async input => {
        const url = new URL(String(input));
        expect(url.origin).toBe("https://sandbox-quickbooks.api.intuit.com");
        expect(url.pathname).toBe("/v3/company/" + realm + "/query");
        return Response.json({ QueryResponse: { TaxCode: [
          { Id: code.id, Name: code.name, Active: true, Taxable: false },
          { Id: "44", Name: "Taxable test", Active: true, Taxable: true },
          { Id: "55", Name: "Second non-taxable", Active: true, Taxable: false },
        ] } });
      });
      vi.stubGlobal("fetch", providerFetch);
      const initial = { connectionId, expectedRevision: null, expectedTaxCodeId: null,
        treatment: "NON_TAXABLE_CONFIRMED", code, reason, confirmed: true };
      const record = (body: object, actor = "reviewer", requestOrigin = origin) =>
        recordTaxRevision(req(path, actor, body, "POST", requestOrigin));
      expect((await record(initial, "viewer")).status).toBe(403);
      expect((await record(initial, "reviewer", "https://other.example.test")).status).toBe(403);
      expect((await record({ ...initial, code: { id: "44", name: "Taxable test" } })).status).toBe(409);
      expect(await data(await record(initial), 201)).toMatchObject({ id: connectionId, revision: 0 });
      const read = (actor = "viewer") => readTaxRevisions(req(path + "?connectionId=" + connectionId, actor, undefined, "GET"));
      expect(await data(await read(), 200)).toMatchObject({
        locked: false, canChange: true, history: [{ revision: 0, externalTaxCodeId: "33" }],
      });
      const hold = { ...initial, expectedRevision: 0, expectedTaxCodeId: "33", treatment: "TAX_REVIEW_REQUIRED", code: null };
      const calls = providerFetch.mock.calls.length;
      const competing = await Promise.all([record(hold), record(hold)]);
      expect(competing.map(result => result.status).sort()).toEqual([201, 409]);
      expect(await data(competing.find(result => result.status === 201)!, 201)).toMatchObject({ revision: 1 });
      expect(providerFetch.mock.calls.length).toBe(calls);
      expect((await record(hold)).status).toBe(409);
      expect(await data(await read(), 200)).toMatchObject({
        history: [{ revision: 1, externalTaxCodeId: null }, { revision: 0, externalTaxCodeId: "33" }],
      });
      const { customerAccountId, subscriptionId } = await customer();
      const invoice = await service.createDraftInvoice(reviewer, { subscriptionId, periodStartsAt: month(-2), reason });
      await service.transitionInvoice(reviewer, { invoiceId: invoice.id, expectedStatus: "DRAFT", action: "ISSUE",
        dueAt: new Date(now + 86400000), reason });
      await db.$executeRaw`INSERT INTO "CommercialAccountingCustomerMap" ("connectionId","customerAccountId","externalCustomerId") VALUES (${connectionId}::uuid,${customerAccountId}::uuid,'11')`;
      await db.$executeRaw`INSERT INTO "CommercialAccountingItemMap" ("connectionId","purpose","externalItemId","externalItemName","createdByIdentityId") VALUES (${connectionId}::uuid,'SUBSCRIPTION_SERVICE','22','Synthetic item',${reviewer.platformIdentityId}::uuid)`;
      expect(await inspectQuickBooksInvoiceExport(reviewer, connectionId, invoice.id)).toMatchObject({
        preparationEligible: false, blockers: expect.arrayContaining(["TAX_REVIEW_REQUIRED","TAX_CODE_MAPPING_REQUIRED"]),
      });
      const recover = { ...initial, expectedRevision: 1, expectedTaxCodeId: null };
      expect(await data(await record(recover), 201)).toMatchObject({ revision: 2 });
      expect(await inspectQuickBooksInvoiceExport(reviewer, connectionId, invoice.id)).toMatchObject({
        preparationEligible: true, invoice: { externalTaxCodeId: "33", taxConfigurationRevision: 2 },
      });
      const approval = { connectionId, invoiceId: invoice.id, expectedInvoiceNumber: invoice.invoiceNumber,
        expectedAmountCents: 50000, expectedCustomerId: "11", expectedItemId: "22", expectedTaxCodeId: "33", taxVerificationReason: reason, approvalReason: reason };
      await expect(queueQuickBooksInvoiceExport(reviewer, approval)).rejects.toThrow(/Tax configuration changed/);
      expect(await data(await read(), 200)).toMatchObject({ locked: false });
      const { id: jobId } = await queueQuickBooksInvoiceExport(reviewer, { ...approval, expectedTaxConfigurationRevision: 2 });
      const [snapshot] = await db.$queryRaw<{ taxConfigurationRevision: number }[]>`SELECT "taxConfigurationRevision" FROM "CommercialAccountingInvoiceExportApproval" WHERE "jobId"=${jobId}::uuid`;
      expect(snapshot.taxConfigurationRevision).toBe(2);
      await db.$executeRaw`UPDATE "CommercialAccountingSyncJob" SET status='CANCELLED' WHERE id=${jobId}::uuid`;
      expect(await data(await read(), 200)).toMatchObject({ locked: true, canChange: false });
      expect((await record({ ...hold, expectedRevision: 2 })).status).toBe(409);
      await expect(db.$executeRaw`UPDATE "CommercialAccountingTaxRevisionFence" SET locked=false WHERE "connectionId"=${connectionId}::uuid`).rejects.toThrow();
      await expect(db.$executeRaw`DELETE FROM "CommercialAccountingTaxConfigurationRevision" WHERE "connectionId"=${connectionId}::uuid`).rejects.toThrow();
      await expect(db.$executeRaw`INSERT INTO "CommercialAccountingTaxConfigurationRevision" ("connectionId","revision","previousTaxCodeId","treatment","reason","createdByIdentityId")
        VALUES (${connectionId}::uuid,3,'33','TAX_REVIEW_REQUIRED',${reason},${reviewer.platformIdentityId}::uuid)`).rejects.toThrow();
      const [audit] = await db.$queryRaw<{ count: number }[]>`SELECT COUNT(*)::int AS count FROM "PlatformAuditEvent" WHERE "entityId"=${connectionId}::uuid AND action='accounting.tax.configuration.revised'`;
      expect(audit.count).toBe(2);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("requires current evidence, limits each export to one adoption intent, and permits a replacement after withdrawal", async () => {
    vi.stubEnv("QBO_SANDBOX_AUTHORIZATION_ENABLED", "true");
    vi.stubEnv("QBO_SANDBOX_REDIRECT_URI", origin + "/oauth");
    vi.stubEnv("QBO_SANDBOX_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
    vi.stubEnv("QBO_SANDBOX_KEY_VERSION", "test-v1");
    try {
      const { customerAccountId, subscriptionId } = await customer();
      const invoice = await service.createDraftInvoice(reviewer, { subscriptionId, periodStartsAt: month(-2), reason });
      await service.transitionInvoice(reviewer, {
        invoiceId: invoice.id, expectedStatus: "DRAFT", action: "ISSUE",
        dueAt: new Date(Date.now() + 86400000), reason,
      });
      const realm = BigInt("0x" + randomUUID().replaceAll("-", "")).toString();
      const now = Date.now();
      const { id: connectionId } = await registerQuickBooksSandboxConnection(reviewer, realm, {
        accessToken: randomUUID(), refreshToken: randomUUID(),
        accessExpiresAt: new Date(now + 3_600_000), refreshExpiresAt: new Date(now + 86_400_000),
      });
      await saveQuickBooksTaxConfiguration(reviewer, { connectionId, treatment: "NON_TAXABLE_CONFIRMED", reason });
      await db.$executeRaw`
        INSERT INTO "CommercialAccountingCustomerMap" ("connectionId","customerAccountId","externalCustomerId")
        VALUES (${connectionId}::uuid,${customerAccountId}::uuid,'11')
      `;
      await db.$executeRaw`
        INSERT INTO "CommercialAccountingItemMap" ("connectionId","purpose","externalItemId","externalItemName","createdByIdentityId")
        VALUES (${connectionId}::uuid,'SUBSCRIPTION_SERVICE','22','Synthetic item',${reviewer.platformIdentityId}::uuid)
      `;
      await db.$executeRaw`
        INSERT INTO "CommercialAccountingTaxCodeMap" ("connectionId","externalTaxCodeId","externalTaxCodeName","reason","createdByIdentityId")
        VALUES (${connectionId}::uuid,'33','Synthetic tax code',${reason},${reviewer.platformIdentityId}::uuid)
      `;
      const { id: jobId } = await queueQuickBooksInvoiceExport(reviewer, {
        connectionId, invoiceId: invoice.id, expectedInvoiceNumber: invoice.invoiceNumber,
        expectedAmountCents: 50000, expectedCustomerId: "11", expectedItemId: "22", expectedTaxCodeId: "33",
        taxVerificationReason: reason, approvalReason: reason,
      });
      await db.$executeRaw`
        UPDATE "CommercialAccountingSyncJob" SET "status"='REVIEW_REQUIRED',"attemptCount"=1
        WHERE "id"=${jobId}::uuid
      `;
      const [dates] = await db.$queryRaw<{ issuedAt: Date; dueAt: Date }[]>`
        SELECT "issuedAt","dueAt" FROM "CommercialInvoice" WHERE "id"=${invoice.id}::uuid
      `;
      const providerInvoice = {
        Id: "44", SyncToken: "1", DocNumber: "TQ-" + invoice.invoiceNumber,
        CustomerRef: { value: "11" }, CurrencyRef: { value: "USD" },
        TxnDate: dates.issuedAt.toISOString().slice(0, 10), DueDate: dates.dueAt.toISOString().slice(0, 10),
        TotalAmt: 500, Balance: 500, TxnTaxDetail: { TotalTax: 0 },
        Line: [{ Amount: 500, DetailType: "SalesItemLineDetail", SalesItemLineDetail: {
          ItemRef: { value: "22" }, TaxCodeRef: { value: "33" },
        } }],
      };
      const providerFetch = vi.fn<typeof fetch>();
      vi.stubGlobal("fetch", providerFetch);
      const path = "/accounting/operations";
      const scope = { connectionId, jobId, externalInvoiceId: providerInvoice.Id };
      const verify = () => recordAccountingDecision(req(path, "reviewer", { ...scope, action: "VERIFY_INVOICE" }));
      const record = (expectedVersion = "1") => recordAccountingDecision(req(path, "reviewer", {
        ...scope, expectedVersion, reason, confirmed: true, action: "RECORD_REVIEW",
      }));
      const candidate = { Id: providerInvoice.Id, DocNumber: providerInvoice.DocNumber };
      const serveProvider = ({
        candidates = [candidate],
        totalCount = candidates.length,
        invoiceResponse = providerInvoice,
        beforeInvoice,
      }: {
        candidates?: typeof candidate[];
        totalCount?: number;
        invoiceResponse?: typeof providerInvoice & { LinkedTxn?: unknown[] };
        beforeInvoice?: () => Promise<unknown>;
      } = {}) => {
        providerFetch.mockImplementation(async input => {
          const url = new URL(String(input));
          expect(url.origin).toBe("https://sandbox-quickbooks.api.intuit.com");
          if (url.pathname === `/v3/company/${realm}/query`) {
            expect(url.searchParams.get("query")).toBe(
              `SELECT * FROM Invoice WHERE DocNumber = '${candidate.DocNumber}' MAXRESULTS 2`,
            );
            return Response.json({ QueryResponse: { Invoice: candidates, totalCount } });
          }
          expect(url.pathname).toBe(`/v3/company/${realm}/invoice/${candidate.Id}`);
          await beforeInvoice?.();
          return Response.json({ Invoice: invoiceResponse });
        });
      };

      // A direct invoice read can succeed even though the search is inconclusive.
      const otherCandidate = { ...candidate, Id: "45" };
      for (const result of [
        { candidates: [] },
        { candidates: [otherCandidate] },
        { candidates: [candidate, otherCandidate] },
        { candidates: [candidate], totalCount: 2 },
      ]) {
        serveProvider(result);
        expect(await data(await verify(), 200)).toMatchObject({
          fieldsMatch: false, blockers: ["UNIQUE_CANDIDATE_NOT_ESTABLISHED"],
        });
        expect((await record()).status).toBe(409);
      }

      serveProvider({ invoiceResponse: { ...providerInvoice, LinkedTxn: [{ TxnId: "55", TxnType: "Payment" }] } });
      expect(await data(await verify(), 200)).toMatchObject({
        fieldsMatch: false, blockers: ["EXTERNAL_LINKED_TRANSACTION_REVIEW_REQUIRED"],
      });
      expect((await record()).status).toBe(409);
      const linkedLine = { ...providerInvoice.Line[0], LinkedTxn: [{ TxnId: "55" }] };
      serveProvider({ invoiceResponse: { ...providerInvoice, Line: [linkedLine] } });
      expect(await data(await verify(), 200)).toMatchObject({
        fieldsMatch: false, blockers: ["EXTERNAL_LINKED_TRANSACTION_REVIEW_REQUIRED"],
      });
      serveProvider();
      expect((await record("2")).status).toBe(409);
      const { id: reviewId } = await data<{ id: string }>(await record(), 201);
      const recordIntent = (targetReviewId: string) => recordAccountingDecision(req(path, "reviewer", {
        connectionId, jobId, reviewId: targetReviewId, reason, confirmed: true, action: "RECORD_ADOPTION_INTENT",
      }));
      serveProvider({ candidates: [candidate], totalCount: 2 });
      expect((await recordIntent(reviewId)).status).toBe(409);
      serveProvider();
      const { id: authorizationId } = await data<{ id: string }>(await recordIntent(reviewId), 201);

      const laterProviderInvoice = { ...providerInvoice, SyncToken: "2" };
      serveProvider({ invoiceResponse: laterProviderInvoice });
      const { id: laterReviewId } = await data<{ id: string }>(await record("2"), 201);
      const competingIntent = await recordIntent(laterReviewId);
      expect(competingIntent.status).toBe(409);
      expect(await competingIntent.json()).toMatchObject({ error: expect.stringContaining("Withdraw the outstanding") });

      // Even a direct database write through another review cannot claim an occupied slot.
      await expect(db.$executeRaw`
        INSERT INTO "CommercialAccountingInvoiceAdoptionAuthorization"
          ("reviewId","authorizedByIdentityId","authorizedByMembershipId","authorizationReason","verifiedAt","decision")
        VALUES (${laterReviewId}::uuid,${reviewer.platformIdentityId}::uuid,${reviewer.platformMembershipId}::uuid,
          ${reason},clock_timestamp(),'ADOPTION_INTENT_EXECUTION_DISABLED')
      `).rejects.toThrow("An outstanding adoption intent already exists");

      const change = {
        action: "WITHDRAW_ADOPTION_INTENT", connectionId, jobId, reviewId, authorizationId,
        confirmed: true, reason: "Synthetic provider records are under review",
      };
      const withdraw = (actor: string, payload = change, requestOrigin = origin) =>
        recordAccountingDecision(req(path, actor, payload, "POST", requestOrigin));
      expect((await withdraw("reviewer", change, "https://unrelated.example")).status).toBe(403);
      expect((await withdraw("viewer")).status).toBe(403);
      expect((await withdraw("reviewer", { ...change, connectionId: randomUUID() })).status).toBe(409);
      expect((await withdraw("reviewer", { ...change, reason: "" })).status).toBe(422);
      const results = await Promise.all([withdraw("reviewer"), withdraw("reviewer")]);
      expect(results.map(result => result.status).sort()).toEqual([201, 409]);
      expect(await data(results.find(result => result.status === 201)!, 201)).toMatchObject({
        id: authorizationId, withdrawnAt: expect.any(String), adoptionEnabled: false, retryEnabled: false,
      });

      const { id: replacementId } = await data<{ id: string }>(await recordIntent(laterReviewId), 201);
      expect(replacementId).not.toBe(authorizationId);

      // Payment posts after the first local read, before the mocked provider returns.
      serveProvider({
        beforeInvoice: () => service.recordInvoicePayment(reviewer, {
          invoiceId: invoice.id, amountCents: 1000, method: "ACH", receivedAt: new Date(),
          reference: "Synthetic concurrent accounting settlement", reason,
        }),
      });
      const staleReview = await record();
      expect(staleReview.status).toBe(409);
      expect(await staleReview.json()).toMatchObject({ error: expect.stringContaining("Local invoice changed") });
      serveProvider();
      expect(await data(await verify(), 200)).toMatchObject({
        fieldsMatch: false, blockers: ["LOCAL_SOURCE_CHANGED"],
      });

      const snapshot = await data<{ reviews: unknown[]; events: AccountingEvent[]; jobs: unknown[] }>(
        await readAccountingOperations(req(path + "?connectionId=" + connectionId, "viewer")), 200,
      );
      expect(snapshot.reviews).toEqual(expect.arrayContaining([
        expect.objectContaining({
          id: reviewId, authorizationId, intentRecordedAt: expect.any(String), intentWithdrawnAt: expect.any(String),
          intentWithdrawnByIdentityId: reviewer.platformIdentityId, intentWithdrawalReason: change.reason,
        }),
        expect.objectContaining({ id: laterReviewId, authorizationId: replacementId, intentWithdrawnAt: null }),
      ]));
      expect(snapshot.reviews).toHaveLength(2);
      expect(snapshot.events.filter(event => event.action === "accounting.invoice.recovery.reviewed")).toHaveLength(2);
      expect(snapshot.events.filter(event => event.action === "accounting.invoice.adoption.intent")).toHaveLength(2);
      expect(snapshot.events.filter(event => event.action === "accounting.invoice.adoption.intent.withdrawn")).toMatchObject([{
        entityId: jobId, actorMembershipId: reviewer.platformMembershipId, reason: change.reason,
      }]);
      expect(snapshot.jobs).toMatchObject([{ id: jobId, status: "REVIEW_REQUIRED", attemptCount: 1, hasOutstandingIntent: true }]);
      await expect(executeInvoiceAdoption(reviewer, {
        connectionId, jobId, reviewId, authorizationId, confirmed: true, reason,
      })).rejects.toThrow("Invoice adoption execution disabled");
      expect(await db.$queryRaw`SELECT "invoiceId" FROM "CommercialAccountingInvoiceMap" WHERE "invoiceId"=${invoice.id}::uuid`).toEqual([]);
      await expect(db.$executeRaw`
        DELETE FROM "CommercialAccountingInvoiceAdoptionWithdrawal" WHERE "authorizationId"=${authorizationId}::uuid
      `).rejects.toThrow("Adoption intent withdrawals are immutable");
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("requires independent approval, limits outstanding approvals, and records cancellation in scoped history", async () => {
    const { params, customerAccountId, subscriptionId } = await customer();
    const other = await customer();
    const contract = { requestedAllowance: 15, rateCents: 800, effectiveAt: month(1).toISOString(), expectedLockVersion: 0, reason };
    const first = await data<{ id: string }>(await propose(req("/amendments", "proposer", contract), params), 201);
    const second = await data<{ id: string }>(await propose(req("/amendments", "proposer", { ...contract, requestedAllowance: 16 }), params), 201);
    const approval = { amendmentId: first.id, decision: "APPROVED", reason };
    expect((await decide(req("/amendments", "proposer", approval, "PATCH"), params)).status).toBe(409);
    expect((await decide(req("/amendments", "viewer", approval, "PATCH"), params)).status).toBe(403);
    expect((await cancel(req("/cancel", "reviewer", { amendmentId: first.id, reason }), params)).status).toBe(409);

    const approvals = await Promise.all([first, second].map(item =>
      decide(req("/amendments", "reviewer", { ...approval, amendmentId: item.id }, "PATCH"), params)));
    expect(approvals.map(r => r.status).sort()).toEqual([200, 409]);
    const approved = approvals[0].status === 200 ? first : second;
    const waiting = approved === first ? second : first;
    const cancellation = { amendmentId: approved.id, reason };
    expect((await activate(req("/activate", "reviewer", { amendmentId: approved.id }), params)).status).toBe(409);
    expect((await cancel(req("/cancel", undefined, cancellation), params)).status).toBe(401);
    expect((await cancel(req("/cancel", "viewer", cancellation), params)).status).toBe(403);
    expect((await cancel(req("/cancel", "reviewer", cancellation, "POST", "https://other.example.test"), params)).status).toBe(403);
    expect((await cancel(req("/cancel", "reviewer", { ...cancellation, reason: " \t\n " }), params)).status).toBe(422);
    expect((await cancel(req("/cancel", "reviewer", cancellation), other.params)).status).toBe(404);
    const result = await data<{ status: string; cancelledAt: string }>(await cancel(req("/cancel", "reviewer", cancellation), params), 200);
    expect(result).toMatchObject({ status: "CANCELLED", cancelledAt: expect.any(String) });
    expect((await cancel(req("/cancel", "reviewer", cancellation), params)).status).toBe(409);
    expect((await decide(req("/amendments", "reviewer", { ...approval, amendmentId: waiting.id }, "PATCH"), params)).status).toBe(200);

    const adminRows = await data<Record<string, unknown>[]>(await history(req("/amendments", "viewer"), params), 200);
    expect(adminRows).toContainEqual(expect.objectContaining({
      id: approved.id, decision: "APPROVED", cancelledAt: result.cancelledAt,
      cancellationReason: reason, cancelledByIdentityId: reviewer.platformIdentityId,
      revisedRecurringCents: approved === first ? 54000 : 54800,
    }));
    const [event] = await db.$queryRaw<Record<string, unknown>[]>`
      SELECT "actorIdentityId","reason","metadata" FROM "PlatformAuditEvent"
      WHERE "entityId"=${approved.id}::uuid AND "action"='subscription.seat_amendment.cancelled'
    `;
    expect(event).toMatchObject({ actorIdentityId: reviewer.platformIdentityId, reason, metadata: { subscriptionId } });
    const mine = await data<{ amendments: Record<string, unknown>[] }>(await clientSubscription(req("/subscription", customerAccountId)), 200);
    expect(mine.amendments).toContainEqual(expect.objectContaining({ id: approved.id, cancelledAt: result.cancelledAt }));
    expect(mine.amendments.find(row => row.id === approved.id)).not.toHaveProperty("cancellationReason");
    const theirs = await data<{ amendments: unknown[] }>(await clientSubscription(req("/subscription", other.customerAccountId)), 200);
    expect(theirs.amendments).toEqual([]);
    const endpoint="/api/billing/subscription/amendments";
    const pending=await data<{rows:Record<string,unknown>[];total:number;summary:unknown}>(await clientSeatAmendments(req(endpoint+"?status=PENDING",customerAccountId)),200);
    expect(pending).toMatchObject({total:1,summary:{total:2,pending:1,cancelled:1,activated:0},rows:[{id:waiting.id}]});
    const cancelled=await data(await clientSeatAmendments(req(endpoint+"?status=CANCELLED",customerAccountId)),200);
    expect(cancelled).toMatchObject({total:1,rows:[{id:approved.id}]});
    expect(await data(await clientSeatAmendments(req(endpoint+"?status=ALL",other.customerAccountId)),200)).toMatchObject({total:0,rows:[]});
    expect((await clientSeatAmendments(req(endpoint+"?status=PENDING&status=ALL",customerAccountId))).status).toBe(400);
    expect((await clientSeatAmendments(req(endpoint+"?format=csv&page=1",customerAccountId))).status).toBe(400);
    const csvResponse=await clientSeatAmendments(req(endpoint+"?status=CANCELLED&format=csv",customerAccountId));
    expect(csvResponse.status).toBe(200);
    const csv=await csvResponse.text();
    expect(csv).toContain("Cancelled");
    expect(csv).not.toContain(waiting.id);
    expect(csv).not.toContain(reason);
    const tenant=labActors.get(customerAccountId)!;
    const [exportEvent]=await db.$queryRaw<{metadata:Record<string,unknown>}[]>`SELECT "metadata" FROM "AuditEvent"
      WHERE "organizationId"=${tenant.organizationId}::uuid AND "action"='BILLING_DOCUMENT_EXPORTED' AND "metadata"->>'kind'='seat-amendments'`;
    expect(exportEvent.metadata).toMatchObject({status:"CANCELLED",rowCount:1});

    await expect(db.$executeRaw`
      DELETE FROM "SubscriptionSeatAmendmentCancellation" WHERE "amendmentId"=${approved.id}::uuid
    `).rejects.toThrow("append-only");
  });

  it("blocks invoice drafting until cancellation and preserves the existing rate afterward", async () => {
    const { params, subscriptionId } = await customer();
    const amendmentId = await pastApproval(subscriptionId);
    const invoice = { subscriptionId, periodStartsAt: month(-1), reason };
    const preview = (actor: string) => invoiceSchedule(req("/api/platform/subscriptions/billing-schedule", actor), params);
    expect((await preview("customer-viewer")).status).toBe(403);
    expect((await preview("")).status).toBe(401);
    const held = await preview("viewer");
    expect(held.headers.get("cache-control")).toBe("private, no-store");
    expect((await data<InvoiceBillingSchedule>(held, 200)).periods.find(period => period.startsAt === month(-1).toISOString()))
      .toMatchObject({ baseAmountCents: null, blockReason: "Resolve approved seat amendment before drafting this billing period" });
    await expect(service.createDraftInvoice(reviewer, invoice)).rejects.toThrow("Resolve approved seat amendment");
    expect((await cancel(req("/cancel", "reviewer", { amendmentId, reason }), params)).status).toBe(200);
    expect((await activate(req("/activate", "reviewer", { amendmentId }), params)).status).toBe(409);
    await expect(db.$executeRaw`
      INSERT INTO "SubscriptionSeatAmendmentActivation" ("amendmentId","actorIdentityId","previousLockVersion","nextLockVersion")
      VALUES (${amendmentId}::uuid,${reviewer.platformIdentityId}::uuid,0,1)
    `).rejects.toThrow("not eligible for activation");
    expect((await data<InvoiceBillingSchedule>(await preview("viewer"), 200)).periods.find(period => period.startsAt === month(-1).toISOString()))
      .toMatchObject({ baseAmountCents: 50000, blockReason: null });
    const draft = await service.createDraftInvoice(reviewer, invoice);
    const [stored] = await db.$queryRaw<Record<string, unknown>[]>`
      SELECT "baseAmountCents" FROM "CommercialInvoice" WHERE "id"=${draft.id}::uuid
    `;
    expect(stored.baseAmountCents).toBe(50000);
  });

  it("commits exactly one terminal event and keeps contract effects consistent during a race", async () => {
    const { params, subscriptionId } = await customer();
    const amendmentId = await pastApproval(subscriptionId);
    const [activation, cancellation] = await Promise.all([
      activate(req("/activate", "reviewer", { amendmentId }), params),
      cancel(req("/cancel", "reviewer", { amendmentId, reason }), params),
    ]);
    expect([activation.status, cancellation.status].sort()).toEqual([200, 409]);
    const activated = activation.status === 200;
    const [state] = await db.$queryRaw<Record<string, unknown>[]>`
      SELECT s."lockVersion", s."contractIncludedFullUsers", s."contractBaseAmountCents",
        EXISTS (SELECT 1 FROM "SubscriptionSeatAmendmentActivation" WHERE "amendmentId"=${amendmentId}::uuid) AS activated,
        EXISTS (SELECT 1 FROM "SubscriptionSeatAmendmentCancellation" WHERE "amendmentId"=${amendmentId}::uuid) AS cancelled
      FROM "Subscription" s WHERE s."id"=${subscriptionId}::uuid
    `;
    expect(state).toEqual({
      activated, cancelled: !activated, lockVersion: activated ? 1 : 0,
      contractIncludedFullUsers: activated ? 15 : null, contractBaseAmountCents: activated ? 54000 : null,
    });
  });

  it("blocks activation on an affected invoice, allows it after voiding, and prices each period from its snapshot", async () => {
    const { params, subscriptionId } = await customer();
    const affectedDraft = await service.createDraftInvoice(reviewer, { subscriptionId, periodStartsAt: month(-1), reason });
    const amendmentId = await pastApproval(subscriptionId);
    const action = () => activate(req("/activate", "reviewer", { amendmentId }), params);
    await expect(db.$executeRaw`
      UPDATE "Subscription" SET "contractIncludedFullUsers"=30 WHERE "id"=${subscriptionId}::uuid
    `).rejects.toThrow("contracted commercial terms are immutable");
    expect((await action()).status).toBe(409);
    await service.transitionInvoice(reviewer, { invoiceId: affectedDraft.id, action: "VOID", expectedStatus: "DRAFT", reason });
    expect((await action()).status).toBe(200);
    expect(await data<{status: string}>(await action(), 200)).toMatchObject({ status: "ALREADY_ACTIVATED" });
    expect((await cancel(req("/cancel", "reviewer", { amendmentId, reason }), params)).status).toBe(409);
    await expect(db.$executeRaw`
      INSERT INTO "SubscriptionSeatAmendmentCancellation" ("amendmentId","actorIdentityId","reason")
      VALUES (${amendmentId}::uuid,${reviewer.platformIdentityId}::uuid,${reason})
    `).rejects.toThrow("not eligible for cancellation");
    const schedule = await data<InvoiceBillingSchedule>(
      await invoiceSchedule(req("/api/platform/subscriptions/billing-schedule", "viewer"), params), 200,
    );
    expect(schedule.periods).toEqual(expect.arrayContaining([
      expect.objectContaining({ startsAt: month(-2).toISOString(), baseAmountCents: 50000, blockReason: null }),
      expect.objectContaining({ startsAt: month(-1).toISOString(), invoices: [
        expect.objectContaining({ id: affectedDraft.id, status: "VOIDED", baseAmountCents: 50000 }),
      ] }),
      expect.objectContaining({ startsAt: month(0).toISOString(), baseAmountCents: 54000, blockReason: null }),
    ]));
    const newPeriod = { subscriptionId, periodStartsAt: month(0).toISOString(), reason };
    const draftAt = (baseAmountCents: number) => postDraftInvoice(req("/api/platform/invoices", "reviewer", {
      ...newPeriod, expectedPrice: { currency: "USD", baseAmountCents },
    }));
    const stalePrice = await draftAt(50000);
    expect(stalePrice.status).toBe(409);
    expect(await stalePrice.json()).toMatchObject({ error: expect.stringContaining("price changed") });
    const after = await data<{ id: string }>(await draftAt(54000), 201);
    const before = await service.createDraftInvoice(reviewer, { subscriptionId, periodStartsAt: month(-2), reason });
    const invoices = await db.$queryRaw<Record<string, unknown>[]>`
      SELECT "id","status","baseAmountCents" FROM "CommercialInvoice"
      WHERE "subscriptionId"=${subscriptionId}::uuid ORDER BY "periodStartsAt"
    `;
    expect(invoices).toEqual([
      { id: before.id, status: "DRAFT", baseAmountCents: 50000 },
      { id: affectedDraft.id, status: "VOIDED", baseAmountCents: 50000 },
      { id: after.id, status: "DRAFT", baseAmountCents: 54000 },
    ]);
  });

  it("serializes user creation and rolls back every change in an over-capacity bulk classification", async () => {
    const { customerAccountId } = await customer(2);
    const { organizationId } = labActors.get(customerAccountId)!;
    const commands = await Promise.all(["First", "Second"].map(firstName => administer(req("/admin/commands", customerAccountId, {
      operation: "CREATE_USER", email: `${randomUUID()}@example.invalid`, firstName, lastName: "Synthetic", temporaryPassword: randomUUID(),
    }))));
    expect(commands.map(r => r.status).sort()).toEqual([201, 409]);
    expect(await db.user.count({ where: { organizationId } })).toBe(2);
    await db.user.update({ where: { id: labActors.get(customerAccountId)!.userId }, data: { status: "INACTIVE" } });

    const candidates = await Promise.all(["One", "Two"].map(firstName => db.user.create({
      data: { organizationId, firstName, lastName: "Synthetic", email: `${randomUUID()}@example.invalid`, status: "ACTIVE" },
    })));
    const ids = candidates.map(user => user.id);
    await db.$executeRaw`UPDATE "User" SET "commercialLicenseClass"='NON_BILLABLE' WHERE "id"=ANY(${ids}::uuid[])`;
    const response = await bulkClassify(req("/licenses/bulk", "reviewer", {
      users: ids.map(userId => ({ userId, expectedClass: "NON_BILLABLE" })), nextClass: "FULL", reason,
    }, "PATCH"), { params: Promise.resolve({ customerAccountId }) });
    expect(response.status).toBe(409);
    const classifications = await db.$queryRaw<Array<{ commercialLicenseClass: string }>>`
      SELECT "commercialLicenseClass" FROM "User" WHERE "id"=ANY(${ids}::uuid[])
    `;
    expect(classifications.map(user => user.commercialLicenseClass)).toEqual(["NON_BILLABLE", "NON_BILLABLE"]);
    const [audit] = await db.$queryRaw<Array<{ count: number }>>`
      SELECT COUNT(*)::int AS count FROM "CommercialUserLicenseChange" WHERE "userId"=ANY(${ids}::uuid[])
    `;
    expect(audit.count).toBe(0);
  });

  it("redeems administrator enrollments for separate laboratories concurrently", async () => {
    const accounts = new CustomerAccountService();
    const customers = [];
    for (const label of ["One", "Two"]) {
      const code = `uat-${randomUUID()}`;
      const email = `${code}@example.invalid`;
      const account = await accounts.create(reviewer, {
        accountCode: code, legalName: `Synthetic lab ${label}`, displayName: `Synthetic lab ${label}`, reason,
      });
      const onboarding = await accounts.transitionStatus(reviewer, {
        customerAccountId: account.id, expectedLockVersion: account.lockVersion, toStatus: "ONBOARDING", reason,
      });
      const linked = await accounts.provisionInactiveOrganization(reviewer, {
        customerAccountId: account.id, expectedLockVersion: onboarding.lockVersion, loginCode: code, reason,
      });
      const enrollment = await issueAdministratorEnrollment(reviewer, {
        customerAccountId: account.id, expectedLockVersion: linked.lockVersion, email, firstName: "Synthetic",
        lastName: label, reason, replaceOutstanding: false, expectedInvitationId: null,
      });
      if (!linked.organizationId) throw new Error("Synthetic laboratory was not provisioned");
      customers.push({ organizationId: linked.organizationId, email, token: enrollment.token });
    }
    expect(await Promise.all(customers.map(({ token }) => redeemAdministratorEnrollment(token, randomUUID())))).toEqual([true, true]);
    for (const { organizationId, email, token } of customers) {
      expect(await db.user.count({ where: { organizationId } })).toBe(1);
      const administrator = await db.user.findUniqueOrThrow({
        where: { organizationId_email: { organizationId, email } },
        include: { roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } } },
      });
      expect(administrator.roles.flatMap(assignment => assignment.role.permissions.map(grant => grant.permission.key)))
        .toContain("administration.manage");
      expect(await redeemAdministratorEnrollment(token, randomUUID())).toBe(false);
      expect(await db.credential.count({ where: { organizationId, userId: administrator.id } })).toBe(1);
      expect(await db.auditEvent.count({
        where: { organizationId, entityId: administrator.id, action: "BOOTSTRAP_ADMIN_CREATED" },
      })).toBe(1);
    }
  });

  it("manages laboratory access with audit, session revocation and shared full-user capacity", async () => {
    const { customerAccountId } = await customer(2);
    const { organizationId, userId: adminId } = labActors.get(customerAccountId)!;
    const { loginCode } = await db.organization.findUniqueOrThrow({ where: { id: organizationId } });
    const permission = await administrationPermission();
    const adminAssignment = await db.userRole.findFirstOrThrow({ where: { organizationId, userId: adminId } });
    const targetEmail = `${randomUUID()}@example.invalid`;
    const password = randomUUID();
    const create = (email: string) => administer(req("/admin/commands", customerAccountId, {
      operation: "CREATE_USER", email, firstName: "Synthetic", lastName: "Analyst", temporaryPassword: password,
    }));
    const { entityId: userId } = await data<{ entityId: string }>(await create(targetEmail), 201);
    // Prior accounts can have no explicit classification.
    await db.$executeRaw`UPDATE "User" SET "commercialLicenseClass"=NULL WHERE "id"=${userId}::uuid`;
    const change = (targetId: string, status: "ACTIVE" | "INACTIVE", note = reason) =>
      administer(req("/admin/commands", customerAccountId, { operation: "SET_USER_ACCESS_STATUS", userId: targetId, status, reason: note }));

    expect((await change(userId, "INACTIVE")).status).toBe(403); // Missing persisted grant.
    await db.rolePermission.create({ data: { roleId: adminAssignment.roleId, permissionId: permission.id } });
    expect((await change(adminId, "INACTIVE")).status).toBe(409);
    expect((await change(userId, "INACTIVE", "  ")).status).toBe(400);
    const otherCustomer = await customer();
    expect((await change(labActors.get(otherCustomer.customerAccountId)!.userId, "INACTIVE")).status).toBe(403);

    const original = await login({ organizationCode: loginCode, email: targetEmail, password });
    const { authenticateRequest: authenticateSession } = await vi.importActual<typeof import("@/lib/security/authenticated-request")>("@/lib/security/authenticated-request");
    const sessionRequest = (token: string) => new NextRequest(origin + "/admin", { headers: { cookie: `qms_session=${token}` } });
    await expect(authenticateSession(sessionRequest(original.token!))).resolves.toMatchObject({ userId });
    const openChallenge = await db.pendingMfaChallenge.create({ data: {
      organizationId, userId, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 60_000),
    } });
    const resetToken = await db.passwordResetToken.create({ data: {
      organizationId, userId, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 60_000), credentialVersion: 1,
    } });
    expect((await change(userId, "INACTIVE")).status).toBe(201);
    expect((await change(userId, "INACTIVE")).status).toBe(409);
    await expect(login({ organizationCode: loginCode, email: targetEmail, password })).rejects.toBeInstanceOf(LoginRejectedError);
    expect((await db.pendingMfaChallenge.findUniqueOrThrow({ where: { id: openChallenge.id } })).consumedAt).toBeInstanceOf(Date);
    expect((await db.passwordResetToken.findUniqueOrThrow({ where: { id: resetToken.id } })).consumedAt).toBeInstanceOf(Date);

    const replacement = await create(`${randomUUID()}@example.invalid`);
    const { entityId: replacementId } = await data<{ entityId: string }>(replacement, 201);
    const overCapacity = await change(userId, "ACTIVE");
    expect(overCapacity.status).toBe(409);
    await expect(overCapacity.json()).resolves.toMatchObject({ error: expect.stringContaining("full-user seat") });
    expect((await change(replacementId, "INACTIVE")).status).toBe(201);
    const outcomes = await Promise.all([change(userId, "ACTIVE"), change(replacementId, "ACTIVE")]);
    expect(outcomes.map(response => response.status).sort()).toEqual([201, 409]);
    if (outcomes[0].status !== 201) {
      expect((await change(replacementId, "INACTIVE")).status).toBe(201);
      expect((await change(userId, "ACTIVE")).status).toBe(201);
    }
    await expect(authenticateSession(sessionRequest(original.token!))).rejects.toBeInstanceOf(AuthenticationRequiredError);
    const fresh = await login({ organizationCode: loginCode, email: targetEmail, password });
    await expect(authenticateSession(sessionRequest(fresh.token!))).resolves.toMatchObject({ userId });
    const list = await data<{ users: Array<{ id: string; status: string; canChangeAccess: boolean }> }>(
      await readAdministration(req("/admin", customerAccountId)), 200,
    );
    expect(list.users).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: adminId, canChangeAccess: false }),
      expect.objectContaining({ id: userId, status: "ACTIVE", canChangeAccess: true }),
    ]));
    const events = await db.auditEvent.findMany({ where: { organizationId, entityId: userId, action: "SET_USER_ACCESS_STATUS" } });
    expect(events).toHaveLength(2);
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ actorUserId: adminId, metadata: expect.objectContaining({ priorStatus: "ACTIVE", status: "INACTIVE", reason, sessionsRevoked: 1 }) }),
      expect.objectContaining({ actorUserId: adminId, metadata: expect.objectContaining({ priorStatus: "INACTIVE", status: "ACTIVE", reason }) }),
    ]));
  });

  it("uses the limited-user allowance and keeps platform accounts protected", async () => {
    const { customerAccountId, subscriptionId } = await customer(1);
    const { organizationId, userId } = labActors.get(customerAccountId)!;
    const permission = await administrationPermission();
    const assignment = await db.userRole.findFirstOrThrow({ where: { organizationId, userId } });
    await db.rolePermission.create({ data: { roleId: assignment.roleId, permissionId: permission.id } });
    const limited = await db.user.create({ data: { organizationId, email: `${randomUUID()}@example.invalid`, firstName: "Limited", lastName: "Synthetic", status: "INACTIVE" } });
    const platform = await db.user.create({ data: { organizationId, email: `${randomUUID()}@example.invalid`, firstName: "Platform", lastName: "Synthetic" } });
    await db.$executeRaw`UPDATE "User" SET "commercialLicenseClass"='LIMITED' WHERE "id"=${limited.id}::uuid`;
    await db.$executeRaw`INSERT INTO "PlatformIdentity" ("id","sourceUserId","status","updatedAt") VALUES (${randomUUID()}::uuid,${platform.id}::uuid,'ACTIVE',now())`;
    const change = (targetId: string, status: "ACTIVE" | "INACTIVE") => administer(req("/admin/commands", customerAccountId, {
      operation: "SET_USER_ACCESS_STATUS", userId: targetId, status, reason,
    }));
    expect((await change(platform.id, "INACTIVE")).status).toBe(403);
    const denied = await change(limited.id, "ACTIVE");
    expect(denied.status).toBe(409);
    await expect(denied.json()).resolves.toMatchObject({ error: expect.stringContaining("limited-user seat") });
    await db.$executeRaw`UPDATE "Subscription" SET "contractIncludedLimitedUsers"=1 WHERE "id"=${subscriptionId}::uuid`;
    expect((await change(limited.id, "ACTIVE")).status).toBe(201);
  });

  it("reserves the last active site for one concurrent request and reflects an approved allowance change", async () => {
    const { customerAccountId, params } = await customer(10, { includedSites: 1 });
    const { organizationId } = labActors.get(customerAccountId)!;
    await db.site.create({ data: { organizationId, name: "Historical inactive site", active: false } });
    const createSite = (name: string) => administer(req("/admin/commands", customerAccountId, { operation: "CREATE_SITE", name }));
    const responses = await Promise.all([createSite("Primary lab"), createSite("Second lab")]);
    expect(responses.map(response => response.status).sort()).toEqual([201, 409]);
    await expect(responses.find(response => response.status === 409)!.json()).resolves.toMatchObject({
      error: expect.stringContaining("Site allowance reached"),
    });
    expect(await db.site.count({ where: { organizationId, active: true } })).toBe(1);
    expect(await db.auditEvent.count({ where: { organizationId, action: "CREATE_SITE" } })).toBe(1);

    const admin = await data<{ siteAllowance: unknown; sites: Array<{ active: boolean }> }>(
      await readAdministration(req("/admin", customerAccountId)), 200,
    );
    expect(admin.siteAllowance).toEqual({ status: "LIMITED", allowance: 1 });
    expect(admin.sites.filter(site => site.active)).toHaveLength(1);
    const billing = await data<{ usage: unknown }>(await clientSubscription(req("/subscription", customerAccountId)), 200);
    expect(billing.usage).toMatchObject({ activeSites: 1, siteCapacity: 1 });

    const change = await updateCapacity(req("/capacity", "reviewer", {
      includedSites: 2, includedLimitedUsers: null, expectedLockVersion: 0, reason,
    }, "PATCH"), params);
    expect(change.status).toBe(200);
    expect((await createSite("Additional lab")).status).toBe(201);
    expect(await db.site.count({ where: { organizationId, active: true } })).toBe(2);
  });

  it("prevents duplicate organization structure while retaining distinct site scopes",async()=>{
    const {customerAccountId}=await customer(10,{includedSites:3});
    const other=await customer(10,{includedSites:3});
    const {organizationId}=labActors.get(customerAccountId)!;
    const foreign=await db.site.create({data:{organizationId:labActors.get(other.customerAccountId)!.organizationId,name:"Foreign site"}});
    const inactive=await db.site.create({data:{organizationId,name:"Inactive site",active:false}});
    const command=(input:object)=>administer(req("/admin/commands",customerAccountId,input));
    const sites=await Promise.all([command({operation:"CREATE_SITE",name:"Primary site"}),command({operation:"CREATE_SITE",name:"primary SITE"})]);
    expect(sites.map(r=>r.status).sort()).toEqual([201,409]);
    const site=await db.site.findFirstOrThrow({where:{organizationId,active:true}});
    const department=(name:string,siteId:string|null)=>command({operation:"CREATE_DEPARTMENT",name,siteId});
    const departments=await Promise.all([department("Quality",null),department("quality",null)]);
    expect(departments.map(r=>r.status).sort()).toEqual([201,409]);
    expect((await department("Quality",site.id)).status).toBe(201);
    expect((await department("QUALITY",site.id)).status).toBe(409);
    expect((await department("Other",foreign.id)).status).toBe(403);
    expect((await department("Other",inactive.id)).status).toBe(403);
    expect(await db.department.count({where:{organizationId}})).toBe(2);
    expect(await db.auditEvent.count({where:{organizationId,action:"CREATE_DEPARTMENT"}})).toBe(2);
    expect(await db.auditEvent.count({where:{organizationId,action:"CREATE_SITE"}})).toBe(1);
  });

  it("allows baseline setup and distinguishes an unset commercial allowance from zero", async () => {
    const legacy = randomUUID();
    const organization = await db.organization.create({
      data: { loginCode: `uat-${legacy}`, legalName: "Synthetic internal lab", displayName: "Synthetic internal lab" },
    });
    const user = await db.user.create({ data: {
      organizationId: organization.id, email: `${legacy}@example.invalid`, firstName: "Site", lastName: "Administrator", status: "ACTIVE",
    } });
    labActors.set(legacy, { organizationId: organization.id, userId: user.id });
    const onboarding = await customer(10, { onboarding: true });
    const missing = await customer();
    const zero = await customer(10, { includedSites: 0 });
    const createSite = (actor?: string) => administer(req("/admin/commands", actor, { operation: "CREATE_SITE", name: "Synthetic site" }));
    expect((await createSite()).status).toBe(401);
    expect((await createSite(legacy)).status).toBe(201);
    expect((await createSite(onboarding.customerAccountId)).status).toBe(201);
    const noAllowance = await createSite(missing.customerAccountId);
    expect(noAllowance.status).toBe(409);
    await expect(noAllowance.json()).resolves.toMatchObject({ error: expect.stringContaining("Site allowance is unavailable") });
    const zeroAllowance = await createSite(zero.customerAccountId);
    expect(zeroAllowance.status).toBe(409);
    await expect(zeroAllowance.json()).resolves.toMatchObject({ error: expect.stringContaining("Site allowance reached") });
  });

  it("preserves a pending contract when activation would exceed the full-user allowance", async () => {
    const { customerAccountId, subscriptionId, planVersionId, params } = await customer(0);
    await db.$executeRaw`UPDATE "Subscription" SET "status" = 'PENDING' WHERE "id" = ${subscriptionId}::uuid`;
    const actor = labActors.get(customerAccountId)!;
    await db.user.update({ where: { id: actor.userId }, data: { status: "LOCKED" } });

    const activateContract = (expectedLockVersion: number) => changeSubscriptionStatus(req("/subscription", "reviewer", {
      toStatus: "ACTIVE", expectedLockVersion, reason,
    }, "PATCH"), params);
    const denied = await activateContract(0);
    expect(denied.status).toBe(409);
    await expect(denied.json()).resolves.toMatchObject({ error: expect.stringContaining("below the laboratory's occupied seats") });
    const [stored] = await db.$queryRaw<Array<{ status: string; lockVersion: number }>>`
      SELECT "status"::text, "lockVersion" FROM "Subscription" WHERE "id" = ${subscriptionId}::uuid
    `;
    expect(stored).toEqual({ status: "PENDING", lockVersion: 0 });
    const [audit] = await db.$queryRaw<Array<{ count: number }>>`
      SELECT COUNT(*)::int AS count FROM "PlatformAuditEvent" WHERE "entityId" = ${subscriptionId}::uuid
    `;
    expect(audit.count).toBe(0);

    const view = await data<{ effectiveFullUsers: number; includedFullUsers: number | null }>(
      await readCapacity(req("/capacity", "reviewer"), params), 200,
    );
    expect(view).toMatchObject({ effectiveFullUsers: 0, includedFullUsers: null });
    const directEdit = await updateCapacity(req("/capacity", "reviewer", {
      includedSites: null, includedLimitedUsers: null, includedFullUsers: 1, expectedLockVersion: 0, reason,
    }, "PATCH"), params);
    expect(directEdit.status).toBe(409);
    await expect(directEdit.json()).resolves.toMatchObject({ error: expect.stringContaining("Replace the pending subscription") });

    await service.transitionSubscription(reviewer, { subscriptionId, toStatus: "CANCELLED", expectedLockVersion: 0, reason });
    const replacement = await service.createSubscription(reviewer, {
      customerAccountId, planVersionId, startsAt: month(-1), contractIncludedFullUsers: 1, reason,
    });
    expect(await service.transitionSubscription(reviewer, {
      subscriptionId: replacement.id, toStatus: "ACTIVE", expectedLockVersion: replacement.lockVersion, reason,
    })).toMatchObject({ status: "ACTIVE" });
  });

  it("stages the first administrator and holds laboratory activation until the subscription covers the seat", async () => {
    const { planVersionId } = await customer(0);
    const accounts = new CustomerAccountService();
    const code = `uat-${randomUUID()}`;
    const prospect = await accounts.create(reviewer, {
      accountCode: code, legalName: "Synthetic onboarding site", displayName: "Synthetic onboarding site", reason,
    });
    const onboarding = await accounts.transitionStatus(reviewer, {
      customerAccountId: prospect.id, expectedLockVersion: prospect.lockVersion, toStatus: "ONBOARDING", reason,
    });
    const linked = await accounts.provisionInactiveOrganization(reviewer, {
      customerAccountId: onboarding.id, expectedLockVersion: onboarding.lockVersion, loginCode: code, reason,
    });
    if (!linked.organizationId) throw new Error("Synthetic laboratory was not provisioned");
    const contract = await service.createSubscription(reviewer, {
      customerAccountId: linked.id, planVersionId, startsAt: month(-1), reason,
    });
    const active = await service.transitionSubscription(reviewer, {
      subscriptionId: contract.id, toStatus: "ACTIVE", expectedLockVersion: contract.lockVersion, reason,
    });
    const email = `${code}@example.invalid`;
    const invitation = await issueAdministratorEnrollment(reviewer, {
      customerAccountId: linked.id, expectedLockVersion: linked.lockVersion, email, firstName: "Synthetic",
      lastName: "Administrator", reason, replaceOutstanding: false, expectedInvitationId: null,
    });
    expect(await redeemAdministratorEnrollment(invitation.token, randomUUID())).toBe(true);
    const [administrator] = await db.$queryRaw<Array<{ licenseClass: string }>>`
      SELECT "commercialLicenseClass" AS "licenseClass" FROM "User"
      WHERE "organizationId" = ${linked.organizationId}::uuid AND "email" = ${email}
    `;
    expect(administrator.licenseClass).toBe("FULL");

    const onboardingParams = { params: Promise.resolve({ customerAccountId: linked.id }) };
    const progress = (actor: string) => getOnboarding(req("/onboarding", actor), onboardingParams)
      .then(response => data<Record<string, unknown>>(response, 200));
    expect(await progress("reviewer")).toMatchObject({
      subscription: "ACTIVE", fullUserCapacity: { occupied: 1, allowance: 0 }, laboratoryActive: false,
    });
    expect(await progress("customer-viewer")).toMatchObject({ subscription: null, fullUserCapacity: null });
    const activateLaboratory = () => changeCustomerStatus(req("/status", "reviewer", {
      toStatus: "ACTIVE", activateOrganization: true, expectedLockVersion: linked.lockVersion, reason,
    }), { params: Promise.resolve({ customerAccountId: linked.id }) });
    const blocked = await activateLaboratory();
    expect(blocked.status).toBe(409);
    await expect(blocked.json()).resolves.toMatchObject({ error: expect.stringContaining("allowance that covers") });
    expect(await db.organization.findUniqueOrThrow({ where: { id: linked.organizationId } })).toMatchObject({ active: false });

    await service.transitionSubscription(reviewer, {
      subscriptionId: active.id, toStatus: "CANCELLED", expectedLockVersion: active.lockVersion, reason,
    });
    const replacement = await service.createSubscription(reviewer, {
      customerAccountId: linked.id, planVersionId, startsAt: month(-1), contractIncludedFullUsers: 1, reason,
    });
    await service.transitionSubscription(reviewer, {
      subscriptionId: replacement.id, toStatus: "ACTIVE", expectedLockVersion: replacement.lockVersion, reason,
    });
    expect(await data<{ status: string }>(await activateLaboratory(), 200)).toMatchObject({ status: "ACTIVE" });
    expect(await db.organization.findUniqueOrThrow({ where: { id: linked.organizationId } })).toMatchObject({ active: true });
    expect(await progress("reviewer")).toMatchObject({
      subscription: "ACTIVE", fullUserCapacity: { occupied: 1, allowance: 1 }, laboratoryActive: true,
    });
    const suspended = await service.transitionSubscription(reviewer, {
      subscriptionId: replacement.id, toStatus: "SUSPENDED", expectedLockVersion: replacement.lockVersion + 1, reason,
    });
    expect(suspended.status).toBe("SUSPENDED");
    expect(await progress("reviewer")).toMatchObject({ subscription: "SUSPENDED", fullUserCapacity: null });

  });

  it("exports a complete statement period with an audit record and keeps page downloads available", async () => {
    const { customerAccountId, subscriptionId } = await customer();
    const other = await customer();
    const actor = labActors.get(customerAccountId)!;
    const invoice = await service.createDraftInvoice(reviewer, { subscriptionId, periodStartsAt: month(-2), reason });
    const issuedAt = new Date();
    const today = issuedAt.toISOString().slice(0, 10);
    await service.transitionInvoice(reviewer, {
      invoiceId: invoice.id, action: "ISSUE", expectedStatus: "DRAFT", dueAt: new Date(issuedAt.getTime() + 864000000), reason,
    });
    await db.$executeRaw`
      INSERT INTO "CommercialPayment" ("invoiceId","amountCents","receivedAt","method","reference","reason","createdByIdentityId")
      SELECT ${invoice.id}::uuid,1,${issuedAt},'ACH','statement-'||series,${reason},${reviewer.platformIdentityId}::uuid
      FROM generate_series(1, 105) AS series
    `;
    const paymentFilters = `kind=PAYMENTS&number=${invoice.invoiceNumber}&start=${today}&end=${today}`;
    const history = await data<{ rows: unknown[]; hasMore: boolean }>(
      await clientHistory(req("/history?" + paymentFilters, customerAccountId)), 200,
    );
    expect(history.rows).toHaveLength(50);
    expect(history.hasMore).toBe(true);
    expect(assertBillingHistoryPage(history,paymentFilters,1).rows).toHaveLength(50);
    for (const [page,count] of [[2,50],[3,5]] as const) {
      const result=await data(await clientHistory(req("/history?"+paymentFilters+"&page="+page,customerAccountId)),200);
      expect(assertBillingHistoryPage(result,paymentFilters,page).rows).toHaveLength(count);
    }
    const historyPath = "/history/export?" + paymentFilters;
    const historyExport = await exportBillingHistory(req(historyPath, customerAccountId));
    expect(historyExport.status).toBe(200);
    expect(historyExport.headers.get("cache-control")).toBe("private, no-store");
    expect(historyExport.headers.get("content-disposition")).toContain("trace-qms-billing-payments.csv");
    const verifiedHistory=await verifyBillingHistoryCsv(historyExport.clone(),paymentFilters,"details");
    expect(verifiedHistory.rowCount).toBe(105);
    await expect(verifyBillingHistoryCsv(historyExport.clone(),paymentFilters+"&currency=EUR","details")).rejects.toThrow();
    const historyCsv = await historyExport.text();
    expect(historyCsv.trimEnd().split("\r\n")).toHaveLength(106);
    expect(historyCsv.match(/"ACH"/g)).toHaveLength(105);
    expect(historyCsv).not.toContain("statement-1");
    expect((await exportBillingHistory(req(historyPath))).status).toBe(401);
    expect((await exportBillingHistory(req(historyPath + "&page=2", customerAccountId))).status).toBe(400);
    const otherExport = await exportBillingHistory(req(historyPath, other.customerAccountId));
    expect(otherExport.status).toBe(200);
    expect((await verifyBillingHistoryCsv(otherExport.clone(),paymentFilters,"details")).rowCount).toBe(0);
    expect((await otherExport.text()).trimEnd().split("\r\n")).toHaveLength(1);
    expect(await db.auditEvent.findMany({
      where: { organizationId: actor.organizationId, action: "BILLING_HISTORY_EXPORTED_CSV" },
    })).toMatchObject([{
      actorUserId: actor.userId, entityId: customerAccountId,
      newHash: createHash("sha256").update(historyCsv).digest("hex"),
      metadata: { filters: { kind: "PAYMENTS", number: invoice.invoiceNumber, start: today, end: today }, rowCount: 105,
        sha256: createHash("sha256").update(historyCsv).digest("hex"),
        scopeSha256: historyExport.headers.get("x-billing-history-scope-sha256"),
        observedAt: historyExport.headers.get("x-billing-history-observed-at"), format: "details" },
    }]);

    const path = `/download?kind=statement&start=${today}&end=${today}`;
    const period = await download(req(path + "&scope=period", customerAccountId));
    expect(period.status).toBe(200);
    expect(period.headers.get("cache-control")).toBe("private, no-store");
    expect(period.headers.get("content-disposition")).toBe(`attachment; filename="trace-qms-statement-${today}-to-${today}.csv"`);
    const verifiedPeriod=await verifyFinancialExport(period.clone(),"/api/billing"+path+"&scope=period");
    expect(verifiedPeriod.recordCount).toBeGreaterThan(106);
    const csv = await period.text();
    expect(csv).toContain('"Transactions","106"');
    expect(csv).toContain('"USD","0","49895","49895"');
    expect(csv.match(/"PAYMENT","-1"/g)).toHaveLength(105);
    expect(csv).toContain('"USD","INVOICE_ISSUED","50000"');
    const page = await download(req(path + "&page=2", customerAccountId));
    expect(page.status).toBe(200);
    await verifyFinancialExport(page.clone(),"/api/billing"+path+"&page=2");
    await expect(verifyFinancialExport(page.clone(),"/api/billing"+path+"&page=1")).rejects.toThrow();
    const pageCsv = await page.text();
    expect(pageCsv).toContain('"Page","2","More pages","No"');
    expect(pageCsv.match(/"PAYMENT"|"INVOICE_ISSUED"/g)).toHaveLength(6);
    expect((await download(req(path + "&scope=period", undefined))).status).toBe(401);
    expect((await download(req(path + "&scope=period&format=pdf", customerAccountId))).status).toBe(400);
    expect((await download(req(path + "&scope=period&page=2", customerAccountId))).status).toBe(400);
    const otherPeriod = await download(req(path + "&scope=period", other.customerAccountId));
    expect(otherPeriod.status).toBe(200);
    await verifyFinancialExport(otherPeriod.clone(),"/api/billing"+path+"&scope=period");
    expect(await otherPeriod.text()).toContain('"Transactions","0"');
    const audit = await db.auditEvent.findMany({
      where: { organizationId: actor.organizationId, action: "BILLING_STATEMENT_EXPORTED_CSV" },
    });
    expect(audit).toMatchObject([{
      actorUserId: actor.userId, entityId: customerAccountId,newHash:createHash("sha256").update(csv).digest("hex"),
      metadata: { start: today, end: today, transactionCount: 106,scopeSha256:period.headers.get(receiptHeaders.scope),exportRecordCount:verifiedPeriod.recordCount,exportByteCount:verifiedPeriod.blob.size },
    }]);
    const statementPath=`/statement?start=${today}&end=${today}`;
    expect(await data(await statementPreview(req(statementPath,customerAccountId)),200)).toMatchObject({matchingTransactions:"106",page:1,pageSize:100,hasMore:true});
    const secondPage=await data<{transactions:unknown[];matchingTransactions:string;hasMore:boolean}>(await statementPreview(req(statementPath+"&page=2",customerAccountId)),200);
    expect(secondPage).toMatchObject({matchingTransactions:"106",hasMore:false});expect(secondPage.transactions).toHaveLength(6);
    expect(await data(await statementPreview(req(statementPath+"&page=3",customerAccountId)),200)).toMatchObject({matchingTransactions:"106",page:3,transactions:[]});
    expect(await data(await statementPreview(req(statementPath,other.customerAccountId)),200)).toMatchObject({matchingTransactions:"0",transactions:[]});
    expect((await statementPreview(req(statementPath+"&page=1&page=2",customerAccountId))).status).toBe(400);
    expect((await download(req(path+"&format=csv&format=pdf",customerAccountId))).status).toBe(400);
    expect((await download(req(path+"&currency=USD&currency=EUR",customerAccountId))).status).toBe(400);
    expect(await db.auditEvent.findMany({
      where: { organizationId: actor.organizationId, action: "BILLING_DOCUMENT_EXPORTED" },
    })).toMatchObject([{
      actorUserId: actor.userId, entityId: customerAccountId,
      metadata: { kind: "statement", scope: "page", format: "csv", start: today, end: today, page: 2, transactionCount: 6 },
    }]);
  });

  it("lets platform billing readers preview and export the selected customer's statement with an export audit", async () => {
    const { customerAccountId, subscriptionId } = await customer();
    const other = await customer();
    const invoice = await service.createDraftInvoice(reviewer, { subscriptionId, periodStartsAt: month(-2), reason });
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    await service.transitionInvoice(reviewer, {
      invoiceId: invoice.id, action: "ISSUE", expectedStatus: "DRAFT", dueAt: new Date(now.getTime() + 864000000), reason,
    });
    await service.createDraftInvoice(reviewer, { subscriptionId, periodStartsAt: month(-1), reason });

    const range = `start=${today}&end=${today}`;
    const statement = (actor = "viewer", query = range, id = customerAccountId) => platformStatement(
      req(`/api/platform/customers/${id}/billing-statement?${query}`, actor),
      { params: Promise.resolve({ customerAccountId: id }) },
    );
    const preview = await statement();
    expect(preview.status).toBe(200);
    expect(preview.headers.get("cache-control")).toBe("private, no-store");
    const { data: platform, currencies, customerAccountId:observedAccount } = await preview.json();
    expect(observedAccount).toBe(customerAccountId);
    const client = await data(await statementPreview(req("/statement?" + range, customerAccountId)), 200);
    expect(platform).toEqual({ ...(client as object), generatedAt: expect.any(String) });
    expect(platform.transactions).toHaveLength(1);
    expect(platform).toMatchObject({matchingTransactions:"1",pageSize:100,page:1});
    expect(platform.transactions[0]).toMatchObject({ invoiceId: invoice.id, kind: "INVOICE_ISSUED" });
    const invoiceRegister = (id: string, actor = "viewer") => platformInvoiceRegister(req(
      `/api/platform/invoices?customerAccountId=${id}&invoiceId=${platform.transactions[0].invoiceId}`, actor,
    ));
    expect(await data(await invoiceRegister(customerAccountId), 200)).toMatchObject([{ id: invoice.id, status: "ISSUED" }]);
    expect(await data(await invoiceRegister(other.customerAccountId), 200)).toEqual([]);
    expect((await invoiceRegister(customerAccountId, "customer-viewer")).status).toBe(403);
    expect(currencies).toEqual(["USD"]);
    expect(await data(await statement("viewer", range, other.customerAccountId), 200)).toMatchObject({ transactions: [], currencyTotals: [] });
    expect(await data(await statement("viewer", range + "&currency=EUR"), 200)).toMatchObject({ transactions: [], currencyTotals: [] });
    expect((await statement("viewer", range, randomUUID())).status).toBe(404);
    expect((await statement("viewer", range + "&currency=usd")).status).toBe(422);
    expect((await statement("viewer", range + "&currency=USD&currency=EUR")).status).toBe(422);
    expect((await statement("viewer", range + "&format=csv&format=print")).status).toBe(422);
    expect((await statement("viewer", range + "&scope=period&format=print")).status).toBe(422);
    expect((await statement("viewer", range + "&scope=period&format=csv&page=1")).status).toBe(422);
    expect((await statement("customer-viewer", range + "&format=csv")).status).toBe(403);
    expect((await statement(customerAccountId, range + "&format=csv")).status).toBe(401);

    const exportAudit = () => db.$queryRaw`
      SELECT "actorIdentityId", "metadata" FROM "PlatformAuditEvent"
      WHERE "entityId" = ${customerAccountId}::uuid AND "action" = 'billing.statement.exported'
    `;
    expect(await exportAudit()).toEqual([]);
    const full = await statement("viewer", range + "&scope=period&format=csv&currency=USD");
    expect(full.status).toBe(200);
    expect(full.headers.get("content-disposition")).toContain("trace-qms-statement-USD-");
    const csv = await full.text();
    expect(csv).toContain(`"Customer","Synthetic lab","Account code","${customerAccountId}"`);
    expect(csv).toContain('"USD","0","50000","50000"');
    const print = await statement("viewer", range + "&format=print&page=1");
    expect(print.status).toBe(200);
    expect(await print.text()).toContain(customerAccountId);
    const pdf = await statement("viewer", range + "&format=pdf&page=1");
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("content-type")).toContain("application/pdf");
    const audits = await exportAudit() as { actorIdentityId: string; metadata: Record<string, unknown> }[];
    expect(audits).toHaveLength(3);
    expect(audits).toEqual(expect.arrayContaining([
      {
        actorIdentityId: platformActors.get("viewer")!.platformIdentityId,
        metadata: {
          start: today, end: today, scope: "period", transactionCount: 1,
          currency: "USD", format: "csv", sha256: createHash("sha256").update(csv).digest("hex"),
        },
      },
      expect.objectContaining({ metadata: expect.objectContaining({ scope: "page", page: 1, format: "print", transactionCount: 1 }) }),
      expect.objectContaining({ metadata: expect.objectContaining({ scope: "page", page: 1, format: "pdf", transactionCount: 1 }) }),
    ]));
  });

  it("bridges commercial period movements to current balances, isolates accounts and audits exact reconciliation exports", async () => {
    const account = await customer();
    const other = await customer();
    const {customerAccountId,subscriptionId} = account;
    const invoice = await service.createDraftInvoice(reviewer,{subscriptionId,periodStartsAt:month(-3),reason});
    const voided = await service.createDraftInvoice(reviewer,{subscriptionId,periodStartsAt:month(-2),reason});
    const draft=await service.createDraftInvoice(reviewer,{subscriptionId,periodStartsAt:month(-1),reason});
    const now = new Date();
    const today=now.toISOString().slice(0,10), before=new Date(Date.parse(today+"T00:00:00.000Z")-60000), yesterday=before.toISOString().slice(0,10);
    for(const record of [invoice,voided])await service.transitionInvoice(reviewer,{invoiceId:record.id,action:"ISSUE",expectedStatus:"DRAFT",dueAt:new Date(now.getTime()+864000000),reason});
    await service.transitionInvoice(reviewer,{invoiceId:voided.id,action:"VOID",expectedStatus:"ISSUED",reason});
    const p=await service.recordInvoicePayment(reviewer,{invoiceId:invoice.id,amountCents:1400,method:"ACH",receivedAt:before,reference:"Synthetic fixture",reason});
    await service.reverseInvoicePayment(reviewer,{paymentId:p.id,reason});
    const c=await service.recordInvoiceCredit(reviewer,{invoiceId:invoice.id,amountCents:400,reference:"Synthetic fixture",reason});
    await service.reverseInvoiceCredit(reviewer,{creditId:c.id,reason});
    const prior="start="+yesterday+"&end="+yesterday, current="start="+today+"&end="+today;
    const client=(query=prior,actor:string|undefined=customerAccountId)=>clientReconciliation(req("/api/billing/reconciliation?"+query,actor));
    const platform=(query=prior,actor="viewer",id=customerAccountId)=>platformReconciliation(req("/api/platform/customers/"+id+"/billing-reconciliation?"+query,actor),{params:Promise.resolve({customerAccountId:id})});
    const yesterdayReport=await data(await client(),200);
    expect(yesterdayReport).toMatchObject({basis:"CURRENTLY_RECORDED_EFFECTIVE_UTC",currencies:[{currency:"USD",invoiceCount:"2",openingCents:"0",paymentCents:"-1400",periodChangeCents:"-1400",closingCents:"-1400",laterChangeCents:"51400",eventBalanceCents:"50000",currentBalanceCents:"50000",differenceCents:"0",exceptionCount:"0",absoluteDifferenceCents:"0",periodEventCount:"1",lateRecordedCount:"1"}],exceptions:[]});
    const staff=await platform();
    expect(staff.status).toBe(200);
    expect(await staff.json()).toEqual({customerAccountId,data:{...yesterdayReport as object,observedAt:expect.any(String)}});
    expect(await data(await client(current),200)).toMatchObject({currencies:[{openingCents:"-1400",issuedCents:"100000",voidedCents:"-50000",paymentCents:"0",paymentReversalCents:"1400",creditCents:"-400",creditReversalCents:"400",periodChangeCents:"51400",closingCents:"50000",laterChangeCents:"0",currentBalanceCents:"50000"}]});
    expect(await data(await client(prior+"&currency=EUR"),200)).toMatchObject({currencies:[],exceptions:[]});
    expect(await data(await client(prior,other.customerAccountId),200)).toMatchObject({currencies:[],exceptions:[]});
    expect(await data(await platform(prior,"viewer",other.customerAccountId),200)).toMatchObject({currencies:[],exceptions:[]});
    expect((await client(prior+"&customerAccountId="+other.customerAccountId)).status).toBe(400);
    expect((await client(prior+"&currency=USD&currency=EUR")).status).toBe(400);
    expect((await client(prior+"&format=csv&page=1")).status).toBe(400);
    expect((await clientReconciliation(req("/reconciliation?"+prior))).status).toBe(401);
    expect((await platform(prior,"customer-viewer")).status).toBe(403);
    expect((await platform(prior,"viewer",randomUUID())).status).toBe(404);
    const activity=(id=invoice.id,query="",actor:string|undefined=customerAccountId)=>clientInvoiceActivity(
      req("/api/billing/invoices/"+id+"/activity"+query,actor),{params:Promise.resolve({invoiceId:id})});
    const timelineResponse=await activity();
    expect(timelineResponse.headers.get("cache-control")).toBe("private, no-store");
    const timeline=await data<{invoice:{invoiceNumber:string};events:{kind:string;documentId:string|null;amountCents:string}[]}>(timelineResponse,200);
    expect(timeline).toMatchObject({invoice:{id:invoice.id,currency:"USD",status:"ISSUED",currentBalanceCents:"50000"},
      matchingEvents:"5",eventBalanceCents:"50000",differenceCents:"0",page:1,pageSize:50,hasMore:false,scope:"page"});
    expect(timeline.events[0]).toMatchObject({kind:"PAYMENT",documentId:p.id,amountCents:"-1400",runningBalanceCents:"-1400"});
    expect(timeline.events).toEqual(expect.arrayContaining([
      expect.objectContaining({kind:"INVOICE_ISSUED",documentId:null,amountCents:"50000"}),
      expect.objectContaining({kind:"PAYMENT_REVERSAL",documentId:p.id,amountCents:"1400"}),
      expect.objectContaining({kind:"CREDIT",documentId:c.id,amountCents:"-400"}),
      expect.objectContaining({kind:"CREDIT_REVERSAL",documentId:c.id,amountCents:"400"}),
    ]));
    expect(timeline.events.at(-1)).toMatchObject({runningBalanceCents:"50000"});
    expect(JSON.stringify(timeline)).not.toContain("Synthetic fixture");
    expect(await data(await activity(invoice.id,"?page=2"),200)).toMatchObject({page:2,matchingEvents:"5",events:[],hasMore:false});
    expect(await data(await activity(voided.id),200)).toMatchObject({invoice:{id:voided.id,status:"VOIDED",currentBalanceCents:"0"},
      matchingEvents:"2",eventBalanceCents:"0",differenceCents:"0",events:expect.arrayContaining([expect.objectContaining({kind:"INVOICE_VOIDED"})])});
    expect((await activity(draft.id)).status).toBe(404);
    expect((await activity(invoice.id,"",other.customerAccountId)).status).toBe(404);
    expect((await activity(invoice.id,"?format=csv",other.customerAccountId)).status).toBe(404);
    expect((await activity(randomUUID())).status).toBe(404);
    expect((await activity(invoice.id,"?page=1&page=2")).status).toBe(400);
    expect((await activity(invoice.id,"?format=csv&page=1")).status).toBe(400);
    expect((await activity(invoice.id,"?customerAccountId="+other.customerAccountId)).status).toBe(400);
    expect((await clientInvoiceActivity(req("/activity"),{params:Promise.resolve({invoiceId:invoice.id})})).status).toBe(401);
    const activityExport=await activity(invoice.id,"?format=csv");
    expect(activityExport.status).toBe(200);
    await verifyFinancialExport(activityExport.clone(),exportPaths.activity(invoice.id)+"?format=csv",timeline.invoice.invoiceNumber);
    await expect(verifyFinancialExport(activityExport.clone(),exportPaths.activity(randomUUID())+"?format=csv",timeline.invoice.invoiceNumber)).rejects.toThrow();
    const content=await activityExport.text();
    expect(content).toContain('"PAYMENT_REVERSAL","1400"');expect(content).toContain('"CREDIT","-400"');
    expect(content).not.toContain(p.id);expect(content).not.toContain("Synthetic fixture");
    expect(await db.auditEvent.findMany({where:{entityId:invoice.id,action:"BILLING_INVOICE_ACTIVITY_EXPORTED_CSV"}})).toMatchObject([{
      metadata:{invoiceId:invoice.id,invoiceNumber:timeline.invoice.invoiceNumber,eventCount:5,format:"csv",sha256:createHash("sha256").update(content).digest("hex")}
    }]);
    const actor=labActors.get(customerAccountId)!;
    const denied=await db.user.create({data:{organizationId:actor.organizationId,email:`${randomUUID()}@example.invalid`,firstName:"Synthetic",lastName:"No activity access",status:"ACTIVE"}});
    labActors.set(denied.id,{organizationId:actor.organizationId,userId:denied.id});
    expect((await activity(invoice.id,"",denied.id)).status).toBe(403);
    expect((await activity(invoice.id,"?format=csv",denied.id)).status).toBe(403);
    const labAudits=()=>db.auditEvent.findMany({where:{organizationId:actor.organizationId,action:"BILLING_RECONCILIATION_EXPORTED_CSV"}});
    const platformAudits=()=>db.$queryRaw<{metadata:Record<string,unknown>}[]>`SELECT "metadata" FROM "PlatformAuditEvent" WHERE "entityId"=${customerAccountId}::uuid AND "action"='billing.reconciliation.exported'`;
    expect(await labAudits()).toEqual([]);expect(await platformAudits()).toEqual([]);
    const response=await client(prior+"&currency=USD&format=csv");expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    await verifyFinancialExport(response.clone(),exportPaths.reconciliation+"?"+prior+"&currency=USD&format=csv");
    await expect(verifyFinancialExport(response.clone(),exportPaths.reconciliation+"?"+prior+"&currency=EUR&format=csv")).rejects.toThrow();
    const csv=await response.text();expect(csv).toContain('"USD","2","0","0","0","-1400"');expect(csv).not.toContain("Synthetic fixture");
    expect(await labAudits()).toMatchObject([{actorUserId:actor.userId,entityId:customerAccountId,metadata:{currency:"USD",scope:"all",exceptionCount:0,sha256:createHash("sha256").update(csv).digest("hex")}}]);
    const exportResponse=await platform(prior+"&format=csv");expect(exportResponse.status).toBe(200);
    const platformCsv=await exportResponse.text();expect(platformCsv).toContain('"Customer","Synthetic lab","Account code","'+customerAccountId+'"');
    expect(await platformAudits()).toMatchObject([{metadata:{scope:"all",currencyCount:1,exceptionCount:0,sha256:createHash("sha256").update(platformCsv).digest("hex")}}]);
  }, 30000);

  it("reports only customer-scoped sandbox accounting metadata and preserves contract ambiguity", async () => {
    const account=await customer(), other=await customer();
    const inv=await service.createDraftInvoice(reviewer,{subscriptionId:account.subscriptionId,periodStartsAt:month(-2),reason});
    await service.transitionInvoice(reviewer,{invoiceId:inv.id,action:"ISSUE",expectedStatus:"DRAFT",dueAt:new Date(Date.now()+864000000),reason});
    const sandbox=randomUUID(), sandbox2=randomUUID(), prod=randomUUID();
    for(const [connection,environment] of [[sandbox,"SANDBOX"],[sandbox2,"SANDBOX"],[prod,"PRODUCTION"]]){
      await db.$executeRaw`INSERT INTO "CommercialAccountingConnection" ("id","provider","environment","realmId")
        VALUES (${connection}::uuid,'QUICKBOOKS_ONLINE',${environment},${randomUUID()})`;
      await db.$executeRaw`INSERT INTO "CommercialAccountingCustomerMap" ("connectionId","customerAccountId","externalCustomerId")
        VALUES (${connection}::uuid,${account.customerAccountId}::uuid,${randomUUID()})`;
      await db.$executeRaw`INSERT INTO "CommercialAccountingInvoiceMap" ("connectionId","invoiceId","externalInvoiceId")
        VALUES (${connection}::uuid,${inv.id}::uuid,${randomUUID()})`;
      await db.$executeRaw`INSERT INTO "CommercialAccountingSyncJob" ("connectionId","operation","sourceKey","status")
        VALUES (${connection}::uuid,'INVOICE_EXPORT',${inv.id},'REVIEW_REQUIRED')`;
    }
    await db.$executeRaw`INSERT INTO "CommercialAccountingSyncJob" ("connectionId","operation","sourceKey","status")
      VALUES (${sandbox}::uuid,'CUSTOMER_EXPORT',${other.customerAccountId},'FAILED')`;
    const read=(customerAccountId:string,extra="",actor="viewer")=>platformLifecycle(req(
      "/api/platform/subscriptions/lifecycle?view=all&customerAccountId="+customerAccountId+extra,actor));
    const result=await data(await read(account.customerAccountId),200);
    expect(result).toMatchObject({total:1,accounts:1,rows:[{customerAccountId:account.customerAccountId,
      currentCount:1,contractId:account.subscriptionId,occupiedFullSeats:1,sandboxCustomerMaps:2,
      issuedInvoices:1,sandboxMappedInvoices:1,exportReviewJobs:2,primaryContact:false}]});
    expect(JSON.stringify(result)).not.toContain(sandbox);
    expect(await data(await read(other.customerAccountId),200)).toMatchObject({rows:[{customerAccountId:other.customerAccountId,
      sandboxCustomerMaps:0,issuedInvoices:0,sandboxMappedInvoices:0,exportReviewJobs:1}]});
    expect((await read(account.customerAccountId,"","customer-viewer")).status).toBe(403);
    expect((await read(account.customerAccountId,"&format=csv&page=1")).status).toBe(400);
    const exported=await read(account.customerAccountId,"&format=csv");
    expect(exported.status).toBe(200);
    expect(await exported.text()).not.toContain(sandbox);
    const portfolio=await data(await platformLifecycle(req("/api/platform/subscriptions/lifecycle?view=attention&page=1","viewer")),200);
    expect(portfolio).toMatchObject({view:"attention",page:1,pageSize:50});
    // Legacy data can contain overlapping contracts: never select a price or offer renewal.
    await db.$executeRaw`INSERT INTO "Subscription" ("id","customerAccountId","planVersionId","status","startsAt","endsAt")
      VALUES (gen_random_uuid(),${account.customerAccountId}::uuid,${account.planVersionId}::uuid,'ACTIVE',${month(-1)},${month(2)})`;
    expect(await data(await read(account.customerAccountId),200)).toMatchObject({rows:[{currentCount:2,contractId:null,
      baseCents:null,renewalAction:"Overlapping current contracts — review"}]});

  });

  it("prepares month-close evidence, revalidates freshness, independently reviews held and ready revisions and audits portfolio totals", async()=>{
    const first=await customer(), empty=await customer(), other=await customer();
    const invoice=await service.createDraftInvoice(reviewer,{subscriptionId:first.subscriptionId,periodStartsAt:month(-2),reason});
    await service.transitionInvoice(reviewer,{invoiceId:invoice.id,action:"ISSUE",expectedStatus:"DRAFT",dueAt:new Date(Date.now()+864000000),reason});
    const receivedAt=new Date(month(-1).getTime()+86400000);
    const payment=await service.recordInvoicePayment(reviewer,{invoiceId:invoice.id,amountCents:1500,method:"ACH",receivedAt,reference:"PRIVATE-CLOSEOUT-RECEIPT",reason});
    const sandbox=randomUUID(), second=randomUUID(), production=randomUUID();
    for(const [connection,environment] of [[sandbox,"SANDBOX"],[second,"SANDBOX"],[production,"PRODUCTION"]]){
      await db.$executeRaw`INSERT INTO "CommercialAccountingConnection" ("id","provider","environment","realmId")
        VALUES (${connection}::uuid,'QUICKBOOKS_ONLINE',${environment},${randomUUID()})`;
    }
    for(const [connection,account] of [[sandbox,first.customerAccountId],[sandbox,empty.customerAccountId],[second,other.customerAccountId]])
      await db.$executeRaw`INSERT INTO "CommercialAccountingCustomerMap" ("connectionId","customerAccountId","externalCustomerId")
        VALUES (${connection}::uuid,${account}::uuid,${randomUUID()})`;
    const preparer=await platformActor("closeout-preparer",["platform.subscription.read","platform.subscription.manage"]);
    const independent=await platformActor("closeout-independent",["platform.subscription.read","platform.subscription.manage"]);
    for(const actor of [preparer,independent]){
      const roleId=randomUUID();
      await db.$executeRaw`INSERT INTO "PlatformRole" ("id","name","updatedAt") VALUES (${roleId}::uuid,${roleId},CURRENT_TIMESTAMP)`;
      await db.$executeRaw`INSERT INTO "PlatformMembershipRole" ("membershipId","roleId") VALUES (${actor.platformMembershipId}::uuid,${roleId}::uuid)`;
      for(const permission of actor.grants)await db.$executeRaw`INSERT INTO "PlatformRolePermission" ("roleId","permissionId")
        SELECT ${roleId}::uuid,"id" FROM "PlatformPermission" WHERE "key"=${permission}`;
    }
    const scope={connectionId:sandbox,customerAccountId:first.customerAccountId,month:month(-1).toISOString().slice(0,7)};
    const base="/api/platform/accounting/quickbooks/closeout";
    const get=(mode="preview",extra="",actor="viewer",overrides:Partial<typeof scope>={})=>getPeriodCloseout(req(base+"?"+new URLSearchParams({...scope,...overrides,mode})+extra,actor));
    const post=(body:object,actor="closeout-preparer",originOverride=origin)=>postPeriodCloseout(req(base,actor,{...scope,...body},"POST",originOverride));
    const preview=()=>get().then(res=>data<CloseoutPreview>(res,200));
    expect((await get("preview","","viewer",{connectionId:production})).status).toBe(404);
    expect((await get("preview","","customer-viewer")).status).toBe(403);
    expect((await get("preview","","viewer",{month:month(0).toISOString().slice(0,7)})).status).toBe(409);
    const held=await preview();
    expect(held.snapshot).toMatchObject({readiness:"HELD",providerVerified:false,periodLocked:false,ledgerEventCount:2,
      currencies:[{currency:"USD",openingCents:"0",paymentCents:"-1500",closingCents:"-1500",laterChangeCents:"50000",currentBalanceCents:"48500",differenceCents:"0",lateRecordedCount:"1"}]});
    expect(held.snapshot.blockers.map(b=>b.code)).toEqual(expect.arrayContaining(["LOCAL_ACCOUNTING_MAPPING_FLAGS","COMPLETE_STATEMENT_REQUIRED"]));
    expect(held.snapshot.warnings).toContainEqual({code:"LATE_RECORDED_PERIOD_EVENTS_INCLUDED",count:1});
    const prepare=(p:CloseoutPreview)=>({action:"PREPARE",expectedSequence:p.latest?.sequence??0,evidenceDigest:p.snapshot.evidenceDigest,submissionKey:randomUUID(),reason:"Prepare local test closeout",confirmed:true});
    const heldInput=prepare(held);
    expect((await post(heldInput,"viewer")).status).toBe(403);
    expect((await post(heldInput,"closeout-preparer","https://wrong.example.test")).status).toBe(403);
    const h=await data<{id:string}>(await post(heldInput),200);
    expect(await data(await post(heldInput),200)).toEqual(h);
    const heldDecision={action:"DECIDE",closeoutId:h.id,evidenceDigest:held.snapshot.evidenceDigest,decision:"ACKNOWLEDGE_HELD",reason:"Follow up missing statement and mapping",submissionKey:randomUUID(),confirmed:true};
    expect((await post(heldDecision)).status).toBe(409);
    expect((await post({...heldDecision,decision:"ACCEPT_LOCAL_READY"},"closeout-independent")).status).toBe(409);
    expect(await data(await post(heldDecision,"closeout-independent"),200)).toMatchObject({id:expect.any(String)});
    await db.$executeRaw`INSERT INTO "CommercialAccountingInvoiceMap" ("connectionId","invoiceId","externalInvoiceId")
      VALUES (${sandbox}::uuid,${invoice.id}::uuid,'PRIVATE-CLOSEOUT-I')`;
    await db.$executeRaw`INSERT INTO "CommercialAccountingPaymentMap" ("connectionId","paymentId","externalPaymentId","externalInvoiceId")
      VALUES (${sandbox}::uuid,${payment.id}::uuid,'PRIVATE-CLOSEOUT-P','PRIVATE-CLOSEOUT-I')`;
    const header="kind,external_reference,invoice_reference,currency,amount_cents";
    const csv=[header,"INVOICE,PRIVATE-CLOSEOUT-I,,USD,50000","PAYMENT,PRIVATE-CLOSEOUT-P,PRIVATE-CLOSEOUT-I,USD,1500"].join("\n");
    async function recordStatement(csvText:string,customerAccountId=first.customerAccountId){
      const statementPath="/api/platform/accounting/quickbooks/statements";
      const input={connectionId:sandbox,customerAccountId,action:"PREVIEW",coverage:"COMPLETE_MAPPED_CUSTOMER",csv:csvText,sandboxConfirmed:true};
      const p=await data<StatementPreview>(await mutateAccountingStatements(req(statementPath,"closeout-preparer",input)),200);
      expect(p.exceptionCount).toBe(0);
      expect(p.mappingDigest).toMatch(/^[a-f0-9]{64}$/);
      return data<{id:string}>(await mutateAccountingStatements(req(statementPath,"closeout-preparer",{...input,action:"RECORD",sourceLabel:"Synthetic closeout inventory",
        expectedDigest:p.comparisonDigest,submissionKey:randomUUID(),reason:"Complete manually attested local inventory"})),200);
    }
    const statement=await recordStatement(csv);
    const ready=await preview();
    expect(ready).toMatchObject({state:"EVIDENCE_CHANGED",snapshot:{readiness:"READY",statement:{id:statement.id,mappingDigest:ready.snapshot.mappingDigest},blockers:[]}});
    const secondInput=prepare(ready);
    const r2=await data<{id:string}>(await post(secondInput),200);
    expect((await post({...secondInput,submissionKey:randomUUID()})).status).toBe(409);
    const accept={action:"DECIDE",closeoutId:r2.id,evidenceDigest:ready.snapshot.evidenceDigest,decision:"ACCEPT_LOCAL_READY",reason:"Independent local review",submissionKey:randomUUID(),confirmed:true};
    expect((await post(accept)).status).toBe(409);
    const credit=await service.recordInvoiceCredit(reviewer,{invoiceId:invoice.id,amountCents:400,reference:"PRIVATE-CLOSEOUT-CREDIT",reason});
    const stale=await preview();
    expect(stale).toMatchObject({state:"EVIDENCE_CHANGED",snapshot:{readiness:"HELD"}});
    expect(stale.snapshot.blockers).toContainEqual({code:"LOCAL_ACCOUNTING_MAPPING_FLAGS",count:1});
    expect((await post(accept,"closeout-independent")).status).toBe(409);
    expect(await data(await post({...accept,decision:"RETURN_FOR_FOLLOWUP"},"closeout-independent"),200)).toMatchObject({id:expect.any(String)});
    await db.$executeRaw`INSERT INTO "CommercialAccountingCreditMap" ("connectionId","creditId","externalCreditMemoId")
      VALUES (${sandbox}::uuid,${credit.id}::uuid,'PRIVATE-CLOSEOUT-C')`;
    const mappedStale=await preview();
    expect(mappedStale.snapshot.blockers).toContainEqual({code:"STATEMENT_MAPPING_EVIDENCE_STALE",count:1});
    await recordStatement(csv+"\nCREDIT,PRIVATE-CLOSEOUT-C,PRIVATE-CLOSEOUT-I,USD,400");
    const fresh=await preview();
    expect(fresh.snapshot).toMatchObject({readiness:"READY",blockers:[],providerVerified:false,periodLocked:false});
    const thirdInput=prepare(fresh);
    const r3=await data<{id:string}>(await post(thirdInput),200);
    const approval={...accept,closeoutId:r3.id,evidenceDigest:fresh.snapshot.evidenceDigest,submissionKey:randomUUID()};
    await expect(db.$executeRaw`INSERT INTO "CommercialAccountingPeriodCloseoutDecision" ("closeoutId","submissionKey","evidenceDigest","decision","reason","actorIdentityId","actorMembershipId")
      VALUES (${r3.id}::uuid,${randomUUID()}::uuid,${fresh.snapshot.evidenceDigest},'ACCEPT_LOCAL_READY','Self approval',${preparer.platformIdentityId}::uuid,${preparer.platformMembershipId}::uuid)`).rejects.toThrow();
    const approved=await data<{id:string}>(await post(approval,"closeout-independent"),200);
    expect(await data(await post(approval,"closeout-independent"),200)).toEqual(approved);
    const accepted=await preview();
    expect(accepted).toMatchObject({state:"ACCEPT_LOCAL_READY",latest:{id:r3.id,sequence:3,decision:{id:approved.id,actorIdentityId:independent.platformIdentityId}}});
    expect((await post(prepare(accepted))).status).toBe(409);
    expect(await data(await get("history"),200)).toMatchObject({rows:[{sequence:3},{sequence:2},{sequence:1}]});
    const original=await data<CloseoutRecord>(await get("record","&closeoutId="+h.id),200);
    expect(original.snapshot.readiness).toBe("HELD");expect(original.snapshot.evidenceDigest).toBe(held.snapshot.evidenceDigest);
    expect((await get("record","&closeoutId="+h.id,"viewer",{customerAccountId:other.customerAccountId})).status).toBe(404);
    expect((await get("record","&closeoutId="+h.id,"viewer",{connectionId:second})).status).toBe(404);
    await expect(db.$executeRaw`UPDATE "CommercialAccountingPeriodCloseout" SET "reason"='mutated' WHERE "id"=${h.id}::uuid`).rejects.toThrow();
    await expect(db.$executeRaw`DELETE FROM "CommercialAccountingPeriodCloseoutDecision" WHERE "id"=${approved.id}::uuid`).rejects.toThrow();
    // An explicitly empty complete inventory is legitimate and never fabricates transactions.
    await recordStatement(header,empty.customerAccountId);
    const emptyPreview=await data<CloseoutPreview>(await get("preview","","viewer",{customerAccountId:empty.customerAccountId}),200);
    expect(emptyPreview.snapshot).toMatchObject({readiness:"READY",ledgerEventCount:0,currencies:[],statement:{sourceCount:0},warnings:[{code:"NO_PERIOD_MOVEMENT",count:1}]});
    const portfolio=(extra="")=>getPeriodCloseout(req(base+"?"+new URLSearchParams({connectionId:sandbox,month:scope.month,mode:"portfolio"})+extra,"viewer"));
    const report=await data(await portfolio(),200);
    expect(report).toMatchObject({total:2,reviewed:1,notPrepared:1,recordedAccounts:1,recordedTotals:[{currency:"USD",accounts:1,closingCents:"-1500",currentBalanceCents:"48100"}]});
    expect(JSON.stringify(report)).not.toContain(other.customerAccountId);
    const download=await get("record","&closeoutId="+r3.id+"&format=csv");
    expect(download.status).toBe(200);const packet=await download.text();
    expect(packet).not.toContain("PRIVATE-CLOSEOUT");expect(packet).toContain("ACCEPT_LOCAL_READY");
    expect(await db.$queryRaw`SELECT "metadata" FROM "PlatformAuditEvent" WHERE "entityId"=${r3.id}::uuid AND "action"='accounting.period.closeout.evidence.exported'`)
      .toEqual([{metadata:expect.objectContaining({sha256:createHash("sha256").update(packet).digest("hex"),evidenceDigest:fresh.snapshot.evidenceDigest,periodLocked:false,providerVerified:false})}]);
    const csvResponse=await portfolio("&format=csv");expect(csvResponse.status).toBe(200);expect(await csvResponse.text()).toContain("Recorded snapshot totals only");
    const oversightUrl=base+"?"+new URLSearchParams({connectionId:sandbox,month:scope.month,mode:"oversight"});
    const oversight=(extra="",actor="viewer")=>getPeriodCloseout(req(oversightUrl+extra,actor));
    const current=await data<CloseoutOversight>(await oversight(),200);
    expect(current).toMatchObject({total:2,pageSize:5,summary:{checked:2,currentAccepted:1,attention:1,changedEvidence:0,held:0,notPrepared:1},
      totals:[{currency:"USD",accounts:1,closingCents:"-1500",currentBalanceCents:"48100"}],providerVerified:false,periodLocked:false,ledgerMutation:false});
    expect(current.rows).toEqual(expect.arrayContaining([expect.objectContaining({customerAccountId:first.customerAccountId,state:"CURRENT_ACCEPTED_LOCAL",
      recordedEvidenceDigest:fresh.snapshot.evidenceDigest,currentEvidenceDigest:fresh.snapshot.evidenceDigest}),expect.objectContaining({customerAccountId:empty.customerAccountId,state:"READY_NOT_PREPARED"})]));
    expect(JSON.stringify(current)).not.toContain(other.customerAccountId);
    expect(JSON.stringify(current)).not.toContain("PRIVATE-CLOSEOUT");
    expect((await oversight("&customerAccountId="+first.customerAccountId)).status).toBe(400);
    expect((await oversight("&view=reviewed")).status).toBe(400);
    expect((await oversight("","customer-viewer")).status).toBe(403);
    expect((await getPeriodCloseout(req(oversightUrl.replace(sandbox,production),"viewer"))).status).toBe(404);
    // Ledger changes invalidate acceptance without rewriting the original decision.
    await service.recordInvoiceCredit(reviewer,{invoiceId:invoice.id,amountCents:100,reference:"PRIVATE-CLOSEOUT-LATER-CREDIT",reason});
    const changed=await data<CloseoutOversight>(await oversight(),200);
    expect(changed).toMatchObject({summary:{checked:2,currentAccepted:0,attention:2,changedEvidence:1,held:1,notPrepared:1},totals:[{currency:"USD",currentBalanceCents:"48000"}]});
    const staleRow=changed.rows.find(r=>r.customerAccountId===first.customerAccountId)!;
    expect(staleRow).toMatchObject({state:"EVIDENCE_CHANGED_REPREPARE",decision:"ACCEPT_LOCAL_READY",recordedEvidenceDigest:fresh.snapshot.evidenceDigest});
    expect(staleRow.currentEvidenceDigest).not.toBe(staleRow.recordedEvidenceDigest);
    expect(await data(await portfolio("&view=reviewed"),200)).toMatchObject({total:1,reviewed:1});
    const pageTwo=await data<CloseoutOversight>(await oversight("&page=2"),200);
    expect(pageTwo).toMatchObject({total:2,summary:{checked:0,currentAccepted:0},rows:[],totals:[]});
    const oversightCsv=await oversight("&page=1&format=csv");expect(oversightCsv.status).toBe(200);
    const currentText=await oversightCsv.text();expect(currentText).not.toContain("PRIVATE-CLOSEOUT");expect(currentText).toContain("EVIDENCE_CHANGED_REPREPARE");
    expect(await db.$queryRaw`SELECT "metadata" FROM "PlatformAuditEvent" WHERE "entityId"=${sandbox}::uuid AND "action"='accounting.period.closeout.oversight.exported'`)
      .toEqual([{metadata:expect.objectContaining({sha256:createHash("sha256").update(currentText).digest("hex"),page:1,rowCount:2,totalCandidates:2,
        evidenceDigest:expect.stringMatching(/^[a-f0-9]{64}$/),periodLocked:false,providerVerified:false,ledgerMutation:false})}]);
    expect(await db.$queryRaw`SELECT commercial_invoice_remaining(${invoice.id}::uuid)::text AS balance`).toEqual([{balance:"48000"}]);
    expect(await db.$queryRaw`SELECT count(*)::integer AS revisions FROM "CommercialAccountingPeriodCloseout" WHERE "connectionId"=${sandbox}::uuid`).toEqual([{revisions:3}]);
    // Additional scoped accounts exercise a full page and a distinct second page.
    const extraAccounts=[];
    for(let n=0;n<4;n++){
      const account=await customer();extraAccounts.push(account.customerAccountId);
      await db.$executeRaw`INSERT INTO "CommercialAccountingCustomerMap" ("connectionId","customerAccountId","externalCustomerId")
        VALUES (${sandbox}::uuid,${account.customerAccountId}::uuid,${randomUUID()})`;
    }
    const pageA=await data<CloseoutOversight>(await oversight(),200);
    const pageB=await data<CloseoutOversight>(await oversight("&page=2"),200);
    expect(pageA).toMatchObject({total:6,summary:{checked:5}});
    expect(pageB).toMatchObject({total:6,summary:{checked:1}});
    expect([...pageA.rows,...pageB.rows].map(r=>r.customerAccountId)).toEqual([first.customerAccountId,empty.customerAccountId,...extraAccounts].sort());
    expect(pageA.summary.held+pageB.summary.held).toBe(5);
    expect([...pageA.totals,...pageB.totals]).toEqual([expect.objectContaining({currency:"USD",accounts:1,currentBalanceCents:"48000"})]);

  });

  it("records scoped statement evidence, detects unmatched allocations, audits exports and requires independent correction-plan decisions", async()=>{
    const first=await customer(), other=await customer();
    const invoice=await service.createDraftInvoice(reviewer,{subscriptionId:first.subscriptionId,periodStartsAt:month(-2),reason});
    const missing=await service.createDraftInvoice(reviewer,{subscriptionId:first.subscriptionId,periodStartsAt:month(-1),reason});
    const isolated=await service.createDraftInvoice(reviewer,{subscriptionId:other.subscriptionId,periodStartsAt:month(-2),reason});
    for(const i of [invoice,missing,isolated])await service.transitionInvoice(reviewer,{invoiceId:i.id,action:"ISSUE",expectedStatus:"DRAFT",dueAt:new Date(Date.now()+864000000),reason});
    const sandbox=randomUUID(), otherSandbox=randomUUID(), production=randomUUID();
    for(const [connection,environment] of [[sandbox,"SANDBOX"],[otherSandbox,"SANDBOX"],[production,"PRODUCTION"]]){
      await db.$executeRaw`INSERT INTO "CommercialAccountingConnection" ("id","provider","environment","realmId")
        VALUES (${connection}::uuid,'QUICKBOOKS_ONLINE',${environment},${randomUUID()})`;
      await db.$executeRaw`INSERT INTO "CommercialAccountingCustomerMap" ("connectionId","customerAccountId","externalCustomerId")
        VALUES (${connection}::uuid,${first.customerAccountId}::uuid,${randomUUID()})`;
    }
    await db.$executeRaw`INSERT INTO "CommercialAccountingInvoiceMap" ("connectionId","invoiceId","externalInvoiceId")
      VALUES (${sandbox}::uuid,${invoice.id}::uuid,'PRIVATE-I1'),(${sandbox}::uuid,${missing.id}::uuid,'PRIVATE-I2'),
        (${sandbox}::uuid,${isolated.id}::uuid,'PRIVATE-OTHER'),(${otherSandbox}::uuid,${invoice.id}::uuid,'PRIVATE-OTHER-SANDBOX')`;
    const payment=await service.recordInvoicePayment(reviewer,{invoiceId:invoice.id,amountCents:1500,method:"ACH",receivedAt:new Date(Date.now()-5000),reference:"PRIVATE-PAYMENT-REF",reason});
    const allocated=await service.recordInvoicePayment(reviewer,{invoiceId:missing.id,amountCents:500,method:"ACH",receivedAt:new Date(Date.now()-5000),reference:"PRIVATE-SECOND-REF",reason});
    const credit=await service.recordInvoiceCredit(reviewer,{invoiceId:invoice.id,amountCents:400,reference:"PRIVATE-CREDIT-REF",reason});
    await db.$executeRaw`INSERT INTO "CommercialAccountingPaymentMap" ("connectionId","paymentId","externalPaymentId","externalInvoiceId")
      VALUES (${sandbox}::uuid,${allocated.id}::uuid,'PRIVATE-P1','PRIVATE-I2')`;
    await db.$executeRaw`INSERT INTO "CommercialAccountingCreditMap" ("connectionId","creditId","externalCreditMemoId")
      VALUES (${sandbox}::uuid,${credit.id}::uuid,'PRIVATE-C1')`;
    const operator=await platformActor("statement-operator",["platform.subscription.read","platform.subscription.manage"]);
    const approver=await platformActor("statement-approver",["platform.subscription.read","platform.subscription.manage"]);
    for(const actor of [operator,approver]){
      const roleId=randomUUID();
      await db.$executeRaw`INSERT INTO "PlatformRole" ("id","name","updatedAt") VALUES (${roleId}::uuid,${roleId},CURRENT_TIMESTAMP)`;
      await db.$executeRaw`INSERT INTO "PlatformMembershipRole" ("membershipId","roleId") VALUES (${actor.platformMembershipId}::uuid,${roleId}::uuid)`;
      for(const permission of actor.grants)await db.$executeRaw`INSERT INTO "PlatformRolePermission" ("roleId","permissionId")
        SELECT ${roleId}::uuid,"id" FROM "PlatformPermission" WHERE "key"=${permission}`;
    }
    const path="/api/platform/accounting/quickbooks/statements";
    const scope={connectionId:sandbox,customerAccountId:first.customerAccountId};
    const post=(body:object,actor="statement-operator",requestOrigin=origin)=>mutateAccountingStatements(req(path,actor,{...scope,...body},"POST",requestOrigin));
    const get=(extra="",actor="viewer",connection=sandbox,customerAccountId=first.customerAccountId)=>
      listAccountingStatements(req(path+"?"+new URLSearchParams({connectionId:connection,customerAccountId})+extra,actor));
    const csv=["kind,external_reference,invoice_reference,currency,amount_cents","INVOICE,PRIVATE-I1,,USD,50000",
      "PAYMENT,PRIVATE-P1,PRIVATE-I1,USD,1500","PAYMENT,PRIVATE-P1,PRIVATE-UNKNOWN,USD,500","CREDIT,PRIVATE-C1,WRONG,EUR,200",
      "INVOICE,PRIVATE-OTHER,,USD,50000"].join("\n");
    const input={action:"PREVIEW",coverage:"COMPLETE_MAPPED_CUSTOMER",csv,sandboxConfirmed:true};
    expect((await post(input,"viewer")).status).toBe(403);
    expect((await post(input,"statement-operator","https://wrong.example.test")).status).toBe(403);
    expect((await post({...input,connectionId:production})).status).toBe(404);
    expect((await post({...input,customerAccountId:other.customerAccountId})).status).toBe(404);
    expect((await post({...input,sandboxConfirmed:false})).status).toBe(422);
    const preview=await data<StatementPreview>(await post(input),200);
    expect(preview).toMatchObject({providerVerified:false,sourceCount:5,rowCount:7,exceptionCount:6});
    expect(preview.rows.map(r=>r.flags)).toEqual([[],["PAYMENT_ALLOCATION_NOT_MAPPED_IN_SCOPE"],["PAYMENT_ALLOCATION_NOT_MAPPED_IN_SCOPE"],["CURRENCY_MISMATCH","AMOUNT_MISMATCH","INVOICE_LINK_MISMATCH"],
      ["REFERENCE_NOT_MAPPED_IN_SCOPE"],["ACTIVE_MAPPED_RECORD_ABSENT_FROM_PROVIDED_SNAPSHOT"],["ACTIVE_MAPPED_RECORD_ABSENT_FROM_PROVIDED_SNAPSHOT"]]);
    expect(JSON.stringify(preview)).not.toContain("PRIVATE-");expect(JSON.stringify(preview)).not.toContain(isolated.id);
    expect(await data(await get(),200)).toMatchObject({rows:[]});
    const record={...input,action:"RECORD",sourceLabel:"Synthetic statement December",reason:"Manual sandbox comparison",expectedDigest:preview.comparisonDigest,submissionKey:randomUUID()};
    // Local reversal precedes the deliberately synthetic historical mapping. Never bypass the mapped-ledger reversal guard.
    await service.reverseInvoicePayment(reviewer,{paymentId:payment.id,reason});
    await db.$executeRaw`INSERT INTO "CommercialAccountingPaymentMap" ("connectionId","paymentId","externalPaymentId","externalInvoiceId")
      VALUES (${sandbox}::uuid,${payment.id}::uuid,'PRIVATE-P1','PRIVATE-I1')`;
    expect((await post(record)).status).toBe(409);
    const fresh=await data<StatementPreview>(await post(input),200);
    expect(fresh.rows[1].flags).toEqual(["LOCAL_ENTRY_REVERSED"]);
    const confirmed={...record,expectedDigest:fresh.comparisonDigest};
    const saved=await data<{id:string}>(await post(confirmed),200);
    expect(await data(await post(confirmed),200)).toEqual(saved);
    expect((await post({...confirmed,reason:"Different reason"})).status).toBe(409);
    expect(await data(await get(),200)).toMatchObject({rows:[{id:saved.id,exceptionCount:6}]});
    expect(await data(await get("","viewer",otherSandbox),200)).toMatchObject({rows:[]});
    expect((await get("&comparisonId="+saved.id,"viewer",otherSandbox)).status).toBe(404);
    expect((await get("&comparisonId="+saved.id,"viewer",sandbox,other.customerAccountId)).status).toBe(404);
    expect((await get("","customer-viewer")).status).toBe(403);
    expect((await get("","missing-actor")).status).toBe(401);
    const details="&comparisonId="+saved.id;
    const report=await data<StatementDetail>(await get(details+"&view=all"),200);
    expect(report).toMatchObject({total:7,providerVerified:false,header:{comparisonDigest:fresh.comparisonDigest}});
    expect(JSON.stringify(report)).not.toContain("PRIVATE-");expect(JSON.stringify(report)).not.toContain(record.submissionKey);
    const proposal={action:"REVIEW",comparisonId:saved.id,ordinal:3,expectedSequence:0,submissionKey:randomUUID(),
      decision:"PROPOSE_PLAN",reason:"Investigate unmatched allocation and prepare a manual correction",dueAt:new Date(Date.now()+3600000).toISOString()};
    expect((await post({...proposal,ordinal:1})).status).toBe(404);
    const plan=await data<{id:string}>(await post(proposal),200);expect(await data(await post(proposal),200)).toEqual(plan);
    const approval={...proposal,expectedSequence:1,submissionKey:randomUUID(),decision:"APPROVE_PLAN",reason:"Independent manual plan review"};
    expect((await post(approval)).status).toBe(409);
    expect((await post({...approval,expectedSequence:0},"statement-approver")).status).toBe(409);
    await expect(db.$executeRaw`INSERT INTO "CommercialAccountingStatementReview" ("comparisonId","rowOrdinal","sequence","submissionKey","action","reason","dueAt","actorIdentityId","actorMembershipId")
      VALUES (${saved.id}::uuid,3,2,${randomUUID()}::uuid,'APPROVE_PLAN','Self approval',${new Date(Date.now()+3600000)},${operator.platformIdentityId}::uuid,${operator.platformMembershipId}::uuid)`).rejects.toThrow();
    const approved=await data<{id:string}>(await post(approval,"statement-approver"),200);
    expect(await data(await post(approval,"statement-approver"),200)).toEqual(approved);
    expect(await data(await get(details+"&ordinal=3"),200)).toMatchObject({rows:[{id:approved.id,actorIdentityId:approver.platformIdentityId},{id:plan.id,actorIdentityId:operator.platformIdentityId}]});
    const followed=await data<StatementDetail>(await get(details+"&view=follow-up"),200);
    expect(followed).toMatchObject({total:1,pendingPlans:0,rows:[{ordinal:3,state:"PLAN_APPROVED",flags:["PAYMENT_ALLOCATION_NOT_MAPPED_IN_SCOPE"]}]});
    expect((await get(details+"&ordinal=1")).status).toBe(404);
    const exported=await get(details+"&view=all&format=csv");expect(exported.status).toBe(200);
    const contents=await exported.text();expect(contents).not.toContain("PRIVATE-");expect(contents).not.toContain(approval.reason);expect(contents).toContain("PLAN_APPROVED");
    const audits=await db.$queryRaw<{metadata:Record<string,unknown>}[]>`SELECT "metadata" FROM "PlatformAuditEvent" WHERE "entityId"=${saved.id}::uuid
      AND "action"='accounting.statement.comparison.exported'`;
    expect(audits).toEqual([{metadata:expect.objectContaining({sha256:createHash("sha256").update(contents).digest("hex"),comparisonDigest:fresh.comparisonDigest,rowCount:7,providerVerified:false})}]);
    await expect(db.$executeRaw`UPDATE "CommercialAccountingStatementComparison" SET "reason"='mutated' WHERE "id"=${saved.id}::uuid`).rejects.toThrow();
    await expect(db.$executeRaw`DELETE FROM "CommercialAccountingStatementReview" WHERE "id"=${approved.id}::uuid`).rejects.toThrow();
    const unchanged=await db.$queryRaw<{count:number}[]>`SELECT count(*)::integer AS count FROM "CommercialAccountingPaymentMap" WHERE "connectionId"=${sandbox}::uuid`;
    expect(unchanged[0].count).toBe(2);
    // Consolidated follow-up includes a customer export without any invoice or customer mapping.
    const noInvoice=await customer();
    const failedJob=randomUUID(), foreignJob=randomUUID();
    await db.$executeRaw`INSERT INTO "CommercialAccountingSyncJob" ("id","connectionId","operation","sourceKey","status")
      VALUES (${failedJob}::uuid,${sandbox}::uuid,'CUSTOMER_EXPORT',${noInvoice.customerAccountId},'FAILED'),
        (${foreignJob}::uuid,${otherSandbox}::uuid,'CUSTOMER_EXPORT',${noInvoice.customerAccountId},'FAILED')`;
    const work=(extra="",actor="viewer",connection=sandbox)=>readAccountingWorklist(req("/api/platform/accounting/quickbooks/worklist?connectionId="+connection+extra,actor));
    const portfolio=await data(await work("&view=all"),200);
    expect(portfolio).toMatchObject({total:7,statementExceptions:6,customerExportExceptions:1,rows:expect.arrayContaining([
      expect.objectContaining({jobId:failedJob,customerAccountId:noInvoice.customerAccountId,flags:["CUSTOMER_EXPORT_NEEDS_REVIEW"]}),
      expect.objectContaining({comparisonId:saved.id,ordinal:3,state:"PLAN_APPROVED"})
    ])});
    expect(JSON.stringify(portfolio)).not.toContain(foreignJob);expect(JSON.stringify(portfolio)).not.toContain("PRIVATE-");
    expect(await data(await work("&kind=customer-exports&customerAccountId="+noInvoice.customerAccountId),200)).toMatchObject({total:1,rows:[{jobId:failedJob}]});
    expect(await data(await work("&view=plans"),200)).toMatchObject({total:0});
    expect((await work("","viewer",production)).status).toBe(404);
    expect((await work("","customer-viewer")).status).toBe(403);
    const workCsv=await work("&view=all&format=csv");expect(workCsv.status).toBe(200);
    const workText=await workCsv.text();expect(workText).toContain(failedJob);expect(workText).not.toContain(foreignJob);
    expect(await db.$queryRaw`SELECT "metadata" FROM "PlatformAuditEvent" WHERE "action"='accounting.exception.worklist.exported' AND "entityId"=${sandbox}::uuid`)
      .toEqual([{metadata:expect.objectContaining({rowCount:7,sha256:createHash("sha256").update(workText).digest("hex"),providerVerified:false})}]);
  });

  it("tracks assigned sandbox exceptions and independently reviews revision-bound correction simulations without changing the ledger",async()=>{
    const first=await customer(),other=await customer();
    const invoice=await service.createDraftInvoice(reviewer,{subscriptionId:first.subscriptionId,periodStartsAt:month(-2),reason});
    await service.transitionInvoice(reviewer,{invoiceId:invoice.id,action:"ISSUE",expectedStatus:"DRAFT",dueAt:new Date(Date.now()+864000000),reason});
    const pay=await service.recordInvoicePayment(reviewer,{invoiceId:invoice.id,amountCents:1500,method:"ACH",receivedAt:new Date(Date.now()-5000),reference:"PRIVATE-CASE-RECEIPT",reason});
    const connectionId=randomUUID(),production=randomUUID();
    for(const [conn,env] of [[connectionId,"SANDBOX"],[production,"PRODUCTION"]])
      await db.$executeRaw`INSERT INTO "CommercialAccountingConnection" ("id","provider","environment","realmId") VALUES (${conn}::uuid,'QUICKBOOKS_ONLINE',${env},${randomUUID()})`;
    const customerAccountId=first.customerAccountId,scope={connectionId,customerAccountId};
    await db.$executeRaw`INSERT INTO "CommercialAccountingCustomerMap" ("connectionId","customerAccountId","externalCustomerId") VALUES (${connectionId}::uuid,${customerAccountId}::uuid,'PRIVATE-CASE-C')`;
    await db.$executeRaw`INSERT INTO "CommercialAccountingInvoiceMap" ("connectionId","invoiceId","externalInvoiceId") VALUES (${connectionId}::uuid,${invoice.id}::uuid,'PRIVATE-CASE-I')`;
    await db.$executeRaw`INSERT INTO "CommercialAccountingPaymentMap" ("connectionId","paymentId","externalPaymentId","externalInvoiceId") VALUES (${connectionId}::uuid,${pay.id}::uuid,'PRIVATE-CASE-P','PRIVATE-CASE-I')`;
    const owner=await platformActor("case-owner",["platform.subscription.read","platform.subscription.manage"]);
    const independent=await platformActor("case-independent",["platform.subscription.read","platform.subscription.manage"]);
    for(const actor of [owner,independent]){
      const roleId=randomUUID();
      await db.$executeRaw`INSERT INTO "PlatformRole" ("id","name","updatedAt") VALUES (${roleId}::uuid,${roleId},CURRENT_TIMESTAMP)`;
      await db.$executeRaw`INSERT INTO "PlatformMembershipRole" ("membershipId","roleId") VALUES (${actor.platformMembershipId}::uuid,${roleId}::uuid)`;
      for(const permission of actor.grants)await db.$executeRaw`INSERT INTO "PlatformRolePermission" ("roleId","permissionId")
        SELECT ${roleId}::uuid,"id" FROM "PlatformPermission" WHERE "key"=${permission}`;
    }
    const stmt="/api/platform/accounting/quickbooks/statements",cases="/api/platform/accounting/quickbooks/cases",sim="/api/platform/accounting/quickbooks/rehearsals";
    const statementPost=(body:object,actor="case-owner")=>mutateAccountingStatements(req(stmt,actor,{...scope,...body}));
    const csv=["kind,external_reference,invoice_reference,currency,amount_cents","INVOICE,PRIVATE-CASE-I,,USD,50000","PAYMENT,PRIVATE-CASE-P,PRIVATE-CASE-I,USD,1200"].join("\n");
    const input={action:"PREVIEW",coverage:"COMPLETE_MAPPED_CUSTOMER",csv,sandboxConfirmed:true};
    const before=await data<StatementPreview>(await statementPost(input),200);
    expect(before.rows[1].flags).toEqual(["AMOUNT_MISMATCH"]);
    const {id:comparisonId}=await data<{id:string}>(await statementPost({...input,action:"RECORD",sourceLabel:"Synthetic case inventory",expectedDigest:before.comparisonDigest,submissionKey:randomUUID(),reason}),200);
    const dueAt=new Date(Date.now()+3600000).toISOString();
    const proposal={action:"REVIEW",comparisonId,ordinal:2,expectedSequence:0,submissionKey:randomUUID(),decision:"PROPOSE_PLAN",reason,dueAt};
    await data(await statementPost(proposal),200);
    const approved=await data<{id:string}>(await statementPost({...proposal,expectedSequence:1,submissionKey:randomUUID(),decision:"APPROVE_PLAN"},"case-independent"),200);
    const caseScope={...scope,sourceKind:"STATEMENT_EXCEPTION",sourceId:comparisonId,ordinal:2};
    const caseQuery=new URLSearchParams({...caseScope,ordinal:"2",mode:"detail"}).toString();
    const readCase=(actor="viewer",overrides:Record<string,string>={})=>getCases(req(cases+"?"+new URLSearchParams({...Object.fromEntries(new URLSearchParams(caseQuery)),...overrides}),actor));
    const writeCase=(body:object,actor="case-owner",requestOrigin=origin)=>postCases(req(cases,actor,{...caseScope,...body},"POST",requestOrigin));
    const initial=await data<CaseDetail>(await readCase(),200);
    expect(initial).toMatchObject({latest:null,source:{active:true,reviewId:approved.id,flags:["AMOUNT_MISMATCH"]},sourceResolved:false});
    const sourceUrl="/api/platform/accounting/quickbooks/worklist?"+new URLSearchParams(scope);
    const controlUrl="/api/platform/accounting/quickbooks/financial-controls?"+new URLSearchParams(scope);
    expect(await data(await readAccountingWorklist(req(sourceUrl+"&view=unassigned","viewer")),200)).toMatchObject({total:1,unassigned:1,
      rows:[{comparisonId,ordinal:2,caseEventId:null,caseState:null,ownerName:null}]});

    expect((await readCase("viewer",{customerAccountId:other.customerAccountId})).status).toBe(404);
    expect((await readCase("customer-viewer")).status).toBe(403);
    expect((await readCase("viewer",{connectionId:production})).status).toBe(404);
    const owners=await data<{identityId:string;membershipId:string}[]>(await getCases(req(cases+"?connectionId="+connectionId+"&mode=owners","case-owner")),200);
    expect(owners).toEqual(expect.arrayContaining([expect.objectContaining({identityId:owner.platformIdentityId,membershipId:owner.platformMembershipId})]));
    expect((await getCases(req(cases+"?connectionId="+connectionId+"&mode=owners","viewer"))).status).toBe(403);
    const assign={action:"ASSIGN",expectedSequence:0,sourceDigest:initial.source.sourceDigest,submissionKey:randomUUID(),ownerIdentityId:owner.platformIdentityId,
      ownerMembershipId:owner.platformMembershipId,priority:"NORMAL",dueAt,reason};
    expect((await writeCase(assign,"viewer")).status).toBe(403);
    expect((await writeCase(assign,"case-owner","https://wrong.example.test")).status).toBe(403);
    const assigned=await data<{id:string}>(await writeCase(assign),200);
    expect(await data(await writeCase(assign),200)).toEqual(assigned);
    expect(await data(await readCase("viewer"),200)).toMatchObject({latest:{id:assigned.id},owner:{eligible:true,name:expect.any(String)}});
    expect(await data(await readAccountingWorklist(req(sourceUrl+"&view=unassigned","viewer")),200)).toMatchObject({total:0,unassigned:0});
    expect(await data(await readAccountingWorklist(req(sourceUrl+"&view=all","viewer")),200)).toMatchObject({total:1,unassigned:0,
      rows:[{comparisonId,ordinal:2,caseEventId:assigned.id,caseState:"OPEN",caseOwnerEligible:true,ownerName:expect.any(String)}]});
    expect(await data(await getFinancialControls(req(controlUrl+"&view=mine","case-owner")),200)).toMatchObject({total:1,summary:{myOpenCases:1},
      rows:[{eventId:assigned.id,ownerMembershipId:owner.platformMembershipId}]});
    expect(await data(await getFinancialControls(req(controlUrl+"&view=mine","case-independent")),200)).toMatchObject({total:0,summary:{myOpenCases:0}});
    expect((await readAccountingWorklist(req(sourceUrl+"&view=unassigned","customer-viewer"))).status).toBe(403);
    expect((await getFinancialControls(req(controlUrl+"&view=mine","customer-viewer"))).status).toBe(403);

    expect((await writeCase({...assign,submissionKey:randomUUID()})).status).toBe(409);
    const follow={...assign,action:"FOLLOW_UP",expectedSequence:1,submissionKey:randomUUID()};
    expect((await writeCase(follow,"case-independent")).status).toBe(409);
    const register=await data(await getCases(req(cases+"?connectionId="+connectionId+"&mode=register&view=mine","case-owner")),200);
    expect(register).toMatchObject({total:1,open:1,rows:[{eventId:assigned.id,ownerEligible:true}]});
    const closeout=await data<CloseoutPreview>(await getPeriodCloseout(req("/api/platform/accounting/quickbooks/closeout?"+new URLSearchParams({...scope,month:month(-1).toISOString().slice(0,7),mode:"preview"}),"viewer")),200);
    expect(closeout.snapshot.blockers).toContainEqual({code:"ACCOUNTING_CASE_FOLLOWUP_OUTSTANDING",count:1});
    expect(closeout.snapshot.caseOversight).toEqual({overdue:0,urgent:0,reassignmentRequired:0});
    const rehearsalScope={...scope,comparisonId,ordinal:2};
    const readSim=(extra:string,actor="viewer",overrides:Record<string,string>={})=>getRehearsals(req(sim+"?"+new URLSearchParams({...rehearsalScope,ordinal:"2",...overrides})+extra,actor));
    const writeSim=(body:object,actor="case-owner")=>postRehearsals(req(sim,actor,{...rehearsalScope,...body}));
    const simulationPreview=()=>readSim("&mode=preview&strategy=REHEARSE_REPLACEMENT").then(res=>data<CorrectionSnapshot>(res,200));
    const snapshot=await simulationPreview();
    expect(snapshot).toMatchObject({caseEventId:assigned.id,approvalId:approved.id,beforeCents:48500,afterCents:48800,deltaCents:300,
      blockers:["PROVIDER_LINKED_ENTRY_REQUIRES_SEPARATE_CORRECTION"],executionEnabled:false,ledgerMutation:false,providerRequestsMade:false});
    expect(JSON.stringify(snapshot)).not.toContain("PRIVATE-CASE");
    expect((await readSim("&mode=preview&strategy=REVIEW_ONLY","viewer",{customerAccountId:other.customerAccountId})).status).toBe(404);
    const prepare={action:"PREPARE",strategy:"REHEARSE_REPLACEMENT",evidenceDigest:snapshot.evidenceDigest,submissionKey:randomUUID(),reason,confirmed:true};
    expect((await writeSim(prepare,"case-independent")).status).toBe(409);
    const rehearsal=await data<{id:string}>(await writeSim(prepare),200);
    expect(await data(await writeSim(prepare),200)).toEqual(rehearsal);
    const ack={...assign,action:"ACKNOWLEDGE",expectedSequence:1,submissionKey:randomUUID(),dueAt:null};
    expect((await writeCase(ack)).status).toBe(409);
    const decide={action:"DECIDE",rehearsalId:rehearsal.id,evidenceDigest:snapshot.evidenceDigest,decision:"ACKNOWLEDGE_SIMULATION",submissionKey:randomUUID(),reason,confirmed:true};
    expect((await writeSim(decide)).status).toBe(409);
    await expect(db.$executeRaw`INSERT INTO "CommercialAccountingCorrectionRehearsalDecision" ("rehearsalId","submissionKey","evidenceDigest","decision","reason","actorIdentityId","actorMembershipId")
      VALUES (${rehearsal.id}::uuid,${randomUUID()}::uuid,${snapshot.evidenceDigest},'ACKNOWLEDGE_SIMULATION','Self review',${owner.platformIdentityId}::uuid,${owner.platformMembershipId}::uuid)`).rejects.toThrow();
    const decision=await data<{id:string}>(await writeSim(decide,"case-independent"),200);
    expect(await data(await writeSim(decide,"case-independent"),200)).toEqual(decision);
    const another=await data<{id:string}>(await writeSim({...prepare,submissionKey:randomUUID()}),200);
    await data(await writeCase(follow),200);
    expect((await writeSim({...decide,rehearsalId:another.id,submissionKey:randomUUID()},"case-independent")).status).toBe(409);
    await data(await writeSim({...decide,rehearsalId:another.id,decision:"RETURN_FOR_FOLLOWUP",submissionKey:randomUUID()},"case-independent"),200);
    const tracked=await data<{id:string}>(await writeCase({...ack,expectedSequence:2,submissionKey:randomUUID()}),200);
    expect(await data(await readCase(),200)).toMatchObject({latest:{id:tracked.id,state:"ACKNOWLEDGED"},source:{active:true,flags:["AMOUNT_MISMATCH"]},sourceResolved:false});
    const rehearsalCsv=await readSim("&mode=record&rehearsalId="+rehearsal.id+"&format=csv");
    expect(rehearsalCsv.status).toBe(200);const rehearsalText=await rehearsalCsv.text();expect(rehearsalText).not.toContain("PRIVATE-CASE");
    expect(await db.$queryRaw`SELECT "metadata" FROM "PlatformAuditEvent" WHERE "entityId"=${rehearsal.id}::uuid AND "action"='accounting.correction.rehearsal.exported'`)
      .toEqual([{metadata:expect.objectContaining({sha256:createHash("sha256").update(rehearsalText).digest("hex"),executionEnabled:false})}]);
    await expect(db.$executeRaw`DELETE FROM "CommercialAccountingExceptionCaseEvent" WHERE "id"=${tracked.id}::uuid`).rejects.toThrow();
    await expect(db.$executeRaw`UPDATE "CommercialAccountingCorrectionRehearsal" SET "reason"='changed' WHERE "id"=${rehearsal.id}::uuid`).rejects.toThrow();
    expect(await db.$queryRaw`SELECT commercial_invoice_remaining(${invoice.id}::uuid)::text AS balance`).toEqual([{balance:"48500"}]);
    // Reopen the tracked exception, acknowledge a new simulation, then capture a newer exact clean comparison.
    const reopened=await data<{id:string}>(await writeCase({...assign,action:"REOPEN",expectedSequence:3,submissionKey:randomUUID()}),200);
    const method="CORRECTION_HANDOFF",rem="/api/platform/accounting/quickbooks/remediation";
    const readRem=(extra:string,actor="viewer",overrides:Record<string,string>={})=>getRemediation(req(rem+"?"+new URLSearchParams({...caseScope,ordinal:"2",...overrides})+extra,actor));
    const writeRem=(body:object,actor="case-owner",requestOrigin=origin)=>postRemediation(req(rem,actor,{...caseScope,...body},"POST",requestOrigin));
    const previewRem=()=>readRem("&mode=preview&method="+method).then(res=>data<RemediationPreview>(res,200));
    const heldRem=await previewRem();
    expect(heldRem.snapshot).toMatchObject({ready:false,caseEventId:reopened.id,blockers:expect.arrayContaining(["NEWER_STATEMENT_COMPARISON_REQUIRED","ACKNOWLEDGED_CURRENT_CASE_SIMULATION_REQUIRED"])});
    const newSimulation=await simulationPreview();
    const simAgain=await data<{id:string}>(await writeSim({...prepare,evidenceDigest:newSimulation.evidenceDigest,submissionKey:randomUUID()}),200);
    await data(await writeSim({...decide,rehearsalId:simAgain.id,evidenceDigest:newSimulation.evidenceDigest,submissionKey:randomUUID()},"case-independent"),200);
    async function recordCleanRecheck(){
      const cleanInput={...input,csv:csv.replace("USD,1200","USD,1500")};
      const clean=await data<StatementPreview>(await statementPost(cleanInput),200);
      expect(clean.exceptionCount).toBe(0);
      return data<{id:string}>(await statementPost({...cleanInput,action:"RECORD",sourceLabel:"New synthetic complete recheck",expectedDigest:clean.comparisonDigest,submissionKey:randomUUID(),reason}),200);
    }
    const handoffUrl="/api/platform/accounting/quickbooks/financial-controls?"+new URLSearchParams(scope)+"&view=handoff";
    expect(await data<FinancialControls>(await getFinancialControls(req(handoffUrl,"viewer")),200)).toMatchObject({total:1,executionEnabled:false,rows:[{correctionState:"HANDOFF_REVIEW_NEEDED",latestSimulation:{id:simAgain.id,decision:"ACKNOWLEDGE_SIMULATION",currency:"USD"}}]});
    const recoveryUrl="/api/platform/accounting/quickbooks/financial-controls?"+new URLSearchParams(scope)+"&view=recovery";
    expect(await data<FinancialControls>(await getFinancialControls(req(recoveryUrl,"viewer")),200)).toMatchObject({total:1,rows:[{triage:{recovery:true,escalation:false,flags:["HANDOFF_REVIEW_NEEDED"]}}]});
    const later=await recordCleanRecheck();
    const remPreview=await previewRem();
    expect(remPreview.snapshot).toMatchObject({ready:true,caseEventId:reopened.id,rehearsalId:simAgain.id,followupComparisonId:later.id,followupOrdinal:2,providerVerified:false,ledgerMutation:false,providerRequestsMade:false});
    expect(JSON.stringify(remPreview)).not.toContain("PRIVATE-CASE");
    expect((await readRem("&mode=preview&method="+method,"viewer",{customerAccountId:other.customerAccountId})).status).toBe(404);
    const remPrepare={action:"PREPARE",method,expectedSequence:0,evidenceDigest:remPreview.snapshot.evidenceDigest,submissionKey:randomUUID(),reason,confirmed:true};
    expect((await writeRem(remPrepare,"case-independent")).status).toBe(409);
    expect((await writeRem(remPrepare,"case-owner","https://wrong.example.test")).status).toBe(403);
    const firstPacket=await data<{id:string}>(await writeRem(remPrepare),200);
    expect(await data(await writeRem(remPrepare),200)).toEqual(firstPacket);
    expect((await writeCase({...ack,expectedSequence:4,submissionKey:randomUUID()})).status).toBe(409);
    expect((await writeSim({...prepare,evidenceDigest:(await simulationPreview()).evidenceDigest,submissionKey:randomUUID()})).status).toBe(409);
    const remDecide={action:"DECIDE",packetId:firstPacket.id,evidenceDigest:remPreview.snapshot.evidenceDigest,decision:"VERIFY_LOCAL_EVIDENCE",submissionKey:randomUUID(),reason,confirmed:true};
    expect((await writeRem(remDecide)).status).toBe(409);
    await expect(db.$executeRaw`INSERT INTO "CommercialAccountingRemediationDecision" ("packetId","submissionKey","evidenceDigest","decision","reason","actorIdentityId","actorMembershipId")
      VALUES (${firstPacket.id}::uuid,${randomUUID()}::uuid,${remPreview.snapshot.evidenceDigest},'VERIFY_LOCAL_EVIDENCE','Self review',${owner.platformIdentityId}::uuid,${owner.platformMembershipId}::uuid)`).rejects.toThrow();
    const newer=await recordCleanRecheck();
    expect((await writeRem(remDecide,"case-independent")).status).toBe(409);
    await data(await writeRem({...remDecide,decision:"RETURN_FOR_FOLLOWUP"},"case-independent"),200);
    const currentRem=await previewRem();
    expect(currentRem).toMatchObject({snapshot:{ready:true,followupComparisonId:newer.id},latest:{sequence:1,decision:"RETURN_FOR_FOLLOWUP"}});
    const packet=await data<{id:string}>(await writeRem({...remPrepare,expectedSequence:1,evidenceDigest:currentRem.snapshot.evidenceDigest,submissionKey:randomUUID()}),200);
    const verify={...remDecide,packetId:packet.id,evidenceDigest:currentRem.snapshot.evidenceDigest,submissionKey:randomUUID()};
    const verified=await data<{id:string}>(await writeRem(verify,"case-independent"),200);
    expect(await data(await writeRem(verify,"case-independent"),200)).toEqual(verified);
    const closeoutUrl="/api/platform/accounting/quickbooks/closeout?"+new URLSearchParams({...scope,month:month(-1).toISOString().slice(0,7),mode:"preview"});
    const stillOpen=await data<CloseoutPreview>(await getPeriodCloseout(req(closeoutUrl,"viewer")),200);
    expect(stillOpen.snapshot.blockers).toContainEqual({code:"ACCOUNTING_CASE_FOLLOWUP_OUTSTANDING",count:1});
    await data(await writeCase({...ack,expectedSequence:4,submissionKey:randomUUID()}),200);
    const rechecked=await data<CloseoutPreview>(await getPeriodCloseout(req(closeoutUrl,"viewer")),200);
    expect(rechecked.snapshot).toMatchObject({readiness:"READY",historicalRemediated:1,historicalOutstanding:0,openAccountingCases:0,providerVerified:false,periodLocked:false});
    expect(await data(await readCase(),200)).toMatchObject({source:{active:true,flags:["AMOUNT_MISMATCH"]},sourceResolved:false});
    expect(await data(await getFinancialControls(req(controlUrl+"&view=acknowledged","viewer")),200)).toMatchObject({total:1,rows:[{state:"ACKNOWLEDGED"}]});
    expect(await data(await readAccountingWorklist(req(sourceUrl+"&view=unassigned","viewer")),200)).toMatchObject({total:0});
    expect(await data(await readAccountingWorklist(req(sourceUrl+"&view=all","viewer")),200)).toMatchObject({total:1,rows:[{caseState:"ACKNOWLEDGED",flags:["AMOUNT_MISMATCH"]}]});
    const remCsv=await readRem("&mode=record&packetId="+packet.id+"&format=csv");
    expect(remCsv.status).toBe(200);const remText=await remCsv.text();expect(remText).not.toContain("PRIVATE-CASE");
    expect(await db.$queryRaw`SELECT "metadata" FROM "PlatformAuditEvent" WHERE "entityId"=${packet.id}::uuid AND "action"='accounting.remediation.exported'`)
      .toEqual([{metadata:expect.objectContaining({sha256:createHash("sha256").update(remText).digest("hex"),providerVerified:false})}]);
    await expect(db.$executeRaw`UPDATE "CommercialAccountingRemediationPacket" SET "reason"='changed' WHERE "id"=${packet.id}::uuid`).rejects.toThrow();
    await expect(db.$executeRaw`DELETE FROM "CommercialAccountingRemediationDecision" WHERE "id"=${verified.id}::uuid`).rejects.toThrow();
    const reportUrl="/api/platform/accounting/quickbooks/financial-controls?"+new URLSearchParams(scope);
    const controls=await data<FinancialControls>(await getFinancialControls(req(reportUrl,"viewer")),200);
    expect(controls).toMatchObject({summary:{issuedInvoices:1,statementExceptionObservations:1,recordedVerifiedRemediations:1,pendingRemediations:0},currency:[{currency:"USD",balanceCents:"48500",paymentCents:"1500"}],rows:[{remediation:{id:packet.id,decision:"VERIFY_LOCAL_EVIDENCE"},correctionState:"HISTORICAL_CASE_REVISION",latestSimulation:{id:simAgain.id,decision:"ACKNOWLEDGE_SIMULATION"}}],providerVerified:false,executionEnabled:false});
    const ctrlCsv=await getFinancialControls(req(reportUrl+"&format=csv","viewer"));expect(ctrlCsv.status).toBe(200);const ctrlText=await ctrlCsv.text();
    expect(ctrlText).not.toContain("PRIVATE-CASE");expect(await db.$queryRaw`SELECT "metadata" FROM "PlatformAuditEvent" WHERE "entityId"=${connectionId}::uuid AND "action"='accounting.financial.controls.exported'`)
      .toEqual([{metadata:expect.objectContaining({sha256:createHash("sha256").update(ctrlText).digest("hex"),providerVerified:false})}]);
    expect((await getFinancialControls(req(reportUrl,"customer-viewer"))).status).toBe(403);
    // A later comparison makes a previously verified packet historical again, even if the amounts are unchanged.
    await recordCleanRecheck();
    const changed=await data<CloseoutPreview>(await getPeriodCloseout(req(closeoutUrl,"viewer")),200);
    expect(changed.snapshot).toMatchObject({readiness:"HELD",historicalRemediated:0,historicalOutstanding:1});
    expect(await db.$queryRaw`SELECT commercial_invoice_remaining(${invoice.id}::uuid)::text AS balance`).toEqual([{balance:"48500"}]);
    // A no-invoice customer-export case remains visible after the source job leaves the active queue.
    const jobId=randomUUID();
    await db.$executeRaw`INSERT INTO "CommercialAccountingSyncJob" ("id","connectionId","operation","sourceKey","status") VALUES (${jobId}::uuid,${connectionId}::uuid,'CUSTOMER_EXPORT',${other.customerAccountId},'FAILED')`;
    const jobScope={connectionId,customerAccountId:other.customerAccountId,sourceKind:"CUSTOMER_EXPORT",sourceId:jobId,ordinal:0};
    const job=await data<CaseDetail>(await getCases(req(cases+"?"+new URLSearchParams({...jobScope,ordinal:"0",mode:"detail"}),"viewer")),200);
    await data(await postCases(req(cases,"case-owner",{...assign,...jobScope,sourceDigest:job.source.sourceDigest,submissionKey:randomUUID()})),200);
    const escalate={...assign,...jobScope,action:"ESCALATE",priority:"URGENT",expectedSequence:1,sourceDigest:job.source.sourceDigest,submissionKey:randomUUID()};
    expect((await postCases(req(cases,"viewer",escalate))).status).toBe(403);
    await data(await postCases(req(cases,"case-independent",escalate)),200);
    const escalationUrl="/api/platform/accounting/quickbooks/financial-controls?"+new URLSearchParams({connectionId,customerAccountId:other.customerAccountId,view:"escalation"});
    expect(await data<FinancialControls>(await getFinancialControls(req(escalationUrl,"viewer")),200)).toMatchObject({total:1,summary:{urgentCases:1,escalationCases:1},rows:[{sourceId:jobId,priority:"URGENT",triage:{escalation:true,flags:["HIGH_PRIORITY"]}}],ledgerMutation:false,executionEnabled:false});
    const ownerUrl=escalationUrl+"&ownerMembershipId="+owner.platformMembershipId;
    const owned=await data<FinancialControls>(await getFinancialControls(req(ownerUrl,"viewer")),200);
    expect(owned).toMatchObject({total:1,ownerMembershipId:owner.platformMembershipId,ownerWorkload:[{ownerMembershipId:owner.platformMembershipId,
      open:1,urgent:1,overdue:0,reassignmentRequired:0}],rows:[{sourceId:jobId,ownerMembershipId:owner.platformMembershipId}]});
    const unowned=await data<FinancialControls>(await getFinancialControls(req(escalationUrl+"&ownerMembershipId="+randomUUID(),"viewer")),200);
    expect(unowned).toMatchObject({total:0,summary:{urgentCases:1},ownerWorkload:owned.ownerWorkload,rows:[]});
    expect(unowned.evidenceDigest).not.toBe(owned.evidenceDigest);
    expect((await getFinancialControls(req(ownerUrl,"customer-viewer"))).status).toBe(403);
    await db.$executeRaw`UPDATE "PlatformMembership" SET "status"='INACTIVE' WHERE "id"=${owner.platformMembershipId}::uuid`;
    try{
      expect(await data<FinancialControls>(await getFinancialControls(req(escalationUrl,"viewer")),200)).toMatchObject({summary:{ownerReassignment:1},ownerWorkload:[{ownerMembershipId:owner.platformMembershipId,reassignmentRequired:1}],rows:[{sourceId:jobId,triage:{intent:"REASSIGN",rank:0}}]});
    }finally{await db.$executeRaw`UPDATE "PlatformMembership" SET "status"='ACTIVE' WHERE "id"=${owner.platformMembershipId}::uuid`;}
    const escalationCsv=await getFinancialControls(req(ownerUrl+"&format=csv","viewer"));
    expect(escalationCsv.status).toBe(200);const ownerCsv=await escalationCsv.text();
    expect(ownerCsv).toContain("HIGH_PRIORITY");expect(ownerCsv).toContain("Open case workload by owner");
    expect(await db.$queryRaw`SELECT "metadata" FROM "PlatformAuditEvent" WHERE "entityId"=${connectionId}::uuid AND "action"='accounting.financial.controls.exported' AND "metadata"->>'ownerMembershipId'=${owner.platformMembershipId}`)
      .toEqual([{metadata:expect.objectContaining({sha256:createHash("sha256").update(ownerCsv).digest("hex"),ownerMembershipId:owner.platformMembershipId,rowCount:1})}]);
    await db.$executeRaw`UPDATE "CommercialAccountingSyncJob" SET "status"='CANCELLED' WHERE "id"=${jobId}::uuid`;
    expect(await data(await getCases(req(cases+"?connectionId="+connectionId+"&mode=register&view=open","viewer")),200)).toMatchObject({total:1,rows:[{sourceId:jobId,ordinal:0}]});
    const caseCsv=await getCases(req(cases+"?connectionId="+connectionId+"&mode=register&view=all&format=csv","viewer"));
    expect(caseCsv.status).toBe(200);expect(await caseCsv.text()).toContain(jobId);
    const jobRemQuery=new URLSearchParams({...jobScope,ordinal:"0",mode:"preview",method:"EXPORT_RECOVERY"}).toString();
    const jobHeld=await data<RemediationPreview>(await getRemediation(req(rem+"?"+jobRemQuery,"viewer")),200);
    expect(jobHeld.snapshot).toMatchObject({ready:false,blockers:["SUCCESSFUL_CUSTOMER_EXPORT_AND_MAPPING_REQUIRED"]});
    await db.$executeRaw`INSERT INTO "CommercialAccountingCustomerMap" ("connectionId","customerAccountId","externalCustomerId") VALUES (${connectionId}::uuid,${other.customerAccountId}::uuid,'PRIVATE-JOB-C')`;
    await db.$executeRaw`UPDATE "CommercialAccountingSyncJob" SET "status"='SUCCEEDED' WHERE "id"=${jobId}::uuid`;
    const jobReady=await data<RemediationPreview>(await getRemediation(req(rem+"?"+jobRemQuery,"viewer")),200);
    expect(jobReady.snapshot).toMatchObject({ready:true,method:"EXPORT_RECOVERY",providerVerified:false});
    const jobPacket=await data<{id:string}>(await postRemediation(req(rem,"case-owner",{...jobScope,...remPrepare,method:"EXPORT_RECOVERY",evidenceDigest:jobReady.snapshot.evidenceDigest,submissionKey:randomUUID()})),200);
    await data(await postRemediation(req(rem,"case-independent",{...jobScope,...verify,packetId:jobPacket.id,evidenceDigest:jobReady.snapshot.evidenceDigest,submissionKey:randomUUID()})),200);
    const jobFresh=await data<CaseDetail>(await getCases(req(cases+"?"+new URLSearchParams({...jobScope,ordinal:"0",mode:"detail"}),"viewer")),200);
    expect(jobFresh.source.active).toBe(false);
    await data(await postCases(req(cases,"case-owner",{...assign,...jobScope,action:"ACKNOWLEDGE",expectedSequence:2,priority:"URGENT",dueAt:null,sourceDigest:jobFresh.source.sourceDigest,submissionKey:randomUUID()})),200);

    // Invoice export recovery follows the same durable queue, even without an initial mapping.
    const invoiceExport=await service.createDraftInvoice(reviewer,{subscriptionId:other.subscriptionId,periodStartsAt:month(-2),reason});
    await service.transitionInvoice(reviewer,{invoiceId:invoiceExport.id,action:"ISSUE",expectedStatus:"DRAFT",dueAt:new Date(Date.now()+864000000),reason});
    const invoiceJob=randomUUID(),productionJob=randomUUID();
    await db.$executeRaw`INSERT INTO "CommercialAccountingSyncJob" ("id","connectionId","operation","sourceKey","status")
      VALUES (${invoiceJob}::uuid,${connectionId}::uuid,'INVOICE_EXPORT',${invoiceExport.id},'FAILED'),
        (${productionJob}::uuid,${production}::uuid,'INVOICE_EXPORT',${invoiceExport.id},'FAILED')`;
    const invScope={connectionId,customerAccountId:other.customerAccountId,sourceKind:"INVOICE_EXPORT",sourceId:invoiceJob,ordinal:0};
    const invRead=(overrides:Record<string,string>={})=>getCases(req(cases+"?"+new URLSearchParams({...invScope,ordinal:"0",mode:"detail",...overrides}),"viewer"));
    const invPreview=()=>getRemediation(req(rem+"?"+new URLSearchParams({...invScope,ordinal:"0",mode:"preview",method:"EXPORT_RECOVERY"}),"viewer"));
    const invWork=(kind:string)=>readAccountingWorklist(req("/api/platform/accounting/quickbooks/worklist?"+new URLSearchParams({connectionId,customerAccountId:other.customerAccountId,kind,view:"all"}),"viewer"));
    expect(await data(await invWork("invoice-exports"),200)).toMatchObject({total:1,invoiceExportExceptions:1,customerExportExceptions:0,rows:[{kind:"INVOICE_EXPORT",jobId:invoiceJob,invoiceId:invoiceExport.id,flags:["INVOICE_EXPORT_NEEDS_REVIEW"]}]});
    expect(await data(await invWork("customer-exports"),200)).toMatchObject({total:0});
    expect((await invRead({customerAccountId:first.customerAccountId})).status).toBe(404);
    expect((await invRead({connectionId:production,sourceId:productionJob})).status).toBe(404);
    const initialInvoice=await data<CaseDetail>(await invRead(),200);
    const invAssign={...assign,...invScope,sourceDigest:initialInvoice.source.sourceDigest,submissionKey:randomUUID()};
    expect((await postCases(req(cases,"viewer",invAssign))).status).toBe(403);
    const assignedInvoice=await data<{id:string}>(await postCases(req(cases,"case-owner",invAssign)),200);
    expect(await data(await postCases(req(cases,"case-owner",invAssign)),200)).toEqual(assignedInvoice);
    await expect(db.$executeRaw`INSERT INTO "CommercialAccountingExceptionCaseEvent"
      ("connectionId","customerAccountId","sourceKind","sourceId","rowOrdinal","sequence","sourceDigest","submissionKey","action","state","ownerIdentityId","ownerMembershipId","priority","dueAt","reason","actorIdentityId","actorMembershipId")
      SELECT "connectionId",${first.customerAccountId}::uuid,"sourceKind","sourceId","rowOrdinal",2,"sourceDigest",${randomUUID()}::uuid,'FOLLOW_UP',"state","ownerIdentityId","ownerMembershipId","priority","dueAt","reason","actorIdentityId","actorMembershipId"
      FROM "CommercialAccountingExceptionCaseEvent" WHERE "id"=${assignedInvoice.id}::uuid`).rejects.toThrow();

    expect(await data<RemediationPreview>(await invPreview(),200)).toMatchObject({snapshot:{ready:false,blockers:["SUCCESSFUL_INVOICE_EXPORT_AND_MAPPINGS_REQUIRED"]}});
    await db.$executeRaw`UPDATE "CommercialAccountingSyncJob" SET "status"='PROCESSING',"leaseExpiresAt"=CURRENT_TIMESTAMP-interval '1 minute' WHERE "id"=${invoiceJob}::uuid`;
    expect(await data(await invWork("invoice-exports"),200)).toMatchObject({total:1,rows:[{jobId:invoiceJob,flags:["INVOICE_EXPORT_LEASE_EXPIRED"],overdue:true}]});
    await db.$executeRaw`UPDATE "CommercialAccountingSyncJob" SET "status"='SUCCEEDED',"leaseExpiresAt"=NULL WHERE "id"=${invoiceJob}::uuid`;
    expect(await data(await invWork("invoice-exports"),200)).toMatchObject({rows:[{flags:["INVOICE_EXPORT_SUCCESS_WITHOUT_MAPPING"]}]});
    await db.$executeRaw`INSERT INTO "CommercialAccountingInvoiceMap" ("connectionId","invoiceId","externalInvoiceId") VALUES (${connectionId}::uuid,${invoiceExport.id}::uuid,'PRIVATE-INVOICE-RECOVERY')`;
    expect(await data(await invWork("invoice-exports"),200)).toMatchObject({total:0});
    const invReady=await data<RemediationPreview>(await invPreview(),200);
    expect(invReady.snapshot).toMatchObject({ready:true,method:"EXPORT_RECOVERY",providerVerified:false});
    const invPacket=await data<{id:string}>(await postRemediation(req(rem,"case-owner",{...invScope,...remPrepare,method:"EXPORT_RECOVERY",evidenceDigest:invReady.snapshot.evidenceDigest,submissionKey:randomUUID()})),200);
    const invVerify={...invScope,...verify,packetId:invPacket.id,evidenceDigest:invReady.snapshot.evidenceDigest,submissionKey:randomUUID()};
    expect((await postRemediation(req(rem,"case-owner",invVerify))).status).toBe(409);
    // A change in the exact job invalidates the prepared local evidence, even if still successful.
    await db.$executeRaw`UPDATE "CommercialAccountingSyncJob" SET "attemptCount"="attemptCount"+1 WHERE "id"=${invoiceJob}::uuid`;
    expect((await postRemediation(req(rem,"case-independent",invVerify))).status).toBe(409);
    await data(await postRemediation(req(rem,"case-independent",{...invVerify,decision:"RETURN_FOR_FOLLOWUP",submissionKey:randomUUID()})),200);
    const invRecheck=await data<RemediationPreview>(await invPreview(),200);
    const invNewPacket=await data<{id:string}>(await postRemediation(req(rem,"case-owner",{...invScope,...remPrepare,expectedSequence:1,method:"EXPORT_RECOVERY",evidenceDigest:invRecheck.snapshot.evidenceDigest,submissionKey:randomUUID()})),200);
    await data(await postRemediation(req(rem,"case-independent",{...invVerify,packetId:invNewPacket.id,evidenceDigest:invRecheck.snapshot.evidenceDigest,submissionKey:randomUUID()})),200);
    const invFresh=await data<CaseDetail>(await invRead(),200);
    await data(await postCases(req(cases,"case-owner",{...invAssign,action:"ACKNOWLEDGE",expectedSequence:1,dueAt:null,sourceDigest:invFresh.source.sourceDigest,submissionKey:randomUUID()})),200);
    expect(await data(await invRead(),200)).toMatchObject({latest:{state:"ACKNOWLEDGED"},source:{active:false},sourceResolved:false});
    expect(await db.$queryRaw`SELECT commercial_invoice_remaining(${invoiceExport.id}::uuid)::text AS balance`).toEqual([{balance:"50000"}]);


  });

  it("manages internal collection follow-up using immutable exact-balance reviews without sending or changing access", async () => {
    const first=await customer(),other=await customer();
    const inv=await service.createDraftInvoice(reviewer,{subscriptionId:first.subscriptionId,periodStartsAt:month(-2),reason});
    const draft=await service.createDraftInvoice(reviewer,{subscriptionId:first.subscriptionId,periodStartsAt:month(-1),reason});
    const unrelated=await service.createDraftInvoice(reviewer,{subscriptionId:other.subscriptionId,periodStartsAt:month(-2),reason});
    for(const invoice of [inv,unrelated]) await service.transitionInvoice(reviewer,{invoiceId:invoice.id,action:"ISSUE",expectedStatus:"DRAFT",dueAt:new Date(Date.now()+864000000),reason});
    const operator=await platformActor("collection-reviewer",["platform.subscription.read","platform.subscription.manage"]);
    const roleId=randomUUID();
    await db.$executeRaw`INSERT INTO "PlatformRole" ("id","name","updatedAt") VALUES (${roleId}::uuid,${roleId},CURRENT_TIMESTAMP)`;
    await db.$executeRaw`INSERT INTO "PlatformMembershipRole" ("membershipId","roleId") VALUES (${operator.platformMembershipId}::uuid,${roleId}::uuid)`;
    for(const permission of operator.grants) await db.$executeRaw`INSERT INTO "PlatformRolePermission" ("roleId","permissionId") SELECT ${roleId}::uuid,"id" FROM "PlatformPermission" WHERE "key"=${permission}`;
    const peer=await platformActor("collection-peer",["platform.subscription.read","platform.subscription.manage"]);
    await db.$executeRaw`INSERT INTO "PlatformMembershipRole" ("membershipId","roleId") VALUES (${peer.platformMembershipId}::uuid,${roleId}::uuid)`;
    const base="/api/platform/invoices/collections",scope="customerAccountId="+first.customerAccountId;
    const read=(query=scope+"&view=outstanding",actor="viewer")=>readCollectionQueue(req(base+"?"+query,actor));
    const write=(body:object,actor="collection-reviewer",requestOrigin=origin)=>postCollectionReview(req(base,actor,body,"POST",requestOrigin));
    expect((await read()).headers.get("cache-control")).toBe("private, no-store");
    const initial=await data<CollectionReport>(await read(),200);
    expect(initial).toMatchObject({total:1,rows:[{id:inv.id,balanceCents:"50000",state:"CURRENT"}]});
    expect(JSON.stringify(initial)).not.toContain(draft.id);
    expect(JSON.stringify(initial)).not.toContain(unrelated.id);
    expect((await read(scope,"customer-viewer")).status).toBe(403);
    expect((await read(scope,"not-signed-in")).status).toBe(401);
    expect((await read(scope+"&view=outstanding&view=history")).status).toBe(400);
    expect((await read(scope+"&format=csv&page=1")).status).toBe(400);
    const body={invoiceId:inv.id,expectedSequence:0,snapshotHash:initial.rows[0].snapshotHash,submissionKey:randomUUID(),
      disposition:"DISPUTE_REVIEW",followUpAt:new Date(Date.now()+3600000).toISOString(),reason:"Internal review only"};
    expect((await write(body,"viewer")).status).toBe(403);
    expect((await write(body,"collection-reviewer","https://wrong.example.test")).status).toBe(403);
    expect((await write({...body,followUpAt:new Date(Date.now()-1000).toISOString()})).status).toBe(409);
    expect((await write({...body,ownerMembershipId:platformActors.get("viewer")!.platformMembershipId})).status).toBe(409);
    await expect(db.$executeRaw`INSERT INTO "CommercialInvoiceCollectionReview"
      ("invoiceId","sequence","snapshotHash","submissionKey","disposition","followUpAt","reason","actorIdentityId","actorMembershipId","ownerMembershipId")
      VALUES (${inv.id}::uuid,1,${body.snapshotHash},${randomUUID()}::uuid,'DISPUTE_REVIEW',${new Date(body.followUpAt)},${body.reason},
      ${operator.platformIdentityId}::uuid,${operator.platformMembershipId}::uuid,${platformActors.get("viewer")!.platformMembershipId}::uuid)`).rejects.toThrow("Eligible collection owner required");
    const savingManager=await data<CollectionHistory>(await read("invoiceId="+inv.id,"collection-reviewer"),200);
    expect(savingManager.ownerOptions).toEqual(expect.arrayContaining([expect.objectContaining({id:operator.platformMembershipId}),expect.objectContaining({id:peer.platformMembershipId})]));
    const saved=await data<{id:string;sequence:number}>(await write(body),200);
    expect(saved.sequence).toBe(1);
    expect(await data(await write(body),200)).toEqual(saved);
    expect((await write({...body,reason:"Conflicting replay"})).status).toBe(409);
    expect((await write({...body,submissionKey:randomUUID()})).status).toBe(409);
    expect(await data(await read(scope+"&view=scheduled"),200)).toMatchObject({total:1,rows:[{state:"SCHEDULED"}]});
    const history=await data<CollectionHistory>(await read("invoiceId="+inv.id),200);
    expect(history.rows).toMatchObject([{id:saved.id,actorMembershipId:operator.platformMembershipId,ownerMembershipId:operator.platformMembershipId,ownerEligible:true,reason:body.reason}]);
    expect(history.ownerOptions).toEqual([]);
    expect(await data(await read(scope+"&view=scheduled&focus=mine","collection-reviewer"),200)).toMatchObject({total:1});
    expect(await data(await read(scope+"&view=scheduled&focus=mine","collection-peer"),200)).toMatchObject({total:0});
    expect(await data(await read(scope+"&view=outstanding&focus=unassigned"),200)).toMatchObject({total:0});
    expect((await write({...body,ownerMembershipId:peer.platformMembershipId})).status).toBe(409);
    await expect(db.$executeRaw`UPDATE "CommercialInvoiceCollectionReview" SET "reason"='mutated' WHERE "id"=${saved.id}::uuid`).rejects.toThrow();
    await expect(db.$executeRaw`DELETE FROM "CommercialInvoiceCollectionReview" WHERE "id"=${saved.id}::uuid`).rejects.toThrow();
    const payment=await service.recordInvoicePayment(reviewer,{invoiceId:inv.id,amountCents:50000,method:"ACH",receivedAt:new Date(Date.now()-5000),reference:"collection-private-payment",reason});
    expect(await data(await read(scope+"&view=attention"),200)).toMatchObject({total:0});
    expect(await data(await read(scope+"&view=history"),200)).toMatchObject({total:1,rows:[{state:"NO_BALANCE",balanceCents:"0"}]});
    expect(await data(await write(body),200)).toEqual(saved);
    expect((await write({...body,expectedSequence:1,submissionKey:randomUUID()})).status).toBe(409);
    await service.reverseInvoicePayment(reviewer,{paymentId:payment.id,reason});
    const reopened=await data<CollectionReport>(await read(scope+"&view=attention"),200);
    expect(reopened).toMatchObject({total:1,rows:[{state:"EVIDENCE_CHANGED",balanceCents:"50000"}]});
    expect(reopened.rows[0].snapshotHash).not.toBe(initial.rows[0].snapshotHash);
    expect((await write({...body,expectedSequence:1,submissionKey:randomUUID()})).status).toBe(409);
    expect(await data(await write({...body,expectedSequence:1,submissionKey:randomUUID(),snapshotHash:reopened.rows[0].snapshotHash,ownerMembershipId:peer.platformMembershipId}),200)).toMatchObject({sequence:2});
    expect(await data(await read(scope+"&view=scheduled&focus=mine","collection-peer"),200)).toMatchObject({total:1});
    expect(await data(await read(scope+"&view=scheduled&focus=mine","collection-reviewer"),200)).toMatchObject({total:0});
    await db.$executeRaw`DELETE FROM "PlatformMembershipRole" WHERE "membershipId"=${peer.platformMembershipId}::uuid AND "roleId"=${roleId}::uuid`;
    expect(await data(await read(scope+"&view=attention&focus=unassigned"),200)).toMatchObject({total:1,rows:[{state:"OWNER_UNAVAILABLE",latestReview:{ownerMembershipId:peer.platformMembershipId,ownerEligible:false}}]});
    const older=await data<CollectionHistory>(await read("invoiceId="+inv.id+"&before=2"),200);
    expect(older.rows).toMatchObject([{id:saved.id,ownerMembershipId:operator.platformMembershipId}]);
    const csvResponse=await read(scope+"&view=history&format=csv");
    expect(csvResponse.status).toBe(200);
    const csv=await csvResponse.text();
    expect(csv).toContain("DISPUTE_REVIEW");
    expect(csv).toContain("collection-peer");
    expect(csv).not.toContain(body.reason);
    expect(csv).not.toContain("collection-private-payment");
    const audits=await db.$queryRaw<{action:string}[]>`SELECT "action" FROM "PlatformAuditEvent" WHERE ("entityId"=${inv.id}::uuid AND "action"='billing.invoice.collection_review.recorded') OR ("entityId"=${first.customerAccountId}::uuid AND "action"='billing.invoice.collection_export.downloaded')`;
    expect(audits).toHaveLength(3);
  });

  it("ties out exact sandbox mappings, records revision-bound review history, rejects stale evidence and audits exports", async () => {
    const first = await customer(), other = await customer();
    const inv = await service.createDraftInvoice(reviewer,{subscriptionId:first.subscriptionId,periodStartsAt:month(-2),reason});
    const draft = await service.createDraftInvoice(reviewer,{subscriptionId:first.subscriptionId,periodStartsAt:month(-1),reason});
    const unrelated = await service.createDraftInvoice(reviewer,{subscriptionId:other.subscriptionId,periodStartsAt:month(-2),reason});
    for (const invoice of [inv, unrelated]) await service.transitionInvoice(reviewer,{invoiceId:invoice.id,action:"ISSUE",expectedStatus:"DRAFT",dueAt:new Date(Date.now()+864000000),reason});
    const sandbox=randomUUID(), second=randomUUID(), production=randomUUID();
    for(const [connection,environment] of [[sandbox,"SANDBOX"],[second,"SANDBOX"],[production,"PRODUCTION"]]){
      await db.$executeRaw`INSERT INTO "CommercialAccountingConnection" ("id","provider","environment","realmId")
        VALUES (${connection}::uuid,'QUICKBOOKS_ONLINE',${environment},${randomUUID()})`;
    }
    const externalCustomer="private-customer-"+randomUUID(), externalInvoice="private-invoice-"+randomUUID();
    await db.$executeRaw`INSERT INTO "CommercialAccountingCustomerMap" ("connectionId","customerAccountId","externalCustomerId")
      VALUES (${sandbox}::uuid,${first.customerAccountId}::uuid,${externalCustomer}),(${second}::uuid,${other.customerAccountId}::uuid,${randomUUID()})`;
    await db.$executeRaw`INSERT INTO "CommercialAccountingInvoiceMap" ("connectionId","invoiceId","externalInvoiceId")
      VALUES (${sandbox}::uuid,${inv.id}::uuid,${externalInvoice}),(${second}::uuid,${unrelated.id}::uuid,${randomUUID()})`;
    const payment=await service.recordInvoicePayment(reviewer,{invoiceId:inv.id,amountCents:2000,method:"ACH",receivedAt:new Date(Date.now()-5000),reference:"private-payment",reason});
    const unlinked=await service.recordInvoicePayment(reviewer,{invoiceId:inv.id,amountCents:1500,method:"ACH",receivedAt:new Date(Date.now()-5000),reference:"private-unmapped",reason});
    const credit=await service.recordInvoiceCredit(reviewer,{invoiceId:inv.id,amountCents:400,reference:"private-credit",reason});
    // Historical inconsistency fixture: reverse a local-only entry, then associate an accounting mapping.
    await service.reverseInvoicePayment(reviewer,{paymentId:payment.id,reason});
    await db.$executeRaw`INSERT INTO "CommercialAccountingPaymentMap" ("connectionId","paymentId","externalPaymentId","externalInvoiceId")
      VALUES (${sandbox}::uuid,${payment.id}::uuid,'private-mapped-payment',${externalInvoice})`;
    await db.$executeRaw`INSERT INTO "CommercialAccountingSyncJob" ("connectionId","operation","sourceKey","status")
      VALUES (${sandbox}::uuid,'INVOICE_EXPORT',${inv.id},'REVIEW_REQUIRED')`;
    const operator=await platformActor("accounting-local-reviewer",["platform.subscription.read","platform.subscription.manage"]);
    const roleId=randomUUID();
    await db.$executeRaw`INSERT INTO "PlatformRole" ("id","name","updatedAt") VALUES (${roleId}::uuid,${roleId},CURRENT_TIMESTAMP)`;
    await db.$executeRaw`INSERT INTO "PlatformMembershipRole" ("membershipId","roleId") VALUES (${operator.platformMembershipId}::uuid,${roleId}::uuid)`;
    for(const permission of operator.grants) await db.$executeRaw`INSERT INTO "PlatformRolePermission" ("roleId","permissionId")
      SELECT ${roleId}::uuid,"id" FROM "PlatformPermission" WHERE "key"=${permission}`;
    const base="/api/platform/accounting/quickbooks/reconciliation";
    const read=(extra="",actor="viewer",connection=sandbox)=>readLocalAccounting(req(base+"?connectionId="+connection+extra,actor));
    const submitted=await read("&view=all");
    expect(submitted.headers.get("cache-control")).toBe("private, no-store");
    const report=await data<ReconciliationReport>(submitted,200);
    expect(report).toMatchObject({providerVerified:false,candidateCount:1,attentionCount:1,total:1,rows:[{
      id:inv.id,paymentCents:"1500",mappedPaymentCents:"0",creditCents:"400",mappedCreditCents:"0",balanceCents:"48100",
      unmappedPayments:1,reversedMappedPayments:1,flags:expect.arrayContaining(["LOCAL_PAYMENT_UNMAPPED","MAPPED_PAYMENT_REVERSED_LOCALLY","INVOICE_EXPORT_NEEDS_REVIEW"])
    }]});
    expect(JSON.stringify(report)).not.toContain("private-");
    expect(JSON.stringify(report)).not.toContain(draft.id);
    expect(JSON.stringify(report)).not.toContain(unrelated.id);
    expect(await data(await read("&view=all&customerAccountId="+other.customerAccountId),200)).toMatchObject({total:0});
    expect(await data(await read("&view=all","viewer",second),200)).toMatchObject({total:1,rows:[{id:unrelated.id}]});
    expect((await read("","viewer",production)).status).toBe(404);
    expect((await read("","customer-viewer")).status).toBe(403);
    expect((await read("","not-signed-in")).status).toBe(401);
    expect((await read("&view=all&view=attention")).status).toBe(400);
    expect((await read("&format=csv&page=1")).status).toBe(400);
    const input={connectionId:sandbox,invoiceId:inv.id,snapshotHash:report.rows[0].snapshotHash,expectedSequence:0,submissionKey:randomUUID(),
      disposition:"FOLLOW_UP",followUpAt:new Date(Date.now()+3600000).toISOString(),reason:"Review local accounting discrepancy"};
    const post=(body:object,actor="accounting-local-reviewer",requestOrigin=origin)=>recordLocalAccounting(req(base,actor,body,"POST",requestOrigin));
    expect((await post(input,"viewer")).status).toBe(403);
    expect((await post(input,"accounting-local-reviewer","https://wrong.example.test")).status).toBe(403);
    expect((await post({...input,connectionId:second})).status).toBe(404);
    expect((await post({...input,followUpAt:new Date(Date.now()-10000).toISOString()})).status).toBe(409);
    const saved=await data<{id:string;sequence:number}>(await post(input),200);
    expect(saved.sequence).toBe(1);
    expect(await data(await post(input),200)).toEqual(saved);
    expect((await post({...input,reason:"Conflicting reuse"})).status).toBe(409);
    expect((await post({...input,submissionKey:randomUUID()})).status).toBe(409);
    expect(await data(await read("&view=follow-up"),200)).toMatchObject({total:1,rows:[{reviewState:"FOLLOW_UP",flags:report.rows[0].flags}]});
    const history=await data(await read("&invoiceId="+inv.id),200);
    expect(history).toMatchObject({rows:[{id:saved.id,actorIdentityId:operator.platformIdentityId,actorMembershipId:operator.platformMembershipId,reason:input.reason}],nextBefore:null});
    expect((await read("&invoiceId="+unrelated.id)).status).toBe(404);
    await expect(db.$executeRaw`UPDATE "CommercialAccountingReconciliationReview" SET "reason"='mutated' WHERE "id"=${saved.id}::uuid`).rejects.toThrow();
    await expect(db.$executeRaw`DELETE FROM "CommercialAccountingReconciliationReview" WHERE "id"=${saved.id}::uuid`).rejects.toThrow();
    await service.reverseInvoiceCredit(reviewer,{creditId:credit.id,reason});
    await db.$executeRaw`INSERT INTO "CommercialAccountingCreditMap" ("connectionId","creditId","externalCreditMemoId")
      VALUES (${sandbox}::uuid,${credit.id}::uuid,'private-mapped-credit')`;
    const changed=await data<ReconciliationReport>(await read("&view=follow-up"),200);
    expect(changed.rows[0]).toMatchObject({reviewState:"STALE",reversedMappedCredits:1,creditCents:"0",balanceCents:"48500"});
    expect(changed.rows[0].flags).toContain("MAPPED_CREDIT_REVERSED_LOCALLY");
    expect((await post({...input,expectedSequence:1,submissionKey:randomUUID()})).status).toBe(409);
    expect(await data(await post({...input,expectedSequence:1,submissionKey:randomUUID(),snapshotHash:changed.rows[0].snapshotHash,
      disposition:"OBSERVED",followUpAt:null}),200)).toMatchObject({sequence:2});
    expect(await data(await read("&view=attention"),200)).toMatchObject({total:1,rows:[{reviewState:"OBSERVED"}]});
    expect(await data(await read("&view=follow-up"),200)).toMatchObject({total:0});
    const older=await data(await read("&invoiceId="+inv.id+"&before=2"),200);
    expect(older).toMatchObject({rows:[{id:saved.id,sequence:1}]});
    // An audited export contains all filtered rows, never provider identifiers, receipt references or review notes.
    const download=await read("&view=all&format=csv&customerAccountId="+first.customerAccountId);
    expect(download.status).toBe(200);
    const csv=await download.text();
    expect(csv).toContain(inv.id); expect(csv).not.toContain(unrelated.id); expect(csv).not.toContain("private-");
    expect(csv).not.toContain(input.reason); expect(csv).not.toContain(unlinked.id);
    const audit=await db.$queryRaw<{metadata:Record<string,unknown>}[]>`SELECT "metadata" FROM "PlatformAuditEvent"
      WHERE "action"='accounting.reconciliation.local_export.downloaded' AND "entityId"=${sandbox}::uuid`;
    expect(audit).toEqual([{metadata:expect.objectContaining({rowCount:1,customerAccountId:first.customerAccountId,providerVerified:false,sha256:createHash("sha256").update(csv).digest("hex")})}]);
    // A customer-export job is also an explicit scope marker, without importing the mapping from another company.
    await db.$executeRaw`INSERT INTO "CommercialAccountingSyncJob" ("connectionId","operation","sourceKey","status")
      VALUES (${sandbox}::uuid,'CUSTOMER_EXPORT',${other.customerAccountId},'SUCCEEDED')`;
    const missing=await data(await read("&view=all&customerAccountId="+other.customerAccountId),200);
    expect(missing).toMatchObject({total:1,rows:[{id:unrelated.id,customerMapped:false,invoiceMapped:false,
      flags:expect.arrayContaining(["CUSTOMER_MAPPING_MISSING","INVOICE_MAPPING_MISSING","CUSTOMER_EXPORT_SUCCESS_WITHOUT_MAPPING"])}]});
    expect(await data(await read("&currency=EUR"),200)).toMatchObject({total:0,totals:[]});

  });

  it("reconciles and audits filtered platform settlement activity for one customer", async () => {
    const account = await customer();
    const other = await customer();
    const invoice = await service.createDraftInvoice(reviewer, { subscriptionId: account.subscriptionId, periodStartsAt: month(-2), reason });
    const anotherInvoice = await service.createDraftInvoice(reviewer, { subscriptionId: account.subscriptionId, periodStartsAt: month(-1), reason });
    const now = new Date();
    const receivedAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1, 23, 59));
    const receivedDay = receivedAt.toISOString().slice(0, 10);
    const today = now.toISOString().slice(0, 10);
    for (const id of [invoice.id, anotherInvoice.id]) {
      await service.transitionInvoice(reviewer, {
        invoiceId: id, action: "ISSUE", expectedStatus: "DRAFT", dueAt: new Date(now.getTime() + 864000000), reason,
      });
    }
    const payment = await service.recordInvoicePayment(reviewer, {
      invoiceId: invoice.id, amountCents: 1400, method: "ACH", receivedAt, reference: "=ACH_%_1789", reason,
    });
    const otherPayment = await service.recordInvoicePayment(reviewer, {
      invoiceId: anotherInvoice.id, amountCents: 2200, method: "ACH", receivedAt, reference: "ACH-1789", reason,
    });
    const credit = await service.recordInvoiceCredit(reviewer, {
      invoiceId: invoice.id, amountCents: 400, reference: "Credit_410", reason,
    });
    await service.reverseInvoicePayment(reviewer, { paymentId: payment.id, reason });

    const read = (query: string, actor = "viewer", customerAccountId = account.customerAccountId) =>
      platformActivity(req(`/api/platform/customers/${customerAccountId}/billing-activity?${query}`, actor),
        { params: Promise.resolve({ customerAccountId }) });
    const all = await read("kind=PAYMENTS");
    expect(all.headers.get("cache-control")).toBe("private, no-store");
    expect(await all.json()).toMatchObject({ customerAccountId:account.customerAccountId,filters:{kind:"PAYMENTS",status:null,currency:null,number:null,start:null,end:null,reference:null},currencies: ["USD"], data: { matchingRows:"2",pageSize:50,rows: expect.arrayContaining([
      expect.objectContaining({ id: payment.id, invoiceId: invoice.id, reference: "=ACH_%_1789", netAmountCents: 0, reversedAt: expect.any(String) }),
      expect.objectContaining({ id: otherPayment.id, invoiceId: anotherInvoice.id, netAmountCents: 2200, reversedAt: null }),
    ]) } });
    expect(await data(await read("kind=CREDITS&status=RECORDED&reference=credit_4"), 200)).toMatchObject({
      rows: [{ id: credit.id, invoiceId: invoice.id, reference: "Credit_410", netAmountCents: 400, reversedAt: null }],
    });
    const reference = new URLSearchParams({ reference: " ach_% " }).toString();
    const referenceMatches = await data<{ rows: { id: string }[] }>(await read("kind=PAYMENTS&" + reference), 200);
    expect(referenceMatches.rows.map(row => row.id)).toEqual([payment.id]);
    const customerResult = await data<{ rows: Record<string, unknown>[] }>(await clientHistory(req(
      "/api/billing/history?kind=PAYMENTS", account.customerAccountId,
    )), 200);
    expect(customerResult.rows).toHaveLength(2);
    expect(customerResult.rows.every(row => !("reference" in row))).toBe(true);
    const clientCsv = await exportBillingHistory(req("/api/billing/history/export?kind=PAYMENTS", account.customerAccountId));
    expect(clientCsv.status).toBe(200);
    expect(await clientCsv.text()).not.toMatch(/Reference|ACH_%_1789/);

    const query = `kind=PAYMENTS&status=REVERSED&currency=USD&number=${invoice.invoiceNumber}&start=${receivedDay}&end=${receivedDay}&${reference}`;
    const filtered = await read(query);
    expect(filtered.status).toBe(200);
    expect(await filtered.json()).toMatchObject({
      customerAccountId:account.customerAccountId,filters:{kind:"PAYMENTS",status:"REVERSED",currency:"USD",number:invoice.invoiceNumber,start:receivedDay,end:receivedDay,reference:"ach_%"},
      data: { matchingRows:"1",pageSize:50,rows: [{ id: payment.id, amountCents: 1400, netAmountCents: 0 }] },
      totals: [{ currency: "USD", transactionCount: "1", originalCents: "1400", reversedCents: "1400", netCents: "0" }],
    });
    for (const empty of [await read(query.replaceAll(receivedDay, today)), await read(query, "viewer", other.customerAccountId)]) {
      expect(await empty.json()).toMatchObject({ data: { rows: [] }, totals: [] });
    }
    expect((await read(query, "customer-viewer")).status).toBe(403);
    expect((await read(query, account.customerAccountId)).status).toBe(401);
    expect((await read(query, "viewer", randomUUID())).status).toBe(404);
    expect((await read(query + "&page=1&format=csv")).status).toBe(422);
    expect((await read(query + "&currency=CAD")).status).toBe(422);
    expect((await read(query + "&format=csv&format=totals-csv")).status).toBe(422);
    expect(await data(await read(query+"&page=100"),200)).toMatchObject({page:100,pageSize:50,matchingRows:"1",rows:[]});

    const audit = () => db.$queryRaw`
      SELECT "actorIdentityId", "metadata" FROM "PlatformAuditEvent"
      WHERE "entityId" = ${account.customerAccountId}::uuid AND "action" = 'billing.activity.exported'
    `;
    expect(await audit()).toEqual([]);
    const exported = await read(query + "&format=csv");
    expect(exported.status).toBe(200);
    const csv = await exported.text();
    expect(csv.trimEnd().split("\r\n")).toHaveLength(2);
    expect(csv).toContain('"1400","0","Reversed"');
    expect(csv).toContain('"Reference"');
    expect(csv).toContain(`"'=ACH_%_1789"`);
    expect(csv).not.toContain(otherPayment.id);
    expect(await audit()).toEqual([{ actorIdentityId: platformActors.get("viewer")!.platformIdentityId, metadata: {
      filters: { kind: "PAYMENTS", status: "REVERSED", currency: "USD", number: invoice.invoiceNumber, start: receivedDay, end: receivedDay },
      referenceSearched: true, rowCount: 1, format: "csv", sha256: createHash("sha256").update(csv).digest("hex"),
    } }]);
    await platformActor("activity-auditor", ["platform.audit.read"]);
    await db.$executeRaw`
      INSERT INTO "PlatformAuditEvent" ("id", "action", "entityType", "entityId")
      VALUES (${randomUUID()}::uuid, 'billing.statement.exported', 'CustomerAccount', ${account.customerAccountId}::uuid),
        (${randomUUID()}::uuid, 'billing.activity.exported', 'CustomerAccount', ${other.customerAccountId}::uuid)
    `;
    const auditPath = `/api/platform/audit?entityType=CustomerAccount&entityId=${account.customerAccountId}&exactAction=billing.activity.exported`;
    expect((await readPlatformAudit(req(auditPath, "viewer"))).status).toBe(403);
    const focusedHistory = await readPlatformAudit(req(auditPath, "activity-auditor"));
    expect(focusedHistory.status).toBe(200);
    const historyPayload = await focusedHistory.json();
    expect(historyPayload.data).toHaveLength(1);
    expect(historyPayload.data[0]).toMatchObject({
      action: "billing.activity.exported", entityId: account.customerAccountId,
      actorIdentityId: platformActors.get("viewer")!.platformIdentityId,
      metadata: { rowCount: 1, sha256: createHash("sha256").update(csv).digest("hex") },
    });

    const eurInvoice = randomUUID();
    await db.$executeRaw`
      INSERT INTO "CommercialInvoice" ("id","subscriptionId","customerAccountId","periodStartsAt","periodEndsAt",
        "currency","baseAmountCents","createdByIdentityId","reason")
      VALUES (${eurInvoice}::uuid,${account.subscriptionId}::uuid,${account.customerAccountId}::uuid,
        ${month(-3)},${month(-2)},'EUR',23000,${reviewer.platformIdentityId}::uuid,${reason})
    `;
    await db.$executeRaw`
      UPDATE "CommercialInvoice" SET "status" = 'ISSUED', "issuedAt" = now() - interval '60 days', "dueAt" = now()
      WHERE "id" = ${eurInvoice}::uuid
    `;
    await service.recordInvoicePayment(reviewer, {
      invoiceId: eurInvoice, amountCents: 900, method: "ACH", receivedAt, reference: "reconcile-eur", reason,
    });
    await db.$executeRaw`
      INSERT INTO "CommercialPayment" ("invoiceId","amountCents","receivedAt","method","reference","reason","createdByIdentityId")
      SELECT ${anotherInvoice.id}::uuid,1,${receivedAt},'ACH','reconcile-page-' || series,${reason},${reviewer.platformIdentityId}::uuid
      FROM generate_series(1,51) AS series
    `;
    const totals = [
      { currency: "EUR", transactionCount: "1", originalCents: "900", reversedCents: "0", netCents: "900" },
      { currency: "USD", transactionCount: "53", originalCents: "3651", reversedCents: "1400", netCents: "2251" },
    ];
    for (const [page, count] of [[1, 50], [2, 4], [3, 0]]) {
      const response = await read(`kind=PAYMENTS&page=${page}`);
      expect(response.status).toBe(200);
      const payload = await response.json();
      expect(payload.data.rows).toHaveLength(count);
      expect(payload.totals).toEqual(totals);
      const customerHistory = await data<{ rows: unknown[]; totals: unknown[] }>(await clientHistory(req(
        `/api/billing/history?kind=PAYMENTS&page=${page}`, account.customerAccountId,
      )), 200);
      expect(customerHistory.rows).toHaveLength(count);
      expect(customerHistory.totals).toEqual(totals);
    }
    const platformTotals = await read("kind=PAYMENTS&format=totals-csv");
    expect(platformTotals.status).toBe(200);
    expect(platformTotals.headers.get("content-disposition")).toContain("trace-qms-customer-payments-totals.csv");
    expect(platformTotals.headers.get("cache-control")).toBe("private, no-store");
    const totalsCsv = await platformTotals.text();
    expect(totalsCsv.trimEnd().split("\r\n").slice(1)).toEqual([
      '"EUR","1","900","0","900"',
      '"USD","53","3651","1400","2251"',
    ]);
    const filteredTotals = await read(query + "&format=totals-csv");
    expect(filteredTotals.status).toBe(200);
    const filteredTotalsCsv = await filteredTotals.text();
    expect(filteredTotalsCsv.trimEnd().split("\r\n").slice(1)).toEqual(['"USD","1","1400","1400","0"']);
    expect(await audit()).toEqual(expect.arrayContaining([
      { actorIdentityId: platformActors.get("viewer")!.platformIdentityId, metadata: {
        filters: { kind: "PAYMENTS" }, rowCount: 2, format: "totals-csv",
        sha256: createHash("sha256").update(totalsCsv).digest("hex"),
      } },
      { actorIdentityId: platformActors.get("viewer")!.platformIdentityId, metadata: {
        filters: { kind: "PAYMENTS", status: "REVERSED", currency: "USD", number: invoice.invoiceNumber, start: receivedDay, end: receivedDay },
        referenceSearched: true, rowCount: 1, format: "totals-csv",
        sha256: createHash("sha256").update(filteredTotalsCsv).digest("hex"),
      } },
    ]));
    expect((await read(query + "&format=totals-csv", "customer-viewer")).status).toBe(403);
    expect((await read(query + "&format=totals-csv&page=1")).status).toBe(422);
    const reversedOnly = await data(await clientHistory(req(
      `/api/billing/history?kind=PAYMENTS&status=REVERSED&currency=USD&start=${receivedDay}&end=${receivedDay}`,
      account.customerAccountId,
    )), 200);
    expect(reversedOnly).toMatchObject({
      totals: [{ currency: "USD", transactionCount: "1", originalCents: "1400", reversedCents: "1400", netCents: "0" }],
    });
    const totalsPath = `/api/billing/history/export?kind=PAYMENTS&status=REVERSED&currency=USD&start=${receivedDay}&end=${receivedDay}&format=totals-csv`;
    const customerTotalsExport = await exportBillingHistory(req(totalsPath, account.customerAccountId));
    expect(customerTotalsExport.status).toBe(200);
    expect(customerTotalsExport.headers.get("cache-control")).toBe("private, no-store");
    expect(customerTotalsExport.headers.get("content-disposition")).toContain("trace-qms-billing-payments-totals.csv");
    const customerTotalsCsv = await customerTotalsExport.text();
    expect(customerTotalsCsv.trimEnd().split("\r\n").slice(1)).toEqual(['"USD","1","1400","1400","0"']);
    expect((await exportBillingHistory(req(totalsPath))).status).toBe(401);
    expect((await exportBillingHistory(req(totalsPath + "&page=2", account.customerAccountId))).status).toBe(400);
    const actor = labActors.get(account.customerAccountId)!;
    const auditTotals = await db.auditEvent.findMany({ where: {
      entityId: account.customerAccountId, action: "BILLING_HISTORY_TOTALS_EXPORTED_CSV",
    } });
    expect(auditTotals).toMatchObject([{
      organizationId: actor.organizationId, actorUserId: actor.userId,
      metadata: { filters: { kind: "PAYMENTS", status: "REVERSED", currency: "USD", start: receivedDay, end: receivedDay },
        rowCount: 1, sha256: createHash("sha256").update(customerTotalsCsv).digest("hex") },
    }]);
    expect(await data(await clientHistory(req("/api/billing/history?kind=PAYMENTS", other.customerAccountId)), 200))
      .toMatchObject({ rows: [], totals: [] });
    const creditSummary = await read("kind=CREDITS&currency=USD");
    const creditTotals = [{ currency: "USD", transactionCount: "1", originalCents: "400", reversedCents: "0", netCents: "400" }];
    expect(await creditSummary.json()).toMatchObject({ totals: creditTotals });
    expect(await data(await clientHistory(req("/api/billing/history?kind=CREDITS&currency=USD", account.customerAccountId)), 200))
      .toMatchObject({ totals: creditTotals });
  });

  it("scopes statement download audit history and retains events from the same millisecond across pages", async () => {
    const selected = await customer();
    const other = await customer();
    const actor = await platformActor("statement-auditor", ["platform.audit.read"]);
    const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()].sort().reverse();
    const action = "billing.statement.exported";
    const date = "2026-12-01T12:00:00.000Z";
    await db.$executeRaw`
      INSERT INTO "PlatformAuditEvent" ("id", "actorIdentityId", "actorMembershipId", "action", "entityType", "entityId", "occurredAt")
      VALUES
        (${ids[0]}::uuid,${actor.platformIdentityId}::uuid,${actor.platformMembershipId}::uuid,${action},'CustomerAccount',${selected.customerAccountId}::uuid,${date}::timestamptz),
        (${ids[1]}::uuid,${actor.platformIdentityId}::uuid,${actor.platformMembershipId}::uuid,${action},'CustomerAccount',${selected.customerAccountId}::uuid,${date}::timestamptz),
        (${ids[2]}::uuid,${actor.platformIdentityId}::uuid,${actor.platformMembershipId}::uuid,${action},'CustomerAccount',${other.customerAccountId}::uuid,${date}::timestamptz),
        (${ids[3]}::uuid,${actor.platformIdentityId}::uuid,${actor.platformMembershipId}::uuid,${action + ".different"},'CustomerAccount',${selected.customerAccountId}::uuid,${date}::timestamptz)
    `;
    const path = `/api/platform/audit?entityType=CustomerAccount&entityId=${selected.customerAccountId}&exactAction=${action}&limit=1`;
    expect((await readPlatformAudit(req(path, "viewer"))).status).toBe(403);
    expect((await readPlatformAudit(req(path, selected.customerAccountId))).status).toBe(401);
    expect((await readPlatformAudit(req("/api/platform/audit?entityId=invalid", "statement-auditor"))).status).toBe(400);
    const first = await readPlatformAudit(req(path, "statement-auditor"));
    expect(first.status).toBe(200);
    expect(first.headers.get("Cache-Control")).toBe("no-store");
    const firstPage = await first.json();
    expect(firstPage.data).toMatchObject([{ id: ids[0], action, entityId: selected.customerAccountId }]);
    expect(firstPage.nextCursor).toEqual({ occurredAt: date, id: ids[0] });
    const cursor = new URLSearchParams({ cursorOccurredAt: firstPage.nextCursor.occurredAt, cursorId: firstPage.nextCursor.id });
    const second = await readPlatformAudit(req(path + "&" + cursor, "statement-auditor"));
    expect(second.status).toBe(200);
    const secondPage = await second.json();
    expect(secondPage.data).toMatchObject([{ id: ids[1], action, entityId: selected.customerAccountId }]);
    expect(secondPage.nextCursor).toBeNull();
  });

  it("replaces only the latest voided unissued draft and preserves its invoice lineage", async () => {
    const { subscriptionId, params } = await customer();
    const other = await customer();
    const start = month(-1);
    const input = { subscriptionId, periodStartsAt: start.toISOString(), reason };
    const create = (predecessor?: string) => postDraftInvoice(req("/api/platform/invoices", "reviewer", {
      ...input, ...(predecessor ? { replacesInvoiceId: predecessor } : {}),
    }));
    const original = await data<{ id: string; invoiceNumber: string }>(await create(), 201);
    expect((await create(original.id)).status).toBe(409);
    const voidDraft = (id: string) => service.transitionInvoice(reviewer, { invoiceId: id, action: "VOID", expectedStatus: "DRAFT", reason });
    await voidDraft(original.id);
    expect((await create()).status).toBe(409);
    await expect(db.$executeRaw`
      INSERT INTO "CommercialInvoice" ("subscriptionId","customerAccountId","periodStartsAt","periodEndsAt",
        "currency","baseAmountCents","createdByIdentityId","reason")
      SELECT "subscriptionId","customerAccountId","periodStartsAt","periodEndsAt","currency","baseAmountCents","createdByIdentityId","reason"
      FROM "CommercialInvoice" WHERE "id"=${original.id}::uuid
    `).rejects.toThrow("Invoice billing periods cannot overlap");
    expect((await postDraftInvoice(req("/api/platform/invoices", "reviewer", {
      ...input, subscriptionId: other.subscriptionId, replacesInvoiceId: original.id,
    }))).status).toBe(409);
    const preview = async () => {
      const schedule = await data<InvoiceBillingSchedule>(
        await invoiceSchedule(req("/api/platform/subscriptions/billing-schedule", "viewer"), params), 200,
      );
      return schedule.periods.find(period => period.startsAt === input.periodStartsAt);
    };
    expect(await preview()).toMatchObject({
      replacementFor: { id: original.id, invoiceNumber: original.invoiceNumber },
      invoices: [{ id: original.id, status: "VOIDED" }],
    });
    const submitted = await Promise.all([create(original.id), create(original.id)]);
    expect(submitted.map(response => response.status).sort()).toEqual([200, 201]);
    const replacement = await data<{ id: string; invoiceNumber: string; replayed: boolean }>(
      submitted.find(response => response.status === 201)!, 201,
    );
    expect(replacement.invoiceNumber).not.toBe(original.invoiceNumber);
    expect(await data(submitted.find(response => response.status === 200)!, 200))
      .toEqual({ ...replacement, replayed: true });
    expect(await preview()).toMatchObject({
      replacementFor: null, invoices: [{ id: original.id, status: "VOIDED" }, { id: replacement.id, status: "DRAFT" }],
    });
    const register = await data(await platformInvoiceRegister(req(`/api/platform/invoices?invoiceId=${replacement.id}`, "viewer")), 200);
    expect(register).toMatchObject([{ id: replacement.id, replacesInvoiceNumber: original.invoiceNumber }]);
    expect(await db.$queryRaw<{ metadata: unknown }[]>`
      SELECT "metadata" FROM "PlatformAuditEvent"
      WHERE "entityId"=${replacement.id}::uuid AND "action"='invoice.draft.created'
    `).toMatchObject([{ metadata: { replacesInvoiceId: original.id, subscriptionId } }]);

    await voidDraft(replacement.id);
    expect((await create(original.id)).status).toBe(409);
    expect(await preview()).toMatchObject({ replacementFor: { id: replacement.id, invoiceNumber: replacement.invoiceNumber } });
    const issued = await data<{ id: string }>(await create(replacement.id), 201);
    await service.transitionInvoice(reviewer, {
      invoiceId: issued.id, action: "ISSUE", expectedStatus: "DRAFT", dueAt: month(2), reason,
    });
    await service.transitionInvoice(reviewer, { invoiceId: issued.id, action: "VOID", expectedStatus: "ISSUED", reason });
    expect(await preview()).toMatchObject({ replacementFor: null });
    expect((await create(issued.id)).status).toBe(409);
  });

  it("confirms an exact draft invoice retry without creating another draft or audit event", async () => {
    const { subscriptionId } = await customer();
    const input = { subscriptionId, periodStartsAt: month(-1).toISOString(), reason };
    const create = (draft = input, actor = "reviewer") => postDraftInvoice(req("/api/platform/invoices", actor, draft));
    expect((await create(input, "viewer")).status).toBe(403);
    const results = await Promise.all([create(), create()]);
    expect(results.map(response => response.status).sort()).toEqual([200, 201]);
    type Draft = { id: string; invoiceNumber: string; status: string; replayed: boolean };
    const [first, retry] = await Promise.all([
      data<Draft>(results.find(response => response.status === 201)!, 201),
      data<Draft>(results.find(response => response.status === 200)!, 200),
    ]);
    expect(first).toMatchObject({ status: "DRAFT", replayed: false, invoiceNumber: expect.any(String) });
    expect(retry).toEqual({ ...first, replayed: true });
    expect((await create({ ...input, reason: "Changed invoice reason" })).status).toBe(409);
    expect((await create(input, "proposer")).status).toBe(409);
    const audit = await db.$queryRaw<{ reason: string }[]>`
      SELECT "reason" FROM "PlatformAuditEvent"
      WHERE "entityType"='CommercialInvoice' AND "entityId"=${first.id}::uuid AND "action"='invoice.draft.created'
    `;
    expect(audit).toEqual([{ reason }]);
    await service.transitionInvoice(reviewer, {
      invoiceId: first.id, action: "ISSUE", expectedStatus: "DRAFT", dueAt: month(2), reason,
    });
    expect((await create()).status).toBe(409);
    expect(await db.$queryRaw<{ id: string; status: string }[]>`
      SELECT "id","status" FROM "CommercialInvoice"
      WHERE "subscriptionId"=${subscriptionId}::uuid AND "periodStartsAt"=${month(-1)}
    `).toEqual([{ id: first.id, status: "ISSUED" }]);
  });

  it("confirms an exact invoice issuance retry once and rejects a mismatched request", async () => {
    const { subscriptionId } = await customer();
    const draft = await service.createDraftInvoice(reviewer, { subscriptionId, periodStartsAt: month(-1), reason });
    const issue = { invoiceId: draft.id, action: "ISSUE", expectedStatus: "DRAFT", dueAt: month(2).toISOString(), reason };
    const transition = (change: Omit<typeof issue, "dueAt"> & { dueAt?: string } = issue, actor = "reviewer") =>
      changeInvoiceStatus(req("/api/platform/invoices", actor, change, "PATCH"));
    expect((await transition(issue, "viewer")).status).toBe(403);
    const results = await Promise.all([transition(), transition()]);
    const saved = await Promise.all(results.map(response => data<Record<string, unknown>>(response, 200)));
    expect(saved).toEqual(expect.arrayContaining([
      { id: draft.id, status: "ISSUED", cancelledExportCount: 0, replayed: false },
      { id: draft.id, status: "ISSUED", cancelledExportCount: 0, replayed: true },
    ]));
    expect((await transition(issue, "proposer")).status).toBe(409);
    expect((await transition({ ...issue, dueAt: month(3).toISOString() })).status).toBe(409);
    expect((await transition({ ...issue, reason: "Changed payment deadline request" })).status).toBe(409);
    expect((await transition({ ...issue, expectedStatus: "ISSUED" })).status).toBe(409);
    const audits = await db.$queryRaw<{ reason: string; metadata: unknown }[]>`
      SELECT "reason","metadata" FROM "PlatformAuditEvent"
      WHERE "entityType"='CommercialInvoice' AND "entityId"=${draft.id}::uuid AND "action"='invoice.issued'
    `;
    expect(audits).toMatchObject([{ reason, metadata: { previousStatus: "DRAFT", status: "ISSUED", dueAt: issue.dueAt } }]);
    const voided = await transition({ ...issue, action: "VOID", expectedStatus: "ISSUED", dueAt: undefined });
    expect(voided.status).toBe(200);
    expect((await transition()).status).toBe(409);
  });

  it("voids only eligible invoices and atomically cancels unattempted accounting exports", async () => {
    const { subscriptionId, customerAccountId } = await customer();
    const issued = async (period: number) => {
      const draft = await service.createDraftInvoice(reviewer, { subscriptionId, periodStartsAt: month(period), reason });
      await service.transitionInvoice(reviewer, {
        invoiceId: draft.id, action: "ISSUE", expectedStatus: "DRAFT", dueAt: month(2), reason,
      });
      return draft;
    };
    const queued = await issued(-3);
    const attempted = await issued(-2);
    const linked = await issued(-1);
    const reversed = await issued(0);
    const competing = await issued(1);
    const connectionId = randomUUID();
    const queuedJob = randomUUID();
    const attemptedJob = randomUUID();
    await db.$executeRaw`
      INSERT INTO "CommercialAccountingConnection" ("id","provider","environment","realmId")
      VALUES (${connectionId}::uuid,'QUICKBOOKS_ONLINE','SANDBOX',${connectionId})
    `;
    await db.$executeRaw`
      INSERT INTO "CommercialAccountingSyncJob" ("id","connectionId","operation","sourceKey","status","attemptCount")
      VALUES (${queuedJob}::uuid,${connectionId}::uuid,'INVOICE_EXPORT',${queued.id},'PENDING',0),
        (${attemptedJob}::uuid,${connectionId}::uuid,'INVOICE_EXPORT',${attempted.id},'REVIEW_REQUIRED',1)
    `;
    await db.$executeRaw`
      INSERT INTO "CommercialAccountingInvoiceMap" ("connectionId","invoiceId","externalInvoiceId")
      VALUES (${connectionId}::uuid,${linked.id}::uuid,'2001')
    `;
    const credit = await service.recordInvoiceCredit(reviewer, {
      invoiceId: reversed.id, amountCents: 2500, reference: "prior-credit", reason,
    });
    await service.reverseInvoiceCredit(reviewer, { creditId: credit.id, reason });
    const list = () => platformInvoiceRegister(req("/api/platform/invoices?customerAccountId=" + customerAccountId, "viewer"));
    expect(await data(await list(), 200)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: queued.id, voidDisposition: "CANCEL_UNATTEMPTED_EXPORT" }),
      expect.objectContaining({ id: attempted.id, voidDisposition: "ACCOUNTING_REVIEW" }),
      expect.objectContaining({ id: linked.id, voidDisposition: "ACCOUNTING_REVIEW" }),
      expect.objectContaining({ id: reversed.id, creditCents: 0, voidDisposition: "PAYMENT_OR_CREDIT_HISTORY" }),
    ]));
    const voidInvoice = (invoiceId: string, actor = "reviewer") => changeInvoiceStatus(req("/api/platform/invoices", actor, {
      invoiceId, action: "VOID", expectedStatus: "ISSUED", reason,
    }, "PATCH"));
    expect((await voidInvoice(queued.id, "viewer")).status).toBe(403);
    for (const blocked of [attempted, linked, reversed]) {
      expect((await voidInvoice(blocked.id)).status).toBe(409);
    }
    await expect(db.$executeRaw`
      UPDATE "CommercialInvoice" SET "status"='VOIDED',"voidedAt"=CURRENT_TIMESTAMP WHERE "id"=${queued.id}::uuid
    `).rejects.toThrow("Invoice void requires");
    expect(await data(await voidInvoice(queued.id), 200))
      .toMatchObject({ id: queued.id, status: "VOIDED", cancelledExportCount: 1, replayed: false });
    expect(await data(await voidInvoice(queued.id), 200))
      .toMatchObject({ id: queued.id, status: "VOIDED", cancelledExportCount: 1, replayed: true });
    expect((await voidInvoice(queued.id, "proposer")).status).toBe(409);

    const jobs = await db.$queryRaw<{ id: string; status: string; attemptCount: number }[]>`
      SELECT "id","status","attemptCount" FROM "CommercialAccountingSyncJob" WHERE "connectionId"=${connectionId}::uuid
    `;
    expect(jobs).toEqual(expect.arrayContaining([
      { id: queuedJob, status: "CANCELLED", attemptCount: 0 },
      { id: attemptedJob, status: "REVIEW_REQUIRED", attemptCount: 1 },
    ]));
    const audit = await db.$queryRaw<{ action: string; actorIdentityId: string; reason: string; metadata: object }[]>`
      SELECT "action","actorIdentityId","reason","metadata" FROM "PlatformAuditEvent"
      WHERE "entityId" IN (${queued.id}::uuid, ${queuedJob}::uuid) AND "action" IN ('invoice.voided','accounting.invoice.export.cancelled')
    `;
    expect(audit).toHaveLength(2);
    expect(audit).toEqual(expect.arrayContaining([
      expect.objectContaining({
        action: "accounting.invoice.export.cancelled", actorIdentityId: reviewer.platformIdentityId, reason,
        metadata: { connectionId, invoiceId: queued.id, previousStatus: "PENDING", status: "CANCELLED" },
      }),
      expect.objectContaining({ action: "invoice.voided", metadata: expect.objectContaining({ cancelledExportCount: 1 }) }),
    ]));

    const [voidAttempt, paymentAttempt] = await Promise.all([
      voidInvoice(competing.id),
      postPayment(req("/api/platform/invoices/payments", "reviewer", {
        invoiceId: competing.id, amountCents: 1000, receivedAt: month(-1).toISOString(), method: "ACH",
        reason, reference: "competing-payment",
      })),
    ]);
    expect([[200, 409], [409, 201]]).toContainEqual([voidAttempt.status, paymentAttempt.status]);
  });

  it("pages and searches platform payment and credit history within one invoice", async () => {
    const account = await customer();
    const [invoice, other] = await Promise.all([-3, -2].map(async (period) =>
      service.createDraftInvoice(reviewer, { subscriptionId: account.subscriptionId, periodStartsAt: month(period), reason }),
    ));
    for (const item of [invoice, other]) {
      await service.transitionInvoice(reviewer, {
        invoiceId: item.id, action: "ISSUE", expectedStatus: "DRAFT", dueAt: month(1), reason,
      });
    }
    const [paymentCursor] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "CommercialPayment" ("invoiceId","amountCents","receivedAt","method","reference","reason","createdByIdentityId")
      VALUES (${other.id}::uuid,1,${month(-1)},'ACH','other-payment',${reason},${reviewer.platformIdentityId}::uuid)
      RETURNING "id"
    `;
    const [creditCursor] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "CommercialInvoiceCredit" ("invoiceId","amountCents","reference","reason","createdByIdentityId")
      VALUES (${other.id}::uuid,1,'other-credit',${reason},${reviewer.platformIdentityId}::uuid)
      RETURNING "id"
    `;
    await db.$executeRaw`
      INSERT INTO "CommercialPayment" ("invoiceId","amountCents","receivedAt","method","reference","reason","createdByIdentityId")
      SELECT ${invoice.id}::uuid, 1, ${month(-1)}::timestamptz + ((n % 2) * interval '1 microsecond'), 'ACH',
        CASE WHEN n = 1 THEN 'Marker %_ Payment' ELSE 'Paged payment ' || n END,
        ${reason}, ${reviewer.platformIdentityId}::uuid
      FROM generate_series(1, 55) AS n
    `;
    await db.$executeRaw`
      INSERT INTO "CommercialInvoiceCredit" ("invoiceId","amountCents","reference","reason","createdByIdentityId","createdAt")
      SELECT ${invoice.id}::uuid, 1, CASE WHEN n = 1 THEN 'Marker %_ Credit' ELSE 'Paged credit ' || n END,
        ${reason}, ${reviewer.platformIdentityId}::uuid,
        CURRENT_TIMESTAMP + ((n % 2) * interval '1 microsecond')
      FROM generate_series(1, 55) AS n
    `;

    for (const [kind, requestHistory, foreignCursor] of [
      ["payments", invoicePayments, paymentCursor.id],
      ["credits", invoiceCredits, creditCursor.id],
    ] as const) {
      const request = (query: { limit?: string; before?: string; search?: string }, actor = "viewer") => {
        const params = new URLSearchParams({ invoiceId: invoice.id });
        for (const [key, value] of Object.entries(query)) params.set(key, value);
        return requestHistory(req(`/api/platform/invoices/${kind}?${params}`, actor));
      };
      const full = await (await request({})).json();
      const first = await (await request({ limit: "50" })).json();
      const second = await (await request({ limit: "50", before: first.nextCursor })).json();
      expect(full.data).toHaveLength(55);
      expect(full.nextCursor).toBeNull();
      expect(first.data).toHaveLength(50);
      expect(first.nextCursor).toBe(first.data.at(-1).id);
      expect(second.data).toHaveLength(5);
      expect(second.nextCursor).toBeNull();
      expect([...first.data, ...second.data]).toEqual(full.data);
      expect(await data(await request({ search: "marker %_" }), 200)).toMatchObject([
        { reference: kind === "payments" ? "Marker %_ Payment" : "Marker %_ Credit" },
      ]);
      expect(await data(await request({ before: foreignCursor }), 200)).toEqual([]);
      expect((await request({ before: "invalid" })).status).toBe(422);
      expect((await request({ limit: "501" })).status).toBe(422);
      expect((await request({}, "customer-viewer")).status).toBe(403);
      expect((await request({}, account.customerAccountId)).status).toBe(401);
    }
  });

  it("confirms identical local ledger retries and requires accounting review for mapped corrections", async () => {
    const { subscriptionId, customerAccountId } = await customer();
    const otherActor = "other-ledger-operator";
    await platformActor(otherActor, ["platform.subscription.read", "platform.subscription.manage"]);
    const draft = await service.createDraftInvoice(reviewer, { subscriptionId, periodStartsAt: month(-2), reason });
    await service.transitionInvoice(reviewer, {
      invoiceId: draft.id, action: "ISSUE", expectedStatus: "DRAFT", dueAt: month(1), reason,
    });
    const paymentUrl = "/api/platform/invoices/payments";
    const creditUrl = "/api/platform/invoices/credits";
    const payment = {
      invoiceId: draft.id, amountCents: 30000, receivedAt: month(-1).toISOString(), method: "ACH",
      reference: "local-payment-retry", reason,
    };
    const credit = { invoiceId: draft.id, amountCents: 20000, reference: "local-credit-retry", reason };
    const sendPayment = (input = payment, actor = "reviewer") => postPayment(req(paymentUrl, actor, input));
    const sendCredit = (input = credit, actor = "reviewer") => postCredit(req(creditUrl, actor, input));
    type LedgerResult = { id: string; replayed: boolean };
    const attempts = await Promise.all([sendPayment(), sendPayment()]);
    expect(attempts.map(({ status }) => status).sort()).toEqual([200, 201]);
    const [first, second] = await Promise.all(attempts.map((response) => data<LedgerResult>(response, response.status)));
    expect(first.id).toBe(second.id);
    expect([first.replayed, second.replayed]).toContain(true);
    const savedCredit = await data<LedgerResult>(await sendCredit(), 201);
    expect(await data(await sendPayment(), 200)).toEqual({ id: first.id, replayed: true });
    expect(await data(await sendCredit(), 200)).toEqual({ id: savedCredit.id, replayed: true });
    expect((await sendPayment({ ...payment, method: "WIRE" })).status).toBe(409);
    expect((await sendCredit({ ...credit, amountCents: 10000 })).status).toBe(409);
    expect((await sendCredit({ ...credit, reason: "Changed reason" })).status).toBe(409);
    expect((await sendPayment(payment, otherActor)).status).toBe(409);
    expect((await sendCredit(credit, "viewer")).status).toBe(403);
    expect((await sendPayment(payment, customerAccountId)).status).toBe(401);

    const paymentReversal = { paymentId: first.id, reason };
    const creditReversal = { creditId: savedCredit.id, reason };
    const paymentPatch = (input = paymentReversal) => reversePayment(req(paymentUrl, "reviewer", input, "PATCH"));
    const creditPatch = (input = creditReversal) => reverseCredit(req(creditUrl, "reviewer", input, "PATCH"));
    const reversedPayment = await data<LedgerResult>(await paymentPatch(), 200);
    const reversedCredit = await data<LedgerResult>(await creditPatch(), 200);
    expect(reversedPayment.replayed).toBe(false);
    expect(reversedCredit.replayed).toBe(false);
    expect(await data(await paymentPatch(), 200)).toEqual({ id: reversedPayment.id, replayed: true });
    expect(await data(await creditPatch(), 200)).toEqual({ id: reversedCredit.id, replayed: true });
    expect((await paymentPatch({ ...paymentReversal, reason: "Changed reversal" })).status).toBe(409);
    expect((await sendPayment()).status).toBe(409);
    expect((await sendCredit()).status).toBe(409);

    const linkedPayment = {
      ...payment, amountCents: 5000, reference: "synthetic-mapped-payment",
    };
    const linkedCredit = { ...credit, amountCents: 6000, reference: "synthetic-mapped-credit" };
    const mappedPayment = await data<LedgerResult>(await sendPayment(linkedPayment), 201);
    const mappedCredit = await data<LedgerResult>(await sendCredit(linkedCredit), 201);
    const connectionId = randomUUID();
    await db.$executeRaw`
      INSERT INTO "CommercialAccountingConnection" ("id","provider","environment","realmId")
      VALUES (${connectionId}::uuid,'QUICKBOOKS_ONLINE','SANDBOX',${connectionId})
    `;
    await db.$executeRaw`
      INSERT INTO "CommercialAccountingInvoiceMap" ("connectionId","invoiceId","externalInvoiceId")
      VALUES (${connectionId}::uuid,${draft.id}::uuid,'1001')
    `;
    await db.$executeRaw`
      INSERT INTO "CommercialAccountingPaymentMap" ("connectionId","paymentId","externalPaymentId","externalInvoiceId")
      VALUES (${connectionId}::uuid,${mappedPayment.id}::uuid,'1002','1001')
    `;
    await db.$executeRaw`
      INSERT INTO "CommercialAccountingCreditMap" ("connectionId","creditId","externalCreditMemoId")
      VALUES (${connectionId}::uuid,${mappedCredit.id}::uuid,'1003')
    `;
    expect((await paymentPatch({ paymentId: mappedPayment.id, reason })).status).toBe(409);
    expect((await creditPatch({ creditId: mappedCredit.id, reason })).status).toBe(409);
    expect((await sendPayment(linkedPayment)).status).toBe(409);
    expect((await sendCredit(linkedCredit)).status).toBe(409);

    expect(await data(await invoicePayments(req(paymentUrl + "?invoiceId=" + draft.id, "viewer")), 200)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: first.id, reversedAt: expect.any(String), reversalReason: reason, providerManaged: false }),
      expect.objectContaining({ id: mappedPayment.id, reversedAt: null, providerManaged: true }),
    ]));
    expect(await data(await invoiceCredits(req(creditUrl + "?invoiceId=" + draft.id, "viewer")), 200)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: savedCredit.id, reversedAt: expect.any(String), reversalReason: reason, providerManaged: false }),
      expect.objectContaining({ id: mappedCredit.id, reversedAt: null, providerManaged: true }),
    ]));
    const audit = await db.$queryRaw<{ action: string; count: number }[]>`
      SELECT "action", COUNT(*)::int AS "count" FROM "PlatformAuditEvent"
      WHERE "metadata"->>'invoiceId' = ${draft.id} AND "action" IN (
        'invoice.payment.recorded','invoice.credit.recorded','invoice.payment.reversed','invoice.credit.reversed'
      )
      GROUP BY "action" ORDER BY "action"
    `;
    expect(audit).toEqual([
      { action: "invoice.credit.recorded", count: 2 }, { action: "invoice.credit.reversed", count: 1 },
      { action: "invoice.payment.recorded", count: 2 }, { action: "invoice.payment.reversed", count: 1 },
    ]);
    expect(await service.customerBillingSummary(reviewer, customerAccountId)).toMatchObject([
      { paidCents: "5000", creditCents: "6000", outstandingCents: "39000" },
    ]);
  });

  it("exports all matching invoice register pages and audits the exact CSV", async () => {
    const { customerAccountId, planVersionId } = await customer();
    const subscriptionId = randomUUID();
    await db.$executeRaw`
      INSERT INTO "Subscription" ("id","customerAccountId","planVersionId","status","startsAt","endsAt")
      VALUES (${subscriptionId}::uuid,${customerAccountId}::uuid,${planVersionId}::uuid,'ACTIVE',${month(-60)},${month(-9)})
    `;
    await db.$executeRaw`
      UPDATE "CustomerAccount" SET "displayName"='=Synthetic export lab' WHERE "id"=${customerAccountId}::uuid
    `;
    await db.$executeRaw`
      INSERT INTO "CommercialInvoice" ("subscriptionId","customerAccountId","periodStartsAt","periodEndsAt",
        "currency","baseAmountCents","createdByIdentityId","reason")
      SELECT ${subscriptionId}::uuid,${customerAccountId}::uuid,
        ${month(-60)}::timestamptz + n * interval '1 month',
        ${month(-60)}::timestamptz + (n + 1) * interval '1 month',
        'USD',50000,${reviewer.platformIdentityId}::uuid,${reason}
      FROM generate_series(0, 50) AS n
    `;
    const scope = `customerAccountId=${customerAccountId}&subscriptionId=${subscriptionId}&status=DRAFT&search=Synthetic%20export`;
    const list = (params = "", actor = "viewer") => platformInvoiceRegister(req(`/api/platform/invoices?${scope}${params}`, actor));
    const page = await (await list("&includeTotals=1")).json();
    expect(page.data).toHaveLength(50);
    expect(page.hasMore).toBe(true);
    expect(page.totals).toEqual([{
      currency: "USD", draftCount: "51", issuedCount: "0", voidedCount: "0", issuedCents: "0",
      paidCents: "0", creditCents: "0", outstandingCents: "0",
    }]);
    const secondPage = await (await list("&offset=50&includeTotals=1")).json();
    expect(secondPage.data).toHaveLength(1);
    expect(secondPage.totals).toEqual(page.totals);
    expect((await list("&format=csv", "customer-viewer")).status).toBe(403);
    expect((await list("&format=csv", customerAccountId)).status).toBe(401);
    expect((await list("&format=csv&offset=0")).status).toBe(422);
    const exported = await list("&format=csv");
    expect(exported.status).toBe(200);
    expect(exported.headers.get("cache-control")).toBe("private, no-store");
    expect(exported.headers.get("content-disposition")).toContain("trace-qms-invoice-register.csv");
    const csv = await exported.text();
    expect(csv.trimEnd().split("\r\n")).toHaveLength(52);
    expect(csv).toContain(`"'=Synthetic export lab","DRAFT","USD","50000","0","0","",""`);
    const viewer = platformActors.get("viewer")!;
    const audit = await db.$queryRaw<{ actorIdentityId: string; metadata: unknown }[]>`
      SELECT "actorIdentityId","metadata" FROM "PlatformAuditEvent"
      WHERE "action"='invoice.register.exported' AND "metadata"->>'subscriptionId'=${subscriptionId}
    `;
    expect(audit).toEqual([{ actorIdentityId: viewer.platformIdentityId, metadata: {
      customerAccountId, subscriptionId, invoiceId: null, status: "DRAFT", aging: null, searched: true,
      rowCount: 51, sha256: createHash("sha256").update(csv).digest("hex"),
    } }]);
  });

  it("filters the platform invoice register and audited CSV by inclusive UTC issue dates", async () => {
    const { customerAccountId, planVersionId } = await customer();
    const other = await customer();
    const subscriptionId = randomUUID();
    await db.$executeRaw`
      INSERT INTO "Subscription" ("id","customerAccountId","planVersionId","status","startsAt","endsAt")
      VALUES (${subscriptionId}::uuid,${customerAccountId}::uuid,${planVersionId}::uuid,'ACTIVE',${month(-7)},${month(-2)})
    `;
    const issues = [
      "2026-10-31T23:59:59.999Z", "2026-11-01T00:00:00.000Z", "2026-11-30T23:59:59.999Z", "2026-12-01T00:00:00.000Z", null,
    ];
    const ids = issues.map(() => randomUUID());
    for (const [index, id] of ids.entries()) {
      await db.$executeRaw`
        INSERT INTO "CommercialInvoice" ("id","subscriptionId","customerAccountId","periodStartsAt","periodEndsAt",
          "currency","baseAmountCents","createdByIdentityId","reason")
        VALUES (${id}::uuid,${subscriptionId}::uuid,${customerAccountId}::uuid,${month(-7 + index)},${month(-6 + index)},
          'USD',8000,${reviewer.platformIdentityId}::uuid,${reason})
      `;
      if (issues[index]) await db.$executeRaw`
        UPDATE "CommercialInvoice" SET "status"='ISSUED', "issuedAt"=${issues[index]}::timestamptz,
          "dueAt"=${index === 1 ? "2026-12-14T00:00:00.000Z" : "2026-12-15T00:00:00.000Z"}::timestamptz
        WHERE "id"=${id}::uuid
      `;
    }
    await service.transitionInvoice(reviewer, { invoiceId: ids[2], action: "VOID", expectedStatus: "ISSUED", reason });
    await service.recordInvoicePayment(reviewer, {
      invoiceId: ids[1], amountCents: 1600, method: "ACH", receivedAt: new Date(), reference: "period-payment", reason,
    });
    const reversedPayment = await service.recordInvoicePayment(reviewer, {
      invoiceId: ids[1], amountCents: 200, method: "ACH", receivedAt: new Date(), reference: "period-reversal", reason,
    });
    await service.reverseInvoicePayment(reviewer, { paymentId: reversedPayment.id, reason });
    await service.recordInvoiceCredit(reviewer, {
      invoiceId: ids[1], amountCents: 300, reference: "period-credit", reason,
    });

    const path = `/api/platform/invoices?customerAccountId=${customerAccountId}`;
    const read = (query: string, actor = "viewer", url = path) => platformInvoiceRegister(req(url + "&" + query, actor));
    const issuedStart = "2026-11-01";
    const issuedEnd = "2026-11-30";
    const scope = `issuedStart=${issuedStart}&issuedEnd=${issuedEnd}`;
    type Row = { id: string; invoiceNumber: string; status: string };
    const registerPage = await read(scope + "&includeTotals=1");
    expect(registerPage.status).toBe(200);
    const { data: rows, totals } = await registerPage.json() as { data: Row[]; totals: unknown[] };
    expect(totals).toEqual([{
      currency: "USD", draftCount: "0", issuedCount: "1", voidedCount: "1", issuedCents: "8000",
      paidCents: "1600", creditCents: "300", outstandingCents: "6100",
    }]);
    const clientIssueScope = "/api/billing/history?kind=INVOICES&start=" + issuedStart + "&end=" + issuedEnd;
    const customerRows = await data<{ rows: Row[]; invoiceTotals: unknown[] }>(
      await clientHistory(req(clientIssueScope, customerAccountId)), 200,
    );
    expect(customerRows.rows.map(({ id }) => id)).toEqual(rows.map(({ id }) => id));
    expect(customerRows.invoiceTotals).toMatchObject([{
      currency: "USD", issuedCount: "1", voidedCount: "1", issuedCents: "8000",
      paidCents: "1600", creditCents: "300", outstandingCents: "6100",
    }]);
    expect(await data(await clientHistory(req(clientIssueScope + "&page=2", customerAccountId)), 200))
      .toMatchObject({ rows: [], invoiceTotals: customerRows.invoiceTotals, matchingRows:"2", pageSize:50, page:2 });
    expect((await clientHistory(req(clientIssueScope + "&page=1&page=2", customerAccountId))).status).toBe(400);
    expect((await exportBillingHistory(req(clientIssueScope.replace("/history?","/history/export?")+"&format=totals-csv&format=totals-csv",customerAccountId))).status).toBe(400);
    expect(await data(await clientHistory(req(clientIssueScope + "&status=VOIDED", customerAccountId)), 200))
      .toMatchObject({ invoiceTotals: [{
        currency: "USD", issuedCount: "0", voidedCount: "1", issuedCents: "0",
        paidCents: "0", creditCents: "0", outstandingCents: "0", overdueCents: "0",
      }] });
    const totalsPath = clientIssueScope.replace("/history?", "/history/export?") + "&format=totals-csv";
    const invoiceTotalsExport = await exportBillingHistory(req(totalsPath, customerAccountId));
    expect(invoiceTotalsExport.status).toBe(200);
    const invoiceTotalsCsv = await invoiceTotalsExport.text();
    expect(invoiceTotalsCsv.trimEnd().split("\r\n").slice(1)[0]).toMatch(/^"USD","1","1","8000","1600","300","6100","(?:0|6100)"$/);
    const otherTotalsExport = await exportBillingHistory(req(totalsPath, other.customerAccountId));
    expect(otherTotalsExport.status).toBe(200);
    expect((await otherTotalsExport.text()).trimEnd().split("\r\n")).toHaveLength(1);
    expect(await data(await clientHistory(req(clientIssueScope, other.customerAccountId)), 200))
      .toMatchObject({ rows: [], invoiceTotals: [] });
    expect(rows.map(({ id, status }) => ({ id, status }))).toEqual([
      { id: ids[2], status: "VOIDED" }, { id: ids[1], status: "ISSUED" },
    ]);
    expect(await data(await read(scope + "&dueStart=2026-12-14&dueEnd=2026-12-14"), 200))
      .toMatchObject([{ id: ids[1] }]);
    expect(await data(await read(scope + "&status=DRAFT"), 200)).toEqual([]);
    expect(await data(await read(scope, "viewer", path.replace(customerAccountId, other.customerAccountId)), 200)).toEqual([]);
    expect((await read("issuedStart=2026-11-30&issuedEnd=2026-11-01")).status).toBe(422);
    expect((await read("issuedStart=2026-02-29")).status).toBe(422);
    expect((await read(scope + "&format=csv", "customer-viewer")).status).toBe(403);

    const exported = await read(scope + "&format=csv");
    expect(exported.status).toBe(200);
    const csv = await exported.text();
    expect(csv.trimEnd().split("\r\n").slice(1).map(line => line.split(",")[0]))
      .toEqual(rows.map(row => `"${row.invoiceNumber}"`));
    expect(await db.$queryRaw`
      SELECT "metadata" FROM "PlatformAuditEvent" WHERE "action"='invoice.register.exported'
        AND "metadata"->>'sha256'=${createHash("sha256").update(csv).digest("hex")}
    `).toMatchObject([{ metadata: { customerAccountId, issuedStart, issuedEnd, rowCount: 2 } }]);
  });

  it("drills into platform aging buckets using UTC days and live outstanding balances", async () => {
    const { customerAccountId, planVersionId } = await customer();
    const other = await customer();
    const historicalSubscription = randomUUID();
    await db.$executeRaw`
      INSERT INTO "Subscription" ("id","customerAccountId","planVersionId","status","startsAt","endsAt")
      VALUES (${historicalSubscription}::uuid,${customerAccountId}::uuid,${planVersionId}::uuid,'ACTIVE',${month(-36)},${month(-20)})
    `;
    const cases = [
      { age: -2, bucket: "CURRENT" }, { age: 0, bucket: "CURRENT" },
      { age: 1, bucket: "DAYS_1_30" }, { age: 30, bucket: "DAYS_1_30" },
      { age: 31, bucket: "DAYS_31_60" }, { age: 60, bucket: "DAYS_31_60" },
      { age: 61, bucket: "DAYS_61_90" }, { age: 90, bucket: "DAYS_61_90" },
      { age: 91, bucket: "DAYS_91_120" }, { age: 120, bucket: "DAYS_91_120" },
      { age: 121, bucket: "OVER_120" }, { age: 500, bucket: "OVER_120" },
      { age: -29, bucket: "CURRENT" }, { age: -30, bucket: "CURRENT" },
    ].map((entry) => ({ ...entry, id: randomUUID() }));
    for (const [index, entry] of cases.entries()) {
      await db.$executeRaw`
        INSERT INTO "CommercialInvoice" ("id","subscriptionId","customerAccountId","periodStartsAt","periodEndsAt",
          "currency","baseAmountCents","createdByIdentityId","reason")
        VALUES (${entry.id}::uuid,${historicalSubscription}::uuid,${customerAccountId}::uuid,${month(-36 + index)},${month(-35 + index)},
          'USD',10000,${reviewer.platformIdentityId}::uuid,${reason})
      `;
      await db.$executeRaw`
        UPDATE "CommercialInvoice" SET "status"='ISSUED',
          "issuedAt"=now()-interval '600 days',
          "dueAt"=(((CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date - ${entry.age}::int)::timestamp AT TIME ZONE 'UTC')
        WHERE "id"=${entry.id}::uuid
      `;
    }
    const recentlyOverdue = cases[2].id;
    const credit = await service.recordInvoiceCredit(reviewer, {
      invoiceId: recentlyOverdue, amountCents: 10000, reference: "aging-settlement", reason,
    });
    const scope = `customerAccountId=${customerAccountId}&currency=USD`;
    type RegisterRow = { id: string; isOverdue: boolean; baseAmountCents: number; paidCents: number; creditCents: number };
    const register = (query: string, actor = "viewer") =>
      platformInvoiceRegister(req("/api/platform/invoices?" + query, actor));
    const bucketRows = (bucket: string) =>
      register(scope + "&agingBucket=" + bucket).then((response) => data<RegisterRow[]>(response, 200));
    expect(await bucketRows("DAYS_1_30")).toMatchObject([{ id: cases[3].id, isOverdue: true }]);
    const [utcDays] = await db.$queryRaw<{ start: string; end: string }[]>`
      SELECT ((CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date - 30)::text AS "start",
             ((CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date - 1)::text AS "end"
    `;
    const dueWindow = `customerAccountId=${customerAccountId}&dueStart=${utcDays.start}&dueEnd=${utcDays.end}`;
    const dueRows = await data<RegisterRow[]>(await register(dueWindow + "&status=ISSUED"), 200);
    expect(dueRows.map(row => row.id).sort()).toEqual([cases[2].id, cases[3].id].sort());
    const outstandingWindow = dueWindow + "&status=OUTSTANDING";
    expect(await data(await register(outstandingWindow), 200)).toMatchObject([{ id: cases[3].id, isOverdue: true }]);
    expect(await data(await register(outstandingWindow.replace(customerAccountId, other.customerAccountId)), 200)).toEqual([]);
    expect((await register(outstandingWindow + "&format=csv", "customer-viewer")).status).toBe(403);
    expect((await register(`dueStart=${utcDays.end}&dueEnd=${utcDays.start}`)).status).toBe(422);
    expect((await register("dueStart=2026-02-29")).status).toBe(422);
    const dueExport = await register(outstandingWindow + "&format=csv");
    expect(dueExport.status).toBe(200);
    const dueCsv = await dueExport.text();
    expect(dueCsv.trimEnd().split("\r\n")).toHaveLength(2);
    const dueAudit = await db.$queryRaw<{ metadata: object }[]>`
      SELECT "metadata" FROM "PlatformAuditEvent" WHERE "action" = 'invoice.register.exported'
        AND "metadata"->>'customerAccountId' = ${customerAccountId} AND "metadata"->>'status' = 'OUTSTANDING'
    `;
    expect(dueAudit).toEqual([{ metadata: expect.objectContaining({
      customerAccountId, status: "OUTSTANDING", dueStart: utcDays.start, dueEnd: utcDays.end, rowCount: 1,
      sha256: createHash("sha256").update(dueCsv).digest("hex"),
    }) }]);

    const sortedQuery = dueWindow + "&status=ISSUED&sort=DUE_ASC";
    const sorted = await data<{ id: string; invoiceNumber: string }[]>(await register(sortedQuery), 200);
    expect(sorted.map(row => row.id)).toEqual([cases[3].id, cases[2].id]);
    const sortedCsv = await register(sortedQuery + "&format=csv");
    expect(sortedCsv.status).toBe(200);
    const sortedExport = await sortedCsv.text();
    const exportedNumbers = (csv: string) => csv.trimEnd().split("\r\n").slice(1).map(row => row.split(",")[0]);
    expect(exportedNumbers(sortedExport)).toEqual(sorted.map(row => `"${row.invoiceNumber}"`));
    expect(await db.$queryRaw`
      SELECT "metadata"->>'sort' AS sort FROM "PlatformAuditEvent" WHERE "action" = 'invoice.register.exported'
        AND "metadata"->>'sha256' = ${createHash("sha256").update(sortedExport).digest("hex")}
    `).toEqual([{ sort: "DUE_ASC" }]);

    const clientSortQuery = `sort=DUE_ASC&dueStart=${utcDays.start}&dueEnd=${utcDays.end}`;
    const clientSorted = await data<{ rows: { id: string }[] }>(
      await clientHistory(req("/history?" + clientSortQuery, customerAccountId)), 200,
    );
    expect(clientSorted.rows.map(row => row.id)).toEqual(sorted.map(row => row.id));
    const clientSortedCsv = await exportBillingHistory(req("/history/export?" + clientSortQuery, customerAccountId));
    expect(clientSortedCsv.status).toBe(200);
    expect(exportedNumbers(await clientSortedCsv.text())).toEqual(sorted.map(row => `"${row.invoiceNumber}"`));
    expect((await register("sort=UNKNOWN")).status).toBe(422);

    const overviewResult = await data<{
      observedAt: string; balances: { currency: string; dueSoonCents: string }[];
    }>(await overview(req("/overview", customerAccountId)), 200);
    expect(overviewResult.balances).toMatchObject([{ currency: "USD", dueSoonCents: "30000" }]);
    expect(await service.customerBillingSummary(reviewer, customerAccountId)).toMatchObject([
      { currency: "USD", dueSoonCents: "30000" },
    ]);
    const dueStart = new Date(overviewResult.observedAt);
    const dueEnd = new Date(dueStart);
    dueEnd.setUTCDate(dueEnd.getUTCDate() + 29);
    const upcoming = await data<{ rows: { id: string; remainingCents: string }[] }>(await clientHistory(req(
      `/history?currency=USD&status=OUTSTANDING&sort=DUE_ASC&dueStart=${dueStart.toISOString().slice(0, 10)}&dueEnd=${dueEnd.toISOString().slice(0, 10)}`,
      customerAccountId,
    )), 200);
    expect(upcoming.rows.map(row => row.id)).toEqual([cases[1].id, cases[0].id, cases[12].id]);
    expect(upcoming.rows.reduce((total, row) => total + BigInt(row.remainingCents), 0n).toString())
      .toBe(overviewResult.balances[0].dueSoonCents);

    const customerOutstanding = () => clientHistory(req("/history?status=OUTSTANDING", customerAccountId))
      .then(response => data<{ rows: { id: string }[] }>(response, 200));
    const beforeReversal = await customerOutstanding();
    expect(beforeReversal.rows).toHaveLength(cases.length - 1);
    expect(beforeReversal.rows.map(row => row.id)).not.toContain(recentlyOverdue);
    const overdueQuery = scope + "&agingBucket=OVERDUE";
    const paidOverdueRows = await data<RegisterRow[]>(await register(overdueQuery), 200);
    expect(paidOverdueRows.map(({ id }) => id)).toEqual(cases.filter(({ age }) => age > 1).toReversed().map(({ id }) => id));
    await service.reverseInvoiceCredit(reviewer, { creditId: credit.id, reason });
    const overdueRows = await data<(RegisterRow & { invoiceNumber: string })[]>(await register(overdueQuery), 200);
    expect(overdueRows.map(({ id }) => id)).toEqual(cases.filter(({ age }) => age > 0).toReversed().map(({ id }) => id));
    const [customerSummary] = await service.customerBillingSummary(reviewer, customerAccountId);
    const remainingTotal = (rows: RegisterRow[]) =>
      String(rows.reduce((sum, row) => sum + row.baseAmountCents - row.paidCents - row.creditCents, 0));
    expect(remainingTotal(overdueRows)).toBe(customerSummary.overdueCents);
    expect(remainingTotal(await bucketRows("TOTAL"))).toBe(customerSummary.outstandingCents);
    expect((await register(overdueQuery + "&format=csv", "customer-viewer")).status).toBe(403);
    expect((await register("agingBucket=OVERDUE")).status).toBe(422);
    const overdueExport = await register(overdueQuery + "&format=csv");
    expect(overdueExport.status).toBe(200);
    const overdueCsv = await overdueExport.text();
    expect(exportedNumbers(overdueCsv)).toEqual(overdueRows.map(row => `"${row.invoiceNumber}"`));
    expect(await db.$queryRaw`
      SELECT "metadata"->'aging' AS aging FROM "PlatformAuditEvent" WHERE "action" = 'invoice.register.exported'
        AND "metadata"->>'sha256' = ${createHash("sha256").update(overdueCsv).digest("hex")}
    `).toEqual([{ aging: { bucket: "OVERDUE", currency: "USD" } }]);
    const afterReversal = await customerOutstanding();
    expect(afterReversal.rows).toHaveLength(cases.length);
    expect(afterReversal.rows).toContainEqual(expect.objectContaining({ id: recentlyOverdue, remainingCents: "10000" }));
    expect((await register(scope + "&agingBucket=CURRENT")).headers.get("cache-control")).toBe("private, no-store");
    expect((await register(scope + "&agingBucket=CURRENT", "customer-viewer")).status).toBe(403);
    expect((await register(scope + "&agingBucket=CURRENT", customerAccountId)).status).toBe(401);
    expect((await register("currency=USD&agingBucket=CURRENT")).status).toBe(422);
    expect((await register(scope + "&agingBucket=UNKNOWN")).status).toBe(422);
    expect(await data(await register(`customerAccountId=${other.customerAccountId}&currency=USD&agingBucket=TOTAL`), 200)).toEqual([]);
    expect(await data(await register(`customerAccountId=${customerAccountId}&currency=EUR&agingBucket=TOTAL`), 200)).toEqual([]);

    const { rows: [summary] } = await service.accountsReceivableAging(reviewer, customerAccountId);
    for (const [amount, , bucket] of receivablesAgingColumns) {
      const invoices = await bucketRows(bucket);
      const matching = cases.filter((entry) => bucket === "TOTAL" || entry.bucket === bucket);
      expect(invoices.map(({ id }) => id)).toEqual(matching.toReversed().map(({ id }) => id));
      const currentBalance = invoices.reduce((sum, row) => sum + row.baseAmountCents - row.paidCents - row.creditCents, 0);
      expect(String(currentBalance)).toBe(summary[amount]);
      const ages = new Map<string, number>(matching.map(({ id, age }) => [id, age]));
      expect(invoices.every((row) => row.isOverdue === (ages.get(row.id)! > 0))).toBe(true);
    }

    // A second currency shares the due window but belongs only in its own register results and export.
    const otherCurrencyId = randomUUID();
    await db.$executeRaw`
      INSERT INTO "CommercialInvoice" ("id","subscriptionId","customerAccountId","periodStartsAt","periodEndsAt",
        "currency","baseAmountCents","createdByIdentityId","reason")
      VALUES (${otherCurrencyId}::uuid,${historicalSubscription}::uuid,${customerAccountId}::uuid,
        ${month(-22)},${month(-21)},'EUR',23000,${reviewer.platformIdentityId}::uuid,${reason})
    `;
    await db.$executeRaw`
      UPDATE "CommercialInvoice" SET "status"='ISSUED', "issuedAt"=now()-interval '600 days', "dueAt"=now()
      WHERE "id"=${otherCurrencyId}::uuid
    `;
    const upcomingQuery = `status=OUTSTANDING&sort=DUE_ASC&dueStart=${dueStart.toISOString().slice(0, 10)}&dueEnd=${dueEnd.toISOString().slice(0, 10)}`;
    const allCurrencyRegister = await register(`customerAccountId=${customerAccountId}&${upcomingQuery}&includeTotals=1`);
    expect(allCurrencyRegister.status).toBe(200);
    const currencyPayload = await allCurrencyRegister.json();
    expect(currencyPayload.data).toHaveLength(4);
    expect(currencyPayload.totals).toEqual([
      { currency: "EUR", draftCount: "0", issuedCount: "1", voidedCount: "0",
        issuedCents: "23000", paidCents: "0", creditCents: "0", outstandingCents: "23000" },
      { currency: "USD", draftCount: "0", issuedCount: "3", voidedCount: "0",
        issuedCents: "30000", paidCents: "0", creditCents: "0", outstandingCents: "30000" },
    ]);
    const totalsRequest = `customerAccountId=${customerAccountId}&${upcomingQuery}&format=totals-csv`;
    expect((await register(totalsRequest, "customer-viewer")).status).toBe(403);
    expect((await register(totalsRequest + "&offset=50")).status).toBe(422);
    expect((await register(totalsRequest + "&includeTotals=1")).status).toBe(422);
    const totalsExport = await register(totalsRequest);
    expect(totalsExport.status).toBe(200);
    expect(totalsExport.headers.get("cache-control")).toBe("private, no-store");
    expect(totalsExport.headers.get("content-disposition")).toContain("trace-qms-invoice-register-totals.csv");
    const totalsCsv = await totalsExport.text();
    expect(totalsCsv.trimEnd().split("\r\n").slice(1)).toEqual([
      '"EUR","0","1","0","23000","0","0","23000"',
      '"USD","0","3","0","30000","0","0","30000"',
    ]);
    expect(await db.$queryRaw`
      SELECT "actorIdentityId","metadata" FROM "PlatformAuditEvent"
      WHERE "action"='invoice.register.totals.exported' AND "metadata"->>'customerAccountId'=${customerAccountId}
    `).toMatchObject([{
      actorIdentityId: platformActors.get("viewer")!.platformIdentityId,
      metadata: { customerAccountId, status: "OUTSTANDING", rowCount: 2, sort: "DUE_ASC",
        sha256: createHash("sha256").update(totalsCsv).digest("hex") },
    }]);
    const currencyQuery = scope + "&" + upcomingQuery;
    const currencyRows = await data<(RegisterRow & { invoiceNumber: string })[]>(await register(currencyQuery), 200);
    expect(currencyRows.map(row => row.id)).toEqual(upcoming.rows.map(row => row.id));
    expect(await data(await register(currencyQuery.replace("USD", "EUR")), 200))
      .toMatchObject([{ id: otherCurrencyId }]);
    expect((await register(`currency=USD&${upcomingQuery}`)).status).toBe(422);
    expect((await register(currencyQuery + "&format=csv", "customer-viewer")).status).toBe(403);
    const currencyExport = await register(currencyQuery + "&format=csv");
    expect(currencyExport.status).toBe(200);
    const currencyCsv = await currencyExport.text();
    expect(exportedNumbers(currencyCsv)).toEqual(currencyRows.map(row => `"${row.invoiceNumber}"`));
    expect(await db.$queryRaw`
      SELECT "metadata"->>'currency' AS currency FROM "PlatformAuditEvent" WHERE "action" = 'invoice.register.exported'
        AND "metadata"->>'sha256' = ${createHash("sha256").update(currencyCsv).digest("hex")}
    `).toEqual([{ currency: "USD" }]);
  });

  it("binds exact payment and credit context to the existing billing request, idempotency and permission boundaries", async () => {
    const reviewer=await platformActor("b71-reviewer",["platform.subscription.read","platform.subscription.manage"]);
    await platformActor("b71-support",["platform.support.request"]);
    await platformActor("b71-billing-support",["platform.support.request","platform.subscription.read","platform.organization.read"]);
    const mine=await customer(), foreign=await customer();
    async function invoiceFor(subscriptionId:string,offset:number){
      const invoice=await service.createDraftInvoice(reviewer,{subscriptionId,periodStartsAt:month(offset),reason});
      await service.transitionInvoice(reviewer,{invoiceId:invoice.id,action:"ISSUE",expectedStatus:"DRAFT",dueAt:new Date(Date.now()+864000000),reason});
      return invoice;
    }
    const invoice=await invoiceFor(mine.subscriptionId,-2), otherInvoice=await invoiceFor(foreign.subscriptionId,-2);
    const wrongInvoice=await invoiceFor(mine.subscriptionId,-1);
    const payment=await service.recordInvoicePayment(reviewer,{invoiceId:invoice.id,amountCents:1000,method:"ACH",receivedAt:new Date(Date.now()-1000),reference:"synthetic-b71-payment",reason});
    const credit=await service.recordInvoiceCredit(reviewer,{invoiceId:invoice.id,amountCents:500,reference:"synthetic-b71-credit",reason});
    const actor=labActors.get(mine.customerAccountId)!;
    const noGrant=await db.user.create({data:{organizationId:actor.organizationId,email:`${randomUUID()}@example.invalid`,firstName:"Synthetic",lastName:"No billing",status:"ACTIVE"}});
    labActors.set(noGrant.id,{organizationId:actor.organizationId,userId:noGrant.id});
    const input={subject:"Question about a payment receipt",description:"Please explain this synthetic transaction.",category:"BILLING",priority:"NORMAL",submissionKey:randomUUID(),
      billingInvoiceId:invoice.id,billingTransaction:{kind:"receipt",id:payment.id}};
    const submit=(body:object=input,who:string=mine.customerAccountId,requestOrigin=origin)=>submitHelpRequest(req("/api/help/support-requests",who,body,"POST",requestOrigin));
    expect((await submit({...input,billingInvoiceId:undefined})).status).toBe(400);
    expect((await submit({...input,category:"GENERAL"})).status).toBe(400);
    expect((await submit({...input,billingTransaction:{kind:"invoice",id:payment.id}})).status).toBe(400);
    expect((await submit({...input,billingTransaction:{kind:"receipt",id:credit.id}})).status).toBe(404);
    expect((await submit({...input,billingInvoiceId:wrongInvoice.id})).status).toBe(404);
    expect((await submit({...input,billingInvoiceId:otherInvoice.id},foreign.customerAccountId)).status).toBe(404);
    expect((await submit(input,foreign.customerAccountId)).status).toBe(404);
    expect((await submit(input,noGrant.id)).status).toBe(404);
    expect((await submit(input,mine.customerAccountId,"https://foreign.example.test")).status).toBe(403);
    const body=supportSubmissionBody({...input,billingTransaction:{kind:"receipt",id:payment.id},pageContext:"billing",browserFamily:"Chrome"},input.submissionKey);
    // The browser lost the successful response. Retrying the exact frozen
    // bytes must return one request and preserve original invoice/receipt context.
    const send=vi.fn<typeof fetch>().mockImplementationOnce(async(_url,init)=>{
      const result=await submit(JSON.parse(String(init?.body)));expect(result.status).toBe(201);
      throw new Error("Synthetic lost response");
    }).mockImplementation(async(_url,init)=>submit(JSON.parse(String(init?.body))));
    expect(await sendSupportSubmission(body,send)).toEqual({kind:"uncertain"});
    const replay=await sendSupportSubmission(body,send);
    expect(replay.kind).toBe("confirmed");
    if(replay.kind!=="confirmed")throw new Error("Expected confirmed support request");
    expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
    const receiptRequest={id:replay.id};
    Object.assign(input,{pageContext:"billing",browserFamily:"Chrome"});
    expect(await data(await submit(),200)).toMatchObject({id:receiptRequest.id});
    const creditContext={kind:"credit",id:credit.id};
    expect((await submit({...input,billingTransaction:creditContext})).status).toBe(409);
    expect((await submit({...input,billingTransaction:undefined})).status).toBe(409);
    const creditRequest=await data<{id:string}>(await submit({...input,billingTransaction:creditContext,submissionKey:randomUUID()}),201);
    const read=(id:string,who:string=mine.customerAccountId)=>listHelpRequests(req("/api/help/support-requests?id="+id,who));
    expect(await data(await read(receiptRequest.id),200)).toMatchObject([{id:receiptRequest.id,billingInvoice:{id:invoice.id},billingTransaction:input.billingTransaction}]);
    expect(await data(await read(creditRequest.id),200)).toMatchObject([{id:creditRequest.id,billingTransaction:creditContext}]);
    expect((await read(receiptRequest.id,foreign.customerAccountId)).status).toBe(404);
    expect((await read(receiptRequest.id,noGrant.id)).status).toBe(404);
    const search=await data(await readClientBillingRequests(req("/api/billing/requests?search="+payment.id,mine.customerAccountId)),200);
    expect(search).toMatchObject({matched:1,items:[{id:receiptRequest.id,billingTransaction:input.billingTransaction}]});
    const path="/api/billing/requests",exact=(kind:"receipt"|"credit",id:string,invoiceId=invoice.id,extra="",who:string=mine.customerAccountId)=>
      readClientBillingRequests(req(path+"?"+new URLSearchParams({invoiceId,transactionKind:kind,transactionId:id})+extra,who));
    const receiptHistory=await data(await exact("receipt",payment.id,invoice.id,"&status=ACTIVE"),200);
    expect(receiptHistory).toMatchObject({filters:{status:"ACTIVE",search:""},transaction:input.billingTransaction,
      invoice:{id:invoice.id},matched:1,counts:{open:1,acknowledged:0,closed:0,total:1},page:1,pageSize:25,items:[{id:receiptRequest.id,billingTransaction:input.billingTransaction}]});
    expect(await data(await exact("credit",credit.id),200)).toMatchObject({transaction:creditContext,matched:1,items:[{id:creditRequest.id,billingTransaction:creditContext}]});
    const detailQuery="&requestId="+receiptRequest.id;
    const detail=await data(await exact("receipt",payment.id,invoice.id,detailQuery),200);
    expect(detail).toMatchObject({id:receiptRequest.id,description:input.description,billingInvoice:{id:invoice.id},billingTransaction:input.billingTransaction});
    expect(await data(await exact("credit",credit.id,invoice.id,"&requestId="+creditRequest.id),200)).toMatchObject({id:creditRequest.id,billingTransaction:creditContext});
    expect((await exact("credit",credit.id,invoice.id,detailQuery)).status).toBe(404);
    expect((await exact("receipt",payment.id,wrongInvoice.id,detailQuery)).status).toBe(404);
    expect((await exact("receipt",payment.id,invoice.id,detailQuery,foreign.customerAccountId)).status).toBe(404);

    expect(await data(await exact("receipt",payment.id,invoice.id,"&page=2"),200)).toMatchObject({matched:1,page:2,items:[]});
    expect(await data(await exact("receipt",payment.id,invoice.id,"&status=CLOSED"),200)).toMatchObject({matched:0,items:[]});
    expect(await data(await exact("receipt",payment.id,invoice.id,"&search=unmatched"),200)).toMatchObject({matched:0,items:[]});
    for(const query of ["?transactionKind=receipt&transactionId="+payment.id,"?invoiceId="+invoice.id+"&transactionKind=receipt","?invoiceId="+invoice.id+"&transactionId="+payment.id])
      expect((await readClientBillingRequests(req(path+query,mine.customerAccountId))).status).toBe(400);
    expect((await exact("receipt",payment.id,wrongInvoice.id)).status).toBe(404);
    expect((await exact("credit",payment.id)).status).toBe(404);
    expect((await exact("receipt",randomUUID())).status).toBe(404);
    expect((await exact("receipt",payment.id,invoice.id,"",foreign.customerAccountId)).status).toBe(404);
    expect((await exact("receipt",payment.id,invoice.id,"",noGrant.id)).status).toBe(403);
    expect((await exact("receipt",payment.id,invoice.id,"&transactionId="+payment.id)).status).toBe(400);
    const role=await db.role.findFirstOrThrow({where:{organizationId:actor.organizationId,name:"Billing viewer"}});
    const peer=await db.user.create({data:{organizationId:actor.organizationId,email:`${randomUUID()}@example.invalid`,firstName:"Synthetic",lastName:"Transaction peer",status:"ACTIVE"}});
    labActors.set(peer.id,{organizationId:actor.organizationId,userId:peer.id});
    await db.$executeRaw`INSERT INTO "UserRole" ("organizationId","userId","roleId","scopeType")
      VALUES (${actor.organizationId}::uuid,${peer.id}::uuid,${role.id}::uuid,'ORGANIZATION')`;
    expect(await data(await exact("receipt",payment.id,invoice.id,"",peer.id),200)).toMatchObject({matched:0,items:[]});
    expect((await exact("receipt",payment.id,invoice.id,detailQuery,peer.id)).status).toBe(404);

    const peerReceipt=await data<{id:string}>(await submit({...input,submissionKey:randomUUID()},peer.id),201);
    expect(await data(await exact("receipt",payment.id,invoice.id,"",peer.id),200)).toMatchObject({matched:1,items:[{id:peerReceipt.id}]});
    expect(await data(await exact("receipt",payment.id),200)).toMatchObject({matched:1,items:[{id:receiptRequest.id}]});

    const intake="/api/platform/support/intake?status=OPEN";
    const support=await data<{id:string;billingTransaction:unknown}[]>(await readHelpIntake(req(intake,"b71-support")),200);
    expect(support.find(row=>row.id===receiptRequest.id)?.billingTransaction).toBeNull();
    const billing=await data<{id:string;billingTransaction:unknown}[]>(await readHelpIntake(req(intake,"b71-billing-support")),200);
    expect(billing.find(row=>row.id===receiptRequest.id)).toMatchObject({billingInvoiceId:invoice.id,billingTransaction:input.billingTransaction});
    expect(await data(await readBillingWorklist(req("/api/platform/support/billing-worklist?invoiceId="+invoice.id,"b71-billing-support")),200)).toMatchObject({
      total:3,items:expect.arrayContaining([expect.objectContaining({id:receiptRequest.id,billingTransaction:input.billingTransaction})])
    });
    // Database guards reject a new mismatched transaction and any post-submission replacement.
    await expect(db.$executeRaw`UPDATE "HelpSupportRequest" SET "billingPaymentId"=NULL WHERE id=${receiptRequest.id}::uuid`).rejects.toThrow(/immutable/);
    await expect(db.$executeRaw`INSERT INTO "HelpSupportRequest" ("id","organizationId","submittedByUserId","subject","description","category","priority","billingInvoiceId","billingPaymentId")
      VALUES(gen_random_uuid(),${actor.organizationId}::uuid,${actor.userId}::uuid,'Synthetic mismatch','Synthetic mismatch transaction','BILLING','NORMAL',${wrongInvoice.id}::uuid,${payment.id}::uuid)`).rejects.toThrow();
    expect(await db.auditEvent.findMany({where:{organizationId:actor.organizationId,entityId:receiptRequest.id,action:"HELP_SUPPORT_REQUEST_SUBMITTED"}})).toMatchObject([{metadata:{billingInvoiceId:invoice.id,billingTransaction:input.billingTransaction}}]);
    // The requester retains their request and public resolution after permission revocation, but not the billing identifiers.
    await db.$executeRaw`DELETE FROM "UserRole" WHERE "organizationId"=${actor.organizationId}::uuid AND "userId"=${actor.userId}::uuid`;
    const revoked=await data<{id:string;billingInvoice?:unknown;billingTransaction?:unknown}[]>(await read(receiptRequest.id),200);
    expect(revoked[0].id).toBe(receiptRequest.id);
    expect(revoked[0]).not.toHaveProperty("billingInvoice");expect(revoked[0]).not.toHaveProperty("billingTransaction");
    expect((await submit(input)).status).toBe(404);
    expect((await exact("receipt",payment.id)).status).toBe(403);
    expect((await exact("receipt",payment.id,invoice.id,detailQuery)).status).toBe(403);

  }, 30000);

  it("reconciles current and overdue balances by currency and authorizes direct downloads", async () => {
    const { customerAccountId, subscriptionId, planVersionId } = await customer();
    const other = await customer();
    const draft = await service.createDraftInvoice(reviewer, { subscriptionId, periodStartsAt: month(-3), reason });
    const usd = await service.createDraftInvoice(reviewer, { subscriptionId, periodStartsAt: month(-2), reason });
    const dueAt = new Date(Date.now() + 86400000 * 10);
    await service.transitionInvoice(reviewer, { invoiceId: usd.id, action: "ISSUE", expectedStatus: "DRAFT", dueAt, reason });

    // Historical invoice denominated in a different currency, with a controlled historical issue and due date.
    const historicSub = randomUUID();
    const eur = randomUUID();
    await db.$executeRaw`
      INSERT INTO "Subscription" ("id","customerAccountId","planVersionId","status","startsAt","endsAt")
      VALUES (${historicSub}::uuid,${customerAccountId}::uuid,${planVersionId}::uuid,'ACTIVE',${month(-14)},${month(-12)})
    `;
    await db.$executeRaw`
      INSERT INTO "CommercialInvoice" ("id","subscriptionId","customerAccountId","periodStartsAt","periodEndsAt",
        "currency","baseAmountCents","createdByIdentityId","reason")
      VALUES (${eur}::uuid,${historicSub}::uuid,${customerAccountId}::uuid,${month(-14)},${month(-13)},'EUR',20000,
        ${reviewer.platformIdentityId}::uuid,${reason})
    `;
    await db.$executeRaw`
      UPDATE "CommercialInvoice" SET "status"='ISSUED', "issuedAt"=now()-interval '60 days', "dueAt"=now()-interval '45 days'
      WHERE "id"=${eur}::uuid
    `;
    const receivedAt = new Date(Date.now() - 86400000);
    receivedAt.setUTCHours(23, 59, 59, 999);
    const receivedDay = receivedAt.toISOString().slice(0, 10);
    const followingDay = new Date(receivedAt.getTime() + 1).toISOString().slice(0, 10);
    const payment = await service.recordInvoicePayment(reviewer, {
      invoiceId: usd.id, amountCents: 11000, method: "ACH", receivedAt, reference: "payment-1", reason,
    });
    const credit = await service.recordInvoiceCredit(reviewer, { invoiceId: usd.id, amountCents: 4000, reference: "credit-1", reason });
    const settlementDetail = (kind: string, id: string, actor?: string) =>
      clientSettlement(req(`/api/billing/transactions/${kind}/${id}`, actor), { params: Promise.resolve({ kind, id }) });
    const recordedPayment = await settlementDetail("receipt", payment.id, customerAccountId);
    expect(recordedPayment.headers.get("cache-control")).toBe("private, no-store");
    const paymentDetail = await data(recordedPayment, 200);
    expect(paymentDetail).toMatchObject({ kind: "receipt", id: payment.id, invoiceId: usd.id,
      invoiceNumber: usd.invoiceNumber, currency: "USD", amountCents: "11000", netAmountCents: "11000",
      transactionAt: receivedAt.toISOString(), recordedAt: expect.any(String), method: "ACH", reversedAt: null });
    expect(JSON.stringify(paymentDetail)).not.toContain("payment-1");
    expect(JSON.stringify(paymentDetail)).not.toContain(reason);
    expect(await data(await settlementDetail("credit", credit.id, customerAccountId), 200)).toMatchObject({
      kind: "credit", id: credit.id, invoiceId: usd.id, amountCents: "4000", netAmountCents: "4000", method: null, reversedAt: null });
    for (const [kind, id] of [["receipt", payment.id], ["credit", credit.id]]) {
      expect((await settlementDetail(kind, id)).status).toBe(401);
      const foreign = await settlementDetail(kind, id, other.customerAccountId);
      expect(foreign.status).toBe(404);
      expect(await foreign.json()).toEqual({ error: "Transaction not found" });
    }
    expect((await settlementDetail("receipt", credit.id, customerAccountId)).status).toBe(404);
    expect((await settlementDetail("credit", payment.id, customerAccountId)).status).toBe(404);
    expect((await settlementDetail("receipt", randomUUID(), customerAccountId)).status).toBe(404);
    expect((await settlementDetail("invoice", usd.id, customerAccountId)).status).toBe(400);
    expect((await settlementDetail("receipt", "invalid", customerAccountId)).status).toBe(400);
    const creditDocument = (actor?: string, format = "csv", id = credit.id) =>
      download(req(`/download?kind=credit&id=${id}&format=${format}`, actor));
    const appliedMemo = await creditDocument(customerAccountId);
    expect(appliedMemo.status).toBe(200);
    expect(appliedMemo.headers.get("cache-control")).toBe("private, no-store");
    expect(appliedMemo.headers.get("content-disposition")).toContain("trace-qms-credit-memo.csv");
    const appliedMemoText = await appliedMemo.text();
    expect(appliedMemoText).toContain('"Status","Applied"');
    expect(appliedMemoText).toContain('"Net applied credit (cents)","4000"');
    expect(appliedMemoText).toContain(`"Credit memo ID","${credit.id}"`);
    expect(appliedMemoText).not.toContain("credit-1");
    expect(appliedMemoText).not.toContain(reason);
    expect((await creditDocument()).status).toBe(401);
    const crossTenantMemo = await creditDocument(other.customerAccountId);
    expect(crossTenantMemo.status).toBe(404);
    expect(await crossTenantMemo.json()).toEqual({ error: "Document not found" });
    expect((await creditDocument(customerAccountId, "csv", payment.id)).status).toBe(404);
    const balances = () => overview(req("/overview", customerAccountId))
      .then(r => data<{ balances: Record<string, unknown>[]; historyCurrencies: string[] }>(r, 200));
    expect((await balances()).historyCurrencies).toEqual(["EUR", "USD"]);
    const otherOverview = await data<{ historyCurrencies: string[] }>(await overview(req("/overview", other.customerAccountId)), 200);
    expect(otherOverview.historyCurrencies).toEqual([]);
    expect((await balances()).balances).toMatchObject([
      { currency: "EUR", invoiceCount: "1", outstandingCents: "20000", currentCents: "0", dueSoonCents: "0", days31to60Cents: "20000" },
      { currency: "USD", invoiceCount: "1", outstandingCents: "35000", currentCents: "35000", dueSoonCents: "35000", netPaidCents: "11000", netCreditCents: "4000" },
    ]);
    const registerUrl = `/api/platform/invoices?customerAccountId=${customerAccountId}`;
    expect(await data(await platformInvoiceRegister(req(registerUrl + "&currency=USD&agingBucket=CURRENT", "viewer")), 200))
      .toMatchObject([{ id: usd.id, paidCents: 11000, creditCents: 4000, isOverdue: false }]);
    const scopedRegister = (params: string, actor = "viewer") =>
      platformInvoiceRegister(req("/api/platform/invoices?" + params, actor));
    const bySubscription = await data<{ id: string }[]>(await scopedRegister(`subscriptionId=${subscriptionId}`), 200);
    expect(bySubscription.map(row => row.id)).toEqual([usd.id, draft.id]);
    expect(await data(await scopedRegister(`customerAccountId=${customerAccountId}&invoiceId=${draft.id}`), 200))
      .toMatchObject([{ id: draft.id, status: "DRAFT" }]);
    expect(await data(await scopedRegister(`customerAccountId=${other.customerAccountId}&invoiceId=${draft.id}`), 200)).toEqual([]);
    expect(await data(await scopedRegister(`customerAccountId=${other.customerAccountId}&subscriptionId=${subscriptionId}`), 200)).toEqual([]);
    expect((await scopedRegister(`invoiceId=${draft.id}`, "customer-viewer")).status).toBe(403);
    expect((await scopedRegister("invoiceId=invalid")).status).toBe(422);
    expect((await scopedRegister("status=UNKNOWN")).status).toBe(422);
    expect(await data(await platformInvoiceRegister(req(registerUrl + "&status=DRAFT", "viewer")), 200))
      .toMatchObject([{ id: draft.id, status: "DRAFT" }]);
    expect(await data(await platformInvoiceRegister(req(registerUrl + "&status=ISSUED&currency=USD&agingBucket=CURRENT", "viewer")), 200))
      .toMatchObject([{ id: usd.id, status: "ISSUED" }]);
    expect(await data(await platformInvoiceRegister(req(registerUrl + "&status=VOIDED", "viewer")), 200)).toEqual([]);
    const draftSearch = await data<{ id: string; status: string; isOverdue: boolean }[]>(await platformInvoiceRegister(req(
      registerUrl + "&search=" + encodeURIComponent(draft.invoiceNumber), "viewer",
    )), 200);
    expect(draftSearch.find((row) => row.id === draft.id)).toMatchObject({ status: "DRAFT", isOverdue: false });
    const invoiceDetail = (invoiceId: string, actor?: string) =>
      clientInvoice(req(`/invoices/${invoiceId}`, actor), { params: Promise.resolve({ invoiceId }) });
    const invoiceResponse = await invoiceDetail(usd.id, customerAccountId);
    expect(invoiceResponse.headers.get("cache-control")).toBe("private, no-store");
    expect(await data(invoiceResponse, 200)).toMatchObject({
      id: usd.id, invoiceNumber: usd.invoiceNumber, currency: "USD", status: "ISSUED",
      settlementStatus: "PARTIAL", baseAmountCents: 50000, paidCents: "11000",
      creditCents: "4000", remainingCents: "35000", dueAt: dueAt.toISOString(),
    });
    expect((await invoiceDetail(usd.id)).status).toBe(401);
    const crossTenantInvoice = await invoiceDetail(usd.id, other.customerAccountId);
    expect(crossTenantInvoice.status).toBe(404);
    expect(await crossTenantInvoice.json()).toEqual({ error: "Invoice not found" });
    expect((await invoiceDetail(draft.id, customerAccountId)).status).toBe(404);
    expect((await invoiceDetail("invalid", customerAccountId)).status).toBe(400);
    const historyRows = (query: string, actor: string = customerAccountId) =>
      clientHistory(req(`/history?${query}`, actor))
        .then(response => data<{ rows: Record<string, unknown>[] }>(response, 200)).then(value => value.rows);
    expect(await historyRows("kind=PAYMENTS&currency=USD")).toMatchObject([{ id: payment.id, currency: "USD" }]);
    expect(await historyRows("kind=PAYMENTS&currency=EUR")).toEqual([]);
    expect(await historyRows("kind=CREDITS&currency=USD")).toMatchObject([{ id: credit.id, currency: "USD" }]);
    expect(await historyRows("kind=CREDITS&currency=EUR")).toEqual([]);
    expect(await historyRows("kind=CREDITS&currency=USD", other.customerAccountId)).toEqual([]);
    const filteredCredits = await exportBillingHistory(req("/history/export?kind=CREDITS&currency=EUR", customerAccountId));
    expect(filteredCredits.status).toBe(200);
    expect((await filteredCredits.text()).trimEnd().split("\r\n")).toHaveLength(1);

    expect(await historyRows("kind=PAYMENTS&currency=USD&status=RECORDED")).toMatchObject([{ id: payment.id }]);
    expect(await historyRows("kind=CREDITS&currency=USD&status=RECORDED")).toMatchObject([{ id: credit.id }]);
    expect(await historyRows("kind=PAYMENTS&status=REVERSED")).toEqual([]);
    expect(await historyRows("kind=CREDITS&status=REVERSED")).toEqual([]);
    const invoiceRows = (currency: string, agingBucket: string, actor?: string) =>
      historyRows(`currency=${currency}&agingBucket=${agingBucket}`, actor);
    expect(await invoiceRows("EUR", "DAYS_31_60")).toMatchObject([{ id: eur, remainingCents: "20000", overdue: true }]);
    expect(await invoiceRows("USD", "CURRENT")).toMatchObject([{ id: usd.id, remainingCents: "35000", overdue: false }]);
    expect(await invoiceRows("EUR", "DAYS_1_30")).toEqual([]);
    expect(await invoiceRows("USD", "DAYS_31_60")).toEqual([]);
    expect(await invoiceRows("EUR", "DAYS_31_60", other.customerAccountId)).toEqual([]);
    expect(await historyRows("agingBucket=DAYS_31_60")).toMatchObject([{ id: eur, remainingCents: "20000" }]);
    expect(await historyRows("agingBucket=DAYS_31_60", other.customerAccountId)).toEqual([]);
    expect(await historyRows("currency=EUR&status=OVERDUE")).toMatchObject([{ id: eur, remainingCents: "20000" }]);
    expect(await historyRows("currency=USD&status=OVERDUE")).toEqual([]);
    expect(await historyRows("currency=EUR&status=OVERDUE", other.customerAccountId)).toEqual([]);
    expect(await historyRows("status=OUTSTANDING")).toMatchObject([
      { id: usd.id, remainingCents: "35000", settlementStatus: "PARTIAL", overdue: false },
      { id: eur, remainingCents: "20000", settlementStatus: "OPEN", overdue: true },
    ]);
    expect(await historyRows("currency=USD&status=OUTSTANDING")).toMatchObject([{ id: usd.id }]);
    expect(await historyRows("currency=EUR&status=OUTSTANDING")).toMatchObject([{ id: eur }]);

    const dueDay = dueAt.toISOString().slice(0, 10);
    const dueQuery = `status=OUTSTANDING&dueStart=${dueDay}&dueEnd=${dueDay}`;
    expect(await historyRows(dueQuery)).toMatchObject([{ id: usd.id, currency: "USD", remainingCents: "35000" }]);
    expect(await historyRows(dueQuery + "&currency=EUR")).toEqual([]);
    expect(await historyRows(dueQuery, other.customerAccountId)).toEqual([]);
    const dueCsv = await exportBillingHistory(req("/history/export?" + dueQuery, customerAccountId));
    expect(dueCsv.status).toBe(200);
    const dueReceipt=await verifyBillingHistoryCsv(dueCsv.clone(),dueQuery,"details");
    expect(dueReceipt.rowCount).toBe(1);
    const duePayload=await dueCsv.text();
    const dueRows = duePayload.trimEnd().split("\r\n");
    expect(dueRows).toHaveLength(2);
    expect(dueRows[1]).toContain(`"${usd.invoiceNumber}","USD"`);
    const dueAudit = await db.auditEvent.findMany({
      where: { action: "BILLING_HISTORY_EXPORTED_CSV", entityId: customerAccountId },
    });
    expect(dueAudit).toEqual(expect.arrayContaining([expect.objectContaining({
      newHash:createHash("sha256").update(duePayload).digest("hex"),
      metadata: expect.objectContaining({
        filters: { kind: "INVOICES", status: "OUTSTANDING", dueStart: dueDay, dueEnd: dueDay }, rowCount: 1,
        format:"details",sha256:createHash("sha256").update(duePayload).digest("hex"),
        scopeSha256:dueCsv.headers.get("x-billing-history-scope-sha256"),observedAt:dueReceipt.observedAt,
      }),
    })]));
    expect((await clientHistory(req("/history?kind=PAYMENTS&dueStart=" + dueDay, customerAccountId))).status).toBe(400);

    const outstandingCsv = await exportBillingHistory(req("/history/export?currency=USD&status=OUTSTANDING", customerAccountId));
    expect(outstandingCsv.status).toBe(200);
    expect(outstandingCsv.headers.get("cache-control")).toBe("private, no-store");
    const outstandingExport = await outstandingCsv.text();
    expect(outstandingExport.trimEnd().split("\r\n")).toHaveLength(2);
    expect(outstandingExport).toContain('"50000","11000","4000","35000","PARTIAL","No"');
    expect(outstandingExport).not.toContain('"EUR"');
    expect(await historyRows(`kind=INVOICES&end=${receivedDay}`)).toMatchObject([{ id: eur }]);
    expect(await historyRows(`kind=PAYMENTS&start=${receivedDay}&end=${receivedDay}`)).toMatchObject([{ id: payment.id }]);
    expect(await historyRows(`kind=PAYMENTS&start=${followingDay}`)).toEqual([]);
    expect(await historyRows(`kind=CREDITS&start=${followingDay}`)).toMatchObject([{ id: credit.id }]);
    expect(await historyRows(`kind=CREDITS&end=${receivedDay}`)).toEqual([]);
    expect(await historyRows(`kind=PAYMENTS&end=${receivedDay}`, other.customerAccountId)).toEqual([]);
    const invoiceActivity = (kind: string, number = usd.invoiceNumber, actor?: string) =>
      historyRows(`kind=${kind}&number=${number}`, actor);
    expect(await invoiceActivity("INVOICES")).toMatchObject([{ id: usd.id }]);
    expect(await invoiceActivity("PAYMENTS")).toMatchObject([{
      id: payment.id, invoiceId: usd.id, amountCents: 11000, netAmountCents: 11000, method: "ACH", reversedAt: null,
    }]);
    expect(await invoiceActivity("CREDITS")).toMatchObject([{
      id: credit.id, invoiceId: usd.id, amountCents: 4000, netAmountCents: 4000, reversedAt: null,
    }]);
    expect(await invoiceActivity("INVOICES", draft.invoiceNumber)).toEqual([]);
    for (const kind of ["INVOICES", "PAYMENTS", "CREDITS"]) {
      expect(await invoiceActivity(kind, usd.invoiceNumber, other.customerAccountId)).toEqual([]);
    }
    expect(verifyBillingOverview(await data(await overview(req("/overview",customerAccountId)),200))).toBeDefined();
    // Exact contract scope applies to invoice pages, transaction rows, totals and exports.
    for(const [kind,expected] of [["INVOICES",usd.id],["PAYMENTS",payment.id],["CREDITS",credit.id]] as const){
      const query="kind="+kind+"&subscriptionId="+subscriptionId;
      const actual=await data(await clientHistory(req("/history?"+query,customerAccountId)),200);
      expect(assertBillingHistoryPage(actual,query,1).rows).toMatchObject([{id:expected,subscriptionId}]);
      expect(await historyRows(query)).toMatchObject([{id:expected}]);
      expect(await historyRows(query,other.customerAccountId)).toEqual([]);
      expect(await historyRows(query+"&invoiceId="+eur)).toEqual([]);
      const details=await exportBillingHistory(req("/history/export?"+query,customerAccountId));
      expect(details.status).toBe(200);
      expect((await verifyBillingHistoryCsv(details.clone(),query,"details")).rowCount).toBe(1);
      expect((await details.text()).trimEnd().split("\r\n")).toHaveLength(2);
      const totals=await exportBillingHistory(req("/history/export?"+query+"&format=totals-csv",customerAccountId));
      expect(totals.status).toBe(200);
      expect((await verifyBillingHistoryCsv(totals.clone(),query,"totals")).rowCount).toBe(1);
      await expect(verifyBillingHistoryCsv(totals.clone(),query,"details")).rejects.toThrow();
      const totalsCsv=await totals.text();
      expect(totalsCsv.trimEnd().split("\r\n")).toHaveLength(2);expect(totalsCsv).toContain('"USD"');expect(totalsCsv).not.toContain('"EUR"');
    }
    expect(await historyRows("kind=INVOICES&subscriptionId="+historicSub)).toMatchObject([{id:eur}]);
    expect(await historyRows("kind=PAYMENTS&subscriptionId="+historicSub)).toEqual([]);
    expect(await historyRows("kind=INVOICES&subscriptionId="+other.subscriptionId)).toEqual([]);
    expect((await clientHistory(req("/history?subscriptionId=invalid",customerAccountId))).status).toBe(400);
    expect((await clientHistory(req("/history?subscriptionId="+subscriptionId+"&subscriptionId="+historicSub,customerAccountId))).status).toBe(400);
    await service.reverseInvoicePayment(reviewer, { paymentId: payment.id, reason });
    await service.reverseInvoiceCredit(reviewer, { creditId: credit.id, reason });
    expect(await historyRows(`kind=PAYMENTS&status=REVERSED&start=${receivedDay}&end=${receivedDay}`))
      .toMatchObject([{ id: payment.id, netAmountCents: 0 }]);
    expect(await historyRows("kind=CREDITS&status=REVERSED")).toMatchObject([{ id: credit.id, netAmountCents: 0 }]);
    expect(await historyRows("kind=PAYMENTS&status=RECORDED")).toEqual([]);
    expect(await historyRows("kind=CREDITS&status=RECORDED")).toEqual([]);
    expect(await historyRows("kind=PAYMENTS&status=REVERSED", other.customerAccountId)).toEqual([]);
    const overdueCsv = await exportBillingHistory(req("/history/export?status=OVERDUE&agingBucket=DAYS_31_60", customerAccountId));
    expect(overdueCsv.status).toBe(200);
    const overdueExport = await overdueCsv.text();
    expect(overdueExport.trimEnd().split("\r\n")).toHaveLength(2);
    expect(overdueExport).toContain('"20000","0","0","20000","OPEN","Yes"');
    expect(overdueExport).not.toContain('"USD"');
    const reversedCredit = await exportBillingHistory(req(`/history/export?kind=CREDITS&status=REVERSED&number=${usd.invoiceNumber}`, customerAccountId));
    expect(reversedCredit.status).toBe(200);
    expect(await reversedCredit.text()).toContain('"4000","0","Reversed"');

    const reversedMemo = await creditDocument(customerAccountId, "print");
    expect(reversedMemo.status).toBe(200);
    expect(reversedMemo.headers.get("content-type")).toContain("text/html");
    expect(await reversedMemo.text()).toMatch(/<td>Status<\/td><td>Reversed<\/td>.*<td>Net applied credit \(cents\)<\/td><td>0<\/td>.*<td>Reversed at \(UTC\)<\/td><td>\d{4}-/);
    const reversedPdf = await creditDocument(customerAccountId, "pdf");
    expect(reversedPdf.status).toBe(200);
    expect(reversedPdf.headers.get("content-type")).toBe("application/pdf");
    expect(reversedPdf.headers.get("content-disposition")).toContain("trace-qms-credit-memo.pdf");
    expect(await reversedPdf.text()).toContain("Status | Reversed");

    const statementPath = `/statement?start=${receivedDay}&end=${followingDay}`;
    const statement = await data<{ transactions: unknown[] }>(await statementPreview(req(statementPath, customerAccountId)), 200);
    expect(statement.transactions).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "INVOICE_ISSUED", invoiceId: usd.id, documentId: null }),
      expect.objectContaining({ kind: "PAYMENT", invoiceId: usd.id, documentId: payment.id, amountCents: "-11000" }),
      expect.objectContaining({ kind: "PAYMENT_REVERSAL", invoiceId: usd.id, documentId: payment.id, amountCents: "11000" }),
      expect.objectContaining({ kind: "CREDIT", invoiceId: usd.id, documentId: credit.id, amountCents: "-4000" }),
      expect.objectContaining({ kind: "CREDIT_REVERSAL", invoiceId: usd.id, documentId: credit.id, amountCents: "4000" }),
    ]));
    const otherStatement = await data<{ transactions: unknown[] }>(await statementPreview(req(statementPath, other.customerAccountId)), 200);
    expect(otherStatement.transactions).toEqual([]);
    const reconciliation = await data(await clientReconciliation(req(statementPath.replace("/statement","/reconciliation"),customerAccountId)),200);
    expect(reconciliation).toMatchObject({currencies:[
      {currency:"EUR",currentBalanceCents:"20000",differenceCents:"0",exceptionCount:"0"},
      {currency:"USD",currentBalanceCents:"50000",differenceCents:"0",exceptionCount:"0"}
    ],exceptions:[]});
    const euroStatement = await data(await statementPreview(req(statementPath + "&currency=EUR", customerAccountId)), 200);
    expect(euroStatement).toMatchObject({
      currency: "EUR", transactions: [], hasMore: false,
      currencyTotals: [{ currency: "EUR", openingCents: "20000", closingCents: "20000", periodChangeCents: "0" }],
    });
    const dollarStatement = await data<{ currencyTotals: { currency: string }[]; transactions: { currency: string }[] }>(
      await statementPreview(req(statementPath + "&currency=USD", customerAccountId)), 200,
    );
    expect(dollarStatement.currencyTotals.map(row => row.currency)).toEqual(["USD"]);
    expect(dollarStatement.transactions.map(row => row.currency)).toEqual(Array(statement.transactions.length).fill("USD"));
    const privateEuro = await data(await statementPreview(req(statementPath + "&currency=EUR", other.customerAccountId)), 200);
    expect(privateEuro).toMatchObject({ currencyTotals: [], transactions: [] });
    expect((await statementPreview(req(statementPath + "&currency=eur", customerAccountId))).status).toBe(400);

    const statementDownload = `/download?kind=statement&start=${receivedDay}&end=${followingDay}&currency=EUR`;
    const euroCsv = await download(req(statementDownload + "&scope=period", customerAccountId));
    expect(euroCsv.status).toBe(200);
    expect(euroCsv.headers.get("content-disposition")).toContain("trace-qms-statement-EUR-");
    const statementCsv = await euroCsv.text();
    expect(statementCsv).toContain('"Currency filter","EUR"');
    expect(statementCsv).toContain('"EUR","20000","20000","0"');
    expect(statementCsv).not.toContain('"USD"');
    const euroPrint = await download(req(statementDownload + "&format=print&page=1", customerAccountId));
    expect(euroPrint.status).toBe(200);
    expect(await euroPrint.text()).toContain("<td>Currency filter</td><td>EUR</td>");
    const euroPdf = await download(req(statementDownload + "&format=pdf&page=1", customerAccountId));
    expect(euroPdf.status).toBe(200);
    expect(euroPdf.headers.get("content-type")).toBe("application/pdf");
    const { organizationId: statementOrg } = labActors.get(customerAccountId)!;
    expect(await db.auditEvent.findMany({
      where: { organizationId: statementOrg, action: "BILLING_STATEMENT_EXPORTED_CSV" },
    })).toMatchObject([{ metadata: { currency: "EUR", scope: "period", transactionCount: 0 } }]);

    expect(await invoiceActivity("PAYMENTS")).toMatchObject([{
      id: payment.id, amountCents: 11000, netAmountCents: 0, method: "ACH", reversedAt: expect.any(String),
    }]);
    expect(await invoiceActivity("CREDITS")).toMatchObject([{
      id: credit.id, amountCents: 4000, netAmountCents: 0, reversedAt: expect.any(String),
    }]);
    expect((await balances()).balances[1]).toMatchObject({ currency: "USD", outstandingCents: "50000", netPaidCents: "0", netCreditCents: "0" });
    const { rows: aging } = await service.accountsReceivableAging(reviewer, customerAccountId);
    expect(aging).toMatchObject([
      { currency: "EUR", totalCents: "20000", days31to60Cents: "20000" },
      { currency: "USD", totalCents: "50000", currentCents: "50000" },
    ]);

    const platformExport = (params: string, actor?: string) =>
      platformAging(req("/platform/aging?format=csv&" + params, actor));
    const customerScope = `customerAccountId=${customerAccountId}`;
    const readAging = await platformAging(req("/platform/aging?" + customerScope, "viewer"));
    expect(await readAging.json()).toMatchObject({ data: aging, asOf: expect.any(String) });
    expect((await platformExport(customerScope, customerAccountId)).status).toBe(401);
    expect((await platformExport(customerScope, "customer-viewer")).status).toBe(403);
    expect((await platformExport("customerAccountId=" + randomUUID(), "viewer")).status).toBe(404);
    expect((await platformExport("customerAccountId=invalid", "viewer")).status).toBe(422);

    const otherInvoice = await service.createDraftInvoice(reviewer, {
      subscriptionId: other.subscriptionId, periodStartsAt: month(-2), reason,
    });
    await service.transitionInvoice(reviewer, {
      invoiceId: otherInvoice.id, action: "ISSUE", expectedStatus: "DRAFT", dueAt, reason,
    });
    expect(await historyRows("currency=USD&status=OUTSTANDING", other.customerAccountId)).toMatchObject([{ id: otherInvoice.id }]);
    expect(await historyRows("currency=USD&status=OUTSTANDING")).toMatchObject([{ id: usd.id }]);
    await db.$executeRaw`
      UPDATE "CustomerAccount" SET "displayName"='=Synthetic lab' WHERE "id"=${customerAccountId}::uuid
    `;
    const exported = await platformExport(customerScope + "&search=eur", "viewer");
    expect(exported.status).toBe(200);
    expect(exported.headers.get("cache-control")).toBe("private, no-store");
    expect(exported.headers.get("content-disposition")).toContain("attachment");
    const csv = await exported.text();
    expect(csv).toContain(`"${customerAccountId}","'=Synthetic lab","EUR","1","0.00","0.00","200.00"`);
    expect(csv).not.toContain('"USD"');
    expect(csv).not.toContain(other.customerAccountId);

    const portfolio = await platformExport("search=" + other.customerAccountId, "viewer");
    expect(portfolio.status).toBe(200);
    const portfolioCsv = await portfolio.text();
    expect(portfolioCsv).toContain(`"${other.customerAccountId}","Synthetic lab","USD","1","500.00"`);
    expect(portfolioCsv).not.toContain(customerAccountId);

    const viewer = platformActors.get("viewer")!;
    const audit = await db.$queryRaw<{ metadata: unknown }[]>`
      SELECT "metadata" FROM "PlatformAuditEvent" WHERE "action"='invoice.aging.exported'
        AND "actorIdentityId"=${viewer.platformIdentityId}::uuid
        AND "actorMembershipId"=${viewer.platformMembershipId}::uuid
    `;
    expect(audit).toHaveLength(2);
    expect(audit.map(row => row.metadata)).toEqual(expect.arrayContaining([
      { scope: "CUSTOMER", customerAccountId, filtered: true, format: "csv", asOf: expect.any(String),
        rowCount: 1, sha256: createHash("sha256").update(csv).digest("hex") },
      { scope: "PORTFOLIO", customerAccountId: null, filtered: true, format: "csv", asOf: expect.any(String),
        rowCount: 1, sha256: createHash("sha256").update(portfolioCsv).digest("hex") },
    ]));

    expect(await data(await invoiceDetail(usd.id, customerAccountId), 200)).toMatchObject({
      settlementStatus: "OPEN", paidCents: "0", creditCents: "0", remainingCents: "50000",
    });
    expect(await data(await invoiceDetail(eur, customerAccountId), 200)).toMatchObject({
      currency: "EUR", overdue: true, remainingCents: "20000",
    });
    const voided = await service.createDraftInvoice(reviewer, { subscriptionId, periodStartsAt: month(-1), reason });
    await service.transitionInvoice(reviewer, { invoiceId: voided.id, action: "ISSUE", expectedStatus: "DRAFT", dueAt, reason });
    await service.transitionInvoice(reviewer, { invoiceId: voided.id, action: "VOID", expectedStatus: "ISSUED", reason });
    expect(await data(await invoiceDetail(voided.id, customerAccountId), 200)).toMatchObject({
      id: voided.id, status: "VOIDED", settlementStatus: "VOIDED", remainingCents: "0",
      baseAmountCents: 50000, overdue: false, voidedAt: expect.any(String),
    });

    expect(await historyRows("currency=USD&status=OUTSTANDING")).toMatchObject([{ id: usd.id }]);
    expect(await historyRows("currency=USD&status=VOIDED")).toMatchObject([{ id: voided.id }]);
    expect(await data(await platformInvoiceRegister(req(registerUrl + "&status=VOIDED", "viewer")), 200))
      .toMatchObject([{ id: voided.id, status: "VOIDED" }]);

    const document = (invoiceId: string, actor?: string) => download(req(`/download?kind=invoice&id=${invoiceId}`, actor));
    const clientCsv = await document(usd.id, customerAccountId);
    expect(clientCsv.status).toBe(200);
    const verifiedInvoice=await verifyFinancialExport(clientCsv.clone(),exportPaths.document+"?kind=invoice&id="+usd.id);
    await expect(verifyFinancialExport(clientCsv.clone(),exportPaths.document+"?kind=invoice&id="+eur)).rejects.toThrow();
    const platformDocument = (id: string, actor = "viewer", format = "csv") => platformInvoiceDocument(
      req(`/api/platform/invoices/${id}/document?format=${format}`, actor),
      { params: Promise.resolve({ invoiceId: id }) },
    );
    expect((await platformDocument(usd.id, "customer-viewer")).status).toBe(403);
    expect((await platformDocument(usd.id, customerAccountId)).status).toBe(401);
    expect((await platformDocument(draft.id)).status).toBe(404);
    expect((await platformDocument(usd.id, "viewer", "unknown")).status).toBe(422);
    const platformCsv = await platformDocument(usd.id);
    expect(platformCsv.status).toBe(200);
    expect(platformCsv.headers.get("cache-control")).toBe("private, no-store");
    const csvPayload = await platformCsv.text();
    expect(csvPayload).toBe(await clientCsv.text());
    const voidedCopy = await platformDocument(voided.id, "viewer", "print");
    expect(voidedCopy.status).toBe(200);
    expect(await voidedCopy.text()).toContain("<td>status</td><td>VOIDED</td>");
    const platformPdf = await platformDocument(usd.id, "viewer", "pdf");
    expect(platformPdf.headers.get("content-type")).toBe("application/pdf");
    const pdfDigest = createHash("sha256").update(new Uint8Array(await platformPdf.arrayBuffer())).digest("hex");
    const activityDocument = (invoiceId: string, kind: string, documentId: string, format = "csv") => platformInvoiceDocument(
      req(`/api/platform/invoices/${invoiceId}/document?` + new URLSearchParams({ kind, documentId, format }), "viewer"),
      { params: Promise.resolve({ invoiceId }) },
    );
    expect((await activityDocument(eur, "receipt", payment.id)).status).toBe(404);
    expect((await activityDocument(otherInvoice.id, "credit", credit.id)).status).toBe(404);
    expect((await activityDocument(usd.id, "receipt", credit.id)).status).toBe(404);
    expect((await activityDocument(usd.id, "invoice", credit.id)).status).toBe(422);
    expect(await data(await settlementDetail("receipt", payment.id, customerAccountId), 200)).toMatchObject({
      id: payment.id, amountCents: "11000", netAmountCents: "0", reversedAt: expect.any(String) });
    expect(await data(await settlementDetail("credit", credit.id, customerAccountId), 200)).toMatchObject({
      id: credit.id, amountCents: "4000", netAmountCents: "0", reversedAt: expect.any(String) });
    const platformReceipt = await activityDocument(usd.id, "receipt", payment.id, "pdf");
    expect(platformReceipt.status).toBe(200);
    const receiptDigest = createHash("sha256").update(new Uint8Array(await platformReceipt.arrayBuffer())).digest("hex");
    const platformMemo = await activityDocument(usd.id, "credit", credit.id);
    expect(platformMemo.status).toBe(200);
    const memoCsv = await platformMemo.text();
    expect(memoCsv).toContain('"Status","Reversed"');
    expect(memoCsv).toContain('"Net applied credit (cents)","0"');
    expect((await document(usd.id, other.customerAccountId)).status).toBe(404);
    expect((await document(usd.id)).status).toBe(401);
    expect((await document(draft.id, customerAccountId)).status).toBe(404);
    const receipt = await download(req(`/download?kind=receipt&id=${payment.id}&format=pdf`, customerAccountId));
    expect(receipt.status).toBe(200);
    expect(receipt.headers.get("content-type")).toBe("application/pdf");
    await verifyFinancialExport(receipt.clone(),exportPaths.document+"?kind=receipt&id="+payment.id+"&format=pdf");
    expect(createHash("sha256").update(new Uint8Array(await receipt.arrayBuffer())).digest("hex")).toBe(receiptDigest);
    const agingPrint = await download(req("/download?kind=aging&format=print", customerAccountId));
    expect(agingPrint.status).toBe(200);
    expect(agingPrint.headers.get("content-type")).toContain("text/html");
    expect(await agingPrint.text()).toContain("<td>USD</td>");
    const agingScope = "/download?kind=aging&currency=EUR";
    const euroAging = await download(req(agingScope, customerAccountId));
    expect(euroAging.status).toBe(200);
    expect(euroAging.headers.get("Cache-Control")).toBe("private, no-store");
    expect(euroAging.headers.get("content-disposition")).toContain("trace-qms-aging-EUR.csv");
    await verifyFinancialExport(euroAging.clone(),"/api/billing"+agingScope);
    await expect(verifyFinancialExport(euroAging.clone(),exportPaths.document+"?kind=aging&currency=USD")).rejects.toThrow();
    const euroAgingCsv = await euroAging.text();
    expect(euroAgingCsv).toContain('"Currency filter","EUR"');
    expect(euroAgingCsv).toContain('"EUR","0","0","20000","0","0","0","20000"');
    expect(euroAgingCsv).not.toContain('"USD"');
    const euroAgingPrint = await download(req(agingScope + "&format=print", customerAccountId));
    expect(euroAgingPrint.status).toBe(200);
    expect(await euroAgingPrint.text()).toContain("<td>Currency filter</td><td>EUR</td>");
    const euroAgingPdf = await download(req(agingScope + "&format=pdf", customerAccountId));
    expect(euroAgingPdf.status).toBe(200);
    expect(euroAgingPdf.headers.get("content-disposition")).toContain("trace-qms-aging-EUR.pdf");
    await verifyFinancialExport(euroAgingPdf.clone(),"/api/billing"+agingScope+"&format=pdf");
    expect(await euroAgingPdf.text()).toContain("Currency filter | EUR");
    expect((await download(req(agingScope, undefined))).status).toBe(401);
    expect((await download(req("/download?kind=aging&currency=eur", customerAccountId))).status).toBe(400);

    await db.$executeRaw`UPDATE "CustomerAccount" SET "displayName"='Laboratório de teste' WHERE "id"=${customerAccountId}::uuid`;
    const invoicePdf = () => download(req(`/download?kind=invoice&id=${usd.id}&format=pdf`, customerAccountId));
    const accentedInvoice = await invoicePdf();
    expect(accentedInvoice.status).toBe(200);
    expect(await accentedInvoice.text()).toContain(String.raw`Laborat\363rio de teste`);
    await db.$executeRaw`UPDATE "CustomerAccount" SET "displayName"='東京' WHERE "id"=${customerAccountId}::uuid`;
    expect((await invoicePdf()).status).toBe(422);
    expect((await platformDocument(usd.id, "viewer", "pdf")).status).toBe(422);
    const platformDocumentAudit = await db.$queryRaw<{ actorIdentityId: string; entityId: string; metadata: object }[]>`
      SELECT "actorIdentityId","entityId","metadata" FROM "PlatformAuditEvent"
      WHERE "action"='invoice.document.exported' AND "entityId" IN (${usd.id}::uuid,${voided.id}::uuid)
    `;
    expect(platformDocumentAudit).toHaveLength(5);
    expect(platformDocumentAudit.every(event => event.actorIdentityId === viewer.platformIdentityId)).toBe(true);
    expect(platformDocumentAudit).toEqual(expect.arrayContaining([
      expect.objectContaining({ entityId: usd.id, metadata: {
        customerAccountId, format: "csv", sha256: createHash("sha256").update(csvPayload).digest("hex"),
      } }),
      expect.objectContaining({ entityId: usd.id, metadata: { customerAccountId, format: "pdf", sha256: pdfDigest } }),
      expect.objectContaining({ entityId: voided.id, metadata: { customerAccountId, format: "print", sha256: expect.any(String) } }),
      expect.objectContaining({ entityId: usd.id, metadata: {
        customerAccountId, format: "pdf", kind: "receipt", documentId: payment.id, sha256: receiptDigest,
      } }),
      expect.objectContaining({ entityId: usd.id, metadata: {
        customerAccountId, format: "csv", kind: "credit", documentId: credit.id,
        sha256: createHash("sha256").update(memoCsv).digest("hex"),
      } }),
    ]));

    const otherActor = labActors.get(other.customerAccountId)!;
    const otherSession = { ...otherActor, scope: "LABORATORY" } as const;
    expect(await canOpenClientBilling(otherSession, ["billing.read"])).toBe(true);
    await db.$executeRaw`DELETE FROM "UserRole" WHERE "userId"=${otherActor.userId}::uuid`;
    expect(await canOpenClientBilling(otherSession, ["billing.read"])).toBe(false);
    expect((await invoiceDetail(otherInvoice.id, other.customerAccountId)).status).toBe(403);
    expect((await exportBillingHistory(req("/history/export", other.customerAccountId))).status).toBe(403);
    expect((await download(req("/download?kind=aging&currency=EUR", other.customerAccountId))).status).toBe(403);
    expect(await db.auditEvent.count({
      where: { organizationId: otherActor.organizationId, action: "BILLING_DOCUMENT_EXPORTED" },
    })).toBe(0);

    const actor = labActors.get(customerAccountId)!;
    const exports = await db.auditEvent.findMany({
      where: { organizationId: actor.organizationId, action: "BILLING_DOCUMENT_EXPORTED" },
    });
    expect(exports).toHaveLength(12);
    expect(exports.every(event => event.actorUserId === actor.userId && event.entityId === customerAccountId)).toBe(true);
    expect(exports.every(event=>typeof event.newHash==="string"&&event.newHash.length===64)).toBe(true);
    expect(exports.find(event=>event.newHash===clientCsv.headers.get(receiptHeaders.content))?.metadata).toMatchObject({
      scopeSha256:clientCsv.headers.get(receiptHeaders.scope),exportRecordCount:verifiedInvoice.recordCount,exportByteCount:verifiedInvoice.blob.size,
    });
    expect(exports.map(event => event.metadata)).toEqual(expect.arrayContaining([
      { kind: "invoice", format: "csv", documentId: usd.id },
      { kind: "invoice", format: "pdf", documentId: usd.id },
      { kind: "receipt", format: "pdf", documentId: payment.id },
      { kind: "aging", format: "print", observedAt: expect.any(String) },
      { kind: "aging", format: "csv", currency: "EUR", observedAt: expect.stringMatching(/Z$/) },
      { kind: "aging", format: "print", currency: "EUR", observedAt: expect.stringMatching(/Z$/) },
      { kind: "aging", format: "pdf", currency: "EUR", observedAt: expect.stringMatching(/Z$/) },
      { kind: "credit", format: "csv", documentId: credit.id },
      { kind: "credit", format: "print", documentId: credit.id },
      { kind: "credit", format: "pdf", documentId: credit.id },
      { kind: "statement", format: "print", currency: "EUR", start: receivedDay, end: followingDay, scope: "page", page: 1, transactionCount: 0 },
      { kind: "statement", format: "pdf", currency: "EUR", start: receivedDay, end: followingDay, scope: "page", page: 1, transactionCount: 0 },
    ].map(metadata=>expect.objectContaining(metadata))));
  }, 30000); // Multiple ledger reads, direct downloads and export receipts.
});

// The sandbox persistence suite uses the same guarded disposable PostgreSQL service.
registerHostedSandboxPersistenceTests();
