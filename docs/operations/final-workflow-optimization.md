# Batch 48 — workflow optimization development reference

Status: development checkpoint, not an approved manual or release approval.

## Source navigation

- Supervisor Work opens the exact pending periodic review in the existing organization review queue. A missing, completed, inaccessible or superseded review does not broaden the target to another record. Return to all organization reviews explicitly. A manager who owns the selected review can open their personal assigned review, subject to normal completion permission.
- Acknowledgment oversight opens the exact outstanding assignment in the document workspace. It reads only assigned recipient, document reference, current effective revision, assignment/deadline timestamps and status. Requires both organization document.read and document.distribute. Unknown, foreign, cancelled, completed or no-longer-current assignments are unavailable. The controlled revision opens through the existing document detail endpoint. There is no manager signature, impersonation, redistribution or acknowledgment completion action.
- Existing periodic review assignment, due-soon and overdue notifications now link to their exact review. Direct assignment notices use personal access. Reminder notices use the organization queue if authorized, otherwise personal access. An identity in a notification is not authorization; all original source checks remain in force. No new delivery or notification type is introduced.
- Review assignment conflicts now reload the source and require the coordinator to review the current state before trying again. Existing assignment evidence and optimistic checks are preserved.

## Reminders and worklist recovery

- Periodic review monitor uses UTC calendar days, consistent with the review worklist. A review due today is not yet overdue; escalation levels apply after 1, 7 and 30 overdue calendar days. Existing stable event keys, unique escalation evidence and per-recipient/channel uniqueness remain unchanged. Pending task observations lock the task before queuing reminders or escalating. Only active same-tenant users with the appropriate organization review grant are eligible; a dual-role reviewer/manager receives a single notice. This is a routing correction, not a change to historical notifications or delivery settings.
- Both employee and supervisor work registers recover to the last available page if intervening source changes make the current page empty. The original API observation still reports its requested page, filter scope and exact counts.
- Financial history returns the exact matching row count (integer string) and page size from the existing repeatable-read scoped totals, for invoices, payments and credits. A stale page recovers to the last available bounded page. CSV and financial-history endpoints reject duplicate query parameters rather than silently choosing one. Financial totals, documents, settlement classification, export audit evidence, entitlement and tenant scope remain unchanged.

## Risk and verification

No new task table, duplicate financial process, migration, permission expansion, payment execution, automatic charge, production synchronization, notification delivery, production data, merge or deployment. Source updates, signatures, reassignment reasons and all governed history remain under existing endpoints. Site/department-only supervisors remain excluded until real enforceable record scope exists; owner-job filters are not authorization. Large-tenant performance and end-to-end browser acceptance remain deferred.

Regression coverage exercises exact links, stale/unavailable records, read-only tenant isolation, privilege denial, UTC overdue boundaries, authorized/deduplicated recipients, duplicate billing filters, and page recovery. The migration-faithful PostgreSQL test suites use disposable fixtures only; confirm their workflow results on the exact new head before release decisions.

## Batch 50 — inspection findings and client statement navigation

- Inspection-readiness references now open the exact pending periodic review in the existing organization review queue, exact training assignment, exact competency assessment history (expanded observations/remediation), CAPA action under the source event, audit finding under its audit, instrument/hold, and supplier. Equipment schedule findings select their instrument's existing history and dated controls; they do not prepare or submit evidence automatically. Supplier selection uses the existing independent exact-ID lookup, even beyond the current register page. Audit requirement round trips return to the originating finding; a finding closed after snapshot capture remains accessible as historical evidence.
- Readiness links are selectors, not permissions. Home navigation validates UUIDs, licensed source grants and current organization scope, and the existing module APIs independently authorize records. Unknown/foreign records show unavailable rather than substituting another instrument, assessment, assignment, supplier or finding. Explicitly selecting another record or clearing a targeted filter returns to the ordinary register. Competency history remains available to a training reader when the separately protected personnel directory returns 403; it shows existing authorized employee IDs instead of names and never grants personnel access or evaluator authority.
- Client and platform billing statements now report the exact effective-date period transaction count, independently of page, by adding count to the existing repeatable-read currency totals query. Page downloads show the full period count while preserving actual exported row-count audit evidence. Empty out-of-range pages recover to the last available bounded page with the same applied period and currency. Whole-period export limits are checked before loading rows; the 100-page / 10,000-transaction bound, effective-date policy and running balance order remain unchanged. Duplicate query parameters on client statement preview/download and platform statement preview/download fail closed.
- Regression coverage includes all revised readiness link categories, real audit/supplier/CAPA reference scope, foreign source rejection, statement count and currency isolation, duplicate query rejection, page recovery and oversized export bounds. No new task stores, permissions, migrations, signature behavior, ledger mutations, provider activity, deployment, merge or final audit. Browser acceptance remains deferred.

