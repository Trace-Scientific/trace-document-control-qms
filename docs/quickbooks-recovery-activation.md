# QuickBooks recovery activation gates

The recovery foundations are sandbox-only. Adoption intent is not execution authorization. No retry or adoption execution is currently available through the operations interface.

Before enabling adoption:
- Validate actual sandbox invoice payloads, currency, tax codes, settlement and linked transactions; prove the candidate is the intended invoice, not merely a matching record.
- Add separate explicit execution authorization, expiry and revocation rules; bind authorization to the exact connection, job, review, external ID and version.
- Revalidate provider evidence immediately before execution and local eligibility inside the same transaction as mapping, completion and audit. Address external changes between verification and commit.
- Test rollback, concurrent mapping, duplicate candidates, stale evidence, wrong tenant/connection, revoked permissions and uncertain response recovery against migrated PostgreSQL.
- Verify audit coverage and retention. The connection register shows the actor, membership, event time and reason, with older events available in 50-row pages.
- Never infer safe retry from absence of search results. Prior attempts remain review-required unless a documented provider-supported idempotency or definitive non-execution mechanism is validated. Preserve original request identity.
- Validate customer recovery, payment/credit corrections and provider-specific application semantics separately. Do not activate credit import without provider evidence validation.
- Complete synthetic sandbox acceptance, security review and explicit release approval. No production credentials or financial writes during development.

Client billing development may proceed independently using the local ledger. Do not expose provider credentials, recovery metadata or internal accounting audit records to laboratory tenants.


In **Subscriptions & entitlements → QuickBooks Online accounting integration**, open synchronization monitoring for the sandbox connection and refresh the dashboard. Expand **Connection accounting audit events** and select **Older events** to review history. Connection lifecycle events use the connection record. Job and reconciliation events use the recorded connection reference. Viewing these records uses Trace QMS data and requires platform subscription read access.

In **Invoice reconciliation review history**, select **Withdraw adoption intent** and enter a reason when a recorded intent should be withdrawn. Trace QMS keeps the original intent and appends the withdrawal with its actor and timestamp. Withdrawal is available for sandbox histories even when provider credentials are disconnected, provided sandbox recovery is enabled. A later intent requires a new evidence review.

Recording matching evidence requires a fresh provider check and a local recheck while holding the invoice and job locks. If the invoice changes during verification, the operator must inspect the candidate again. Provider responses that report linked transactions require manual review even when the invoice balance matches.

Each verification searches QuickBooks by the approved invoice number, then reads the selected invoice. The search must return exactly one candidate with the selected ID. Incomplete, ambiguous, and empty search results block a matching-evidence review even when a direct read succeeds. This check also applies when an operator records a review or an adoption intent.

An invoice export job can have one outstanding adoption intent. Withdraw the existing intent before recording a replacement from a separate evidence review. If a job already has several outstanding intents from earlier records, withdraw each one before recording another. The review history retains all decisions.

### Local reconciliation and review register (development batch 16)

The platform billing workspace now includes **Accounting reconciliation and follow-up** for each explicitly selected QuickBooks sandbox company; the focused customer workspace offers the same register restricted to that customer. The read-only comparison requires `platform.subscription.read` and includes:

- Issued or formerly issued invoices for customers mapped or referenced by a customer-export job in that connection, plus invoices explicitly referenced by an invoice mapping, export job or mapped credit. Other sandbox companies, production connections, and unrelated local invoices are excluded.
- Currency-separated local issued invoice amounts and remaining balances, active local payment/credit totals, mapped and unmapped net values, and counts of local reversals against mapped entries. Mapping gaps, contradictory stored job outcomes and expired/failed jobs are review indicators; unmapped local receipts do not imply an obligation to import them.
- Filtered 50-row pages, up to 10,000 candidate invoices before view filtering, and a complete filtered CSV export with a matching SHA-256 platform-audit event. Oversized scopes require narrowing by customer or currency. No external references, credential details, review reasons or receipt references are exported.
- An append-only observation/follow-up register requiring `platform.subscription.read` **and** `platform.subscription.manage`, active persisted grants, exact sandbox/invoice scope, same-origin mutation, current financial-evidence hash and expected sequence. The actor, reason, sequence, observed hash and optional future due time are retained; duplicate identical submission keys are idempotent. Changes to local evidence make an earlier review stale; overdue follow-ups remain visible. Recording an observation never removes discrepancy flags.

This is **local evidence only**: a mapping does not prove QuickBooks existence, external balances, provider settlement, correctness of tax treatment or successful synchronization. The new API never invokes providers, executes jobs, changes mappings, corrects entries, settles invoices or enables live payments. Existing provider outcome inspection/acceptance, external statement reconciliation, accounting correction authorization and release controls remain separate. Customer-export jobs without any invoice remain in Operations and recovery.
