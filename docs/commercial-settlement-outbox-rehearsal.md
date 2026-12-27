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