## Batch 51 — explicit personnel renewals and reconciliation page recovery

- Credential and qualification registers now record a renewal against the exact prior entry, prefill employee and evidence identity, show current entries or all history, and offer a 30-calendar-day renewal/expiration filter for active employees. Prior and successor records can be opened directly. Renewal retains the prior type and issuer or qualification scope, requires a later non-future effective date and extended recorded expiration, and records the predecessor in the existing creation audit event. Different evidence goes through ordinary creation. Earlier unlinked entries remain independent; no text-based matching, backfill, or presumption of qualification is performed.
- Additive migration `20261230130000_personnel_evidence_renewal` introduces nullable self-reference, tenant-scoped referential integrity, a unique successor, insert validation and immutable evidence rows. The service locks the employee during recorded evidence creation, validates the exact predecessor, checks the existing evidence file and duplicate protections, and commits the creation and audit event together. Original records and captured packets are not rewritten. Existing non-expiring evidence remains recorded without an implied determination; a renewal cannot suppress that entry or extend a different evidence scope.
- Inspection Readiness includes a personnel renewal category for active employees' unsuperseded, effective, expiring or expired dated records (30-day inclusive UTC window; due today not overdue). Exact references are opaque record/employee identifiers and fixed issue labels, not names, credentials, scopes or attachment details. Permissions still require both organization-level report and personnel read; packet export rechecks source grants. Existing 14-category captures remain valid; the packet constraint now accepts 15 categories. Follow the exact link into the existing credential or qualification register. The view is not evidence of employment eligibility, comprehensive credential requirements, or clinical authorization.
- Both customer and platform commercial ledger reconciliation views reset paging when the customer, applied period or currency changes, display exact aggregate discrepancy page totals, and recover from an empty stale page to the last available bounded page or page one after complete resolution. The same 100-page/10,000-discrepancy bound and all-matching audited CSV remain unchanged.
- Risks and verification: additive schema only; existing records have null predecessors. Tenant/employee scope, one successor, concurrent submissions, invalid renewal dates/scope, history immutability, restricted packet access, historical packet bytes, UTC boundaries and reconciliation page recovery are covered by automated tests. PostgreSQL tests must run against disposable migrated fixtures. No live payments, actual autopay, production accounting synchronization, real notifications, deployment, merge or comprehensive release audit.

## Batch 52 — required competency coverage and complete billing follow-up history

