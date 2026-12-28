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

### Manual sandbox statement comparison and consolidated exception follow-up (batch 17)

A platform billing reviewer can now prepare a **manual sandbox statement comparison** for one mapped customer in an explicitly selected sandbox company. The template is normalized, not a native QuickBooks export:

```csv
kind,external_reference,invoice_reference,currency,amount_cents
INVOICE,100,,USD,50000
PAYMENT,101,100,USD,1500
CREDIT,102,100,USD,400
```

All examples are synthetic. Use exact case-sensitive references and nonnegative integer cents (strictly positive payment/credit amounts). One payment row per allocation; one invoice or applied credit row per unique reference. Reject duplicates, extra columns, unrecognized types, invalid references and amounts. Preview is limited to 2,000 supplied rows / 512 KB and 4,000 mapped local records. An oversized customer is rejected explicitly, not silently truncated.

- Supplied-row coverage reports only supplied records. Complete mapped-customer coverage requires explicit user attestation and additionally reports active mapped records absent from the supplied current snapshot. It is **not** a date-period completeness check or a bank statement reconciliation.
- Matching uses exact invoice and credit references, and the exact payment/linked-invoice pair. Compare local currency, amount, invoice linkage, issuance and reversal state. Never infer a cross-customer mapping or automatically resolve an unmatched reference.
- Record only after preview with an identical evidence digest; a changed local snapshot requires re-preview. The immutable comparison stores local IDs, row numbers, reference digests, amounts, flags, totals, authenticated actor, reason and source/comparison digests; raw supplied references and source file contents are not retained by this feature. Digests are correlation aids, not anonymization guarantees. Do not put private identifiers in labels or review notes.
- Per-exception append-only reviews support observation, dated follow-up, a proposed correction plan, independent approval or return, and withdrawal by the original proposer. Same-origin, active persisted read/manage grants, exact scope, sequence and replay guards are enforced. A new review never changes the original evidence. Plan approval is an internal recommendation and **never** authorizes execution. Follow-up queues remain visible with due/overdue state.
- Consolidated worklist includes historical statement exceptions and current customer export failures, review-required outcomes, expired leases and success-without-mapping, including customers without invoices. Filter by sandbox/customer/kind/view, page 50 rows and export up to 10,000 matching rows with audit digest. Historical comparisons remain distinct; observed rows are excluded from the attention view but available in All. Job-only exceptions stay managed by the separate Operations workspace.
- Statement reports and worklist CSVs omit raw external references and private notes; exports are recorded with exact SHA-256. The imported inventory is manually provided evidence, not provider-authenticated or independent confirmation of settlement, completeness, or QuickBooks balances.

Risk controls: no provider calls, retries, credential access, payment execution, ledger corrections, mapping mutations, production synchronization, release audit or deployment were added/enabled. A synthetic historical mapped-reversal fixture reverses local-only records before seeding a mapping; the application guard that blocks reversal of mapped ledger entries remains intact.

### Monthly sandbox accounting closeout (batch 18)

Select an explicitly registered QuickBooks sandbox company, customer and **completed UTC calendar month**. The new local closeout packet combines:

