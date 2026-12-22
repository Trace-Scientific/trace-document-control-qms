# Client payment activation gate

Status: disabled. The Billing Center exposes read-only account payment settings and an optional exact-invoice preview. The account view requires organization-wide payment management. The invoice preview also requires organization-wide billing read access and uses the current tenant ledger to resolve the invoice, currency, balance, and UTC due date. Only an invoice identifier is accepted. The preview provides invoice-scoped support when a balance is due.

The provider gate keeps checkout, saved methods, and autopay enrollment disabled. The preview reads the ledger and preference version only. The disabled provider adapter and database constraints remain in force.

## Local checkout and autopay rehearsal

Run `npm run test:billing-sandbox` from the repository. The rehearsal runs in the test process with synthetic tenants, invoices, actors, and consent terms. It keeps checkout sessions and consent evidence in memory and resets them on each run.

- Checkout derives the balance and currency from the synthetic invoice. Exact retries return the same session while it is usable. Reusing the key for a different actor or invoice fails.
- An invoice can have one checkout in progress. An unused expired session or a failed attempt permits a fresh handoff. Pending payments keep the invoice reserved even after the session expires.
- The rehearsal tracks a synthetic revision of invoice status, amount, currency and due date. A change invalidates the original handoff. Provider events from stale or superseded attempts can still arrive and put the invoice on hold. Further checkouts stop while review is pending.
- The test runner simulates pending, failed, settled, and reversed outcomes. In the rehearsal, exact retries return the original decision with a replay flag. A new event ID for the current status leaves the payment state unchanged.
- The review rejects malformed events, unknown payment IDs, mismatched payment details, reused event IDs with changed payloads, and conflicting terminal outcomes. Event IDs are scoped to the provider account. A reversal stays in review even if the settlement arrives later. Settlement matches are flagged for review only. Review state and event replay records exist in memory for the duration of the rehearsal.
- Autopay rehearses explicit acceptance and revocation with versioned terms and append-only evidence. Exact retries preserve the original evidence. An active synthetic mandate must bind to the same account and current acceptance version. A provider revocation takes precedence over a delayed activation. Customer revocation blocks use of the mandate immediately, and reacceptance requires a fresh mandate. Enrollment and scheduled charges in the application stay disabled.
- The runner can rehearse a scheduled attempt for an issued, payable invoice once its UTC due date arrives. The attempt requires a current active mandate and matches the configured sandbox currency and amount limit. It uses the current invoice balance.
- Manual checkout and scheduled autopay share the same invoice reservation and settlement review. A scheduled attempt reserves the invoice while pending. A failed attempt allows manual checkout and does not trigger an automatic retry. A later job invocation returns the original attempt's status. Revocation prevents new attempts while previously initiated payments can still reach review.

The sandbox review queue is scoped to the invoice account and requires the payment review grant and billing read access. The customer who initiated a manual checkout cannot resolve its case. The decision requires the exact provider event, current invoice revision, rationale and idempotency key. An exact retry returns the original decision and leaves the balance unchanged.

The reviewer can apply a matching settlement against the remaining fixture balance, record a full reversal, or close a confirmed failed attempt with no balance change. A reversal restores only an amount the sandbox previously applied. A reversal before approval closes the case without creating a credit. Competing settlement cases, conflicting provider statuses and captured amounts above the remaining balance stay in review. Refunds use a distinct synthetic event identified by both the provider delivery and refund identifiers. The review matches the provider account, original payment, request and currency. A refund can arrive before settlement, but the original payment must be applied before the refund is approved. Each approved refund restores its exact amount, up to the remaining amount applied for that payment. Refunds that exceed that limit, or arrive after full reversal, stay in review. When a full reversal follows a partial refund, pending refund reviews must be resolved first. The full reversal then restores only the residual amount.

The sandbox accepts synthetic dispute events for an opened, won or lost dispute. It binds the dispute identifier to the original payment, provider account, request, currency and disputed amount. An open dispute holds manual checkout and scheduled collection. A late opening cannot replace a final outcome. Duplicate deliveries reuse the original result. Contradictory final outcomes are quarantined and keep the invoice in review.