- Inspection Readiness now has a separate Required competency coverage category. It resolves active employee–program pairs from the **same** active, direct, department and current job rules and latest assessment selection as the matrix. Overlapping rules count once, and inactive employees/programs, ended assignments and retired requirements do not create current coverage rows. Missing initial assessments (including those without a configured deadline), nonqualifying or expired decisions and upcoming/past-due assessment dates are distinguished. A current recorded qualification can still have a missed reassessment deadline. The SQL deadline calculation mirrors the established UTC-calendar matrix rules, including the first versus recurring intervals, the earlier recorded expiration and a failed reassessment that does not reset the last qualified date. Parity is tested on migrated PostgreSQL.
- Rows contain only opaque employee/program/rule identifiers, a fixed issue and the deadline; sorting includes the full pair identity even when many employees share one program. Open the exact pair in the existing Requirements matrix, which independently obtains current authorized records. Missing or retired pairs do not select substitute employees. Clear the target to show the ordinary matrix. The existing assessment form, evaluation/signature controls and explicit record creation are unchanged. A failed or unconfirmed rule save now requires a successful refresh before further changes; confirmed writes reuse the normal service and auditing.
- Management Review can capture the same coverage counts as a dated, digest-bound source snapshot. Both live readiness and summary capture need organization-wide training and personnel read grants plus competency entitlement; existing report/export or management-review grants still apply independently. Historical summary viewing rechecks source authorization. The assessment remediation category remains a separate register of historical unresolved deficiencies, not a second assessment workflow. Neither recorded decisions nor readiness counts certify eligibility, comprehensive compliance, or authorization to test.
- Additive migration `20261230140000_competency_coverage_readiness` extends the packet category constraints from 15 to 16 without modifying earlier snapshots. New capture/history/export uses the existing request identity and digest checks. All rows are counted in SQL and the existing preview, page and capture limits remain in place. Verify parity, overlapping rules, stable paging, exact links, tenant and entitlement restrictions, unchanged captured bytes, and aggregate review capture/replay on migrated synthetic PostgreSQL. Large-tenant performance and browser acceptance remain deferred.
- The existing platform billing support queue recovers from empty stale pages after requests are resolved or reassigned, respects the API page limit, and no longer offers a misleading limited billing-only filter to general support users without both required grants. Authorized operators can page through all internal follow-up history, twenty entries at a time, in assignment-revision and sequence order. The cursor must belong to the exact billing request; no external notifications or customer-facing content/requests are created or changed by reading history. Existing history response `data` remains an array; the additive nullable `nextBefore` supports navigation. Internal reasons remain protected from customer exports and requester history.
- No live payment, actual autopay, production QuickBooks synchronization, real notification delivery, merge, deployment, production migration or final comprehensive release audit.

## Batch 53 — QA schedule follow-up and complete financial worklist pagination

- Add a QA schedule coverage readiness category for approved plans: unrecorded objective reviews due today or earlier and one row per indicator for its earliest incomplete matured measurement window. Unlike the adverse-measurement category, this needs organization-level QA read and report read, not Quality Event read. Current approved plans only; closed/cancelled/draft history is not turned into actionable obligations. Reviewed objectives and complete covered periods disappear from the **live** view; prior snapshots do not change.
- Evaluate the established Monday–Sunday, month, quarter and calendar-year boundaries, clipped to the plan, using UTC dates. PostgreSQL date-multirange coverage finds the earliest unrecorded mature date across all plan years without enumerating every day/window. Adjacent and partial records combine; documented no-data periods count as recorded, not satisfactory performance. A due-today window is not overdue. Counts are objective reviews and indicators with an incomplete window (not a count of all gaps, nor a compliance conclusion). SQL/JS parity is tested across all frequencies, leap day, New Year, partial periods and no-data records.
- Open the exact objective or existing indicator schedule at the window's end year and date; show an unavailable target explicitly. Only the existing authorized review/measurement forms can write. Selecting another record, clearing focus, or choosing another year returns to the ordinary register; no source data or decision is auto-created. Management Review may capture the same due/overdue metrics as a digest-bound snapshot, with current QA authorization reapplied on historical reads. Capture uses existing immutable audit/history controls. Additive migration `20261230150000_qa_schedule_readiness` expands the readiness packet source constraint to seventeen, retaining prior packet payloads.
- Platform-side payment/credit activity now reports the exact filtered count from the existing currency totals in the same repeatable-read observation. Recover to the last available page after any stale observation, even if multiple pages vanished; show page/count with the existing 10,000-page bound. Duplicate query keys fail closed for history and CSV. Local sandbox QuickBooks mapping comparison and invoice collection follow-up similarly recover from stale pages using their exact counts, with the 200-page API bound; scoped collection views reset on customer changes and do not expose the previous filter result as current while refreshing. Existing audited exports, customer permissions, financial amounts and internal support boundaries remain unchanged.
- Risk controls: no duplicate actions, no source mutation or new notification delivery; source grant checks, exact links, stable date/range handling, bounded results, immutable captures, and no cross-customer stale selection. Tests use synthetic migrated PostgreSQL records and local component/unit assertions. No deployment, merge, production migration, payment/autopay activation, QuickBooks synchronization or final release audit. Browser acceptance and large-tenant performance verification remain deferred.

