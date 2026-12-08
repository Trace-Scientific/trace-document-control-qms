# QuickBooks recovery activation gates

The recovery foundations are sandbox-only. Adoption intent is not execution authorization. No retry or adoption execution is currently available through the operations interface.

Before enabling adoption:
- Validate actual sandbox invoice payloads, currency, tax codes, settlement and linked transactions; prove the candidate is the intended invoice, not merely a matching record.
- Add separate explicit execution authorization, expiry and revocation rules; bind authorization to the exact connection, job, review, external ID and version.
- Revalidate provider evidence immediately before execution and local eligibility inside the same transaction as mapping, completion and audit. Address external changes between verification and commit.
- Test rollback, concurrent mapping, duplicate candidates, stale evidence, wrong tenant/connection, revoked permissions and uncertain response recovery against migrated PostgreSQL.
- Verify complete audit coverage, actor identity, chronological pagination and retention. Current connection event register is bounded and incomplete.
- Never infer safe retry from absence of search results. Prior attempts remain review-required unless a documented provider-supported idempotency or definitive non-execution mechanism is validated. Preserve original request identity.
- Validate customer recovery, payment/credit corrections and provider-specific application semantics separately. Do not activate credit import without provider evidence validation.
- Complete synthetic sandbox acceptance, security review and explicit release approval. No production credentials or financial writes during development.

Client billing development may proceed independently using the local ledger. Do not expose provider credentials, recovery metadata or internal accounting audit records to laboratory tenants.
