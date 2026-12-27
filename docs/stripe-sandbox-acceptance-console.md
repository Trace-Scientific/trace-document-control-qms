# Stripe test-mode acceptance console — development only

**Do not use this console on the deployed QMS, Railway, a production database,
real customer data or a live Stripe account.** This is an optional local
operator tool for a later explicitly authorized test-mode acceptance session.
The normal payment and autopay routes stay disabled, and no background worker
or public webhook endpoint is registered. Automated tests use a simulated
provider transport; they are not evidence of external Stripe acceptance.

## Isolated prerequisites (not provisioned by this change)

- Local PostgreSQL on 127.0.0.1, dedicated disposable database
  `trace_qms_stripe_acceptance_test`, dedicated database owner/login
  `trace_qms_stripe_acceptance`. Use a unique local password. The console
  requires this exact database/user pair and public schema both in the URL and
  the connected database. Apply the repository's additive migrations to that
  database only. Keep it separate from all QMS installations.
- Node 22+, installed repository dependencies, and a local private terminal.
- Explicit environment `TRACE_QMS_STRIPE_ACCEPTANCE_MODE=ISOLATED_SYNTHETIC_STRIPE_TEST_ONLY`.
  `TRACE_QMS_STRIPE_ACCEPTANCE_DATABASE_URL` is a PostgreSQL URL with loopback
  host, explicit port, dedicated role/database and no query/hash. Never reuse
  normal DATABASE_URL. No secrets are required to prepare or inspect fixtures.
- `TRACE_QMS_STRIPE_ACCEPTANCE_POLICY`: JSON containing SANDBOX, stripe,
  direct test account identifier, exactly the Stripe checkout HTTPS origin,
  USD, maximum amount at least 1200 cents and no greater than 99999999 cents,
  session duration 2100–86400 seconds and webhook age 30–300 seconds.
- Only after separate approval for external test-mode acceptance, supply
  `TRACE_QMS_STRIPE_ACCEPTANCE_CREDENTIALS` via trusted local secret injection
  (test API key, dedicated webhook secret(s), exact HTTPS return URL) and
  `TRACE_QMS_STRIPE_ACCEPTANCE_AES256_KEY` as canonical base64 of a stable
  randomly generated 32-byte key. Never commit secrets or include them in
  commands, logs, screenshots, PRs, or the shared repository. The same key must
  be retained for replay and recovery. No live API key is accepted.

## Operator commands

Invoke `node scripts/stripe-sandbox-acceptance.mjs` with exactly one bounded
JSON command on stdin, for example via a private local file. Every command
requires attestation `ISOLATED_SYNTHETIC_STRIPE_TEST_ONLY`. No CI or production
runtime invocation is permitted. The CI integration test calls the detached
console function with a fixture transport (not this executable).

1. `prepare` generates a new synthetic tenant, $12.00 USD invoice, owner,
   independent authorization issuer and collector; all names/emails are
   synthetic. This command performs no network calls. Retain the returned IDs
   and generated idempotency key. Repeating prepare creates another isolated
   fixture, not a replacement of any existing fixture.
2. `inspect` takes customerAccountId, userId and invoiceId. It reports the
   immutable commercial balance, recorded commercial payment/credit counts,
   reservations and sessions, and whether the original synthetic balance is
   unchanged. It performs no external I/O.
3. `checkout` takes customerAccountId, userId (owner), invoiceId, and
   idempotencyKey. For a private operator who must manually open the session,
   set revealCheckoutUrl to true. The URL is included only when stdout is a
   directly attached TTY and the explicit reveal flag is set; a bearer link
   must not be copied into shared logs. Test-mode only, with server-derived
   amount and original key. A replay must not create another session.
4. `webhook` takes signature (exact provider Stripe-Signature header) and
   rawBodyBase64 (canonical base64 of the exact raw signed request bytes). Do
   not reconstruct JSON or re-sign it. Only authenticated test-mode deliveries
   are recorded. This command is a narrow local intake bridge, not an HTTP
   endpoint; it cannot retrieve any webhook from Stripe. Never place raw
   payloads, signatures or credentials in shared chat/logs. A later acceptance
   session needs a trusted test event capture method which preserves exact
   bytes and delivers within the configured signature window.
5. `recoveryOpen` (requestId), `recoveryLookup` (caseId), and
   `recoveryReview` (caseId, lookupId, decision KEEP_HELD or RESUME_EXISTING)
   each take customerAccountId and userId. The existing recovery store
   verifies the owner and independent reviewer grants. `retryCheckout`
   (requestId, optional revealCheckoutUrl) only invokes an already authorized
   one-time replacement; it cannot create that authorization.
6. `authorizeObservation` takes customerAccountId, userId (independent
   issuer), requestId, collectorUserId and unique issuanceId. Returns a
   five-minute scoped authorization. `observe` takes the collector scope,
   requestId and returned authorization object. Only the current independently
   authorized collector can perform read-only observation; the durable store
   consumes the approval once. Do not copy the manifest into public logs.

The console emits narrow dispositions, not arbitrary provider metadata or raw
payloads. The database, account and actor guards are evaluated before provider
composition; checkout additionally requires an unchanged fixture invoice.
No charge API, actual commercial payment, refund, settlement posting or
notification delivery is provided. Synthetic checkout success does not change
the commercial invoice. Retest with inspect after every external test step.

## Acceptance evidence and authorization boundary

Use a new isolated test fixture. Record the tested commit, operator, time,
test-mode account confirmation, checkout/replay results, authenticated event
and duplicate classifications, read-only observation results, and unchanged
commercial ledger. Hold unexpected results for review. Do not interpret
test-mode success as provider or release sign-off. External test execution,
production settlement integration, real delivery, live activation, deployment
and the release audit remain separate decisions.