## Batch 54 — assigned QA, risk reviews and complete synthetic follow-up history

- Personal work now includes assigned QA objective reviews, QA measurement windows and risk reassessments. The supervisor queue exposes these same records only to users with the corresponding organization-level read and manage grants. Personal rows require an active user and the matching source read grant; personal ownership is resolved from the objective, indicator or latest risk assessment, never from a plan creator, request parameter, email address or historical assessment. Existing supervisor job/employee filters remain narrowing filters (requiring independent personnel read), not record authority.
- QA uses the same date-multirange schedule resolver as readiness and Management Review. Work includes upcoming reviews and the earliest incomplete calendar window per approved indicator, with due-today vs overdue UTC dates. Future windows are planning obligations, not authority to enter future measurement evidence; the canonical measurement endpoint retains that guard. A completed window reveals the next unrecorded window, and a recorded objective review disappears. Readiness and Management Review retain their matured-only definition. Approved plan status and actual recorded coverage, including accepted no-data records, determine inclusion; no secondary tasks, calendar copies, or notification deliveries are created.
- Risk review follows only the latest non-retired assessment, including accepted risks with a recorded review deadline. High/critical non-accepted risk is an attention item unless already overdue; reassessment can change owner/date and retirement removes the item. Open the existing governed risk register, not a duplicate approval or CAPA form. Exact QA links open the existing objective/window focus regardless of whether arrived from readiness or work center. The queue excludes evidence narratives, review notes, measurement values, and risk controls/rationale; personal rows do not disclose other owners. Read-only personnel can inspect assigned records but cannot gain source write authority.
- The detached synthetic autopay workbench offers complete failed-rehearsal follow-up history, ten records per page. Current and earlier evidence receipts remain immutable; original v1 receipts are explicitly labeled legacy. A strict cursor consists of receipt version and digest; it must resolve within the exact authorized failed schedule and organization, the merchant/customer scope is rechecked and comparisons preserve database timestamp precision. Read-only history does not acquire review/charge authority, mutate invoice balance or run any provider call; a page-relative current label is explicitly an observation, not proof of payment. Existing queue-page CSV, acknowledgement revision checks, transaction locks and all independent reviewer gates remain.
- Regression tests cover owner-only access, scoped grants, supervisor source filters, exact links, time boundaries, partial/full coverage, recorded review, latest-assessment ownership/retirement, 14 immutable synthetic follow-up receipts across two pages, legacy/current distinctions, foreign/invalid cursors and unchanged ledger/provider behavior. No new schema migration; browser acceptance, large-tenant performance and comprehensive release audit still deferred. Live payments, actual autopay, production QuickBooks synchronization, real notifications, merge and deployment remain disabled or deferred.

## Batch 55 — internal audit assignment and finding accountability

- Optional named owner and UTC calendar due date are captured in the existing audit/finding creation forms. Existing records remain unassigned rather than attributing responsibility to the creator. A manager with organization-level audit read and manage may record or revise the assignment while the audit is active and the finding is open, with an explicit reason and expected version. Assignment requires an active tenant user; it grants no source access and does not replace the user's audit permissions.
- Additive migration `20261230160000_audit_work_assignments` creates append-only assignment streams with exact audit/finding composite foreign keys, contiguous version and active-owner guards, and parent/finding row locking. Each accepted revision and its audit receipt are atomic. No backfill, destructive change or historical rewrite. Assignment changes never change audit/finding status or satisfy linked CAPA closure.
- My Work shows actual currently assigned audit and finding obligations. Supervisor Work additionally exposes unassigned or inactive-owner items, with existing personnel filters and priority logic; high-severity findings remain flagged. Canonical audit/finding links retain the existing source controls. Completed/cancelled audits and closed findings leave the active queues; history remains in the source.
- Inspection readiness uses the latest due date/assignment gap for each existing finding row without exposing identities or narratives. Management review snapshots add current overdue and assignment-gap counts while retaining existing audit and finding totals and immutable prior snapshots.
- Verification: strict request schemas, authorization and origin tests; migrated PostgreSQL coverage for initial creation rollback, stale/concurrent revisions, exact tenant/finding matching, inactive owners, immutable receipts, queue/report parity, terminal state and linked quality closure. New migration must be validated by disposable CI before release. Browser acceptance and final comprehensive release audit deferred. Live payments, actual autopay, production QuickBooks synchronization, real notification delivery, merge and deployment remain disabled or deferred.

