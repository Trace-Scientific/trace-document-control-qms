# Supervisor Work Center — Batch 47 development reference

**Status:** draft development reference; not an approved manual, release authorization, or compliance claim.

From **My work**, an authorized laboratory user can select **Supervisor work**. This separate read-only view uses the same source records and priority classification as Employee My Work. It creates no tasks, assignments, signatures, financial records or new database tables. Training assignments awaiting manager verification and CAPA actions awaiting passing effectiveness checks are distinguished from ordinary outstanding items.

## Access and filters

Each source requires the effective organization-level read and management permissions listed below. Session authentication enforces laboratory scope, active status and licensed permissions. The API derives tenant and actor from the session, rejects unrecognized and duplicate filter parameters, and rechecks source grants every request.

| Source | Required organization grants |
| --- | --- |
| Training | training.read, training.manage |
| Periodic reviews | document.read, document.review.manage |
| Acknowledgments | document.read, document.distribute |
| CAPA | quality_event.read, quality_event.manage |
| Management review follow-ups | management_review.read, management_review.manage |

Employee, owner-job site and owner-job department filters additionally require organization personnel.read. Training uses its employee ID; the other sources use the existing explicit tenant-scoped TrainingEmployeeUserLink. The site and department must match the same job assignment effective on the observation date (UTC). Unlinked owners remain visible in unfiltered queues; they cannot satisfy employee or job-location filters. Directory choices contain up to 500 names per category. Owner name search is available where names are authorized. No employee matching by email or name, duplicate tasks, or scope guessing is performed. Source and priority counts reflect the full authorized register after personnel filtering, before work-type/priority/text filtering. Matching counts and deterministic 25-item pages reflect all requested filters.

**Scope boundary:** source management workflows currently require organization authority. A job assignment is not a governed authorization relationship between the underlying quality event, document, review, or training record and a site/department. Site- and department-only supervisors are therefore denied these organization-only projections rather than given inferred access. Implement scoped-only supervision when each source has approved, enforced record-scope relationships and corresponding source access. The existing 43-metric Management Review snapshots remain organization-wide and unchanged. Work Center counts describe outstanding owner assignments, not scoped Management Review metrics.

## Source navigation

Training opens the authorized management workspace narrowed to the selected assignment; CAPA and Management Review open their original record/action. Periodic reviews open the selected exact pending assignment in the organization review queue; acknowledgment oversight opens read-only details of the exact outstanding assignment and can open the current controlled revision. Both use the existing authorization boundaries, not impersonated personal completion. See final-workflow-optimization.md for Batch 48 behavior. The existing source endpoints remain responsible for all modifications, validation, accountability, signatures, and permissions. No live payment, email delivery, production migration, deployment or final release audit is part of this batch.

## Verification

Unit coverage exercises source permission pairs, inactive and scoped-only denial, personnel filter authority, forbidden query parameters, direct source links, and projection boundaries. The migration-faithful PostgreSQL suite exercises all five source categories, another tenant, verified employee linkage, incompatible job filters, counts, manager verification, unchanged personal projection, and deterministic paging. Run the repository development CI, including the PostgreSQL migration-faithful workflow, before treating this checkpoint as verified. No production records are needed.
