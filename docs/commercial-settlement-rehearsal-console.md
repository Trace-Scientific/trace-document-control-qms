# Detached commercial settlement and correction rehearsal console

**Development only. Never run on hosted QMS, Railway, production, real customer
records, or an external payment account.** This console is not a general billing
administration API. It is a local synthetic exercise of the commercial ledger,
notification disposition, exception closeout, and independently approved full
compensating reversal. It has no provider adapter, credentials, network sender,
refund API, dispute submission, QuickBooks call, scheduler, or activation flag.

## Dedicated local setup

Use the same disposable PostgreSQL database and role documented in
[Stripe sandbox acceptance console](stripe-sandbox-acceptance-console.md):
`trace_qms_stripe_acceptance_test` owned by `trace_qms_stripe_acceptance`, on
127.0.0.1 with an explicit port and private local password. Apply all additive
migrations to that database only. Keep this separate from all QMS installations.
The console requires exact database name, role, public schema, loopback URL,
synthetic fixture markers, no Stripe sandbox enrollment or checkout reservation,
and active explicitly granted fixture actors. It never reads Stripe credentials.

Set `TRACE_QMS_COMMERCIAL_REHEARSAL_MODE=ISOLATED_SYNTHETIC_COMMERCIAL_REHEARSAL_ONLY`
and `TRACE_QMS_STRIPE_ACCEPTANCE_DATABASE_URL` via private local environment
injection. The executable refuses CI and production runtime. Do not set any
of these settings in Railway or another deployment. Run with Node 22+ and
installed repository dependencies:

```sh
node scripts/commercial-settlement-rehearsal.mjs < private-command.json
```

Each invocation accepts exactly one bounded JSON object on stdin. Do not put
connection strings or secrets into commands, shared logs, commits, or PRs.
The settlement commands below require `attestation: "ISOLATED_SYNTHETIC_COMMERCIAL_REHEARSAL_ONLY"`. The separate local accounting adjustment family uses its own attestation described later.

## Operator sequence

1. **Prepare**: `action: "prepare"`, optional `contacts` of
   `VALID_SYNTHETIC` (default), `NONE`, or `HELD_INVALID`. Returns a new
   independent $12.00 synthetic USD invoice, nine distinct one-permission
   actors, and a synthetic capture input. All recipients are fixed reserved
   invalid test domains. No real held recipient can be entered. Keep the
   returned `actors` and `capture` object in a private local test transcript.
   A repeated preparation creates another fixture, not an update or retry.
2. **Observe / approve / post**: pass `action`, the corresponding returned
   `scope` (`actors.observer`, `actors.approver`, or `actors.poster`), and
   `input`. Observe takes the returned `capture`; approve and post take
   `{ "evidenceId": "<capture.eventId>" }`. The post inserts the synthetic
   ledger payment, immutable no-delivery outbox and audit atomically. An
   identical retry converges on the original posting, not a new payment.
3. **Notice disposition and closeout**: `previewNotice` and `recordNotice`
   use `actors.notifier`. Record takes `evidenceId`, the exact
   `expectedDisposition`, and a corresponding simulated or held `outcome`.
   `previewCloseout` and `recordCloseout` use `actors.closer`; record takes
   `evidenceId`, the preview's exact `revision` and `recommendedDecision`.
   A simulated accepted notice is not a delivery receipt. Failures, unknown
   outcomes, contact changes, and correction evidence stay held; no retry or
   sender exists.
4. **Correction observation**: `observeCorrection` uses
   `actors.correctionObserver`. Input contains `evidenceId`, new synthetic
   UUID `eventId`, synthetic UUID `effectKey`, `eventKind`, positive integer
   `amountCents`, and `currency: "USD"`. Event kinds are `REFUND_PENDING`,
   `REFUND_SUCCEEDED`, `REFUND_FAILED`, `DISPUTE_OPEN`, `DISPUTE_LOST`,
   `DISPUTE_WON`, or `MANUAL_CORRECTION`. These are invented fixture events,
   not authenticated external provider evidence. No actual refund or dispute
   is submitted. To simulate a pending-to-terminal progression, reuse the
   same `effectKey` and amount with a different event kind and fresh event ID.
   Identical event-ID/observer retries converge. Conflicting or cross-fixture
   identifiers cannot become another posting.