## Batch 56 — CI repair and complete sandbox reviewer selection

- Batch 55's migrated integration fixture now models the separate report.read
  permission required for inspection readiness and explicitly tests denial
  without it. The production authorization boundary is unchanged.
- Refreshed vulnerable transitive dependencies through the existing lockfile,
  without altering direct dependency declarations or lowering the audit
  threshold. A clean dependency install and high-severity npm audit report
  zero known vulnerabilities at checkpoint validation time.
- Sandbox financial-review forms retain quick selection but no longer require
  administrator intervention to locate eligible reviewers beyond the initial
  100-person preview. They query 50-row, stable-order pages by literal
  name/user ID with strict request validation and private no-store responses.
  Actor grants, tenant, sandbox merchant, checkout binding and held-exception
  status (for assignees) are verified; the issuer is excluded from collector
  search. Selected IDs are cleared on search and page changes; existing
  mutation authorization and immutable review history are preserved.
- Regression coverage exercises endpoint validation, scoped service dispatch,
  permitted form rendering, a 110-person eligible synthetic directory,
  inactivity, missing/revoked grants, cross-tenant denial and unchanged
  financial state. The newly added migrated database coverage must pass
  disposable CI. No new migration or external operation; deployment, merging
  and final comprehensive release audit remain deferred.

## Batch 57 — accountable proficiency testing lifecycle

- A PT coordinator can choose an optional accountable active laboratory user
  when scheduling an event, or assign/reassign an existing nonterminal event
  in its existing workspace with an explicit reason and expected revision.
  Assigning a user is not a source permission grant. A member needs PT read
  authority to see their assigned work; the coordinator needs both PT read
  and manage. Assignment controls require same-origin browser mutations.
- The existing submission deadline is reused for scheduled/open events. A
  coordinator can record a missing deadline or correct it before submission,
  in the same revision (including retaining the current owner). The original
  deadline and each revision are retained; blank means retain, not erase.
  After submission only owner changes are allowed. Submission, scoring,
  corrective follow-up, linked signed quality-event closure and event status
  guards remain independent; no duplicate tasks, corrective-action forms or
  notifications are introduced.
- Additive migration 20261230170000_pt_event_assignment creates PtEventAssignment
  with exact tenant/event and tenant/user foreign keys, append-only history,
  contiguous revision, original deadline protection, an active-owner guard,
  and parent-event locking to serialize assignment against lifecycle changes.
  The application writes the assignment and its audit receipt atomically.
  Existing events are unassigned rather than attributing responsibility to
  the author. There is no backfill or historical rewrite.
- Personal and supervisor work now project actual active PT obligations by
  current owner, current stage and effective deadline. Missing/inactive
  ownership, missing submission deadline and scored closeout need attention.
  Submitted, assigned events await provider score; a submission deadline
  does not make later scoring overdue. Work links resolve the exact existing
  PT event; missing targets are explicit. Completion/cancellation removes
  the active obligation, preserving history. No result or scoring narrative,
  provider payload or assignment reason enters the queue.
- Inspection readiness includes all nonterminal PT events (including
  satisfactory scored events not yet closed) and highlights assignment and
  deadline gaps. Management review adds corresponding current aggregate
  counts. The established readiness UTC-day display and worklist timestamp
  deadline behavior remain; prior captured reports are unchanged.