An authorized reviewer can record a win without changing the invoice balance. Recording a loss restores the disputed amount only up to the amount originally applied, less approved refunds and dispute losses on that payment. A full reversal waits for open refund and dispute reviews and restores the remaining applied amount. Unresolved conflicts and losses exceeding that shared limit stay in review. The rehearsal does not submit evidence or communicate with a provider.

### Dispute evidence and follow-up

Reviewers can assemble a synthetic packet from predefined evidence references scoped to the invoice. A payment record must match the payment request for the dispute. A packet needs both an invoice record and a payment record before a different reviewer can mark it ready. The manual checkout initiator cannot mark the packet ready. Packets contain synthetic references only, with no attachment contents.

Readiness binds to the invoice revision and the current dispute event. A changed invoice makes the packet stale. A closed dispute preserves the packet and its history, while conflicting outcomes keep the case on hold. Follow-up requests use UTC due dates, show whether a task is overdue, and require a recorded completion note. New follow-up invalidates readiness and must be completed before a fresh review. The workflow records the actor, command, version, time and relevant packet snapshot in an append-only sandbox journal. Exact retries return the original journal entry.

### Simulated evidence submission

A reviewer can queue a current, independently approved packet. The queue stores a snapshot and its approval version. The sandbox runner rechecks that approval before simulated dispatch and cancels work if the invoice, packet, follow-up, or dispute has made the approval stale. A successful dispatch issues a synthetic receipt. No external provider or network call is involved.

Responses bind to the simulated receipt, account, dispute and submission. Exact repeats replay, and conflicting event IDs or terminal statuses do not replace a recorded outcome. A retryable failure permits a new attempt under the current approval. Rejection requires fresh approval. An accepted submission blocks further attempts for the dispute. Scheduled work, dispatch, and responses have a separate status history from the financial dispute outcome. A response for an already dispatched packet can still be recorded after the dispute closes. Submission status does not change the invoice balance.

### Dispute closeout and reconciliation

A second reviewer records closeout against the final provider event and current invoice revision. The sandbox compares the original financial review's balance change with the confirmed outcome. A win must have a zero adjustment. A loss must match the disputed amount after the financial review has checked prior refunds and losses. Later balance changes do not rewrite that original adjustment.

Closeout waits for outstanding related financial review, follow-up tasks and queued or dispatched submissions. The reviewer records whether the simulated submission was accepted, absent, or unsuccessful and provides a rationale. Closeout records the matched amount, linked payment and event, submission reference, completed follow-ups and reviewer. It does not change the balance. A new follow-up reopens closeout, while a contradictory provider outcome flags the case for review. Both preserve the original closeout entry.

### Reconciliation reports and exception follow-up

An authorized reviewer can read an account-scoped snapshot of all disputes, current exceptions, cases ready for closeout, or reconciled cases. Each row identifies the invoice and dispute, current status, posted balance change, reconciled amount, submission status, and the next open follow-up deadline. Totals follow the selected filters and keep currencies separate. Reopened cases keep their historical decisions but no longer count as reconciled.

Follow-ups can be assigned to or transferred between reviewers with billing read and payment review access on the same account. The assigned reviewer completes the task with a note. An unassigned task keeps the existing shared-review workflow. The assigned-to-me view shows unfinished tasks, including those overdue by UTC date. Assignments and completions stay in the sandbox journal. Reporting and task assignment leave invoice balances unchanged.

### Reconciliation exports and exception aging

Reviewers can generate separate dispute and open-follow-up CSVs from the filtered account snapshot. The follow-up export honors the assigned-to-me filter. The exports omit follow-up notes and evidence contents, escape spreadsheet formulas, and record a sandbox receipt with reviewer, timestamp, filters and row count. Export history stays scoped to the account.

Exception aging uses UTC calendar dates and the first accepted dispute event for a continuously open case. A new follow-up or conflict after closeout starts a new aging period. Cases without an active exception have no age. Reviewers can filter by 0–7, 8–30, 31–60, or 61-plus days. Follow-up lateness uses the task's own due date, so a task due today is still open. Reports and exports use synthetic data and leave invoice balances unchanged.

### Exception escalation and resolution