5. **Correction review**: `previewCorrection` uses
   `actors.correctionReviewer` and `evidenceId`. It returns a current opaque
   `revision`, bounded events and review history, and `recommendedDecision`.
   `reviewCorrection` takes the same actor and input `evidenceId`, `revision`,
   `decision`. `APPROVE_FULL_SYNTHETIC_REVERSAL` is allowed only when evidence
   contains one unambiguous, full-amount terminal synthetic loss or explicit
   manual correction with no other financial/accounting/audit conflict.
   Pending, non-loss, partial, multiple, contradictory, or late-pending
   effects are `ACKNOWLEDGE_EXCEPTION_NO_EXECUTION` only; the ledger stays
   unchanged. Receipt and closeout previews reopen when evidence changes.
6. **Synthetic reversal**: only `actors.correctionExecutor` can invoke
   `executeCorrection` with the exact `evidenceId`, approved `revision`, and
   returned `reviewId`. The observer(s), reviewer and executor must be
   distinct; the original posting actor cannot perform any correction role.
   Current grants and evidence are checked again in the transaction and by
   PostgreSQL triggers. The ordinary tagged synthetic ledger row is preserved;
   an append-only reversal, execution link and attributable audit commit
   together, reopening the original $12 invoice. At most one compensating
   reversal is possible; direct tagged reversal is refused. An exact replay
   reports the historical execution without duplicating it. Late contradictory
   evidence is held separately; it cannot reverse or charge a second time.
7. **Reconciliation report**: `report` uses `actors.reporter` and `evidenceId`.
   It shows the single scoped synthetic invoice amount, current remaining
   balance, payment/reversal/credit counts, current notice, correction and
   closeout state, current-review presence and exact revisions. A new report
   ID links to an attributable audit event. The command does not expose
   provider references, recipient hashes or addresses, external accounting IDs,
   real customer records, unrestricted database queries or organization-wide
   totals. The report is a ledger exercise, not payout reconciliation, bank
   settlement, accounting reconciliation sign-off or proof of delivery.

## Risk and verification

Separate database guards reject every correction, report, or preparation
outside the dedicated fixture database. New permission keys have no default
role assignments. The correction path does not change ordinary untagged
manual ledger operations or existing Stripe sandbox evidence flows. No applied
migration was rewritten. Correction/notice/outbox/closeout evidence and audits
are append-only. Deferred constraints refuse partial handoffs, including an
execution reservation without its exact reversal and audit. The revision
binds current ledger, accounting, contact and audit facts and exact immutable
correction events; later evidence invalidates prior decisions without erasing
history. Multiple partial events are deliberately not netted. No automatic
retry, provider operation, actual notification, partial refund or adjustment,
accounting adoption or production reversal is supported by this exercise.

Automated tests use separately migrated disposable PostgreSQL databases and
synthetic fixtures only. The normal integration database rejects the synthetic
rail, and the same CI exercise verifies existing untagged manual ledger paths.
These are development checks, not release audit or authorization to activate
live payments/autopay or deliver notifications.

An older disposable fixture that was reversed directly before this additive
guard has no correction execution link. Like late evidence, it remains a
held historical reversal (`REVERSED_WITH_LATE_EVIDENCE`) for manual synthetic
review; it is never retroactively adopted or reversed again.

## Controlled local accounting adjustment exercise (payment and credit)

A separate synthetic-only command family uses the same disposable database,
outer console mode and loopback connection restrictions. It requires both the
top-level and scoped `ISOLATED_SYNTHETIC_LOCAL_ADJUSTMENT_ONLY` attestation.
No public HTTP action accepts these commands. Do not use demo, production,
client, live provider, or ordinary sandbox-enrolled records.

1. `prepareAdjustment` takes `input: {kind: "PAYMENT" | "CREDIT", originalCents}`
   with an integer 1–1200. It creates an independent $12 USD invoice, a
   single tagged original entry, fixture and attributable audit atomically.
   It returns six distinct synthetic actor scopes (seed, prepare, review,
   execute, verify, report). Preparation always creates a new fixture.