- HTTP, component, permission, migration-backed and lifecycle tests cover
  direct and concurrent stale revisions, cross-tenant/inactive users, original
  deadline protection, missing-deadline repair, post-submission freeze,
  immutable receipts, exact source links, terminal states and report parity.
  Migration and real-browser acceptance require further validation; no merge,
  deployment, production migration, live payment/autopay, production QuickBooks
  synchronization, real notification delivery or comprehensive release audit.

### Batch 58 — Shared validation project accountability and review readiness

- Validation projects can be assigned at creation or subsequently to an active
  laboratory user with a UTC calendar target completion date, using paired
  organization-level laboratory read/manage grants. Every change requires
  an explicit reason and the exact current version. Existing projects remain
  unassigned until a coordinator makes a documented decision.
- Additive migration 20261230180000_validation_project_assignment preserves
  immutable, contiguous assignment history with tenant-bound foreign keys,
  a project lifecycle lock and active-owner, no-op and terminal-state guards.
  Assignment audit receipts are written atomically.
- The same active-project projection drives personal work, supervisor work,
  inspection readiness and a validation Management Review snapshot. It
  highlights missing or inactive owners, overdue projects, missing criteria,
  failed outcomes, and passing results awaiting explicit completion. Exact
  project links use the existing validation workspace, not a second task,
  form or CAPA. Result, objective, criterion and assignment narrative is
  excluded from general queues. Completion/cancellation removes active work
  without deleting history. A failed result still cannot complete validation;
  passing results do not automatically activate a method.
- Shared laboratory work-owner lookup also removes the redundant PT directory
  query. No production integration, deployment, merge, live payments,
  autopay, QuickBooks synchronization or real notification delivery is enabled.
  Migration-backed CI and subsequent browser acceptance remain required.

### Batch 59 — Equipment accountability and consolidated obligations

- One accountable active laboratory user can be assigned to an equipment record
  in the existing selected equipment view. Paired organization-level
  equipment read/manage permissions, same-origin JSON, active owner,
  exact optimistic version and an explicit reason govern each change.
  Migration 20261230190000_equipment_accountability preserves append-only
  history, tenant-bound foreign keys, guarded sequential revisions and audit
  receipts. An assignment never grants read or management permissions. Older equipment is not automatically attributed to its creator.
- My Work and supervisor work now project one equipment row with actual
  outstanding qualification, lifecycle, calibration, maintenance, uncleared
  holds and open recall obligations. A row uses the earliest existing due
  date (UTC) and lists the individual outstanding conditions, without creating
  duplicate tasks, schedule dates or CAPA. The selected instrument now exposes
  direct hold-review and applicable evidence shortcuts. Inactive owners disappear from
  personal work and require reassignment in oversight. A retired asset still
  has assignable work if an uncleared hold or open recall remains; once none
  remain, the active row disappears and assignment history stays read-only.
- Inspection readiness preserves detailed hold/schedule evidence and now
  also includes open recalls and accountability gaps. Management Review uses
  the same projection to count ownership gaps, recalls and planned equipment.
  Existing quality-event, impact, evidence, status and closeout guards remain
  unchanged. No assignment changes usability or clears regulated records.
- Shared active-organization owner lookup replaces duplicate equipment/PT/
  validation selection logic. HTTP, component, authorization and new migrated
  PostgreSQL tests cover exact links, permission, cross-tenant and stale
  revisions, inactivity, aggregate parity and unresolved retirement work.
  Migration-backed verification and later real-browser acceptance remain
  required; no financial integrations, deployment, merge or final release audit.

### Batch 61 — Accountable supplier qualification and renewal work

- In the existing Supplier Qualification workspace, assign or reassign an
  accountable active laboratory user independently of the qualification
  decision. The selected supplier shows the current owner, unavailable-owner
  warning, reasoned assignment form and most recent 50 historical revisions;
  the register lists each supplier's current accountable owner. Read-only
  staff see history but not the user selection directory or write controls.
