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