A reviewer can escalate a current reconciliation exception with a priority, due date, note, and eligible reviewer from the same account. Only one escalation per exception reason can be active at a time. The owner acknowledges it and must acknowledge again after a handoff. Reports support an escalated-only view and show active, urgent and overdue counts. The assigned-to-me view includes open escalations.

Another reviewer records resolution after the original exception clears. A rejected or otherwise unsuccessful submission can be explicitly accepted as an exception only once the final outcome is financially ready for closeout. The submission retains its recorded status. An open escalation blocks closeout, and its history preserves ownership changes, acknowledgment and resolution. Escalation actions do not change invoice balances.

### Escalation reminders and overdue follow-up

The sandbox runner can generate local reminders for assigned escalations and follow-up tasks in one account. Urgent escalations qualify two UTC calendar days before the due date and every UTC day after becoming overdue. Standard escalations and assigned follow-ups qualify one day before the due date and repeat at three-day intervals once overdue. Each assignment receives one due-soon reminder. An item becomes overdue the day after its due date, and a repeated run on the same day does not create another reminder.

The reviewer inbox shows the latest active reminder for each assignment. A handoff retires the prior owner's reminder, and completion or resolution stops reminders. A newer reminder supersedes the previous one while retaining its history. Only the recipient can acknowledge an active reminder. That acknowledgment leaves the escalation and follow-up statuses unchanged. Unassigned tasks remain visible in reconciliation reporting and do not generate reminders.

The runner uses the fixture clock and an in-memory inbox. There is no background job, email, SMS, or provider notification in the rehearsal.

### Reminder history and overdue escalation reports

Reviewers can page through their own reminder history and filter by invoice, dispute, work item kind, reminder stage, acknowledgment, and UTC creation date. The archive distinguishes superseded reminders from reminders whose assignment ended. It preserves the original recipient and acknowledgment time through a handoff.

A separate overdue escalation report lists one row per open overdue escalation. Urgent items appear first, followed by the longest overdue within each priority. The report shows the current owner, deadline, days overdue, escalation acknowledgment, and latest reminder for the current assignment. Counts distinguish escalations waiting for acknowledgment from unread or missing reminders. The overdue escalation CSV uses the same filters and records an account-scoped export receipt. All history and report data stays in the synthetic sandbox.

### Linked follow-up and reviewer workload

Reviewers can link one open follow-up to an active overdue escalation. The task defaults to the escalation owner and can be handed to another eligible reviewer on the same account. A handoff changes the task assignment without changing the escalation owner. The linked task appears in the overdue report, and the export includes its open count. A reviewer must complete the task before the escalation can be resolved. Completed entries remain in the dispute history.

The account-scoped workload snapshot groups open escalations and follow-ups by current reviewer, with a separate unassigned group. Counts show work due today, overdue, urgent, awaiting escalation acknowledgment, and linked to an escalation. Reviewers can filter to their own work, one item type, or overdue items. Each task and escalation counts once as its own work item. The snapshot and linked follow-up actions leave invoice balances unchanged. The workload detail CSV has one row per matching work item, and the summary CSV has one row per reviewer or unassigned group. Both honor the workload filters, omit notes, and record an account-scoped export receipt. The workload supports filtering to a specific reviewer, unassigned work, an inclusive UTC due-date window, or items without deadlines. Filters apply to both detail rows and reviewer totals.

### Workload balancing and reviewer reassignment

A reviewer can preview one reassignment at a time for the account, optionally narrowing the source reviewer or work item type. The preview considers unassigned work first, includes eligible reviewers with zero open work, and proposes an eligible destination with the fewest open items. It prioritizes urgent and overdue work from the selected source. An assigned item is recommended only when the source has at least two more open items than the destination. The preview shows both reviewers' projected counts.

Confirmation is scoped to the reviewer who requested the preview. It rechecks the recommendation, current work item, and workflow version. A changed recommendation requires a fresh preview. Confirmation uses the existing assignment action, records the rationale in the dispute journal, and returns the original result on an exact retry. Escalation handoffs reset acknowledgment, and work item handoffs retire prior reminder ownership. Balancing does not execute assignments automatically or change invoice balances.

### Bulk reviewer reassignment

The sandbox can preview up to 20 moves, with a default limit of 10. Each proposed move updates the projected loads before choosing the next one. A work item moves at most once per batch. The preview shows the proposed source and destination for each item and the full before-and-after workload for eligible reviewers and unassigned work.

