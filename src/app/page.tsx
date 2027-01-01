import { OperationalQualityWorkspace } from "@/components/operational-quality-workspace";
import { SupplierQualityWorkspace } from "@/components/supplier-quality-workspace";
import { operationalSources } from "@/lib/quality/operational-follow-up";
import { RiskRegisterWorkspace } from "@/components/risk-register-workspace";
import { AccreditationWorkspace } from "@/components/accreditation-workspace";
import { ManagementReviewWorkspace } from "@/components/management-review-workspace";
import { EquipmentOperationsWorkspace } from "@/components/equipment-operations-workspace";
import { ValidationProjectWorkspace } from "@/components/validation-project-workspace";
import { ProficiencyTestingWorkspace } from "@/components/proficiency-testing-workspace";
import { InventoryLotWorkspace } from "@/components/inventory-lot-workspace";
import { DocumentControlDashboard } from "@/components/document-control-dashboard";
import { LifecycleOperations } from "@/components/lifecycle-operations";
import { ControlledSubmission } from "@/components/controlled-submission";
import { MyAcknowledgments } from "@/components/my-acknowledgments";
import { AcknowledgmentDistribution } from "@/components/acknowledgment-distribution";
import { ControlledCopyAdministration } from "@/components/controlled-copy-administration";
import { RetentionAdministration } from "@/components/retention-administration";
import { RecordManagementWorkspace } from "@/components/record-management-workspace";
import { PersonnelManagementWorkspace } from "@/components/personnel-management-workspace";
import { PersonnelCredentialWorkspace } from "@/components/personnel-credential-workspace";
import { PersonnelQualificationWorkspace } from "@/components/personnel-qualification-workspace";
import { TrainingManagementWorkspace } from "@/components/training-management-workspace";
import { MyTrainingWorkspace } from "@/components/my-training-workspace";
import { CompetencyManagementWorkspace } from "@/components/competency-management-workspace";
import { QualityEventWorkspace } from "@/components/quality-event-workspace";
import { InspectionReadinessWorkspace } from "@/components/inspection-readiness-workspace";
import { ReportingWorkspace } from "@/components/reporting-workspace";
import { QmsModuleShell } from "@/components/qms-module-shell";
import { z } from "zod";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { hashOpaqueToken } from "@/lib/security/crypto";
import { validateSession } from "@/lib/security/session";
import { workspaceVisibility } from "@/lib/security/workspace-visibility";
import { filterLicensedPermissions } from "@/lib/security/module-entitlements";
import { resolveCustomerEntitlement } from "@/lib/platform/subscriptions";
import { canOpenClientBilling } from "@/lib/billing/client-authorization";

export const dynamic = "force-dynamic";