- The additive migration 20261231100000_supplier_qualification_accountability
  uses tenant-bound foreign keys, a supplier row lock, strictly ordered
  versions, active-owner validation, and append-only mutation guards.
  Each successful revision and its audit receipt are atomic. No missing
  assignment is backfilled or inferred; inactive suppliers preserve history
  but accept no new assignments. Assignment conveys no source permission.
- My Work, Supervisor Work, Inspection Readiness and Management Review now
  consume one canonical active-supplier projection. Latest assessment review date
  and disposition remain authoritative; a supplier has at most one shared
  obligation. Unassessed, conditional, not-qualified, overdue and
  unassigned/unavailable-owner conditions remain visible. Readiness includes
  reviews due within 30 days, and Management Review captures distinct
  supplier counts with existing audited snapshot/idempotency handling.
  Personal work requires current source read permission and active ownership;
  supervisor work requires paired procurement read/manage permissions.
- Risk assessment: assigning an owner neither qualifies a supplier nor
  changes purchasing eligibility, procurement access, prior assessment or
  linked quality-event disposition/signature. The work and readiness views
  omit private evidence/reasons, retain tenant boundaries, and do not
  create any parallel task, CAPA, purchase order or external notification.
  Qualification evidence and quality follow-up remain in the existing
  supplier workspace. Only the latest immutable assessment determines
  the displayed review date. Older revisions remain readable history.
- HTTP, component, query isolation and migrated PostgreSQL tests cover
  stale/concurrent assignment, inactive/cross-tenant users and suppliers,
  authorization, reassessment, historical immutability, personal/supervisor
  work and readiness/snapshot parity. Disposable migrated PostgreSQL CI and
  subsequent browser acceptance remain required. No release, production
  integration, live payments, actual autopay, QuickBooks synchronization,
  real notification delivery or comprehensive release audit.

### Batch 62 — Material lot accountability and consolidated follow-up

- The existing material lot workspace now provides a focused lot review and
  accountability panel with current stage, owner, actual expiry date, linked
  recall follow-up (subject to Quality Event read permission), and direct
  access to the existing disposition, history and stock workflows. Assigning
  an owner is independent of receipt, acceptance, rejection, quarantine and
  recall decisions. No stock movement or signed closure is performed.
- Additive migration 20261231110000_material_lot_accountability preserves
  immutable tenant-bound assignment revisions, active owner checks, exact
  revision ordering and lot-row serialization. The API requires paired
  inventory read/manage permissions for changes, an active tenant user,
  same-origin JSON, an explicit reason and exact optimistic version.
  A successful revision and audit event are atomic. Prior owners and
  assignments are not inferred; history remains accessible after closure.
- My Work and Supervisor Work share one row per eligible lot: pending
  receipt/quarantine, accepted dated lots, or lots with unresolved recall
  impacts, including terminal lots. Only recorded expiry dates are used;
  no review deadlines or duplicate tasks are invented. Unassigned or
  unavailable owners remain visible in oversight. Inspection Readiness and
  Management Review share the lot projection, while individual unresolved
  recall impacts retain their exact existing evidence links and review flow.
- Tests cover source authorization, exact links, permissions, cross-tenant
  and stale assignments, active-owner enforcement, current and historical
  accountability, recall and expiry projection, audit/immutability and
  closure behavior. Disposable migrated-schema PostgreSQL CI and subsequent
  browser acceptance remain required. No live payments, actual autopay,
  production QuickBooks synchronization, delivery, production migration,
  deployment, merge or comprehensive release audit.

### Batch 63 — Accreditation requirement evidence follow-up

- The existing selected requirement record now includes its accountable owner,
  current evidence-file count, next recorded evidence expiration, assignment
  history, and reasoned reassignment. The existing evidence mapping, linked
  records and assessment controls remain the authority for their workflows;
  no new task, accreditation outcome, or assessment is generated.
- Additive migration 20261231120000_requirement_accountability records
  immutable tenant-bound revisions, active owner checks, active program
  gating and sequential version checks under the requirement row lock.
  Updates require organization-level accreditation.read, requirement_evidence.read
  and requirement_evidence.manage. Assignment does not provide those grants,
  and inactive programs keep historical ownership without new revisions.