A single confirmation rechecks the complete proposal against current workload and case versions. If any move changes, the reviewer must request a fresh preview. The sandbox stages all assignment actions before applying any of them, including when several moves belong to the same dispute. Each move keeps the normal handoff behavior and its own journal entry. Retrying a successful batch with the same confirmation key returns those entries without applying them again.

### Reassignment history and rollback

The account-scoped history records confirmed single and bulk workload reassignments with original owners, destinations, actor, and journal entries. A reviewer can preview a rollback and then confirm it with a rationale. The rollback stages all moves before applying any of them and appends new journal entries linked to the original reassignment. It restores the prior eligible reviewer or returns an originally unassigned follow-up to the unassigned queue.

Rollback is blocked if an item closed, was handed off again, or an escalation owner acknowledged it or added linked follow-up after the move. Confirmation also rejects changes to the affected workflow versions after preview. A successful confirmation can be retried with the same key and rationale. Original assignment and reminder history is retained. Restored assignments start a new reminder cycle, and rollback leaves invoice balances unchanged.

### Rollback conflict reporting and follow-up

A blocked rollback reports the reason for each affected item and how many items would otherwise be eligible. The operation still makes no assignment changes. If an otherwise eligible case changes after preview, confirmation identifies the affected workflow versions and requires a fresh preview. The account-scoped conflict report can be filtered by reassignment, reason, or open follow-ups assigned to the reviewer.

A reviewer can assign one open follow-up per conflicting item to an eligible reviewer in the same account. The task records the blocker, due date, owner and rationale. Overdue status uses UTC dates. The assigned reviewer records the outcome and a completion note. Completing a follow-up preserves the original assignments and does not clear the rollback guard. Follow-up history is retained separately from financial and dispute actions. A reviewer can hand off an open rollback follow-up to another eligible reviewer by supplying its current assignment key. The history retains each owner and handoff reason. Rollback follow-ups use the standard sandbox reminder cadence and appear as their own reminder kind. A handoff retires the previous reminder, and completion stops new reminders without changing the original work assignment. Open rollback follow-ups appear as a distinct item type in team and personal workload views. They count toward a reviewer's current and projected load, including overdue work. Balancing can move ordinary assignments. Rollback follow-ups use their dedicated handoff command and history.

The rollback conflict queue and its follow-up history can be exported separately as sandbox CSVs. Both use the account report's filters, including follow-up status and inclusive UTC due-date bounds. Selecting a status or date range narrows conflict rows to matching follow-ups. A due date counts as overdue starting the following UTC day. The conflict export shows current blockers and eligible move counts. The follow-up export includes overdue status and completion outcomes. CSVs omit internal notes and record a scoped export receipt.

The current owner can reschedule an open rollback follow-up with a reason and its current assignment key. The sandbox records the old and new UTC dates, retires reminders for the old deadline, and uses the new deadline in reports, exports, and workload. The original rollback guard still applies. The deadline-history report and CSV have one row per reschedule for follow-ups matched by the current report filters. Both can narrow changes by an inclusive UTC date range independently of the current due date. It includes the previous and new UTC dates, the change time, and the reviewer. Internal notes stay in the sandbox queue. The export records an account-scoped receipt.

Rollback follow-up timeliness compares both the original and current UTC deadlines. Open tasks are measured as of the report date, while completed tasks are measured on their completion date. Completion on the due date counts as on time. Reports summarize these measures for the filtered tasks and group them by assigned reviewer. A separate timeliness CSV exports one row per reviewer in the filtered report. Completion outcome and inclusive UTC completion dates can narrow the report and its exports to completed work. These filters are independent of due dates and deadline-change dates. The follow-up detail CSV shows the original deadline and days past both deadlines.

