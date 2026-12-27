# Commercial settlement and notification transaction integration — disabled execution

## Purpose and boundary

This is the production-shaped **commercial ledger transaction and transactional
notification outbox** integration, exercised only on synthetic invoices in a
disposable local database. It intentionally does not promote Stripe test-mode
or prior shadow-ledger evidence into a commercial payment. The normal QMS
payment provider and autopay are still disabled. There is no public route,
credential registration, external call, notification sender or delivery worker.

The database layer independently requires the exact disposable acceptance
database name and role, public schema, active synthetic organization/account
with a unique fixture marker, issued USD invoice with the corresponding
synthetic reason, and no hosted sandbox enrollment or checkout reservation.
The synthetic tagged payment reference is reserved and rejected by a trigger
on every other database. Installation of this additive migration alone cannot
enable any payment execution. No permissions are assigned to normal platform
roles. The CI-only fixture sets up separate synthetic identities and roles.
Existing manual payment and QuickBooks ledger operations are not redirected.

## Settlement transaction

- Evidence is an isolated synthetic full-capture event and payment key, neither
  a real issuer receipt nor an actual Stripe sandbox event. The server validates
  USD, positive integer cents, canonical receipt time, exact remaining balance,
  absence of payment or credit history, and clear accounting export disposition.
- Event identity, payment identity and invoice are each unique; exact retries
  by the same observer converge, mismatching retries conflict. No partial
  capture, refund, disputed loss or netting is posted.
- A separate currently authorized identity approves. A third currently
  authorized identity posts. Losing any grant, changing the invoice,
  enrollment/checkout, or accounting conflict holds posting. The invoice and
  relevant grants are locked during the transaction.
- Posting inserts the ordinary commercial payment row with a permanently
  identifiable synthetic reference and reason, immutable posting relation,
  notification outbox record and attributable platform audit event in a single
  transaction. A deferred database constraint refuses a tagged payment if the
  corresponding posting, outbox and audit are absent at commit. Existing
  invoice constraints and reversal history still apply. No balance changes
  occur in the normal application database. An exact post replay cannot create
  another payment, outbox or audit event. Reversal holds subsequent posting and
  notice processing.
- Evidence, approval, posting, outbox and notice disposition are append-only.
  Synthetic evidence must never be substituted for a real authenticated
  provider event. Activation requires a separately authorized and reviewed
  live integration and new migration; there is no environment bypass.

## Transactional notification outbox

The same transaction derives the receipt notification snapshot from the
account's current billing-contact record. Primary and accounts-payable
purposes are eligible; identical case-normalized addresses are deduplicated.
Invoice-copy contacts are not selected for payment receipts. Each allowed
recipient must be a synthetic example.invalid address. Only immutable contact
version, digest and recipient hashes—not names, actual email addresses or
raw contact JSON—are stored. Missing contacts suppress the outbox; any
non-synthetic or invalid eligible address holds all recipients. No actual
notification content or receipt is sent.

Before accepting a simulated outcome, an independently granted reviewer checks
the current contact snapshot and payment reversal state. Changed contacts
or reversed payments produce an immutable hold, not a delivery. Missing or
invalid contacts are suppressed. A ready notice may record synthetic accepted,
failed or unknown outcome, explicitly not evidence of delivery. Exact retries
are idempotent; competing outcome records are rejected. No automatic resend
after failure or unknown delivery is allowed. No normal notification or email
transport claims these rows. A production sender, verified delivery contract,
and separately authorized activation remain future steps.

## Verification and risk

The existing CI disposable acceptance database is separately migrated. Its
new tests use synthetic accounts and separate identity grants, no network.
Scenarios cover scoped access, three-person independence, unchanged and
changed invoice, revoked approval, duplicate evidence and concurrent posting,
transaction rollback on incomplete payment/outbox/audit, immutable history,
deduplicated recipients, contacts changed, suppression, unknown delivery,
payment reversal, and refusal on an enrolled Stripe sandbox fixture. The
normal PostgreSQL integration database additionally refuses tagged synthetic
payments and verifies its original commercial balance is unchanged.

This is development verification, not an independent release audit, real
provider acceptance, accounting reconciliation sign-off or authorization
to activate payment or delivery features.

## Independent ledger and notice closeout (development only)

A fifth synthetic operator with the explicitly assigned
`platform.billing.settlement.rehearse.closeout` grant can preview and record
an **exact current** review after a notice disposition has been recorded. This
reviewer must be distinct from the evidence observer, approval reviewer,
posting actor and notice actor; no ordinary role receives this grant. The
scope, independent actor and revision are independently checked in PostgreSQL.
A deferred database constraint requires an attributable closeout audit event
in the same transaction. Identical concurrent requests converge; competing
operators cannot overwrite the current review.

The preview derives a digest from the scoped immutable posting, invoice,
financial history (including reversals), current contact snapshot, outbox,
notice disposition, invoice accounting mappings/jobs, and attributable audit
records. It exposes the remaining balance, a synthetic state, the opaque
revision and at most ten prior reviews, not recipient addresses, recipient
hashes, external reference values or raw audit data. A current review is not
an accounting or payout reconciliation, nor an authorization to execute.

- A clean current ledger and simulated-accepted notice can be recorded only as
  **reviewed simulated acceptance**, not confirmed message delivery or payment.
- Failed, unknown, suppressed or held notices require an explicit
  **acknowledged exception / no retry** decision. A ledger reversal, additional
  payment or credit, accounting mapping/job, contact change, or audit mismatch
  holds the exact new revision. A reviewer can acknowledge the exception after
  notice disposition, never release a hold, send or reroute a notice, or make a
  financial correction from this workflow.
- Changed facts invalidate the current review without mutating previous
  reviews. Replaying a stale revision is rejected; a new preview is required.
  Revoked reviewer access also denies new requests. The review is immutable
  evidence of the observed snapshot, not a permanent readiness guarantee.

No public API, live credentials, actual provider or QuickBooks operation,
notification transport, deployed worker, payment retry, auto-reversal or
commercial ledger mutation was added. The new integration scenarios run in
the existing disposable database CI exercise, not against customer records.

## Guarded correction rehearsal and local operator console

See [detached commercial settlement and correction rehearsal console](commercial-settlement-rehearsal-console.md)
for the complete manual synthetic sequence from preparation, capture and no-delivery
notice through independent correction evidence, exact review and one atomic full
reversal. A correction event invalidates an earlier clean receipt closeout and
holds simulated receipt acceptance. Partial, pending, non-loss, contradictory
or overlapping effects cannot change the ledger. Actual provider evidence is not
accepted. An audit-linked single-invoice reconciliation report shows current
states and counts without identifying external accounts or recipients. Separate
review, execution and reporting grants are unassigned; direct reversal of a
tagged synthetic payment now requires the exact atomic correction link. The
ordinary untagged manual reversal flow is unchanged.
