# Client payment activation gate

Status: disabled. No provider is registered. No customer payment or autopay mutation is exposed.

## Required before activation
- Approve provider, merchant account, currencies, fees and sandbox credentials.
- Use hosted checkout; never accept raw card or bank credentials in QMS.
- Resolve active customer and invoice on server; calculate remaining amount and currency from the ledger.
- Bind idempotency keys to immutable request details; reject conflicting retries.
- Verify webhook signatures against raw request body and enforce replay protection. Never trust browser redirects as settlement evidence.
- Match provider account, invoice, currency and amount; quarantine discrepancies. Handle partial settlement, ACH pending/failure, refunds and disputes.
- Post verified settlement once through the existing commercial ledger; reconcile QuickBooks separately without double posting.
- Record explicit versioned autopay consent, scope, revocation and provider mandate. No automatic enrollment.
- Test concurrent requests, duplicate/out-of-order events, tenant isolation, failed payment, reversal and recovery in sandbox.
- Obtain explicit authorization before enabling live credentials, charges or notifications.

The provider interface is a contract only, not a working payment integration.