A rollback follow-up completed with a manual referral remains visible in the pending referral queue. A different reviewer in the same account records a disposition and rationale. The disposition can retain the current assignment or flag escalation as required. It does not execute changes or clear the rollback blocker. Eligible reviewers can assign or hand off a pending referral. The assignment history records each handoff, and stale handoff requests are rejected. An assigned referral can only be reviewed by its independent assignee. In referral views, the personal filter uses the current referral assignee for pending reviews and the deciding reviewer for completed reviews. The follow-up CSV includes the referral assignee and due date and omits review notes. An assignment can set an optional UTC deadline, and handoffs preserve that date unless the reviewer supplies a new one. The sandbox reminder runner uses the standard cadence for pending referrals. The queue can filter to overdue referrals. Review decisions retire active reminders. Pending referrals also appear as their own workload type, including unassigned items and overdue deadlines. Balancing counts assigned referrals toward reviewer load. Referral ownership changes use the referral handoff workflow. The routing preview for an unassigned referral ranks eligible independent reviewers by open workload and shows the projected count for each. The preview makes no assignment. A reviewer confirms using the standard assignment command, which rechecks eligibility and verifies that the referral is still unassigned.

Bulk routing previews accept up to 20 distinct unassigned referral IDs. They project reviewer loads in input order and exclude each referral's originating reviewer. Only the reviewer who created a preview can confirm it. Confirmation rechecks the whole plan and stages all assignments before committing any. A changed plan requires a fresh preview. Confirmed assignments use the ordinary referral history, and confirmation can be replayed with the same key and note.

The account-scoped bulk referral history shows confirmed routing batches and their rollback records. A rollback preview lists every referral that is no longer pending or whose assignment changed after confirmation. Any blocker stops the whole rollback. A successful rollback appends a linked assignment event that returns each referral to the unassigned queue and preserves the original history. Confirmation rechecks each assignment and supports exact retries.

Blocked confirmations record the reviewer, time, and affected referrals in batch history. An account reviewer records a follow-up note to preserve the conflicted referrals as they are. A retry preview linked to that reviewed attempt shows which referrals can return to the queue and which are excluded. Confirmation uses a fresh idempotency key and checks every remaining referral again. New conflicts stop that attempt and require their own follow-up. If all referrals were excluded, the batch has no eligible moves. History distinguishes a partial rollback from a full rollback and retains the original routing and every blocked attempt.

The bulk referral rollback conflict queue opens with conflicts awaiting follow-up. Reviewers can include reviewed conflicts and filter by batch or blocker reason. Each row links the affected referral, blocked attempt, and any earlier attempt it retried. Age is measured in UTC calendar days and stops accumulating when follow-up is recorded. The CSV uses the same filters, omits notes, and creates an account-scoped export receipt.

Reviewers can assign an open blocked attempt, including all its conflicts, to an eligible reviewer in the same sandbox account. An assignment includes a UTC due date. Handoffs and due-date changes append a dated history entry and require the current assignment ID. Exact resubmissions return the saved assignment. Once an owner is assigned, that reviewer must supply the current assignment ID to record follow-up. Unassigned attempts can still be reviewed directly by an account reviewer. The queue and its CSV show the owner and deadline and can narrow to the viewer's own, unassigned, or overdue work. A follow-up is overdue starting the UTC day after its due date. Completing follow-up closes the work item and leaves the existing rollback retry checks in force.

Each assigned, open blocked attempt has one reminder stream in the current owner's sandbox inbox. The standard cadence begins one UTC calendar day before the deadline, sends the first overdue reminder after the deadline passes, and repeats every three days while open. Acknowledgment records that the reviewer saw the reminder. Handoffs, deadline changes, and completion retire old reminders and preserve them in history. The queue and CSV include days past due, the latest reminder and its acknowledgment, and filters for reminder status. The overdue view sorts longest-overdue items first. Reminder acknowledgment leaves the follow-up and rollback gates in force.

Review evidence and balance updates are in memory. The rehearsal does not post to the commercial ledger, connect to QuickBooks, send notifications, or process payments.

The test harness uses the payment and settlement input contracts and a synthetic checkout address. The test runner explicitly invokes the simulated job. The next integration milestone is an approved provider's hosted sandbox checkout, authenticated event handling, and test mandates.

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

## Provider-independent hosted checkout and webhook boundary

Provider-boundary checkpoint: executable orchestration and contract tests. The two existing public availability flags remain false, the runtime provider factory still throws, and the disabled payment-request and autopay database constraints are unchanged. There is no registered HTTP checkout/webhook route, configured merchant, external connection, credential, background job, at that checkpoint; the detached PostgreSQL stores below implement the next layer. The test adapter uses a synthetic signing protocol and never contacts a provider. It is not a substitute for a selected provider's signed sandbox integration.