2. `previewAdjustment` (report actor, empty input) returns exact ledger
   revision and balance, latest proposal and decision, revocation,
   execution, independent verification and up to 50 historical proposals.
3. `proposeAdjustment` (prepare actor) takes a fresh UUID `proposalId`,
   current `expectedSequence` (0 initially), exact preview `revision`,
   `strategy` (`REVERSE_ONLY` or `REVERSE_AND_REPLACE`),
   `replacementCents` (0 for reversal only, otherwise 1–1200, not equal to
   original), reason and `confirmed: true`. It projects the new balance.
4. `decideAdjustment` takes the exact proposal ID and revision, new UUID
   `decisionId`, decision (`APPROVE`, `RETURN`, or `WITHDRAW`), reason
   and confirmation. Only the original preparer can withdraw; approval
   and return require a separate active reviewer. A returned/withdrawn
   proposal may be superseded. Before execution, the original reviewer
   can use `revokeAdjustment` with the decision ID, new revocation UUID,
   reason and confirmation; a new proposal and approval are then required.
5. `executeAdjustment` takes new UUID `executionId`, proposal ID,
   decision ID, exact revision and confirmation. The independently
   granted executor must be distinct from seeder, preparer and reviewer,
   and the approval, evidence and actor grants must still be current.
   The original entry is preserved; exact reversal, optional replacement,
   execution link and audit commit in one transaction. A repeat with
   identical identifiers and actor returns the recorded result; conflicting
   retries and additional corrections on this fixture are blocked.
6. `verifyAdjustment` takes execution ID, new verification UUID, current
   post-execution revision, reason and confirmation. A separate verifier
   records the exact resulting balance and revision. `reportAdjustment`
   takes empty input from the report actor, returns the same bounded
   evidence including whether verification still matches, and records an
   attributable report ID and no-provider/no-delivery flags.

The database independently enforces exact original/reversal/replacement
links, eligible roles, unique execution, immutable evidence, atomic
attributable audit, and no external mappings, enrollment or sync jobs.
A normal application database never enables this rail. The separate
Billing Center correction tracking and hypothetical reporting do not
expose the execution rail or authorize corrections on customer invoices.

### Recovery after an ambiguous command response

Never infer success or failure from a timeout or lost response. Retain the
original synthetic execution UUID, proposal UUID, decision UUID, approved
revision, and executor identity/membership. The independent report actor may
record an observation with `recoverAdjustment` using the same adjustment
attestation and scope. Input contains a new `recoveryId`, the exact
`requestedExecutionId`, `requestedProposalId`, `requestedDecisionId`,
`requestedRevision`, `requestedExecutorIdentityId`,
`requestedExecutorMembershipId`, reason, and `confirmed: true`.

- `COMMITTED_VERIFIED`: exact execution and independent verification are
  recorded, and the ledger matches. Do not retry.
- `COMMITTED_VERIFY_REQUIRED`: exact execution is recorded and reconciled,
  but independent verification is required. Do not retry.
- `NOT_RECORDED_IDENTICAL_RETRY_ONLY`: no execution is observed and the
  exact authorization, actors, ledger and revision are still current.
  This is an observation, neither approval nor a retry. If the authorized
  executor elects to retry, use the identical original command; execution
  rechecks every predicate in its own transaction.
- `HELD_LEDGER`, `HELD_CONFLICT`, `HELD_STALE_APPROVAL`,
  `HELD_AUTHORIZATION`: hold for fresh evidence and review; do not retry.

Recovery records bind the exact attempted local command, observer, resulting
ledger revision and balance, verification reference, timestamp and reason.
An identical observation-ID retry returns the historical record explicitly
marked historical; a new observation requires a new UUID. A conflicting
replay is refused. Missing/unavailable database evidence never becomes a
statement that a transaction failed. A database trigger independently
checks the disposition under the fixture lock; a deferred audit guard
rejects any unpaired observation. Preview and report list up to 50 recent
observations. There is no external provider request, notification,
automatic retry, or production execution path.