- One canonical active-requirement projection serves My Work, Supervisor Work,
  Inspection Readiness and a new auditable Management Review source. Each
  outstanding requirement contributes at most one row, regardless of the
  number of mappings or assessment gaps. Missing current mapped evidence,
  noncompliant/missing internal assessment and missing/inactive ownership
  require attention; actual current evidence expiry dates support scheduled
  review. Readiness highlights expirations within 30 days. When one dated file
  expires, remaining current files determine the next review; an expired
  mapping is not itself a declaration of noncompliance. Assigned requirements
  with adequate current undated evidence and compliant internal assessment
  leave the work queue without losing assignment history.
- Risk assessment: existing available-file and assessment gates, immutable
  assessment text/records, audit findings, source links and export controls
  remain unchanged. No proprietary requirement text, raw evidence narrative,
  file identity or attachment location enters shared work and readiness
  projections. Local tests include permission and focused navigation checks,
  UI and same-origin API tests; migrated PostgreSQL coverage includes stale
  concurrency, cross-tenant rejection, immutable history, expiry rollover,
  readiness/management counts and unchanged assessment gates. Migration-backed
  CI and later browser acceptance remain required. No production migration,
  actual payment, autopay, QuickBooks synchronization, notification delivery,
  deployment, merge or final release audit.

### Batch 65 — Integrated record retention and legal-hold work

- The existing regulated Record Library now shows and filters the shared
  current retention observation: active legal hold, retention period in
  effect, elapsed recorded policy period, or no matching active policy.
  Results, exact counts, 50-row pagination and audited full-register CSV
  use the same repeatable-read observation. The metadata export adds the
  observed UTC timestamp, matching policy and hold counts, and policy date;
  it omits hold reasons, identifiers and private file content. Empty pages
  recover to the current last page.
- One canonical quality-record calculation is consumed by the library,
  exact-record retention detail and existing archive guard: direct active
  QualityRecord holds take precedence; the longest active generic or exact
  QualityRecord:<type-code> policy runs from record creation in elapsed
  24-hour days. Absence of a matching policy is shown separately; neither
  absence nor an elapsed policy period constitutes disposition approval or
  regulatory compliance. No statutory durations or jurisdiction decisions
  are inferred. Current policies are not a historical compliance timeline.
- The existing selected record Manage action now provides an exact-record
  hold detail, reasoned placement and selected hold release. Both
  organization-level record.read and administration.manage are required,
  with same-origin JSON and tenant/record-bound release checks. Ordinary
  record readers receive only the summary. Holding or releasing does not
  change a record's lifecycle, audit history or attached file. No duplicate
  case, task or independent hold table is created.
- The document tools retention launcher no longer overlaps the workspace
  as a fixed-position button. Administration supports exact quality record
  type policies, explicit activation/deactivation confirmation, an active
  holds default, released/all filters, exact counts and full bounded paging.
  Changes use existing atomic audit receipts, reasoned hold/release and
  verified response handling; ambiguous saves must be refreshed.
- Existing application retention writes and logical archive decisions
  serialize under one tenant-specific transaction lock. Concurrent duplicate
  same-scope policy/hold creation and repeat release are rejected; no
  historical policy/hold rows are deleted to repair legacy duplicates.
  Quality record archival rechecks the same current policy/hold calculation;
  file logical archival checks under the same lock and preserves evidence
  linked to a quality record (including archived records) or a controlled
  document version. No physical storage deletion, new provider operations,
  automatic disposition, or legacy data migration is introduced.
- Unit, HTTP, component and migrated PostgreSQL regression coverage includes
  paired permissions, strict filters, exact record release, cross-tenant
  isolation, active-hold precedence, longest-policy scope, current vs no
  policy, audit digest, duplicate concurrent mutations, exact hold pages,
  linked file preservation and concurrent file hold/archive. Browser
  acceptance and migrated PostgreSQL CI remain required. No live payments,
  actual autopay, production QuickBooks synchronization, notification delivery,
  production migration, deployment, merge or comprehensive release audit.