### Hosted checkout handoff

The boundary accepts only the existing customer invoice/idempotency request. Its caller must authenticate using the existing organization-wide `billing.read` and `billing.payment.manage` grants, obtain the active customer account on the server, and load the invoice by that account and exact identifier. A server-generated ledger revision/fingerprint must reflect the current payable state, currency and balance; no revision or payment amount comes from the browser. Only issued payable states with a positive exact integer-cent balance within configured sandbox currency and amount limits can be planned.

The sandbox connection policy requires a provider identifier, sandbox merchant identifier, exact allowed HTTPS checkout origins, currencies and explicit limits. No environment flag alone enables it. The immutable request fingerprint binds merchant, customer, actor, invoice, revision, status, amount, currency and client key. The separately derived provider idempotency key is stable for the merchant/customer/client key; changes in the request cannot mint a new provider key. The provider call receives the reserved opaque request identifier, merchant, amount, currency and provider idempotency key, not card/bank data or QMS patient data.

The `HostedCheckoutStore` port defines these transactional requirements:

- Reserve the request atomically using account-and-key uniqueness; compare the full fingerprint; recheck the persisted actor grants, active customer status, invoice scope, snapshot, and outstanding review/attempt holds under a lock or equivalent serializable guard. Only one active checkout can reserve an invoice. Return a claim, exact usable replay, busy, conflict, stale, or held outcome.
- Do not hold a database transaction over the external API call. If a call times out or fails ambiguously, **retain** the reservation. A subsequent controlled lease recovery must retain the request ID and provider idempotency key, reconcile any remote session, and never start an unrelated payment. A new key cannot bypass the hold.
- Verify the response binds the expected provider, merchant, request, amount, currency and authenticated provider payment/session identifiers. Require a canonical UTC expiry inside the configured session lifetime and a URL on an exact approved HTTPS origin (no credentials, fragments, or open-ended destinations).
- Persist the session and append audit evidence atomically using the claim and current invoice snapshot. A changed balance/revision, expired session, or failed completion returns no checkout URL. Replays must compare the fingerprint and satisfy current scope and expiry again. The caller receives only its request ID, URL, expiry, and replay indicator. Store URLs as confidential short-lived capability data; do not include them in logs, errors or review exports.

A provider that cannot return an authenticated stable payment identifier at checkout creation needs a separate controlled binding/retrieval step before its delivery may match a payment. Do not learn an expected binding from the first untrusted webhook.

### Verified webhook intake

The future route must enforce the 256 KiB limit while reading the raw request stream, select only the documented signature headers, reject ambiguous duplicates, and avoid parsing/re-serializing the raw body before provider-specific verification. The boundary bounds bytes and headers, isolates the raw byte buffer, and requires the injected adapter to verify the exact raw body, authenticated delivery timestamp and sandbox merchant before normalization. It checks merchant/provider identity and signature age (including future skew) again. The normalized strict settlement event accepts only binding identifiers, amount, currency and supported state; raw payloads, secrets and signature headers are not stored. The receipt retains a SHA-256 hash of the raw delivered bytes and a stable normalized event fingerprint.

The `HostedSandboxWebhookStore` port must atomically lock/deduplicate the provider + merchant + event identifier, load the independently reserved payment binding by merchant and request (not tenant information from the body), classify the event, and append evidence. A replay with the same normalized and raw hashes is a duplicate; a reused event identifier with differing evidence is a conflict and must append quarantine evidence without replacing the original. Unknown or mismatched binding cannot advance state. The pure settlement policy classifies pending, matched-for-review, failed/reversed review, unchanged, out-of-order and conflicting terminal events; it can never post a payment. Serialize by merchant and payment binding to avoid concurrent state regression. Acknowledgment must follow durable commit; unavailable verification/storage needs a retry, never a fabricated success. Browser return redirects are not evidence of settlement.

### Bounded transport preparation