- Effective-date local ledger reconciliation (opening, in-period issues/voids/payments/credits/reversals, closing, later movements and current balance), exact event evidence digest, invoice-level differences and late recorded event counts. It is based on currently recorded entries rather than a historical knowledge-cutoff replay.
- Current local mapping comparison, customer/invoice export jobs, local reconciliation follow-ups and outstanding historical statement exception reviews. The latest manually supplied statement must be complete for the mapped customer, recorded on or after month end, have no original discrepancies, and match the current local mapping evidence digest. Previous comparison records without the separate mapping digest remain immutable; prepare a new complete comparison rather than retroactively asserting their freshness.
- Header-only CSV input is allowed only when the reviewer explicitly attests a complete empty sandbox inventory. Existing active mapped records are still flagged as absent; an inactive customer does not need fabricated transactions.
- Holds for missing customer mapping, local ledger variances, current mapping flags, unsettled customer/invoice exports, outstanding local or statement reviews, or absent/incomplete/old/stale/discrepant statement evidence. Late-recorded period events and zero movement are disclosed as advisory items. Historical observations are not a statement resolution or external certification.
- A versioned immutable preparation workflow with read/manage grants, same-origin mutation, explicit confirmation, exact scope, submission-key replay, expected sequence and evidence hash. An independent reviewer may accept only a current ready packet, acknowledge a current held packet, or return a proposal for follow-up; only the preparer may withdraw. Pending proposals cannot be superseded without a decision. Evidence is recalculated before acceptance/held acknowledgment. Later ledger, mapping, job or review evidence can make a prior recorded decision historical; no actual period is locked or re-opened.
- The company monthly register displays the **latest recorded** closeout revision/status for scoped customers, including unprepared accounts. Aggregate signed cents are grouped by currency and use only the latest recorded packet per account in the chosen view; held accounts are included, unprepared accounts excluded, and observation dates can differ. Review per-customer freshness rather than treating these as current balances. The register and fresh or historical evidence packet CSVs record a digest in platform audit. Raw provider transaction references and private review reasons are not included in packet CSVs.

Limits: month 2000–2099 and past UTC only; up to 20,000 customer ledger events, existing reconciliation/statement limits, and up to 10,000 matching portfolio accounts. Oversized evidence fails rather than appearing complete. This workflow does not verify QuickBooks balances, period completeness from external data, actual cash settlement or provider connectivity, and does not authorize mapping changes, ledger correction, synchronization, payment execution, production activation, deployment or release audit.

### Assigned accounting cases and correction simulations (batch 19)

- Use **Statement comparison and exception worklist → Consolidated accounting exception worklist**. Open an exact statement exception or customer export job, or use the assigned case register to review previously assigned cases, including jobs no longer flagged. Initial assignment requires a currently flagged source. Historical statement flags remain immutable, even after case acknowledgment. Customer export cases remain exact to the original job/customer/connection.
- Case revisions are append-only and bind to the current source digest, expected sequence, explicit owner identity and membership, priority, future due time and reason. Owners must hold active subscription read/manage grants. Assignment, reassignment, escalation and reopening require a manager; only the exact current owner records follow-up or acknowledges tracking. Overdue renewal cannot lower priority. Revoked owners are identified for reassignment. Acknowledgment is distinct from source reconciliation. Register views support 50-row pages, a bounded 10,000-case export, and audit digests. No automated escalation or external notification is sent.
- Opening the correction simulation panel requires a recorded statement exception with a case; preparation requires an open case and the latest independently approved statement plan. The owner may model an active mapped payment or credit reversal/replacement, or document review-only evidence. Replacement needs a positive same-currency supplied amount with a matching invoice link; projected balance must remain within the invoice amount. Stale mapping evidence, missing/changed/reversed local records or invalid amounts prevent a projected correction. Provider-linked entries remain explicitly blocked for execution.
- Simulations retain the statement, mapping and invoice-ledger digests, latest case and plan revision, relevant local facts, hypothetical before/after cents, controls and fixed false execution/ledger/provider flags. Exact submission retries return the recorded identifier, while stale or mismatched requests fail. Only one simulation can await review per statement row. An independent accounting manager can acknowledge the identical current evidence or return stale/evolving evidence; self-review is rejected and the historical packet remains immutable. The exported saved simulation records a SHA-256 audit digest and omits raw external IDs and private reasons.
- Open assigned cases hold monthly closeout readiness; latest event identities, due/priority, owner eligibility and state are included in its review digest. Previous closeout snapshots remain immutable. Underlying statement discrepancies, mapping variances and unsettled jobs continue to have their own controls regardless of case tracking.

This batch adds internal case administration and non-executing rehearsal only. It deliberately does not implement provider-linked reversals, actual payment/credit corrections, external balance verification, production accounting activation, payment/autopay activation, or period locking. No deployment or release audit is performed.
