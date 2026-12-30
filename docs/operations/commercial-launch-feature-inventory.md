# Trace QMS commercial launch feature inventory

**Development baseline** · December 8, 2026 · [Draft PR #765](https://github.com/Trace-Scientific/trace-document-control-qms/pull/765)

The table records the source paths inspected on the development branch and the remaining work. A normal product entry point is listed where one was verified in source. Acceptance evidence and release approvals are tracked separately.

| Module | Verified in source | Remaining development or release evidence |
| --- | --- | --- |
| Document Control and Policy Management | [Documents workspace](../../src/components/document-control-dashboard.tsx), [governed document routes](../../src/app/api/documents), and [record management](../../src/app/api/records) cover controlled policies, revisions, review, approval, distribution and records. The record library filters by status and groups authorized archive and exact-file export actions in one expandable form per record. Add document groups the writing and private file upload paths. The file library refreshes the draft list after a save. From a draft, authors can open Files with that revision selected, refresh scan status, and return to verify the attachment. Document revision details keep the current record in view and open version comparison on request. Assigned reviewers can filter by due status and open the next urgent-first periodic review in My periodic reviews. Managers can filter missing or ineligible reviewers and route a pending review directly from the organization queue. Final-approver assignments now use one searchable review-queue register with a direct governed document link, eligible replacement options, reason and exact observed assignment revision; stale edits must reload. Reviewer delegation, reassignment, and final technical review correction use one expandable form per eligible assignment. The form shows the eligible reviewer choices or the effect of the correction before an explicit save with a required reason. The unified acknowledgment distribution supports multiple roles, sites and departments with a deduplicated, revision-bound preview and audited exact-retry receipts; My Acknowledgments orders urgent assignments first. | Confirm the final role presets and workflow status language during the product-wide UX pass. Carry forward the accepted demo results. |
| Personnel | [Personnel workspace](../../src/components/personnel-management-workspace.tsx), [credentials](../../src/components/personnel-credential-workspace.tsx) and [qualifications](../../src/components/personnel-qualification-workspace.tsx) are available from the main workspace. The Personnel library keeps status and current assignments visible, groups employee changes in one expandable row, and opens the job assignment form with the employee selected. Ending an assignment or terminating employment requires a date and an audit reason. | Confirm personnel status changes, assignment history and qualification due dates against the release build. |
| Training and Competency | [My Training](../../src/components/my-training-workspace.tsx), [training management](../../src/components/training-management-workspace.tsx) and [competency management](../../src/components/competency-management-workspace.tsx) expose assignments, evidence, assessment and remediation. The My work menu in the dashboard header opens personal training and document acknowledgments according to the signed-in user’s access. Training shows actionable courses first and supports course search and status filters for ready, overdue, and awaiting manager verification. History and certificates open on request. Training Management keeps assignment and course lists visible, with reporting and course configuration tools in labeled expandable sections. Managers can filter the assignment register to passing assessments awaiting verification and open cancellation or reassignment with the assignment already selected. | Include the previously accepted evidence safeguards in release regression coverage and confirm consistent completion feedback. |
| Equipment, Calibration and Maintenance | [Equipment operations](../../src/components/equipment-operations-workspace.tsx) and [equipment APIs](../../src/app/api/equipment) provide the register and governed service, compliance and evidence workflows. The register stays visible while registration, equipment actions, and history open on demand. Service and repair use the selected equipment record. Hold, recall, calibration, and maintenance shortcuts open the matching panel with the instrument selected. | Verify the accepted calibration and maintenance paths and linked signed-CAPA clearance gate against the final release build. |
| Inventory | [Inventory lot workspace](../../src/components/inventory-lot-workspace.tsx) and [inventory APIs](../../src/app/api/inventory) cover catalog, lot register, receipt and evidence. Lot records groups certificates, disposition history and labeling beside the direct stock and review actions. | Carry forward receiving evidence and site/department acceptance. Check subscription access on final entry points. |
| Quality Events and CAPA | [Quality workspace](../../src/components/quality-event-workspace.tsx) includes event lifecycle, investigation, CAPA, effectiveness and closure. QA follows existing records and checks both read permissions. The register opens one guided event workspace with a shared consistent snapshot, four stages, an exact next-step shortcut, combined revision-bound lifecycle changes, and preserved signed closure. Authorized users can return to linked source records in QA, PT, validation, risk, audits and management reviews. CAPA worklist prioritizes urgent actions and failed checks; intake can assign an owner in the same save. | Validate QA-to-Quality navigation, lifecycle changes and signed closure using a real synthetic user in the release environment. |
| Proficiency Testing | Laboratory operations → Proficiency testing uses the [existing service](../../src/lib/laboratory/proficiency-testing.ts) for test and method setup, provider programs, events, reported results, scoring, corrective follow-up and status history. Organization-level laboratory read and manage grants control access. The selected event puts the next step above its record, with enrollment, scheduling, cancellation and optional follow-up in expandable panels. | Recorded results, provider scores, and follow-up can carry scanned evidence. Authorized users can reuse an existing Quality Event for an unsatisfactory PT event or create one if needed; verified signed closure fulfills the linked corrective follow-up without a separate investigation. Unlinked PT retains its documented follow-up route. Verify deployed scanner and storage behavior and the synthetic browser workflow. |
| Validation | Laboratory operations → Validation projects uses the [governed service](../../src/lib/laboratory/validation.ts) to select a method version, define acceptance criteria, record results with scanned evidence, review status history, and activate a draft method based on a completed project. Result entry opens under its acceptance criterion, with one criterion form open at a time. Project creation opens on demand. Failed results can reuse a canonical Quality Event or initiate one, retaining the original fail and preventing completion/activation until a distinct passing validation is recorded. | Verify with synthetic users and the configured evidence scanner and object storage in the release environment. |
| QA Programs | **Quality assurance** in the dashboard sidebar opens the [QA workspace](../../src/app/qa/page.tsx) for laboratory users with organization-wide QA read access and, for linked customers, the Quality Events entitlement. The workspace provides annual, monthly and custom plans, indicator definitions and measurements. This branch adds persistent Quality Event and CAPA follow-up, performance rollups, grouped observations, audited summaries and inspection evidence. Warning/outside-limit measurements can reuse a shared event, and inspection reports list unique CAPA actions with all relevant measurement IDs. | The plan selector comes first, with an expandable performance comparison. Approved programs show due and overdue measurement windows first and let users show the full calendar. Objective reviews needing attention appear first, and the comparison shows the overdue review count. Add site and department fields and filtering if those scopes are part of the launch package. Complete synthetic browser acceptance. |
| Risk Management | [Risk register](../../src/components/risk-register-workspace.tsx) records risk, current treatment, owner, likelihood × impact score, review due date, and append-only assessment history. Search current, high/critical and overdue risks. Reuse or create one canonical Quality Event where corrective follow-up is necessary; linked acceptance/retirement waits for signed event closure. | Verify risk-register role access, scoring policy and browser behavior in final acceptance. |
| Operational quality follow-up | Quality → Operational follow-up consolidates failed equipment services, compliance holds, competency deficiencies and deficient supplier assessments, with source-specific permissions, exact links and shared canonical CAPA. | Verify source-specific deep links, redaction and signed closure prerequisites. |
| Supplier Qualification | Laboratory operations → Supplier qualification records suppliers and immutable qualification revisions with evidence, disposition, review date and shared quality follow-up. Qualification is evidence only; it does not change purchasing eligibility. | Verify licensing, revision history, overdue review dates and supplier link reuse. |
| Management Review | Quality → Management review uses the [governed review service](../../src/lib/audits/management-reviews.ts) to schedule reviews, record inputs with scanned evidence, document decisions, assign actions, and track overdue follow-up. The review shows open actions first with overdue items at the top, collapses closed actions and secondary forms, and groups status changes in one action form. An open review can capture dated organization totals from PT, training assignments, equipment, document control, audits, risk and canonical Quality Event/CAPA metrics alongside the existing QA program snapshots. Review actions reuse an existing Quality Event or initiate one linked event, with completion gated on its signed closure. | Verify live scanner and storage delivery and confirm module-scoped browser access. |
| Audit and Accreditation Evidence | Quality → Audits & accreditation evidence uses the [existing audit service](../../src/lib/audits/accreditation.ts) and [requirement evidence service](../../src/lib/audits/requirement-evidence.ts) to manage programs, requirements, and audits, review linked findings, map scanned evidence, and record internal assessments. Separate tabs keep audit work and accreditation evidence in view one at a time. For linked customers, direct accreditation evidence routes also require the Quality Events entitlement in addition to their existing role permissions. Open findings appear highest-severity first, with a single status menu per finding and a collapsed list of closed findings. Findings can link an existing Quality Event or create one canonical follow-up, with signed closure required before closing a linked finding. Users with report export access can download an audited coverage CSV and an inspection ZIP with supporting evidence. | Verify deployed scanner and storage behavior and browser navigation for approved or completed source records linked to requirements. |
| Notifications | [Notification routes](../../src/app/api/notifications), [platform inbox](../../src/app/api/platform/notifications/inbox/route.ts) and [delivery administration](../../src/components/notification-delivery-administration.tsx) exist. | Verify job schedules, delivery, retry handling and tenant ownership in the release environment. |
| Administration and Customer Onboarding | [/platform](../../src/app/platform/page.tsx) and [customer administration](../../src/app/api/platform/customers) cover account records, organization provisioning and administrator enrollment. Newly enrolled laboratory administrators receive the starter roles for licensed Inventory, Proficiency Testing, Validation, QA setup and Management Review. QA approval and billing access require separate grants. In Users & access, administrators can create QA Plan Approver, Billing Viewer, Billing Contacts Only, and Billing Contact Manager roles from reviewed presets, then explicitly assign the role to a user. The customer checklist shows recorded progress through subscription setup, enrollment, activation, first sign-in, billing contacts, sites and departments. Operators with subscription access can see current full-user capacity and open a customer-specific subscription workspace with the customer already selected. [Entitlement inspection](../../src/app/api/platform/entitlements/inspect/route.ts) and [security roles](../../src/app/api/platform/security/roles/route.ts) are available. | Verify a new synthetic customer from enrollment through subscription assignment, tenant access and module entitlement checks. Confirm MFA and recovery behavior for intended release settings. |
| Billing | [/billing](../../src/app/billing/page.tsx) and [client billing routes](../../src/app/api/billing) provide history, contacts, subscription, statement and download routes. [Platform invoices](../../src/app/api/platform/invoices) include aging, payments and credits. [Customer payment activation](../../src/lib/billing/payment-intent-input.ts) keeps online payments and autopay disabled. | Reconcile synthetic invoice history and the six aging buckets with statement totals. Confirm the approved initial payment/collections process, landing order for the billing stack and any separately authorized integration activation. |
| Help Center | [/help](../../src/app/help/page.tsx) and the [controlled user manual baseline](../architecture/controlled-user-manual-launch-baseline.md) provide content and governed release paths. | Review and publish the manual version that matches the release build. Verify that customers can open relevant help from the affected workspaces. |

## Release gates

1. Verify the accreditation and management review workflows in the release environment and complete the remaining cross-module links. Verify the validation and PT workflows with deployed evidence scanning and authorized downloads. Verify QA measurement coverage and review deadlines. Address applicable entitlement gaps.
2. Review the stacked PR base and migrations in landing order. Record which exact commit goes into the validation environment.
3. Complete end-to-end acceptance on that commit, including one synthetic paid-customer scenario without live financial activity. Capture automated results, tenant separation, permission coverage, backup restore evidence and release configuration.
4. Reconcile the [recovery reviewer record](../demo/operator-reset-recovery-runbook.md) with the current signed evidence. The runbook still lists REC-01 independent review fields as pending.
5. Resolve the open evidence on the [release candidate checklist](release-candidate-checklist.md) and obtain explicit approval for merge and production deployment. Record the approved onboarding, support and commercial operating process.


### Proficiency testing release verification

Use a synthetic manager to enroll a program, choose its method version, open an event, record a result and record an unsatisfactory provider score. Confirm closure requires documented follow-up and that the result, score, reasons and follow-up are still present after refreshing. Repeat the read with a read-only user and check that a different organization receives no record for the same event ID. The UI reuses the governed audit-writing operations, and closure serializes with follow-up on the existing event row.


### Validation release verification

Confirm a project cannot start without criteria or complete with a missing or failing result. Record synthetic results against two method versions and verify activation references the selected completed project. Verify validation uploads remain unavailable until the scan passes, evidence access requires the matching result and tenant, and downloads verify the file hash and create an audit event. Historical linked files follow existing document read authorization when validation upload provenance is absent. Project criteria, results and status history retain the existing database protections.


### Management review release verification

Create a review as an authorized manager, document at least one input and one decision, and verify that the review can close with an open follow-up action. Verify that the action can be completed after review closure and that the status history preserves its recorded reason. Check that review IDs and evidence from another organization are unavailable. Imported QA inputs require the QA read grant, with the Quality Event read grant also required for snapshots containing Quality Event or CAPA metrics. Supporting downloads are scoped to a review input and audited after successful hash verification. Historical attachments follow document read authorization when review upload provenance is absent.


### Audit and accreditation release verification

Use a synthetic program, requirement, and audit. Verify that a linked finding belongs to the audit program, must enter review before closure, and blocks audit completion while open. Map evidence and verify that pending-scan files are rejected, that expired and future-dated mappings remain in the history, and that a compliant internal assessment requires at least one current available file. Test the separate audit, program, evidence, and report grants and attempt reads in a second organization. Coverage exports contain counts and internal outcomes. Downloads are private and audited, with file integrity checked before delivery.


### QA measurement schedules and objective reviews

Expected windows use UTC calendar weeks (Monday through Sunday), months, quarters, or years according to each indicator’s stored frequency. Windows are clipped to the program dates and shown under the year of the window end. An approved program’s window is due on its final day and overdue the following day if any days remain uncovered. Existing split or longer measurement records count for the dates they cover. A recorded no-data period is identified separately from an unrecorded period. The schedule offers the first uncovered range for entry and leaves the existing manual entry available.

Objective reviews become overdue after their assigned due date on approved programs. A QA manager can record one review with notes before or after the due date. The retained record includes the reviewer and timestamp and contributes to the inspection export. Draft or cancelled plans do not receive active deadlines, and closed plans show missing records as unrecorded. During release verification, cross a month or year boundary, check legacy partial coverage and no-data records, and confirm that a retried objective review creates one row and one audit event. Test with an additional tenant and a read-only user.


### Proficiency testing evidence and corrective follow-up

Use synthetic submissions, reports, and follow-up files. Confirm a pending or quarantined file cannot be attached and that downloading a linked file requires PT read access, the matching event, and the matching organization. Legacy attachments without PT upload provenance follow existing document permissions. Escalation requires both Quality Event read and manage access in addition to PT read and management access. One unsatisfactory PT event can link to one Quality Event, and retrying escalation returns the existing link without creating a duplicate. The PT closure rule still requires a documented follow-up. Investigation and CAPA are tracked in the linked Quality Event and remain visible only to authorized readers.


### Accreditation inspection packet

From an accreditation program, download the inspection packet as an authorized evidence reader with report export permission. The ZIP contains a readable summary, requirement coverage CSV, internal assessments, evidence status and checksums, and authorized current supporting files. Linked audits and findings require audit read access. Historical, future-dated, unavailable, and restricted mappings are identified, with restricted file names and object keys withheld. The packet is bounded to 100 distinct files, 64 MiB, and 2,000 records per section. Verify the package’s SHA-256 against its export audit record and use synthetic pending, expired, restricted, and changed files to verify that unsafe downloads cannot be included.


### Management review module snapshots

From a planned or in-progress management review, capture a module snapshot to retain current organization totals and the capture time. Each source requires its current organization-level read grant when capturing and viewing the snapshot. Document review totals also require document review management access. Snapshots contain counts without employee names, equipment identifiers, individual test results, or protected source attachments. An unchanged capture of the same module on the same UTC date returns the existing input. Changed counts may be captured as a separate input. Verify capture, repeat capture, review closure, and access after withholding a source grant in the release environment.


### Accreditation source-record links

Link an approved QA program or completed audit, PT event, validation project, management review, or Quality Event to an accreditation requirement. Record the reason the source supports the requirement. The source link is retained as an audited record and opens the original workspace. Both the requirement evidence grant and the source module grant are required to search or create a link. Viewers need both read grants to see an existing link. The inspection packet includes authorized source references and their recorded relevance. Existing file evidence requirements still apply to compliant internal assessments. Verify navigation and permission behavior with synthetic users in the release environment.

### Customer readiness and organization setup handoff (development batch 26)

The customer directory has a bounded and permission-scoped onboarding queue
with next-action recommendations and direct navigation to existing governed
setup operations. The client Billing Center shows aggregate laboratory setup
counts and directs organization administrators to the exact site/department
or user/access workspace. The Organization workspace has searchable current
and historical site and department registers and reuses the selected site for
department creation. The create commands serialize duplicate detection with
organization-scoped creation, preserve historical records and audit new
records only. The recommendations do not replace acceptance or activation
requirements. See [Billing Center scope](../commercial-billing-client-center.md)
for the details and limitations.

### Inventory quality and recall readiness (development batch 43)

In a synthetic tenant, quarantine an accepted lot, link its immutable adverse
disposition to a Quality Event, and verify that release is unavailable pending
signed closure even when an acceptance certificate exists. Link a recall
impact and its recalled lot disposition to the same case. Review affected use
and equipment counts, record a separate impact disposition, then verify that
recall impact closure is blocked until the shared event is signed closed.
Confirm that receipt quantity is posted only once, recalled lots remain
terminal, and completed impact reviews remain visible. Inventory-only readers
see the generic release blocker but not linked Quality Event details. Source
and canonical event counts differ when several records share one event.
Capture the permission-scoped Inventory quality and recall readiness snapshot
in Management Review before and after verified closure. This is lab-specific
readiness evidence, not automatic compliance certification. Deployment and
browser release acceptance remain deferred.

### Consolidated inspection readiness (development batch 44)

Open Reporting & Analytics > Inspection readiness. Verify authorized categories
and use a second tenant, a report-only user, a site-scoped user and a user whose
source grant is revoked. Review exact source links where provided and register
navigation for other categories. Capture a packet with an explicitly chosen
scope and download the ZIP; inspect the print-ready HTML, snapshot JSON and
manifest hashes. Repeat the capture request and verify immutable historical
results after underlying records change. Confirm omitted reference counts for
large registers and that neither current counts nor historical packets represent
a compliance determination. Original module-specific attachments, signatures,
and other controlled records are not copied into this consolidated packet.
Browser acceptance and final release audit remain separate.

### Batch 45 — commercial launch workflow consolidation

Development checkpoint: customer next-action onboarding, laboratory setup overview, expanded exact-match role presets (22 total), explicit separately governed role assignment, current organization-scope/entitlement-aware operational navigation, and candidate Help/manual revisions. No existing assignment is automatically modified. Controlled Help publication and customer/browser acceptance, migration/deployment approval, and final release audit remain pending. Live payments remain disabled.