The isolated streaming intake helper enforces the 256 KiB ceiling on actual bytes read, closes an oversized iterator, and rejects an empty or interrupted body before verification. It copies each received chunk immediately so buffer reuse cannot change the signed evidence. It forwards only required, bounded signature headers from trusted adapter configuration, rejecting missing or case-insensitive duplicate headers before consuming the body. Do not supply a framework-normalized `Headers` object: it can hide duplicate values. The eventual ingress must preserve raw header pairs and signed bytes and enforce connection timeouts/cancellation. This helper is not an HTTP route and does not enable any provider.

### Risk and remaining integration work

| Risk | Current mitigation | Required before sandbox activation |
| --- | --- | --- |
| Cross-account request or incorrect balance | Exact scoped invoice and server snapshot checks; strict amount/currency policy | Retest with the selected provider and authenticated sandbox entry points |
| Duplicate or ambiguous provider session | Stable merchant-scoped key, atomic store claim contract, held status after ambiguity | Provider idempotency verification, durable claim recovery and reconciliation |
| Forged or replayed webhook | Raw-byte adapter boundary, strict merchant/time binding, event and raw hash policy | Official provider signature implementation with test credentials |
| Stale checkout or unsafe redirect | Exact allowed HTTPS origins, expiration, response binding and durable completion requirement | Provider sandbox URL/expiry validation and callback tests |
| Incorrect ledger change | Review-only decisions, no posting or active route, existing disabled constraints intact | Independent approval and governed commercial ledger posting/reversal design; prohibit double posting through QuickBooks |
| Receipt or session disclosure | No raw body/signature/card fields in normalized observation; minimal handoff | Governed encryption key lifecycle, retention, redaction and auditable read/export |

### Durable sandbox persistence

The additive migration `20261222090000_hosted_sandbox_payment_persistence` introduces seven append-only, SQL-managed sandbox tables: explicit enrollment, enrollment revocation, checkout reservation, encrypted session, checkout evidence, canonical webhook receipt, and conflicting delivery evidence. No customer is automatically enrolled. Existing financial tables, availability flags and disabled provider APIs are unchanged. Neither store is installed in a runtime route.

- An authenticated server composition must pass an explicit sandbox connection and trusted account/actor scope. The checkout store rechecks the active organization, account, actor, both organization-wide billing grants, and unrevoked enrollment inside its transaction.
- Under read-committed isolation, locks precede the ledger snapshot read. The revision includes immutable payment, credit and reversal identities, so a payment followed by a reversal cannot revive a prior checkout. A unique invoice reservation and unique account/client key prevent alternate-key or provider retries from creating more payment attempts.
- The claim token is random and only its SHA-256 digest is persisted. Completion verifies the claim, plan, current grants, ledger revision, and review holds. The URL is AES-256-GCM encrypted using an explicitly supplied 32-byte key; authenticated associated data binds the entire provider session metadata. A failed authentication or expired replay returns no URL. Key custody, versioning, rotation and retention need a governed design before any actual sandbox integration.
- Reservation and evidence commit together; session and completion evidence commit together. An ambiguous provider call, stale or conflicting completion, expiry, or any matching webhook evidence retains the invoice hold. There is deliberately no automatic release, lease recovery or re-enrollment after revocation in this checkpoint.
- Webhook intake accepts only the strict verified observation from the detached verification port. It serializes a merchant-scoped event identifier, then the independently reserved request row. The canonical receipt is immutable; differing deliveries append deduplicated conflict evidence. Unknown/mismatched requests and terminal-state conflicts remain review evidence. Only accepted transitions advance the stored review status; no webhook writes to a financial ledger. A storage failure propagates so the caller can request a retry. Revoked enrollments may still retain late authenticated evidence.

The existing disposable migrated PostgreSQL CI suite registers the persistence integration tests. They exercise scope and grant checks, concurrent reservations, restart and encrypted replay, same-balance ledger revision changes, revocation, provider identifier collisions, receipt deduplication and state ordering, early/mismatched deliveries, append-only history and injected transaction failures. They require the existing exact disposable database guard; the ordinary unit suite skips them when the integration environment is absent.

Next: design governed reservation recovery/reconciliation and secure key lifecycle, then implement the selected provider's official sandbox adapter and authenticated delivery verification. Independent release authorization is still required for actual payment activation, autopay, live credentials, notifications, deployment, or release audit.