export default async function HomePage({ searchParams }: { searchParams: Promise<Partial<Record<"administration" | "qualityEvent" | "riskRecord" | "capaWork" | "managementReview" | "managementReviewInput" | "managementReviewAction" | "reviewFollowUps" | "audit" | "validationProject" | "ptEvent" | "operationalSource" | "sourceId" | "qualityWork" | "inspectionTarget" | "inventoryLot" | "inventoryLotWork" | "periodicReviewTask" | "supervisorTraining" | "supervisorPeriodicReview" | "supervisorAcknowledgment" | "capaAction" | "accreditationProgram" | "accreditationRequirement" | "trainingAssignment" | "competencyAssessment" | "equipmentRecord" | "equipmentHold" | "supplierRecord" | "auditFinding" | "personnelCredential" | "personnelQualification" | "competencyProgram" | "competencyEmployee" | "documentRecord" | "qualityRecord" | "employeeRecord", string | string[]>>> }) {
  const token = (await cookies()).get("qms_session")?.value;
  if (!token) redirect("/login");
  const session = await db.session.findUnique({
    where: { tokenHash: hashOpaqueToken(token) },
    include: {
      user: {
        include: {
          roles: {
            include: {
              role: {
                include: {
                  permissions: { include: { permission: true } },
                },
              },
            },
          },
        },
      },
    },
  });
  if (!session || !validateSession(token, session).valid || session.user.status !== "ACTIVE") redirect("/login");
  // Platform identities must never render the laboratory workspace, even with a valid session.
  if (session.scope !== "LABORATORY") redirect("/platform");

  const rawPermissionKeys = session.user.roles.flatMap(({ role }) => role.permissions.map(({ permission }) => permission.key));
  const linked = session.scope === "LABORATORY" && (await db.$queryRaw<Array<{id:string}>>`
    SELECT "id" FROM "CustomerAccount" WHERE "organizationId" = ${session.organizationId}::uuid LIMIT 1
  `).length > 0;
  const now = new Date();
  const decisions = new Map<string, boolean>();
  const entitled = async (feature: string) => {
    if (!linked) return true;
    if (!decisions.has(feature)) decisions.set(feature, (await resolveCustomerEntitlement(session.organizationId, feature, now)).entitled);
    return decisions.get(feature) === true;
  };
  const permissionKeys = await filterLicensedPermissions(rawPermissionKeys, key => key, linked, entitled);
  const trainingEntitled = await entitled("training");
  const competencyEntitled = await entitled("competency");
  const qualityEntitled = await entitled("quality_events");
  const laboratoryEntitled = await entitled("laboratory_operations");
  const developmentPreview = process.env.DEPLOYMENT_TIER === "development-preview";
  const securityNavigation = process.env.QMS_MFA_ENROLLMENT_ENABLED === "true" && (
    <nav aria-label="Account security" style={{ padding: "0.75rem 1.5rem" }}>
      <a href="/settings/security">Set up authenticator security</a>
    </nav>
  );
  const [employee] = session.scope === "LABORATORY" && trainingEntitled ? await db.$queryRaw<{ id: string }[]>`
      SELECT e."id"
      FROM "TrainingEmployeeUserLink" l
      JOIN "Employee" e ON e."organizationId" = l."organizationId" AND e."id" = l."employeeId"
      WHERE l."organizationId" = ${session.organizationId}::uuid
        AND l."userId" = ${session.userId}::uuid AND e."status" = 'ACTIVE'
    ` : [];
  if (rawPermissionKeys.length === 0 && employee) {
    return <>
      {securityNavigation}
      <DocumentControlDashboard developmentPreview={developmentPreview} trainingHome
        personalActions={<Link href="/my-work">My work center</Link>}
        operationalWorkspaces={<MyTrainingWorkspace primaryHeading />} />
    </>;
  }
  const canOpenBilling = await canOpenClientBilling(session, permissionKeys);
  const qaGrants = session.scope === "LABORATORY" && permissionKeys.includes("qa.read") ? await db.$queryRaw<Array<{id:string}>>`
    SELECT u.id FROM "User" u JOIN "Organization" o ON o.id=u."organizationId"
    JOIN "UserRole" ur ON ur."organizationId"=u."organizationId" AND ur."userId"=u.id
    JOIN "RolePermission" rp ON rp."roleId"=ur."roleId"
    JOIN "Permission" p ON p.id=rp."permissionId"
    WHERE u.id=${session.userId}::uuid AND u."organizationId"=${session.organizationId}::uuid
    AND u.status='ACTIVE' AND o.active=true AND ur."scopeType"='ORGANIZATION' AND ur."scopeId" IS NULL AND p.key='qa.read' LIMIT 1
  ` : [];
  const accreditationReadPermissions = ["audit.read", "accreditation.read", "requirement_evidence.read"];
  // Derive operational navigation from current organization-wide grants, intersected
  // with licensed permissions. Document operations retain their supported scoped grants.
  const workspaceGrants = session.scope === "LABORATORY" && permissionKeys.length > 0
    ? (await db.$queryRaw<{ key: string }[]>`
      SELECT DISTINCT p.key FROM "UserRole" ur
      JOIN "RolePermission" rp ON rp."roleId" = ur."roleId"
      JOIN "Permission" p ON p.id = rp."permissionId"
      WHERE ur."userId" = ${session.userId}::uuid AND ur."organizationId" = ${session.organizationId}::uuid
        AND ur."scopeType" = 'ORGANIZATION' AND ur."scopeId" IS NULL
    `).filter(grant => permissionKeys.includes(grant.key))
    : [];
  const canReadLabTests = laboratoryEntitled && workspaceGrants.some(grant => grant.key === "lab_test.read");
  const canManageLabTests = laboratoryEntitled && workspaceGrants.some(grant => grant.key === "lab_test.manage");
  const canReadManagementReviews = qualityEntitled && workspaceGrants.some(grant => grant.key === "management_review.read");
  const canReadAccreditation = qualityEntitled && workspaceGrants.some(grant => accreditationReadPermissions.includes(grant.key));
  const visibility = workspaceVisibility(permissionKeys, workspaceGrants.map(grant => grant.key));
  const today = new Date().toISOString().slice(0, 10);

  const documentLaunchers = (
    visibility.controlledSubmission ||
    visibility.lifecycleOperations ||
    visibility.acknowledgmentDistribution ||
    visibility.retentionAdministration
  ) ? (
    <section className="document-operation-launcher-panel" aria-labelledby="document-operation-launcher-heading">
      <div className="section-heading">
        <div>
          <p className="eyebrow">DOCUMENT OPERATIONS</p>
          <h3 id="document-operation-launcher-heading">Document tools</h3>
          <p>Open a focused governed task without leaving the document workspace.</p>
        </div>
      </div>
      <div className="document-operation-launchers">
        {visibility.controlledSubmission && <ControlledSubmission />}
        {visibility.lifecycleOperations && <LifecycleOperations />}
        {visibility.acknowledgmentDistribution && <AcknowledgmentDistribution />}
        {visibility.retentionAdministration && <RetentionAdministration />}
      </div>
    </section>
  ) : null;

  const destination = await searchParams;
  const linkedId = (value: string | string[] | undefined) => z.uuid().safeParse(value).data?.toLowerCase();
  const linkedDocumentRecord=workspaceGrants.some(grant=>grant.key==="document.read")?linkedId(destination.documentRecord):undefined;
  const linkedQualityRecord=visibility.recordManagement?linkedId(destination.qualityRecord):undefined;
  const linkedEmployeeRecord=visibility.personnelManagement?linkedId(destination.employeeRecord):undefined;
  const records = visibility.recordManagement ? (
    <RecordManagementWorkspace
      initialRecordId={linkedQualityRecord}
      canCreate={visibility.recordCreate}
      canArchive={visibility.recordArchive}
      canExport={visibility.recordExport}
      canConfigureTypes={visibility.recordTypeAdministration}
      canManageRetention={visibility.retentionAdministration}
    />
  ) : null;

  const initialAdministration = workspaceGrants.some(grant=>grant.key==="administration.manage") &&
    (destination.administration==="organization"||destination.administration==="access") ? destination.administration : undefined;
  const linkedEvent = linkedId(destination.qualityEvent);
  const initialPeriodicReviewTask=workspaceGrants.some(grant=>grant.key==="document.review.complete")?linkedId(destination.periodicReviewTask):undefined;
  const canReadRisk = visibility.qualityEventManagement && workspaceGrants.some(grant=>grant.key==="quality_event.read");
  const linkedRisk = canReadRisk ? linkedId(destination.riskRecord) : undefined;
  const canOpenMyCapa = visibility.qualityEventManagement && workspaceGrants.some(grant => grant.key === "quality_event.read");
  const supervisorTraining=visibility.trainingManagement&&visibility.trainingManage?linkedId(destination.supervisorTraining):undefined;
  const canOpenSupervisorReview=workspaceGrants.some(g=>g.key==="document.read")&&workspaceGrants.some(g=>g.key==="document.review.manage");
  const supervisorPeriodicReview=canOpenSupervisorReview?linkedId(destination.supervisorPeriodicReview):undefined;
  const supervisorAcknowledgment=workspaceGrants.some(g=>g.key==="document.read")&&workspaceGrants.some(g=>g.key==="document.distribute")
    ?linkedId(destination.supervisorAcknowledgment):undefined;
  const linkedPersonnelCredential=visibility.personnelManagement?linkedId(destination.personnelCredential):undefined;
  const linkedPersonnelQualification=visibility.personnelManagement?linkedId(destination.personnelQualification):undefined;
  const linkedTrainingAssignment=visibility.trainingManagement?linkedId(destination.trainingAssignment):undefined;
  const competencyPairAllowed=visibility.trainingManagement&&visibility.personnelManagement&&competencyEntitled&&destination.inspectionTarget==="competency-requirements";
  const linkedCompetencyProgram=competencyPairAllowed?linkedId(destination.competencyProgram):undefined;
  const linkedCompetencyEmployee=linkedCompetencyProgram?linkedId(destination.competencyEmployee):undefined;
  const linkedCompetencyPair=linkedCompetencyEmployee&&linkedCompetencyProgram?{employeeId:linkedCompetencyEmployee,programId:linkedCompetencyProgram}:undefined;
  const linkedCompetencyAssessment=visibility.trainingManagement&&competencyEntitled?linkedId(destination.competencyAssessment):undefined;
  const linkedEquipment=visibility.equipmentManagement?linkedId(destination.equipmentRecord):undefined;
  const linkedEquipmentHold=linkedEquipment?linkedId(destination.equipmentHold):undefined;
  const linkedCapaAction=canOpenMyCapa&&linkedEvent?linkedId(destination.capaAction):undefined;
  const showMyCapa = canOpenMyCapa && !linkedEvent && destination.capaWork === "mine";
  const linkedReview = canReadManagementReviews ? linkedId(destination.managementReview) : undefined;
  const linkedReviewInput = linkedReview ? linkedId(destination.managementReviewInput) : undefined;
  const linkedReviewAction = linkedReview && !linkedReviewInput ? linkedId(destination.managementReviewAction) : undefined;
  const showAssignedReviewActions = canReadManagementReviews && destination.reviewFollowUps === "mine";
  const openManagementReviews = linkedReview || showAssignedReviewActions ||
    (canReadManagementReviews && destination.reviewFollowUps === "all");
  const linkedProgram=canReadAccreditation&&workspaceGrants.some(grant=>grant.key==="accreditation.read")?linkedId(destination.accreditationProgram):undefined;
  const linkedRequirement=linkedProgram?linkedId(destination.accreditationRequirement):undefined;
  const linkedInventoryLot=visibility.inventoryRead?linkedId(destination.inventoryLot):undefined;
  const linkedInventoryWork=Boolean(linkedInventoryLot&&destination.inventoryLotWork==="1");
  const linkedAudit = canReadAccreditation && workspaceGrants.some(grant => grant.key === "audit.read") ? linkedId(destination.audit) : undefined;
  const linkedFinding=linkedAudit?linkedId(destination.auditFinding):undefined;
  const linkedValidation = canReadLabTests ? linkedId(destination.validationProject) : undefined;
  const linkedPt = canReadLabTests ? linkedId(destination.ptEvent) : undefined;
  const quality = visibility.qualityEventManagement ? (
    <QualityEventWorkspace key={linkedEvent ?? (showMyCapa ? "my-capa" : undefined)} initialEventId={linkedEvent} initialActionId={linkedCapaAction} initialMyCapa={showMyCapa}
      canManage={visibility.qualityEventManage} today={today} userId={session.user.id} />
  ) : null;

  const laboratory = visibility.equipmentManagement ? (
    <EquipmentOperationsWorkspace canManage={visibility.equipmentManage} today={today} initialEquipmentId={linkedEquipment} initialHoldId={linkedEquipmentHold}/>
  ) : null;

  const reporting = visibility.reportingManagement ? (
    <ReportingWorkspace canManage={visibility.reportingManage} canExport={visibility.reportingExport} />
  ) : null;

  const orgGrant=(key:string)=>permissionKeys.includes(key)&&workspaceGrants.some(g=>g.key===key);
  const canReadProcurement=laboratoryEntitled&&orgGrant("procurement.read");
  const linkedSupplier=canReadProcurement?linkedId(destination.supplierRecord):undefined;
  const allowedOperational=orgGrant("quality_event.read")&&qualityEntitled
    ? operationalSources.filter(source=>source==="COMPETENCY_ASSESSMENT"?competencyEntitled&&orgGrant("training.read"):source==="SUPPLIER_QUALIFICATION"?canReadProcurement:source==="MATERIAL_LOT_DISPOSITION"||source==="MATERIAL_RECALL_IMPACT"?laboratoryEntitled&&orgGrant("inventory.read"):orgGrant("equipment.read")):[];
  const requestedOperational=z.enum(operationalSources).safeParse(destination.operationalSource).data;
  const linkedOperational=requestedOperational&&allowedOperational.includes(requestedOperational)?requestedOperational:undefined;
  const linkedOperationalId=linkedOperational?linkedId(destination.sourceId):undefined;
  // Inspection links may only select an existing visible workspace. Exact
  // record IDs are resolved through each tenant-scoped source API.
  const inspectionTargets={
    records:{module:"records",section:"record-library",allowed:visibility.recordManagement},
    personnel:{module:"personnel",section:"people",allowed:visibility.personnelManagement},
    "personnel-credentials":{module:"personnel",section:"credentials",allowed:visibility.personnelManagement},
    "personnel-qualifications":{module:"personnel",section:"qualifications",allowed:visibility.personnelManagement},
    documents:{module:"documents",section:"tools",allowed:!!documentLaunchers},
    training:{module:"training",section:"training",allowed:visibility.trainingManagement},
    "competency-requirements":{module:"training",section:"competency",allowed:competencyEntitled&&visibility.trainingManagement&&visibility.personnelManagement},
    competency:{module:"training",section:"competency",allowed:competencyEntitled&&visibility.trainingManagement},
    audits:{module:"quality",section:"audits-accreditation",allowed:canReadAccreditation},
    equipment:{module:"laboratory",section:"equipment",allowed:visibility.equipmentManagement},
    inventory:{module:"laboratory",section:"inventory",allowed:visibility.inventoryRead},
    suppliers:{module:"laboratory",section:"supplier-quality",allowed:canReadProcurement},
    reporting:{module:"reporting",section:"inspection-readiness",allowed:visibility.reportingManagement},
    "governed-reporting":{module:"reporting",section:"governed-reporting",allowed:visibility.reportingManagement},
  } as const;
  const inspectionTarget=typeof destination.inspectionTarget==="string"&&Object.hasOwn(inspectionTargets,destination.inspectionTarget)
    ? inspectionTargets[destination.inspectionTarget as keyof typeof inspectionTargets]:undefined;
  const target=inspectionTarget?.allowed?inspectionTarget:undefined;
  const initialSection = linkedProgram?"audits-accreditation":linkedOperational?"operational-quality":destination.qualityWork==="events"&&quality?"quality-events": (linkedEvent || showMyCapa) && quality ? "quality-events" : openManagementReviews ? "management-review"
    : linkedRisk ? "risk-management" : linkedAudit ? "audits-accreditation" : linkedPt ? "proficiency-testing" : linkedValidation ? "validation-projects" : target?.section;
  const initialModule = initialSection&&initialSection===target?.section ? target.module : initialSection === "proficiency-testing" || initialSection === "validation-projects"
    ? "laboratory" : initialSection ? "quality" : undefined;

  const operationalWorkspaces = (
    <QmsModuleShell
      key={[initialSection, linkedEvent, linkedCapaAction, showMyCapa, linkedReview, linkedReviewInput, linkedReviewAction, showAssignedReviewActions,
        linkedAudit, linkedFinding, linkedRisk, linkedPt, linkedValidation,linkedOperational,linkedOperationalId,linkedProgram,linkedRequirement,linkedInventoryLot,linkedInventoryWork,supervisorTraining,linkedTrainingAssignment,linkedCompetencyAssessment,linkedEquipment,linkedEquipmentHold,linkedSupplier,linkedPersonnelCredential,linkedPersonnelQualification,linkedCompetencyEmployee,linkedCompetencyProgram,linkedQualityRecord,linkedEmployeeRecord].join(":")}
      initialModule={initialModule} initialSection={initialSection}
      modules={[
        {
          id: "documents",
          label: "Document operations",
          description: "Submission, lifecycle, distribution, copies, folders, and retention.",
          sections: [
            {
              id: "tools",
              label: "Document tools",
              description: "Submission, lifecycle, distribution, and retention actions.",
              content: documentLaunchers,
            },
            {
              id: "copies",
              label: "Controlled copies",
              description: "Issue and reconcile numbered controlled copies.",
              content: visibility.controlledCopies ? <ControlledCopyAdministration /> : null,
            },
          ],
        },
        {
          id: "records",
          label: "Records",
          description: "Governed regulated-record management.",
          content: records,
        },
        {
          id: "personnel",
          label: "Personnel",
          description: "Employees, credentials, and qualifications.",
          sections: [
            {
              id: "people",
              label: "People & assignments",
              description: "Employees, job descriptions, and job assignments.",
              content: visibility.personnelManagement ? <PersonnelManagementWorkspace canManage={visibility.personnelManage} initialEmployeeId={linkedEmployeeRecord} /> : null,
            },
            {
              id: "credentials",
              label: "Credentials",
              description: "Licenses, certifications, registrations, and expiration tracking.",
              content: visibility.personnelManagement ? <PersonnelCredentialWorkspace canManage={visibility.personnelManage} today={today} initialRecordId={linkedPersonnelCredential} /> : null,
            },
            {
              id: "qualifications",
              label: "Qualifications",
              description: "Qualification decisions and supporting evidence.",
              content: visibility.personnelManagement ? <PersonnelQualificationWorkspace canManage={visibility.personnelManage} today={today} initialRecordId={linkedPersonnelQualification} /> : null,
            },
          ],
        },
        {
          id: "training",
          label: "Training & competency",
          description: "Training assignments and competency evidence.",
          sections: [
            {
              id: "training",
              label: "Training",
              description: "Courses, assignments, completions, and lifecycle evidence.",
              content: visibility.trainingManagement ? <TrainingManagementWorkspace canManage={visibility.trainingManage} today={today} initialAssignmentId={supervisorTraining??linkedTrainingAssignment}/> : null,
            },
            {
              id: "competency",
              label: "Competency",
              description: "Programs, assessments, qualification status, and reassessment tracking.",
              content: competencyEntitled && visibility.trainingManagement ? <CompetencyManagementWorkspace canManage={visibility.trainingManage} canManageEvaluators={visibility.trainingManage && visibility.personnelManage} today={today} initialAssessmentId={linkedCompetencyAssessment} initialRequirementPair={linkedCompetencyPair}/> : null,
            },
          ],
        },
        {
          id: "quality",
          label: "Quality",
          description: "Quality events, risk management, management reviews, audits, and accreditation evidence.",
          sections: [
            { id: "quality-events", label: "Quality events", description: "Quality-event management and trending.", content: quality },
            { id:"operational-quality",label:"Operational follow-up",description:"Equipment, competency, supplier and inventory deficiencies.",content:allowedOperational.length?<OperationalQualityWorkspace initialSource={linkedOperational} initialSourceId={linkedOperationalId}/>:null },
            { id:"risk-management",label:"Risk management",description:"Risk assessments, controls, review dates and linked CAPA.",content:canReadRisk?<RiskRegisterWorkspace today={today} initialRiskId={linkedRisk}/>:null },
            {
              id: "management-review",
              label: "Management review",
              description: "Review inputs, decisions, and follow-up actions.",
              content: canReadManagementReviews ? <ManagementReviewWorkspace initialReviewId={linkedReview}
                initialInputId={linkedReviewInput} initialActionId={linkedReviewAction} showAssignedActions={showAssignedReviewActions} /> : null,
            },
            {
              id: "audits-accreditation",
              label: "Audits & accreditation evidence",
              description: "Audit findings, mapped evidence, and requirement coverage.",
              content: canReadAccreditation ? <AccreditationWorkspace initialAuditId={linkedAudit} initialFindingId={linkedFinding} initialProgramId={linkedProgram} initialRequirementId={linkedRequirement}/> : null,
            },
          ],
        },
        {
          id: "laboratory",
          label: "Laboratory operations",
          description: "Equipment, inventory, proficiency testing, and validation.",
          sections: [
            { id: "equipment", label: "Equipment", description: "Instrument status, evidence, and recalls.", content: laboratory },
            { id:"supplier-quality",label:"Supplier qualification",description:"Supplier evidence, qualification reviews and quality follow-up.",content:canReadProcurement?<SupplierQualityWorkspace today={today} initialSupplierId={linkedSupplier}/>:null },
            {
              id: "proficiency-testing",
              label: "Proficiency testing",
              description: "Provider programs, events, results, and corrective follow-up.",
              content: canReadLabTests ? <ProficiencyTestingWorkspace canManage={canManageLabTests} initialEventId={linkedPt} /> : null,
            },
            {
              id: "validation-projects",
              label: "Validation projects",
              description: "Acceptance criteria, results, evidence, and method activation.",
              content: canReadLabTests ? <ValidationProjectWorkspace initialProjectId={linkedValidation} /> : null,
            },
            {
              id: "inventory",
              label: "Inventory",
              description: "Material catalog and lot register.",
              content: visibility.inventoryRead ? <InventoryLotWorkspace canManage={visibility.inventoryManage} today={today} initialLotId={linkedInventoryLot} initialLotWork={linkedInventoryWork}/> : null,
            },
          ],
        },
        {
          id: "reporting",
          label: "Reporting & analytics",
          description: "Inspection readiness, governed reporting, execution history, and exports.",
          sections: [
            {id:"inspection-readiness",label:"Inspection readiness",description:"Outstanding QMS records and captured inspection packets.",content:visibility.reportingManagement?<InspectionReadinessWorkspace/>:null},
            {id:"governed-reporting",label:"Governed reports",description:"Document obligations, reports, execution history and exports.",content:reporting},
          ],
        },
      ]}
    />
  );

  return (
    <>
      {securityNavigation}
      <DocumentControlDashboard
        developmentPreview={developmentPreview}
        key={linkedDocumentRecord}
        initialDocumentId={linkedDocumentRecord}
        initialAdministration={initialAdministration}
        initialPeriodicReviewTask={initialPeriodicReviewTask}
        initialOrganizationReviews={canOpenSupervisorReview&&destination.supervisorPeriodicReview==="1"}
        initialOrganizationReviewTask={initialPeriodicReviewTask?undefined:supervisorPeriodicReview}
        initialAcknowledgmentOversight={initialPeriodicReviewTask||supervisorPeriodicReview?undefined:supervisorAcknowledgment}
        canOpenBilling={canOpenBilling}
        canOpenQa={qaGrants.length === 1}
        canReadManagementReviews={canReadManagementReviews}
        personalActions={(
          session.scope === "LABORATORY"
        ) ? (
          <>
            <Link className="secondary-button" href="/my-work">Open my work center</Link>
            {employee && <Link className="secondary-button" href="/my-training">My Training</Link>}
            {visibility.acknowledgments && <MyAcknowledgments organizationId={session.organizationId} />}
            {canOpenMyCapa && <Link href="/?capaWork=mine#operational-workspaces" prefetch={false}>My CAPA actions</Link>}
            {canReadManagementReviews && <Link href="/?reviewFollowUps=mine#operational-workspaces"
              prefetch={false}>My review follow-ups</Link>}
          </>
        ) : null}
        operationalWorkspaces={operationalWorkspaces}
      />
    </>
  );
}
