# Client Billing & Subscription Center

Approved development scope; not a release or deployment authorization.

## Client experience
- Open **Billing & subscription** from the laboratory dashboard sidebar. It appears when the active customer account is linked and the user has an organization-wide billing permission.
- Billing overview: current, outstanding, overdue and year-to-date net payments, separated by currency.
- Select a positive **Outstanding balance** to view issued invoices with a balance due in that currency, including partially settled invoices. Select **Past due** to see only overdue invoices, or use **Balance by age** to open a specific age range. When two or more currencies have outstanding or past-due balances, use the corresponding **across all currencies** shortcut to open a single invoice list, sorted soonest due first. Totals stay separate by currency. Open **Balance by age across currencies** when an age range has outstanding balances in multiple currencies. In **Financial history → Filters**, change **Outstanding invoice age** or **Currency** independently. Detail and totals CSVs use the same age and currency filters. **Back to account overview** returns to the balance or shortcut you selected.
- Issued and historical invoices, including voided records; exclude drafts from customer visibility.
- Invoice detail, due dates, paid, partially paid, credited, open and overdue balances. **Totals for all matching invoices** shows issued and voided counts by currency across every matching page. Issued amounts, net payments and credits, and outstanding and overdue balances reflect the applied filters and current ledger.
- Aging based on due date: current, 1–30, 31–60, 61–90, 91–120 and over 120 days. Define UTC calendar-day semantics consistently across client and platform reports.
- In **Account overview → Download an aging report**, choose **All currencies** or a single currency for CSV, printable HTML, or PDF. The overview shows when balances were retrieved in UTC. Downloads recalculate current balances and record the selected currency and snapshot time in the audit history.
- Select a positive **Due in the next 30 days** amount to open matching invoices in that currency, sorted soonest due first. When more than one currency has an amount due, the overview also offers an all-currency shortcut. The date window starts on the UTC day of the overview snapshot and runs through the next 29 days. In **Financial history → Filters**, choose **Payment due date** for any invoice date range. The CSV uses the same due-date filter and sort order.
- Payment and credit history shows the original and net amount for each entry. Use **Transaction status** to select recorded or reversed entries. The filter applies to the CSV and stays selected when switching between payments and credits. Date filters still use the original receipt or credit date. Reversed entries retain their original amount and show a zero net amount and the reversal date in UTC. **Totals for all matches** shows transaction counts and original, reversed, and net amounts by currency across every page of the applied payment or credit filters. Payment rows also show the recorded method.
- Downloadable invoices, receipts, credit memos and account statements with server-side authorization on every download. PDF downloads support Western European accents and common currency symbols. Printable HTML supports customer names that use other scripts.
- In **Statements**, select a currency to apply it to the opening, running and closing balances, the transaction list and all statement downloads. Leave **All currencies** selected for a statement with separate totals per currency. The **Last 30 days** and **Last calendar quarter** presets use UTC calendar dates. **Refresh statement** reloads the applied dates, currency and page while preserving edits to the preview form.
- **View invoices issued in this period** opens financial history for the statement’s applied issue-date range and currency. Use **Back to statement** to return to the same preview and page. The statement remains the source for payment, credit, and reversal activity that affected that period.
- **Full statement CSV** exports the entire selected date range in UTC order. Periods above 10,000 transactions require shorter date ranges. Page downloads are available in CSV, print and PDF.
- Select an invoice number in **Financial history** or **Statements** to open invoice details. From the detail view, review the amount, net payments and credits, balance due, and UTC dates. Expand **Review invoice activity** to see the combined issuance, payment, credit and reversal timeline for that exact invoice. Open a receipt or credit memo inline and return to the same page. Use **Filter payment history** or **Filter credit history** for the detailed filtered history. The invoice filter stays applied when switching transaction types, changing other filters, paging, or exporting details and totals. **Clear invoice filter** returns to account-wide activity while keeping the other filters. Use the invoice download links for supporting records. After opening payment or credit activity, select **Back to previous results** to restore the history filters and page, or **Back to statement** to resume the original statement period. **Filters** shows the applied status and date range when collapsed. Date filters include both selected UTC calendar days. **Date preset (UTC)** applies This month, Last month, or Year to date to the selected date basis and returns to the first page. Invoices can use the issue or due date. Payments use receipt dates, and credits use posting dates.
- Open a credit memo from **Financial history → Credits** in CSV, printable HTML, or PDF. A reversed memo shows the original credit, reversal timestamp and zero net applied credit. Statement rows offer the current invoice, payment receipt or credit memo as CSV, print or PDF, including the current document for a reversal. The statement totals and transaction dates still reflect the selected historical period.
- Choose a **Currency** in financial history to filter invoices, payments and credits. The currency stays selected when switching transaction types and applies to CSV exports.
- Use **Export invoices CSV**, **Export payments CSV**, or **Export credits CSV** in **Financial history**. The file contains all rows matching the applied filters, up to 10,000 records. Narrow the filters if the export exceeds that limit. Payment and credit exports include original and net amounts and identify reversals. Successful downloads record the export scope and row count. Use the corresponding **Export totals CSV** action to download one row per currency for all matching invoices, payments, or credits. Totals reflect current ledger balances. Downloads record the applied filters, currency row count, and file digest.
- Expand **Billing help** for pointers about the current tab. The **Open billing Help Center** link opens published billing guidance when it is available and keeps support requests associated with the billing workspace.
- In **Subscription**, review the current plan, seat and site capacity, upcoming billing and renewal dates in UTC, and approved amendments awaiting activation. **Download subscription and capacity snapshot** creates an audited CSV, printable view, or PDF using the contract, module access and aggregate usage recorded at download time. **Ask about capacity** and **Ask about renewal** open a prefilled Billing request for staff to complete.
- In **Subscription → Module access**, compare plan inclusion and current access in one row per module. Plan inclusion appears when a current contract is confirmed. Current access uses the same active-plan and account override rules as the application. The table identifies modules enabled through the plan, enabled for the account, disabled for the account, or unavailable. Individual users still need the relevant laboratory role.
- In **Administration → Users & access**, create and assign **Billing Contacts Only** for staff who maintain contacts. **Billing Viewer** grants financial read access. **Billing Contact Manager** grants both. Assign these roles with **Entire organization** scope.
- Billing contacts open first for users with both settings permissions. Use **Make primary** to exchange a recipient’s purpose with the current primary contact, then select **Save contacts**. The editor shows when contacts have unsaved changes. Expand **Payment settings** to see online and automatic payment availability separately. Users with billing read access can open **View outstanding invoices** and return to payment settings. Use the Billing request links for payment instructions or automatic payment questions. If a save cannot be confirmed, use **Retry same submission**. When the last saved version matches the original submitter and contact list, the retry confirms it without creating a second revision. If a contact save conflicts with another edit, the draft stays visible until the user selects **Replace with saved contacts** and the latest contacts load successfully.
- For an invoice with a balance due, users with **Billing read** and **Payment management** can expand **Review payment options**. The preview rechecks the current invoice balance, currency and due date before offering payment instructions. Checkout, saved payment methods, and automatic payment enrollment remain disabled. Payment and autopay questions open a Billing request.
- Select **Ask about this invoice** from an invoice to start a billing question, including for settled or previously issued voided invoices. **Ask for payment instructions** is available from an invoice with a balance due or from **Payment settings** while online payments are unavailable. From an open invoice, **Copy payment details** copies the invoice number, balance with currency, and UTC due date. Use **Refresh invoice** to check the latest balance. **Copy invoice link** opens the exact invoice in the Billing Center for a signed-in user with billing read access in the same organization. The link contains the invoice identifier only. In an invoice-linked Help Center request, **Open invoice in Billing Center** opens it in a new tab so you can keep working on your draft. The invoice-linked support form shows the verified balance and due date when payment is outstanding. The Help Center opens a request in the **Billing** category with an editable subject. After submitting, select **View submitted request** to open the exact request. A request opened from an invoice includes its verified invoice reference unless the customer removes it. The requester can track it under **My support requests** and open the linked invoice to review its balance and download documents. The link requires current organization-wide billing read access for that invoice. **Back to support requests** returns to the same request list or detail. Staff with **Subscription read** can see the linked invoice number in the support queue. Platform support staff can select **Billing requests only** in the support queue. Staff with **Support request**, **Organization read**, and **Subscription read** can choose **Open customer billing** to go directly to the account linked to the request. When the request has an invoice reference, **Open linked invoice** opens that invoice in a customer-scoped register. Use **Open customer billing** from that view to see the full account workspace. **Back to billing requests** restores the queue with its filters.

If a response is lost while submitting a support request, select **Retry same request**. An exact retry confirms the original submission and creates no duplicate request or audit event. **My support requests** can be opened while the original draft is preserved.

Platform staff with **Support request** and **Subscription read** can select **Resolve with customer response**, then **Publish response and close**. The requester can open the exact response from **Open support request** in the notification bell or find it under **My support requests**. The published response is retained with the closed request and produces the usual in-app closure notification. The platform audit records who published it without copying the message into the audit log.

## Platform billing contacts

In the selected customer’s **Customer billing** workspace, expand **Billing contacts** to see saved recipients and their purposes. The view requires **Subscription read** on an active platform membership and loads only the selected customer’s current contacts. Contact changes remain in the laboratory billing workspace under **Billing contacts**.

## Platform account statements

In the selected account’s **Customer billing** workspace, expand **Account statements**, choose a period, and select **View statement**. The platform uses the same UTC ledger rules as the client statement. After the first preview, narrow the results to any currency recorded on an issued invoice for that account. Select an invoice number to open the exact invoice in that customer’s register. **Back to statement** returns to the selected transaction and keeps the statement period, currency, and page. **Current document** links open the printable invoice, payment receipt, or credit memo. An open statement preview refreshes its applied period, currency and page after the invoice register confirms issuance, a void, a payment, a credit, or a reversal in the customer workspace. Any unsubmitted form edits stay in place. Use **Refresh statement** to reload the current preview for changes recorded elsewhere.

Users with **Subscription read** can download the full period as CSV or the current page as CSV, printable HTML, or PDF. The downloaded statement identifies the customer and account code. Each completed download records the platform actor, account, period, currency filter, transaction count, format, and file digest. The preview creates no export event.

If you also have **Platform audit read**, select **View statement download history** to see only completed statement downloads for the selected customer. Expand a result to review the operator, date, filters, format, and file digest. Use **Back to customer billing** to return to the account.

## Platform receivables exports

In **Subscriptions & entitlements → Accounts receivable aging**, refresh the report and optionally filter by customer or currency before selecting **Export aging CSV**. A customer-focused workspace limits the download to that customer. The server rechecks platform subscription access and generates the CSV using balances at export time. The report uses UTC due dates and separates currencies. If the export exceeds 10,000 customer-currency rows, narrow the filter or open the customer workspace.

Select a positive customer balance under an age bucket or **Total outstanding** to open the matching invoices in the register. The register keeps the customer, currency, and bucket applied while searching or changing pages. After the invoice register confirms issuance, a void, a payment, a credit, or a reversal, the loaded aging report and customer billing summary refresh automatically. The aging filter stays applied, and balance links and new aging exports become available when the refresh succeeds. Use the refresh buttons to retry a failed report or retrieve changes recorded elsewhere. Invoices due today stay current for the full UTC day. Use **Clear aging filter** to return to the report.

Each successful export records the platform actor, scope, timestamp, row count, and SHA-256 digest. The audit event excludes the search text and balances. Previewing, permission denial, and rejected requests create no completed-export event.

## Subscription setup

After customer activation is confirmed, choose **Continue to subscriptions and billing** to open that customer’s workspace. From the onboarding checklist, **View billing contacts** opens the saved contacts for that customer. Staff with billing contact management permission make edits in the laboratory’s Billing Center. **Back to customers** returns to the same customer card.

If no active plan is available, open **Set up a commercial plan** from the customer workspace, or **Open plan catalog** from the all-customer workspace. Select an existing product or create one, then create a plan and a draft version. Enter commercial terms or apply an approved package and configure its features. Activation requires a business approval basis and an activation reason. After confirmation, the active plan is available in subscription setup. In the customer workspace, choose **Continue subscription setup** to return to the plan selector.

When creating a manual pending subscription, expand **Contract dates** to set an optional start and end at midnight UTC. The end date is the first day outside the contract. Leaving the start blank uses the current time. Leaving the end blank creates an open-ended term. An approved proposal supplies the term length, and a renewal starts at the existing contract’s end. After a confirmed save, **Review saved subscription** selects the customer and takes you to that subscription in the history.

## Billing schedule and invoice register

After activating a subscription, select **Open billing schedule** in the confirmation to go directly to its billing periods. You can also select **View billing schedule** on an active or pending subscription. From the period list, **Open saved draft** opens the exact invoice immediately after a confirmed draft save. **Preview contract billing schedules** still lists the schedules for the selected customer or all commercial accounts. Open periods use the same pricing as draft creation, including activated seat amendments. A period on hold shows why it cannot be drafted. If the price changes before submission, refresh the schedule and review the new amount. Periods already covered by an invoice show its stored number, status and amount. The draft picker offers a replacement only when the latest invoice for that exact period was voided before issuance. The replacement receives its own invoice number and links back to the voided draft. A newly saved draft appears against its period after the schedule refreshes. Select the invoice number to open that exact record in the register, then use **Back to billing schedule** to return and refresh its status.

When issuing a draft invoice, select a **Payment due date (UTC)** or use a 7-, 15-, or 30-day preset calculated from the current UTC date. The due date ends at 23:59:59.999 UTC. If issuance is unconfirmed, retry sends the original deadline and reason. From a confirmed issuance, select **Open issued invoice** to review that exact invoice, even when the current filter only shows drafts. **Back to invoice register** refreshes the previous filtered page and returns focus to the shortcut.

In **Invoice register**, combine the invoice search with **Draft**, **Issued**, or **Voided** status. The active filters stay in place after paging, issuance, voiding, or recording a payment or credit. If a change empties the current page, the register checks the previous page. **Export invoices CSV** includes all matches for the applied filters, up to 10,000 invoices. The audit records the filter scope, row count and file digest. The CSV shows balance due on issued invoices. **Totals for all matching invoices** shows draft, issued, and voided counts by currency across every matching page. Issued amounts, net payments, net credits, and outstanding balances include only invoices in Issued status. Payments and credits reflect reversals. Select **Export invoice totals CSV** to download one row per matching currency using the applied filters and current balances. The audit records the filters, operator, currency row count, and file digest. Use **Invoice issue dates** for an inclusive UTC period based on when each invoice was issued. A draft without an issue date is excluded, and a previously issued voided invoice retains its original issue date. Use the UTC date presets to fill the issue or due date range, then search. You can combine issue and due date ranges. The CSV and export audit use both applied ranges. Use **Payment due dates** to filter by an inclusive UTC date range, or select **Invoices due in the next 30 days** to load outstanding invoices due today through the next 29 UTC calendar days. The shortcut keeps the customer scope and invoice search and clears any issue-date range. The shortcut sorts invoices soonest due first. In the platform customer billing dashboard, select a positive amount under **Due in the next 30 days (UTC)** to open matching outstanding invoices for that customer and currency, soonest due first. The shortcut uses the UTC day of the summary snapshot. Select **Outstanding balance** to see all issued invoices with a balance due in that currency. Select **Overdue balance** to see the subset whose due date was before the current UTC day. The register uses current balances. **Back to billing summary** returns to the amount you selected. The CSV and its audit entry include the applied date range, sort order, and any currency selected from the summary.

In **Invoice register → Invoice downloads**, platform operators with subscription read access can download the customer-facing invoice as CSV, printable HTML, or PDF. Downloads record the operator, invoice, customer, format and file digest. Voided invoices retain their visible void status if they were issued. Open **Receipt downloads** or **Credit memo downloads** on a transaction to retrieve the customer-facing copy in the same formats. After a payment, credit, or reversal is confirmed, the register also offers the current receipt or memo beside the confirmation. The shortcut remains available if settling the balance removes the invoice from the outstanding results. The audit also records the payment or credit ID.

## Platform payment and credit history

In **Customer billing → Payments and credits**, review recorded and reversed activity across the selected account’s invoices. Filter by currency, status, invoice number, transaction reference, or inclusive UTC dates. Reference searches match any part of the recorded reference and ignore capitalization. Dates use the original receipt or credit posting date. Select a UTC date preset and apply the filters to use the same reporting period in results and CSV downloads. Reversed entries retain the original amount, show zero net activity, and display the reversal date. **Totals for all matches** shows the transaction count and original, reversed, and net amounts by currency across every page of the applied filters. The invoice link opens the exact register entry. **Back to payments and credits** refreshes the results and totals with the same filters. If a correction empties the current page, the view checks the previous page.

Users with **Subscription read** can export the filtered activity up to 10,000 rows or open the individual receipt or credit memo. Platform activity rows and detailed CSVs include the recorded reference. Use **Export payments totals CSV** or **Export credits totals CSV** for one row per matching currency, with transaction counts and original, reversed, and net amounts across all matching pages. Each completed CSV download records the account, filters, actor, export format, row count, and file digest. For reference searches, the audit records that a search was used without retaining the search text. Staff with **Platform audit read** can choose **View payment and credit export history** for the selected customer. Expand a result to see who exported it, when, and which filters, row count, and file digest were recorded.

## Local payment and credit corrections

In the platform invoice register, record an external payment or apply a credit with its reference and reason. The register keeps confirmation visible while refreshing the balance. If the outcome is unconfirmed, check history or retry with the same reference and details. An exact retry by the original operator returns the existing entry and creates no additional balance change or audit event. A reversed or mismatched entry requires review of the existing history before a new submission.

Search payment or credit history by any part of the reference, or leave the search blank to see the newest entries. Use **Load older payments** or **Load older credits** to continue through the matches in the same invoice.

Reversals preserve the original entry and record the correction reason. Retrying the same reversal by the original operator returns the existing reversal. Entries linked to QuickBooks are marked in history and require accounting review. These actions operate on the Trace QMS ledger.

If draft creation, issuance, or a void is unconfirmed, use **Retry same submission** to keep the original values. An exact retry by the original platform operator confirms the prior result when the invoice is still in the resulting status. For draft creation, a retry returns the same draft number while the subscription is active and the draft still exists. The ledger and audit record the transition once. Refresh the register if another operator changed the invoice.

Voiding an eligible invoice preserves the invoice and cancels any queued accounting exports that have never been attempted. The invoice void and each cancellation are recorded together. Invoices with payment or credit history, an accounting link, or any prior export attempt require a separate correction review.

## Security and architecture
Use the existing commercial ledger, not a second balance store. Resolve customer account from the authenticated laboratory organization and verified account association on the server. Never trust a customer account ID supplied by the browser. Deny ambiguous or missing associations. Require explicit billing permissions; ordinary laboratory employees have no default access. Platform and laboratory sessions remain separate. Billing viewer is read-only. Financial read access does not imply contact or payment-method management. No cross-tenant cache or document URLs. Do not expose provider credentials or internal synchronization metadata.

## Approved seat amendments

Platform administrators can cancel an approved amendment before activation. They enter a reason under **Additional-user contract amendments**. The platform retains the original proposal and approval, with the cancellation actor, reason and timestamp recorded in platform history and the audit log. Customers see the cancelled status and date in subscription history.

Cancellation leaves the active capacity and price in place. It releases the invoice draft hold associated with that approval. A subscription can have one outstanding approved amendment at a time. Resolve earlier approvals before approving a replacement. Activation requires a complete billing period, continuity with previously activated terms and reconciliation of any affected non-void invoice.

## Full-user capacity at activation

Initial administrator enrollment stages a full-user account. The laboratory stays inactive until platform activation. If an effective subscription already has a full-user allowance, activating the newly provisioned laboratory checks that allowance against occupied seats. Activating or restoring a subscription that takes effect immediately also checks its recorded or inherited full-user allowance. Active, pending and locked full users count toward both checks.

If the allowance is too low, the platform records no activation. Review the effective allowance in **Subscriptions & entitlements → Contracted capacity**. Replace a pending contract with one that covers the agreed seats. Use the approved seat amendment workflow to add seats to an active contract, or prepare a replacement contract. Retry the activation once the applicable allowance covers current usage. Scheduled contracts and laboratories still preparing a subscription keep their setup workflow.

## Contracted site capacity

Laboratory administrators see active site usage alongside the contracted allowance in **Administration → Organization**. Creating a site uses one available place. Inactive sites preserve their history and do not consume capacity. Concurrent additions count against the same allowance. An authorized platform administrator can update the allowance through the existing audited capacity editor.

An active linked customer needs an unambiguous effective subscription with a recorded site allowance to add sites. A zero allowance is an explicit limit. An unlinked laboratory or a prospect or onboarding customer without an effective subscription can still configure its initial sites. If usage is already at or above a newly recorded allowance, existing sites remain available and further additions are blocked.

## Acceptance
Synthetic tenants only: verify cross-tenant denial, role denial, direct invoice and download access, draft exclusion, all aging boundaries, partial payments, credits, reversals, voids, currency separation, empty states, pagination and totals consistency. Verify subscription entitlements without exposing other customers. Provider payment and reminder functionality stays disabled until independently accepted and authorized.

Billing downloads use the authorized customer snapshot and record the actor, organization, account, format, and exported record or report scope before returning the document. The audit event excludes balances and transaction details. Statement previews, denied requests, and rendering failures create no completed-export event.

## Sequence
Finish synchronization recovery foundation; build tenant billing authorization and read models; add dashboard and history; add controlled downloads and contacts; add provider-dependent payment and reminder capabilities; complete comprehensive acceptance. No production deployment without explicit approval.

## Laboratory account access

In **Administration → Users & access → User accounts**, search by name or email and open the account to see its current status and roles. An organization-wide administrator can deactivate an active account or restore an inactive account. Both actions require an audit reason.

Deactivation ends current sessions and expires pending sign-in challenges and password resets. Account records and role assignments remain available for traceability. Restoring access requires a new sign-in and uses the account’s existing roles. Review those assignments before restoring access. For linked customers, restoration requires an active customer account and available capacity for the account’s license class. Inactive accounts release their occupied seats. Deactivation and restoration are serialized with seat allocation to prevent concurrent requests from taking the same seat. Administrators cannot change their own access through this workflow, and platform identities are excluded.

Under **User accounts**, open the user and select **Assign role** to open the assignment form with that user selected. Choose a role and scope. For an existing assignment, review its current scope before selecting **Update scope**. If someone changes the assignment while you are editing it, refresh and review the new scope before submitting again.

Select **Remove role** beside an assignment to revoke it. Enter a reason and confirm. The user keeps their account and other assignments. Requests after removal use the remaining roles, and the audit trail records the administrator, assignment scope and reason. If an assignment changed after the page loaded, refresh and review it before trying again. Another laboratory administrator can remove your assignment when needed.

## Sandbox payment administration (development checkpoint)

The optional **Sandbox payment workbench** link opens a laboratory-scoped, review-only administration screen for explicitly enrolled synthetic sandbox accounts with the required financial reviewer grants. The queue shows current-page matched, held, unassigned and overdue evidence reviews, sessions waiting for acceptance, and interrupted checkouts requiring recovery. Open a saved session case for evidence, current independent review, reviewer assignment, due date, approval history and observation/exception histories. Independent authorized operators may record a short-lived synthetic read-only collection authorization or revoke it; the interface does not execute collection or payment. Authorized managers may assign held revisions and current assignees may record a controlled follow-up without extending the due date. A stale or conflicting submission requires a fresh case inspection. Page counts are not organization-wide financial totals. Review status is not a posted settlement. Online payments, autopay and external-provider activity remain disabled; normal customers do not see the workbench link without explicit sandbox configuration and access.

### Sandbox settlement rehearsal (development only)

The next checkpoint connects the existing hosted checkout, duplicate prevention, recovery, and authorized financial evidence read behind a detached, explicit test-mode application composition. One raw-byte delivery boundary preserves duplicate-header rejection and passes authenticated events to either checkout or refund/dispute receipt storage. A signature failure, interrupted body, or storage error never falls through to the other rail. There is no public payment or webhook endpoint, implicit transport, or credential configuration.

Within an enrolled workbench case, the **Sandbox settlement rehearsal** section requires a matched signed checkout receipt, fresh independently collected financial evidence, and matching signed financial events. It shows projected cumulative capture, succeeded refunds, final dispute loss, net, and incremental net change. Pending activity, mismatches, missing or late events, conflicts, old observation, disappearing terminal effects, and overlapping refund/dispute losses hold rehearsal. A reviewer with explicit financial approval permission proposes the exact current revision. A different operator with the new, unassigned organization-scoped `billing.sandbox.financial.rehearse` permission must confirm; neither can be the checkout owner or collector. No default role receives the grant.

Proposal and confirmation are immutable records linked to the scoped request and attempt. The confirmation chain has a unique root and no branches; the application recomputes the revision, exact normalized effects, current grants, and prior chain under the merchant and reservation locks. Database triggers enforce current scoped attempt, freshness, role separation, and chain linkage; they do not independently recompute every provider-evidence fingerprint. Provider effect identities are hashed; browser views receive only synthetic totals, actor IDs and bounded history, not provider credentials, IDs, raw payloads or checkout URLs. This is an isolated rehearsal journal, not a replacement commercial ledger, payout reconciliation, or authorization to capture/refund money. Neither a proposal nor confirmation updates commercial payments, credits, invoices, balances, subscription access, or reservation release. Actual settlement posting, external test-mode acceptance and live activation require separate gated work. Deployment and the release audit remain deferred.

### Sandbox shadow posting and terminal recovery readiness

The isolated Stripe sandbox workbench can now post an independently confirmed
synthetic settlement to an append-only shadow journal, generate private text
receipts marked **not proof of payment**, and show cumulative balances and
incremental captures, refunds and dispute losses. The actor must have the
explicit, unassigned organization-level posting grant and be distinct from the
owner, current/original collector, proposer and confirmer. Authorization and
exact current evidence are rechecked under merchant/reservation locks. Duplicate
retries return the original disposition; changed or conflicting evidence holds.

Interrupted checkout readiness requires an authenticated bounded, read-only
lookup of an expired, unpaid test session after its expiration with no payment
intent. Independent reviewers can record only a readiness decision using a
separate unassigned organization-level grant. Conflicting evidence, uncertain
lookup, changed invoice or stale evidence holds. Receipts and readiness history
are scoped and append-only. **The original unique invoice reservation is retained
in all cases.** Actual reservation reuse/release requires an additional late
event fencing and provider acceptance design. No actual commercial payment,
refund, credit, balance, checkout refund, autopay, deployment, or release
approval is performed by this batch.

### One-time fenced sandbox checkout replacement

The original sandbox reservation is never deleted, modified, or made available
for arbitrary new checkouts. A root reservation still has a unique invoice
fence. An additive migration permits at most one immutable child linked to that
root and a specific authorization. The original owner, tenant, merchant, exact
invoice revision and amount are preserved. Existing rows retain their original
root fence. All previous migrations and evidence remain intact.

An expired, unpaid Stripe test session without a PaymentIntent must have a
complete authenticated read-only lookup, fresh terminal proof (within 120
seconds of lookup start), and an independent immutable readiness decision. A
third operator, distinct from both the checkout owner and readiness reviewer,
must hold the new unassigned organization-scoped retry grant and explicitly
authorize one synthetic replacement. The workbench shows the status and bounded
authorization history, not the server-generated retry key. Authorization
creates no session or payment. The detached sandbox application alone can
resolve the replacement key for the original owner. An expired or superseded
authorization cannot claim a checkout; new proof and a new independently
reviewed disposition are needed. The unique child constraint and exact key
make concurrent and repeated submissions converge on one replacement.

The scoped checkout store rechecks the original evidence, current invoice,
active grants and authorization before reservation and again immediately before
provider I/O. No database lock is held across network I/O. A late or contradictory
original response, webhook/conflict, superseding lookup or financial attempt
fences the child, prevents a new/replayed checkout URL and disallows further
synthetic settlement confirmation/posting. Evidence remains durable even if
received after issuance; a checkout already handed to the provider cannot be
recalled by a database transaction. No third attempt or replacement of a saved
checkout is allowed. The ordinary payment runtime remains disabled; there is
no public checkout endpoint, real provider credential, live payment, autopay,
commercial ledger mutation, deployment or release approval. External test-mode
acceptance and production activation still require separately gated development.

### Independent synthetic reconciliation closeout

After the latest confirmed synthetic effects have been posted to the shadow
journal, open **Sandbox reconciliation closeout** in the same case. The
workbench compares the original commercial invoice balance to the synthetic
shadow balance, checks current signed receipt and independently observed
evidence, and verifies the exact current invoice revision and original
replacement fence. An independent reviewer with the new, unassigned
organization-scoped `billing.sandbox.financial.reconcile` grant can record the
exact revision only. The reviewer cannot have acted as checkout owner,
collector, proposer, confirmer, poster, recovery readiness reviewer or
replacement authorizer anywhere in that request's original/replacement chain.

Closeouts are scoped, append-only, and unique per evidence revision.
Concurrent repeats by the original reviewer converge; competing reviewers
cannot overwrite the decision. Subsequent evidence, an expired observation,
a changed commercial invoice, or a contradictory original checkout after
replacement reopens review without editing prior history. A new current
observation and independent closeout may be required even if the synthetic
balance did not change. The database constrains exact scoped posting, current
observation, enrollment, balance and independent actor; full signed
evidence/digest and exact invoice-revision recomputation occurs in the server
transaction under the existing merchant and invoice locks. No provider
identifiers, checkout URLs, credentials or raw payloads appear in the panel.
Unpaid terminal readiness remains a separate recovery workflow; a closeout is
not evidence of a real payment, a provider payout reconciliation, or a
commercial ledger mutation. Live payments and autopay remain disabled.

### Persistent synthetic autopay rehearsal

Open **Autopay rehearsal** in the optional Sandbox payment workbench. The
signed-in organization-wide reviewer requires an active enrolled test account
and separately assigned permissions to record/revoke synthetic consent, approve
the synthetic mandate, schedule/cancel an invoice rehearsal, or record a
simulated outcome. These four grants are organization-scoped and unassigned by
default. Consent uses an immutable alternating accept/revoke chain; each
acceptance has at most one independent synthetic mandate attestation. A
reacceptance requires a new independent mandate. Revocation or loss of a
consenting/approving actor's current grant holds outstanding schedules.

One immutable schedule per invoice records server-derived USD balance, exact
commercial invoice revision and due timestamp under the merchant and invoice
locks. The due timestamp is not editable; no premature outcome can be recorded.
The independent rehearsal operator cannot be the consent actor, mandate actor
or schedule creator. An existing hosted checkout reservation, changed invoice
revision/amount, missing or revoked mandate, or an invoice above the policy
limit holds the rehearsal. A schedule may be cancelled even when held; its
history remains. Success and failure are explicit **simulated outcomes**, not
provider events. Failed rehearsal offers the existing invoice/manual payment
instructions, never an automatic second charge or retry. Concurrent identical
submissions converge; competing decisions cannot overwrite an existing outcome.
The list displays the original scheduled amount/date when held and includes
bounded consent/mandate history and outcome actor/timestamp.

Risk controls: database triggers enforce scope, enrollment, current grants,
independence, consent chain, due time, exact invoice balance and uniqueness;
the server additionally rechecks the exact immutable ledger revision and policy
amount limit. A rehearsal does not reserve the invoice for actual funds, call
a provider, store card/bank data, create a real mandate, start any scheduler,
send notifications, or edit commercial invoices, payments, credits, or
`ClientPaymentPreference`. The ordinary provider stays disabled and real
autopay remains unavailable. External test-mode mandate/charge acceptance and
commercial settlement execution are separate, unauthorized tasks.

### No-delivery notifications, failed-rehearsal follow-up and commercial handoff

The restricted sandbox workbench offers fixed notification previews for a
current rehearsal within seven UTC days of due time, when due, and after a
simulated failure, success or cancellation. Each preview explicitly states
**NOT SENT / NO CHARGE**. A separately granted reviewer may record an immutable
preview once per schedule and notification kind. Changed invoices or revoked
mandates hold current reminder previews; prior records remain historical.
There is no recipient lookup, delivery queue, sender, message transport or
automatic retry.

A failed rehearsal can be acknowledged by an independently granted reviewer
who was neither the schedule creator nor the outcome recorder. The
acknowledgment carries the reviewed invoice state and revision; changed or
reserved invoices are identified for manual review. It is historical evidence
of review, not an instruction to collect money or confirmation of settlement.

The financial evidence workbench also provides a read-only commercial handoff
projection. It requires an exact current independent reconciliation closeout
and a still-authorized closeout reviewer. Only a full capture with unchanged
invoice balance, no prior payment or credit history and no accounting export
conflict is projected. Refund or dispute corrections are held for separate
accounting review. The preview cannot apply a commercial payment, generate an
actual receipt, reverse an accounting entry, synchronize an external ledger or
activate online payments or autopay. All new grants are unassigned by default.

### Detached external test-mode acceptance tooling

A local, explicitly invoked acceptance console is available for a future
authorized Stripe test-mode session. See [Stripe sandbox acceptance console](stripe-sandbox-acceptance-console.md).
It verifies a dedicated loopback database and synthetic account/actor markers,
prepares isolated fixtures, exercises the existing checkout and recovery
paths, accepts exact signed webhook bytes, and performs independently
authorized read-only financial observation. It can inspect the unchanged
commercial balance before and after. No execution path is registered in the
normal QMS application. No external Stripe acceptance or actual payment
delivery has been performed.

### Commercial transaction and notification outbox integration

The [commercial settlement and outbox rehearsal](commercial-settlement-outbox-rehearsal.md)
exercises the actual commercial ledger transaction only on separate
synthetic invoices in the dedicated local acceptance database. A current
full-capture observation, independent approval and separate posting grant are
required. Payment, audit and immutable unsent outbox commit atomically. Test
notifications store hashes and contact version only; changed contacts,
reversal, missing or non-synthetic recipients hold or suppress delivery.
Normal QMS payment execution, actual notification delivery, real Stripe
settlement, real autopay and automatic retry remain disabled. The normal
application database rejects tagged synthetic postings.

### Independent commercial rehearsal closeout

The isolated commercial settlement exercise now includes an independently
reviewed, revision-bound ledger and no-delivery notice closeout. An explicit
unassigned fifth-operator grant, distinct from observation, approval, posting
and notice review, is required. Changed contacts, ledger reversals, other
financial history, accounting conflicts or audit inconsistencies reopen
review and preserve prior decisions. Failed, unknown and suppressed outcomes
can be acknowledged only as exceptions with no retry; simulated acceptance is
not evidence of delivery. A closeout and its audit commit atomically. This
remains detached disposable-fixture development; no payment activation,
notification dispatch, correction execution or release audit is implied.

### Detached commercial correction and reconciliation console

The [local commercial rehearsal console](commercial-settlement-rehearsal-console.md)
now exercises the complete isolated synthetic settlement, notice, closeout,
refund/dispute evidence, independent correction approval and full compensating
reversal sequence. Pending, partial, conflicting and non-loss evidence is
review-only; no external settlement or real payment correction occurs. New
correction evidence reopens closeout and holds receipt simulation. One exact
approved full synthetic reversal can be recorded atomically, while historical
payment and audit rows remain intact. The single-fixture reconciliation report
is audit-linked and separately authorized; it is not an accounting or payout
reconciliation. No deployment, real delivery, activation or audit is authorized.

### Sandbox billing operations worklist
The scoped workbench now opens with a bounded payment operations queue, current-page counts, and the next relevant review section. The reconciliation summary is recomputed under the same merchant and tenant locks as the case preview; a historical closeout that no longer matches current evidence is shown as reopened, never as settlement. Invoice deep links filter both payment and autopay queues by exact authorized invoice ID, not by caller-selected account. Payment cases expose separate evidence, rehearsal, synthetic ledger, reconciliation, readiness and history sections. Autopay has independently paged all, unresolved-schedule and failed-rehearsal views; counts describe only the current page.

Failed synthetic autopay follow-up now requires an independent acknowledgement for the exact current invoice/ledger/checkout evidence revision. The additive migration preserves v1 acknowledgements as history, and v2 records are immutable, unique per schedule and evidence revision, and checked again by the database on insertion. Changed or fully settled commercial invoice evidence reopens follow-up without changing the recorded simulated outcome, sending communications, repeating a charge, or writing a commercial payment. The UI shows up to the latest ten historical follow-up records. The separate isolated local commercial correction rehearsal remains separate from this hosted sandbox workbench. Live payments, real autopay, deployment and formal release audit remain deferred.

### Commercial ledger reconciliation and scoped sandbox CSVs
From **Statements**, preview a UTC period and open **Review commercial ledger reconciliation**; the same disclosure is available on the selected customer's platform statement. The read-only report lists signed invoice issues, voids, payments, credits and reversals, bridges the historical closing balance through subsequent currently recorded effective activity, and independently compares each issued or previously issued invoice's event balance to its current commercial ledger balance. It separates currencies, counts entries recorded after the selected period, excludes drafts, and reports both the net and absolute invoice-level differences so offsetting discrepancies cannot masquerade as reconciliation. The results are internal ledger consistency checks, not bank settlement, processor confirmation, accounting-provider synchronization or approval to pay. All totals are for the selected account and currency scope; the discrepancy list is paginated. The CSV recalculates all matching rows (up to 10,000 discrepancies) and records the actor, account, period, currency, observation, row counts and exact file digest in the applicable audit log. It does not include payment references or raw evidence. Preview, rejected and unauthorized requests are not recorded as completed exports.

The explicitly enrolled synthetic workbench provides separate **Export current sandbox payment page CSV** and **Export current sandbox autopay page CSV** actions. Each captures at most ten currently scoped rows, the offset, invoice focus and filter (where applicable), current review or rehearsal status and the fact that it is not a commercial settlement record. Export scope and digest are recorded inside the same scoped database transaction; provider identifiers, credentials, notification recipients and text are excluded. These reports never create a booking, send a notification, execute a payment or enable actual autopay.

### Commercial lifecycle follow-up and safe cancelled-successor replacement
The platform subscriptions workspace now contains **Renewals and account follow-up** for the commercial portfolio and individual customer. Choose attention, renewal follow-up, or all accounts and a 30/60/90 elapsed-day horizon. Each snapshot distinguishes a contract term end from the account's independently recorded renewal reminder, current/scheduled/pending contracts, missing primary billing contacts, inactive/unlinked organizations, and local sandbox accounting export-review jobs. Overlapping current contracts are explicitly ambiguous; no contract or price is selected. Annualized expiring base values are separate per currency and exclude ambiguous, ended, suspended and unsupported terms. Occupied full seats and the original contractual base seat count are informational; the latter does not include subsequent capacity amendments. Sandbox mapping counts are not a connectivity, synchronization, production, or bank reconciliation assertion. Only customer/invoice export job failures, review-required jobs and expired processing leases contribute to the accounting follow-up count. No provider credentials, external IDs, or contact details are returned.

The platform reader permission gates the report. JSON is 50 rows per page; CSV contains all rows matching the current report view (up to the bounded 10,000-account portfolio). The read and export audit share a database snapshot; individual customer export history and commercial reconciliation export history link to the exact account and audit action. A report over the account limit fails rather than silently truncating. Portfolio scope is active, onboarding and suspended accounts; the selected-customer report may display another account status. All suggestions require explicit operator review; they do not create, activate, renew or bill a subscription.

An approved pending renewal that has been cancelled before activation may now be replaced only with a **different approved proposal**, the explicit cancelled leaf ID, the same original predecessor/customer and exact contiguous term boundary. The former absolute successor uniqueness is replaced by a database-enforced single non-cancelled successor rule plus immutable replacement lineage. Every earlier successor must have exactly the original creation and pending cancellation history, with no invoices, seat amendments or downstream contracts. A previously activated/cancelled successor, incomplete history, or financial evidence requires manual review instead. The original cancelled subscription, proposal, history and audit remain intact; concurrent replacement attempts cannot create competing successors. Neither report nor replacement enables live payments, autopay, or external accounting operations.

### Internal billing-support follow-up worklist
In Platform Administration → Customer support intake, authorized operators with both Support request and Subscription read can enable Billing requests only. The server filters and pages 50 billing requests at a time. Active includes open and acknowledged requests; choose mine, needs eligible billing owner, overdue response/closure, or internal follow-up due. Late completed SLA milestones are distinguished from on-time completion. Existing general support queue behavior is retained. The owner form now uses an eligible-person selector, local-time date fields, reason, and the observed assignment revision; stale billing assignments are rejected. An existing deadline may be preserved even if it is past. A completed billing response target cannot be changed retroactively. Assignment audit records both former and new values. Existing billing requests without a dual-permission owner are flagged for review.

Only the current active billing assignee may record an internal waiting-for-customer, waiting-for-internal-review, or ready-to-resolve disposition with a future explicit follow-up date and internal reason. The database enforces the exact active assignment revision and next sequence. An exact replay of the same submission key confirms the saved record instead of adding another event. Reassignment starts a new revision and preserves prior append-only follow-up history; review the latest 20 records on demand. The internal outcome never changes customer request status, publishes a customer response, sends a reminder, grants tenant access, touches the financial ledger, or authorizes payment. Use the separate existing customer resolution action to publish a response and close the request.

The audited CSV contains all matching rows up to 10,000 and excludes subject, requester identity, submitted message, internal notes, and customer resolution text. It records scope, snapshot, count, digest and actor in the same transaction. Invalid and denied requests do not log completed exports. UTC timestamps are recorded at the server; input times in the browser are local. The overdue follow-up view is read-only scheduling metadata, not a notification schedule. Live payments, automatic payments, provider execution, deployment and release audit remain deferred.

### Platform local accounting reconciliation (batch 16)

Added a sandbox-connection-specific comparison in the commercial accounts workspace and a customer-focused entry point. It reconciles QMS local net ledger figures against stored accounting mappings, highlights discrepancies and reversed mapped records, exposes exact invoice drill-through, and supports audited CSV plus revision-bound internal observations/follow-up. It never presents stored mappings as verified QuickBooks balances. See `quickbooks-recovery-activation.md` for scope and safety constraints. Deployment, release audit, live payments and production synchronization remain deferred.

### Manual statement reconciliation and accounting exception worklist (batch 17)

The platform billing workspace now supports customer-scoped sandbox statement preparation, bounded CSV preview/recording, immutable comparison evidence, unmatched transaction and allocation review, independent manual correction-plan decisions, due/overdue follow-up, and consolidated accounting exception worklists with audited CSV. Statement coverage and external evidence remain manually attested; no execution or external balance verification is implied. See `quickbooks-recovery-activation.md` for the normalized template, scope, limitations and safety controls.

### Monthly sandbox accounting closeout and financial administration (batch 18)

The platform Billing Center includes a customer-level monthly closeout readiness packet and company-wide recorded closeout register. Closed UTC months bridge opening, issued/voided invoice amounts, payments, credits, reversals, closing balance and later movements to the current local ledger, with late-recorded events disclosed. Current mapping and synchronization readiness, latest complete statement freshness, unresolved review work and ledger variance controls govern held versus ready status. Independent decisions and historical packets are immutable; changed evidence requires a new revision. Portfolio totals use only the latest **recorded** packet per scoped customer and currency, not current provider balances. Audited CSVs support internal review. No actual period lock, external confirmation, corrective execution, release audit or deployment is introduced.

### Assigned accounting exceptions and correction simulation (batch 19)

Within the existing sandbox statement/exception worklist, portfolio and customer views now open the exact accounting case and its immutable history. Assign/reassign to an active accounting manager, set a future due date and priority, escalate or record owner follow-up, acknowledge tracking, and reopen. A separate register supports open, mine, overdue, escalated, acknowledged and all cases, including customer-export exceptions that later leave the active worklist. Read-only platform billing users can inspect cases; write actions require accounting-management grants. Scoped register CSVs are audited.

An assigned owner can prepare a revision-bound correction rehearsal for an independently approved statement plan. Review-only, hypothetical reversal and hypothetical replacement strategies produce evidence without changing the ledger. An independent accounting manager may acknowledge the unchanged simulation or return it for follow-up. The case cannot be acknowledged while a simulation awaits review. Open assigned cases now hold monthly closeout readiness and their latest revisions influence the closeout evidence hash. No tracking acknowledgment or simulation authorizes an actual correction, changes external records, sends reminders, enables payments, or certifies a period.

### Remediation verification, correction handoff and financial controls (batch 20)

The assigned accounting case now includes a separate immutable remediation packet workflow. A currently assigned manager can document a later complete, clean sandbox statement recheck, or a recheck after an independently acknowledged correction simulation. Customer-export cases can document the same exact successful job with a current customer mapping. Only a different active accounting manager can verify the still-current evidence; a returned packet can be revised, or the original preparer can withdraw it. Pending packets block case acknowledgment and prevent overlapping correction simulations. The workflow never changes a ledger or mapping, executes a correction, or calls a provider.

After independent statement remediation verification, the original owner must acknowledge the exact case revision. Monthly closeout can then count that exact historical review as locally rechecked while the same latest complete comparison, mapping evidence, original review and case sequence remain current. New evidence invalidates this recognition without changing historical records; the original flags remain visible. Local readiness does not certify the provider, lock a period, or imply a correction was executed.

Company and customer worklists now include a financial control overview and remediation register with one snapshot, issued-invoice currency totals, flagged outstanding exposure counted once per invoice, mapping totals, historical exception observations, open and overdue cases, pending simulations, and latest recorded remediation decisions. Filter the case register and drill into exact cases. CSV exports bind the scope, evidence and bytes to the audit record. Recorded verification is not a live freshness assertion; inspect current closeout or re-evaluate the case. See the accounting recovery guide for limits and safety controls.

### Controlled accounting adjustment development milestone

The detached local console now supports independently proposed, approved,
revocable, executed and verified synthetic payment or credit compensations
(including an optional replacement entry). The database restricts this
exercise to distinct fixtures in the disposable acceptance database. There
is no website or provider-linked execution action.

The platform accounting financial-control report and audited CSV include
latest recorded statement correction simulations, hypothetical per-case
balance projections, recorded decisions and exact case/packet-revision
handoff status. Correction and handoff-follow-up views link to the existing
case workflow. They do not total hypothetical adjustments, certify current
external accounting evidence, or authorize ledger execution. Historical
recorded decisions remain explicitly historical after the case changes.
Live payments, autopay, provider writes, deployment and release audit remain
outside this development milestone.

### Correction recovery and escalation register

Financial controls now offer dedicated recovery and escalation views and
audited exports. Open-case recommendations prioritize inactive owners,
overdue deadlines, urgent or high-priority cases, pending independent
simulation/packet review, returned evidence, and historical revisions.
The register keeps actionable flags, exact case and simulation history, and
the responsible owner/due date together. Reassignment and overdue escalation
open the existing authenticated case workflow with the appropriate action
preselected where current evidence still allows it. The operator must
select any replacement owner, enter the reason and future deadline, and
submit; there is no automatic escalation, owner assignment or notification.
Historical acknowledged cases are not silently reopened. Closeout packets
report overdue, urgent and reassignment counts without duplicating blockers.
These are local sandbox controls, not authorization to change the ledger or
an external account. Detached synthetic correction recovery observations
remain restricted to the separate disposable local ledger.

The case, simulation and remediation panels invalidate previews after related
case activity. An unconfirmed simulation or remediation submission retains
its original request and submission key in the open panel; new actions are
held until history is refreshed and the operator explicitly retries the
identical request or clears the local recovery control. This in-memory
control is not durable across panel close or page reload, and clearing it
is not proof that a transaction did or did not commit.

### Current closeout oversight and owner workload (batch 23)

Monthly accounting closeout now separates the inexpensive historical register
from the current-evidence oversight register. The latter independently
recomputes each of five scoped customers per page under one repeatable-read
transaction, including any customers referenced by accounting cases. It
distinguishes current evidence matching an independent local acceptance from
stale, held, unprepared, pending or returned packets. Historical approvals
remain immutable and cannot count as current when the evidence or readiness
changes. The current page shows control blockers, case oversight counts and
per-currency totals using exact integer cents. No amounts are combined across
currencies, and individual invoice variance counts remain visible even when
signed differences cancel. Pages are independently observed and not an
all-account frozen report; the page report and independently recalculated
page CSV carry an evidence digest, scope and observation time. An account
exceeding evidence limits fails the page instead of silently excluding it.
The original recorded register and its historical totals remain available.

Financial controls add open-case workload by exact owner membership, with
overdue, urgent, recovery, pending-review case counts, earliest deadline and
reassignment-required counts. The owner and existing case-view filters
intersect only on case rows; full-scope currency, summary and owner workload
remain explicitly labeled. The workload excludes closed/acknowledged cases
and does not sum financial exposure by owner or double-count simulation
packets as cases. The existing case actions remain permission-checked and
manual; owner-filtered CSV exports audit the exact filter, observed evidence
and exported bytes. There is no new finance mutation, provider write, period
lock, live payment, autopay, deployment or release audit.

### Streamlined accounting workflow (batch 24)

The consolidated accounting worklist has two work queues: **Source exceptions
and assignment** (defaults to Needs assignment), and **Assigned cases and
financial controls** (defaults to Open cases). The source list shows the
current case tracking state and owner alongside the separate source review
state. Needs assignment means no recorded case revision, including observed
statement rows; acknowledged cases still retain their source discrepancies.
The financial controls queue replaces the duplicate assigned case UI and
retains personal, acknowledged, high-priority, overdue, recovery and
remediation filters, exact owner membership filtering and audited CSV with
case revision and timestamp. Financial totals and owner workloads are
available on demand; the original case API and CSV remain available.
Selecting an exception focuses its one case panel; changing queues retains
the selected case and filters. Only the selected queue requests its report.
Case operators can choose Assign to me when eligible, use deadline shortcuts,
and start from a relevant default action; assignment and all consequential
actions still require explicit submission and a reason. An inactive current
owner is directed to reassignment. A lost case-action response retains the
identical submission key and payload for explicit retry; other case actions
and opening a different case are held until the operator resolves or clears
the local retry control. This recovery state is in-memory, not durable
across page reloads or scope changes; clearing it is not proof of failure.
No permission, independent approval, immutable history, sandbox guard,
ledger mutation, provider write or release restrictions are relaxed.

The statement workspace opens the exceptions queue directly, without a
second expandable panel. Select Statement comparisons to prepare or inspect
evidence; an exception's recorded-comparison action switches to that exact
customer and comparison without a second customer selection. Switching
between the two workspaces keeps the selected case and existing filters.

### Unified accounting workspace and recoverable reviews (batch 25)

A single sandbox accounting workspace replaces separate portfolio reconciliation,
statement and closeout disclosures. The operator can switch between invoice
reconciliation, source exceptions and assigned cases, statement comparisons,
and monthly closeout without reopening a separate parent panel. In the customer
workspace the only registered sandbox is selected automatically; with multiple
sandboxes the operator selects one. Existing valid selection survives a
connection refresh. The customer workspace has no second disclosure.

Closeout blocker actions route to the relevant reconciliation, exceptions or
statement view for the same customer. Multiple blockers with the same
destination produce one follow-up action. Individual ledger variances retain
their invoice-ledger links. Returning to monthly closeout preserves the selected
month and customer; known local financial changes invalidate the relevant report
and closeout preview rather than reusing it as current evidence.

Local invoice reviews, statement-row reviews and closeout preparations/decisions
now retain the exact original request after an uncertain outcome, including the
submission key and evidence version. A rejected retry does not establish that
the initial request failed. A successful result refreshes evidence; the operator
may explicitly clear the temporary retry control and inspect history. Statement
imports, case actions, remediation and correction simulations propagate
in-flight and unconfirmed state to the accounting workspace, blocking navigation
or scope changes inside that workspace until resolved. This is in-memory
recovery only, not durable across reloads or navigation outside the accounting
workspace. Unsaved drafts may be discarded when an operator explicitly changes
scope. No server authorization, append-only evidence, separation of duties,
correction execution, live payments, autopay or provider-write controls change.
Interactive browser acceptance and the release audit remain deferred.

### Customer setup queue and laboratory administration handoff (batch 26)

The platform Customer directory now has an Onboarding queue that reads one
bounded, current database statement for the matching prospect, onboarding and
active customer accounts. Search account code, display name or legal name and
filter by status and recommended follow-up. The queue classifies all matched
accounts before paginating 25 rows; summary counts describe the search/status
scope, not merely the page. Narrow a scope above 1,000 accounts. Each page is a
new observation, not a frozen historical snapshot. The customer row shows
one recommended next action and opens the existing customer form, checklist,
subscription workspace or billing contacts without manually reselecting the
customer. Returning from the selected directory card retains the queue filters
and reloads current evidence. An account revision/status mismatch requires a
customer-directory refresh rather than acting on a stale row.

The one-customer checklist and queue share the same read model: contract
metadata, linked laboratory, enrollment and first sign-in, effective contract
state, full and limited occupied seats, site allowance, contact existence and
site/department counts. For inactive laboratories, the enrollment-readiness
flag uses the same enrolled active administrator, enabled credential and
organization-wide system-administrator role predicate as the transactional
activation operation. An active existing linked laboratory does not require
a historical invitation to be considered set up. Multiple effective active
or suspended contracts are flagged for review rather than presenting an
ambiguous allowance. Missing or zero site allowance is distinguished from
capacity available. Subscription, capacity and billing-contact facts are
withheld from callers without platform subscription read access. The
recommendations are advisory; they neither replace existing activation
requirements nor represent a release or regulatory readiness declaration.
No new customer, subscription, invitation or tenant change is authorized by
the queue or by navigating to another workspace.

The client subscription screen and audited snapshot include the aggregate
active department count. A client with both billing read and a persisted
organization-scoped administration grant can open the exact Users & access
or Organization subsection in a new tab, retaining the billing context.
The landing page independently rechecks that grant, and the existing
administration API still enforces organization authority. A billing-only
viewer is not given administration links or user/site/department names.

Organization administration now shows searchable active/inactive site and
department registers, with a site-scope filter and Add department here
shortcuts. Site and department creation reject case-insensitive duplicate
names within their actual organization/site scope, including organization-wide
departments with no site. The existing organization lock serializes site
capacity and duplicate checks; department creation locks the active organization
and rejects foreign or inactive site targets. Legitimate same-name departments
at different sites remain separate. No old records are deleted or rewritten.
A confirmed successful creation clears the name input; a lost response still
requires inspecting the refreshed register, and duplicate requests cannot
create another matching record through these commands. Existing role checks,
capacity constraints and audit events are preserved.

This is development functionality. No production data, provider request,
live payment, automatic payment, deployment, merge, or release audit was
authorized. Browser acceptance and the guarded migrated PostgreSQL checks
remain separate evidence from the local unit suite.

### Batch 27 — internal invoice collection follow-up and learner next action

The platform Billing Center now includes a shared, lazily loaded collection
follow-up worklist in company-wide and customer-focused receivables. The
default attention queue shows overdue invoices without a review, reviews with
changed local ledger evidence, and due follow-ups. Scheduled, outstanding, and
reviewed-invoice views share the same invoice register and customer/currency
filters. Search and pagination are bounded; CSV exports include every matching
row within the bound, use integer cents separated by currency, omit internal
notes and settlement identifiers, and record the exact downloaded digest.

Authorized platform operators can record contact planned, awaiting customer,
dispute review, or internal review, with a future follow-up timestamp and an
internal reason. Review sequences are append-only and bound to the precise
issued invoice, net payments/credits, and reversal identities. Exact replay
recovers a confirmed save without repeating the action; changed evidence,
stale sequences, mismatched keys and non-outstanding invoices reject new
submissions. Settled/voided invoices leave active collections but retain their
history. Reversals reopen attention when the evidence changes. The worklist
does not send email, contact customers, initiate payments, alter invoice
terms, or suspend access. The only new writable relation stores internal
review observations, plus the existing platform audit events.

My Training offers a direct continue-next-training action for the earliest
due actionable assignment from the employee's already-authorized list. It
reuses existing approved lesson/assessment or practice navigation without
bypassing assignment ownership, training eligibility, or manager verification.

Development checks cover the collection state calculations, safe export,
training prioritization, authorization, replay, stale evidence, immutable
history, settlement/reversal, and scoped export on disposable PostgreSQL.
Local gated integration checks require the existing isolated integration
database; this is not a release audit. Live payments, deployment, and release
audit remain deferred.

### Batch 28 — exact-invoice support handoff and personal CAPA

From an issued or historically voided invoice, a customer with Billing read
access may open **View my requests for this invoice**. Help history is
restricted to the authenticated submitter and the exact issued invoice in
their currently authorized customer account. An unauthorized or unavailable
invoice does not fall back to organization-wide history. The existing general
support history remains available and preserves its 100-record recent-history
bound. The invoice view links back to the invoice and supports clearing the
filter. No internal collection notes or other customers' requests are exposed.

In platform collection review and focused invoice detail, operators with both
Subscription read and Support request grants can expand **Linked customer
billing requests**. This uses the existing billing support worklist, ownership,
follow-up, response and closure services; no second case or collection workflow
is created. The invoice filter is enforced by the server using the invoice's
linked organization, so foreign or historical inconsistent bindings are
excluded. Scoped worklist CSVs include only matching requests and audit the
invoice filter and downloaded digest. Internal collection reviews, support
requests and financial ledger records remain independent; no support action
automatically changes the invoice, payments, entitlement or collection state.

Laboratory users with the Quality Events entitlement (where applicable) and
an organization-wide quality-event read grant may open **My CAPA actions** from
My work. The existing quality worklist starts at the current user's pending
actions; they can change the filter if authorized. Existing tenant isolation,
CAPA management, evidence and closure requirements remain unchanged.

Development risk: the new reads must not reveal invoice existence or support
content outside authorized tenant scope; the scoped support interface must
not fall back to a broad worklist. Tests cover restricted navigation, exact
scope, stale binding exclusion, revoked grants, filter validation, and export
audit. No schema migration, new provider execution, payment activation,
deployment or release audit is involved.

### Batch 29 — accountable collection ownership and required competency triage

The collection review form assigns a responsible active platform operator as
part of the existing append-only follow-up revision. Operators need both
Subscription read and Subscription manage grants to record or receive new
responsibility; the actor and responsible membership remain separate audit
facts. The editor preserves an eligible current owner by default and offers
the signed-in operator for an initial review. Changing ownership means
recording a new evidence-bound revision, not editing or duplicating a task.
The same submission key confirms exactly the same owner; a different owner
conflicts. Historical revisions from before ownership support remain intact
and explicitly unassigned, including exact replay of those original requests.

Filter any collection view to **Assigned to me** or **Needs eligible owner**.
Outstanding reviews without owners, or whose assigned operators lose their
eligibility, appear in the attention queue even if their follow-up date
has not arrived. Balance and evidence-change precedence remains unchanged.
Settlement still removes open work while retaining the owner history. The
scoped CSV adds the current responsible operator and eligibility; the filter
and download digest are audited. Billing support assignments are independent;
ownership neither contacts the customer nor changes the ledger or their access.

For competency management, **Review required competencies needing attention**
opens the existing requirements matrix with the attention filter applied.
Quick filters support all requirements, attention, and past-due assessments;
the worklist puts overdue assessments first and orders equally urgent items
by deadline. It includes qualification exceptions, missing initial
assessments, qualification expirations, and scheduled assessments due within
30 days, even when current qualification has not yet expired. Existing
assessment, evaluator, signature, evidence, and permission rules are unchanged.

Development risk: ownership must not obscure stale balance evidence or
scheduled follow-up, and a revoked operator must not receive new assignments.
Eligibility is checked by the existing platform scope and persisted grant
records in the service and database trigger. Ownership does not authenticate
or authorize collection execution. The additive migration does not modify
existing history. Tests cover owner filtering, change, revocation, stale
evidence, exact replay, direct database rejection, and competency prioritization.
Live payments, autopay, deployment, and release audit remain deferred.

### Customer support history continuation (Batch 30)
Customer support history retains the existing customer-safe `data` array and adds a nullable `nextBefore` cursor. Each page contains at most 100 requester-owned records; the cursor resolves only in the authenticated organization/requester scope and, when specified, the authorized issued/voided invoice scope. The stable submitted-time/UUID ordering supports older/newer navigation without exposing another user's requests, internal notes, or inaccessible invoices. Direct request references cannot be combined with paging. No payment, accounting-provider write, or notification behavior changes.

Competency managers now return to their filtered requirements, qualification status, or assessment history worklist after a confirmed assessment save; exiting an unsaved assessment through the return action requires confirmation. The server-side competency requirements, independent element decisions, signature requirements and append-only assessment evidence remain unchanged.

### Batch 31 — renewal review and equipment workspace triage

When a current contract has exactly one recorded eligible successor, the customer can compare its plan, term dates, status, recurring base price and cadence, classified seat/site/storage allowances, and plan-module inclusion with current terms. A pending successor does not activate access or change charges. Current usage is compared to upcoming allowances only to support planning; unknown allowances remain unknown and different currency/cadence terms are shown separately rather than computing misleading differences. An account-only renewal date does not imply future contract terms. Cancelled successors are excluded; a valid replacement appears on refresh. The same customer-safe comparison is included in the existing audited snapshot exports. No proposal contents, internal identifiers, or other customer terms are included; the billing read scope is unchanged.

Equipment managers can open dedicated calibration and maintenance attention queues, with overdue items first, then missing required dates and upcoming deadlines. Counts use the same filtered source as the register. Recording governed evidence from a register shortcut offers a return to the filtered register (or the originating hold); a draft with selected evidence or notes requires confirmation before discard. Existing schedule, audit, hold clearance, and evidence rules remain unchanged. New review filters do not establish equipment usability or clearance.

Development risks: preview terms must not change current entitlements or commercial charges, and calibration/maintenance attention must not imply release of a hold. Both features are read-only projections and navigation over existing governed operations. No new migration, provider writes, live payment enablement, deployment, or release audit.

### Batch 32 — approved amendment history and regulated record register

The subscription view now shows the exact number of approved amendments across the customer account, including all pending activations, rather than treating the recent 100-row snapshot as the whole history. Open Approved amendments to review awaiting activation, activated, cancelled or all approved records, optionally by UTC effective-date range. Paging and full matching CSV downloads use the same account-scoped query and status interpretation. The CSV excludes internal identities, reasons and proposal references; an export over 10,000 rows requires narrower filters. The existing subscription snapshot includes exact totals and explicitly identifies the limited recent preview. No amendment execution or current pricing/access changes result.

The regulated record library now uses a server-scoped 50-row register rather than the earlier 250-record recent list. Apply number/title/type search, record type, status and UTC occurrence dates; browse all matching pages and refresh without losing applied filters. Users with both organization-wide record read and export grants may download the entire filtered metadata register (up to 10,000 rows) after entering an audit reason. The audited digest binds the returned CSV; no underlying file contents, storage keys, file identifiers or creator identities are exported. Exact-file exports remain separate and retain their integrity/evidence checks. Search text is bound as a literal substring rather than a wildcard and its digest, not raw text, is retained in the register-export audit metadata.

Development risks: filter validation and authorization must be enforced at the server; exports must not silently omit matching rows. Both use bounded queries and repeatable-read snapshots, deterministic timestamp/UUID ordering, explicit export limits, formula-safe CSVs, and audit logging before responding. Existing immutable histories, archive/retention guards, and billing approvals remain unchanged. No schema migration, live payments, provider execution, deployment or release audit.

### Batch 33 — saved billing contact history and governed CAPA reassignment

Billing contact managers can inspect previous and next recipient snapshots, including the original empty version, in a paginated saved-version history. The endpoint rechecks organization-wide contact-management permission and uses only the selected tenant's account; billing-only readers have no access. Older recipient sets can be explicitly loaded as editable drafts, never automatically restored. Review recipients and use the existing optimistic-version save to record a new forward version; no mail is sent and no contact is changed by viewing history. A protective additive migration makes existing contact history append-only without changing any historical rows.

Open CAPA actions can now change responsible owner and/or due date with an explicit reason. A new append-only assignment revision records previous and next owner/date, actor, reason and timestamp. Database triggers require the current open action, current version, matching same-tenant event, and active tenant owner, then atomically apply the new assignment. Direct owner/date edits without matching change history are blocked. The service records the regulated audit event in the same transaction. Completed actions and closed events remain protected. Assignment history and the current owner are visible from the existing action details; the personal and overdue worklists use the updated assignment immediately on refresh. No completion, effectiveness, signature, or closure rule is changed.

Development risks: stale assignment revisions, non-tenant owners and closed evidence must fail safely; restored contact drafts must not overwrite newer versions or contact anyone automatically. Existing permission, optimistic-concurrency, event-lock and audit controls are retained. The two additive migrations and migration-backed tests require CI validation. Live payments, deployment and release audit remain deferred.

### Batch 34 — sandbox tax configuration and management-review assignments

The **Invoice and tax configuration → Sandbox invoice tax setup and history** disclosure replaces the separate tax decision and mapping forms. A manager can record an initial decision and active non-taxable provider code in one transaction, or require tax review without a code. Existing decisions and original mappings are retained as revision zero. Before invoice evidence exists, select **Revise tax setup**, record the supporting reason and explicitly confirm the new decision; selecting non-taxable requires fresh sandbox discovery and an exact active code, while a review-required decision clears the effective code and prevents invoice export preparation. The history displays prior decisions, code, reasons and dates.

A durable database fence permanently locks setup after the first invoice-export job of any status or external invoice mapping (including existing evidence at migration time). Cancellation, deletion of an unapproved job, disconnection or reconnection does not reopen the fence. Existing evidence is not reclassified; post-evidence configuration correction is intentionally deferred to an independent financial recovery design. Invoice readiness, approval snapshots, execution preflight and adoption/recovery all use the same effective revision, and stale invoice approval cannot silently reuse a code that has been held and reinstated. New writes require platform subscription management, same origin, sandbox authorization, explicit confirmation and an audit event. Existing read endpoints reflect the effective decision. No production tax treatment, external invoice creation, or payment activation is authorized by this change.

For **Management review → Follow-up actions**, authorized managers can now change the active same-organization owner and optional due date of an open or in-progress action, including after the management review has been completed. Cancelled reviews and completed/cancelled actions cannot be revised. Current assignment and personal worklists reflect the change without cancelling or duplicating the action. History records previous/next owner and deadline, version, reason and actor, and changes the live assignment atomically via a database trigger. The existing review decision and action-status history are not rewritten. Removing an optional due date requires the same reasoned change. No automatic external notification is sent for these revisions.

Development risks: prior accounting evidence must fail closed, stale editors cannot overwrite a newer decision or assignment, and direct history mutations cannot change the recorded evidence. New additive migrations and migration-backed tests exercise these boundaries; actual production tax assessment, post-evidence correction, interactive acceptance, live payments, deployment and the formal release audit remain deferred.

### Batch 35 — recovery of unposted sandbox payment approvals and group training enrollment

**QuickBooks payment reconciliation:** the approval register shows current and withdrawn approval revisions, their posting evidence, and withdrawal reason/date. A subscription manager can withdraw an unposted sandbox approval with a reason and explicit confirmation, including while disconnected if sandbox administration is enabled. Withdrawal is local only, requires no provider access, and remains available while sandbox import execution is disabled. The original snapshot is immutable; exact retries by the same actor confirm the recorded withdrawal. A mapped payment, partial posting or local ledger reference requires reconciliation instead. Use **Verify for replacement approval** for the latest withdrawn snapshot; fresh provider verification and the explicit predecessor ID are required. Database uniqueness permits only one current approval per external payment, with one successor per prior revision; withdrawn snapshots cannot be executed or used to post new ledger entries. The register distinguishes actual approval-attributed postings from conflicting mapping evidence and displays current approvals first (up to 500 rows). Credit memo approval/posting still requires separate provider application validation; no activation flags were changed.

**Training → Assign training:** select matching active employees using search, individual checkboxes, or Select all matching, choose one course and dates, and submit up to 100 employees together. The server validates all selected employees in the authenticated tenant, locks the course against publication and other assignment creation, pins its latest approved publication, skips employees with an existing open assignment for that course (irrespective of schedule), and creates the missing assignments and individual audit events atomically. The result shows created/skipped counts. A durable submission receipt binds the exact normalized employee selection, course, dates, actor and assignment results; confirming the same submission cannot duplicate enrollments even after completion. Changed payloads with an existing key conflict. The older single-assignment API remains available and preserves its original identical-assignment check, now under the course lock. Group assignment does not cancel existing assignments, transfer learners, record completions, or change earlier course publications.

Development risks: reject stale settlement approvals and any evidence of posting, preserve immutable predecessor snapshots and withdrawal evidence, avoid cross-tenant/inactive enrollment, preserve version pins and report exact batch retries. The additive migrations and database-backed regression cases are included in ordinary CI. No live payments, automatic payment activation, production synchronization, release audit or deployment.

### Batch 36 — durable sandbox credit observations and training deadline amendments

The sandbox credit workspace supports a digest-bound, read-only inspection of the credit memo, its proposed application and candidate local invoice. Managers can record a reasoned observation for independent review; repeated receipt submissions return the existing observation. A preparer can withdraw a pending observation; a different reviewer may return it with a deadline or acknowledge it after an unchanged re-observation. Pending, current follow-up and all-history views preserve every revision, and the candidate invoice can be opened directly. Acknowledgement is evidence review only: provider application semantics remain unvalidated, preparation and execution remain blocked, and neither local ledger entries nor provider transactions are created. The register stores normalized evidence and source digests, not raw provider payloads or credentials.

Training managers can change or clear an open assignment deadline in its existing lifecycle workspace. The reason, actor, prior and new date and revision are retained in immutable tenant-scoped history; the assignment ID, published course version, attempts and status are preserved. A stale revision cannot overwrite a newer change, nor can a direct deadline update bypass the history. The assignment register links to the deadline history and returns managers to the register after saving. No live payment, deployment, production provider synchronization or release audit is included.

### Batch 37 — unified document review and governed final-approver handoff

Document Control now uses a single **Review queue → Approval assignments**
workspace instead of a second operational Review management module and floating
launcher. The assignment register loads automatically, offers title/number/
revision search and needs-eligible-approver, assigned and all-active views,
links to the precise governed document when document-read access permits, and
shows only valid replacement choices (not the manager, author or current
approver). The current eligible assignee remains visible. A failed or uncertain
save reloads the register rather than automatically repeating the assignment.

Each final-approver change carries the observed current assignee and workflow
revision. The server checks persisted active same-organization,
organization-wide approval grants, excludes self/author/no-op changes, and
atomically claims the pending/current task, advances the workflow revision,
enqueues the existing in-app notification and records the previous/new
assignment and revision in the audit event. A stale edit must reload, even if
the assignee has changed away and back. Distinct revision-bound notification
keys allow a legitimate return to a previous approver without colliding with
earlier notification evidence. The final signature transaction also claims
the exact current assigned task conditionally, so a superseded approver
cannot complete that task after a competing reassignment.

My periodic reviews now includes status filters and an urgent-first
next-assigned-review shortcut using the same outcome/comment form. The
organization queue also filters for missing or no-longer-eligible owners,
without inferring eligibility before the directory loads. A notification
link to a missing assigned review does not silently broaden into other work.
Review outcomes, approval signatures, independent role boundaries and
controlled document versions are unchanged.

Development risks: a stale assignment or replaced approver must not write
over the current task; eligibility and tenant identity must remain enforced
server-side. Concurrency compare-and-swap and exact conditional signature
claim are within existing atomic audited transactions, and no schema
migration is needed. Tests cover priority, filters, invalid replacement
choices, scope, concurrent competing assignments, return-to-prior-assignee,
audit/notification uniqueness and stale signer rejection. No live payments,
external provider calls, deployment, merge, or release audit is included.

### Batch 38 — Unified document distribution and personal acknowledgment queue

Document control now uses a single distribution dialog for roles, sites and
departments, including a shortcut preselecting the effective version from
its detail view. Choose multiple audiences, one due date, and preview the
distinct eligible recipients, overlapping memberships, existing assignments,
and new assignments before confirming. Deadline presets (7, 14 and 30 days,
5 PM browser-local time) remain editable. An all-existing preview needs no
save. Only active tenant members with organization-wide acknowledgment
permission qualify for audience distribution; no other scope is widened.

Confirmation binds the actor, tenant, effective revision and content hash,
due date, exact audience membership and existing recipients to the preview
digest. A shared version lock serializes the new and legacy assignment paths;
changed previews require explicit review, and existing assignments, deadlines
and completion records are left intact. New assignments and the append-only
audit receipt commit together. An uncertain result can be checked using the
same submission reference and exact payload, or the actor's most recent
20 receipts. No automatic replay or second assignment is initiated. The
legacy role/site/department API response and audit formats remain available,
using the shared eligibility query and assignment lock.

My acknowledgments prioritizes overdue tasks, then tasks due within 24 hours,
then upcoming assignments. Status filters and a next-assignment shortcut
reuse the same review/download and password-confirmed signature workflow.
An uncertain completion checks the exact recorded completion rather than
silently moving to the next assignment.

Development risks: stale previews, overlapping membership, scope expansion,
duplicate assignments and ambiguous saves. The new service tests and guarded
migration-faithful PostgreSQL scenario cover those conditions. Browser
acceptance and release audit remain deferred. No schema migration, provider
calls, live payment enablement, merge or deployment is required for this batch.

### Batch 39 — Guided Quality Events and CAPA workspace

Quality Events now opens one selected-event workspace from the register,
QA links and CAPA worklist rather than separate Lifecycle and governed
navigation layers. The four stages share one private, no-store,
tenant-scoped repeatable-read snapshot of the event, original report,
lifecycle revision/history, investigations, CAPA actions, assignment
changes, effectiveness checks, closure readiness and signed closure (when
present). The owner directory is included only for authorized managers of
active events. Register and owner reads are on demand rather than required
before opening a targeted event.

The recommended next step follows the recorded state: start investigation,
record investigation, advance status, add/complete CAPA, record effectiveness,
advance to verification or review/sign closure. It opens the exact stage
and action, never auto-submits a status, evidence record or signature.
Status/owner/due changes can share one explicit reason and audited
transaction; the new workspace sends the observed lifecycle history count,
rechecked under the existing event row lock. CAPA completion similarly
carries the observed assignment version. Stale updates are refused;
existing assignment history and controlled closure prerequisites remain
unchanged. Legacy API callers may omit the new optional revision fields
for compatibility; upgraded screens always send them.

Event intake can optionally assign an active owner at creation. A CAPA
author can explicitly reuse the event owner and due date rather than
reselecting both. The personal worklist sorts overdue, failed checks,
due-today, awaiting checks, then future work, with the next-item shortcut
restricted to the selected filters. Clearing search/status preserves the
owner filter. Existing evidence remains available, and additional
investigation/effectiveness entries open on demand. Effectiveness result
requires an explicit Pass or Fail selection; no pass is preselected.

One event refresh reconciles all stages after a save; a stale or uncertain
save blocks further writing until refreshed. Manual refresh clears unsaved
entries and pending form references to avoid inadvertently repeating an
ambiguous write. Original records, governed file availability checks,
append-only records, audit events, password/signature statement and the
server-side verification/closure transaction remain in force. An
incorrect closure password does not require re-entering the closure reason.
No live payment, provider call, migration, deployment, merge or release
audit is part of this batch.

Development risks: concurrent lifecycle/assignment changes, stale
readiness, duplicate submissions, accidental automatic advancement and
scope expansion. The combined read, revision checks, explicit confirmation,
refresh gating and service tests mitigate these risks. Migration-faithful
synthetic PostgreSQL coverage exercises tenant boundaries, combined audit
history, competing revisions, stale CAPA completion and the recommended
handoff. Browser acceptance and final release audit remain deferred.

### Batch 40 — risk register, internal audit and management-review quality follow-up

- Added an organization-scoped risk register with immutable risk identity, append-only assessment revisions, 1–5 likelihood and impact, generated score, controls/treatment, rationale, active owner, review date, dispositions, current/high/overdue views, and assessment history. The default severity bands are 1–4 low, 5–9 medium, 10–16 high and 17–25 critical; they are baseline product defaults, not a laboratory-specific risk policy. The register uses the existing licensed Quality Events read/manage permissions.
- Audit findings, management-review actions and active risk records can now explicitly **reuse** a relevant existing Quality Event or create one linked event when necessary, with a required reason and an immutable tenant-scoped source link. The form searches existing events before a deliberate create/reuse choice. The transaction locks the source, checks its eligibility, and serializes retries. Reusing a single event across several source records neither creates CAPA actions nor multiplies CAPA in reporting. No fuzzy matching or automatic merge/deletion of historical records is performed.
- Linked sources display event status, CAPA totals/open/awaiting passing effectiveness and a direct link to the guided Quality workspace. Linked finding closure, management-review action completion, and risk acceptance/retirement require signed event closure; source completion still requires the existing explicit disposition/reason. Unlinked work keeps its original workflow, and cancellation does not cancel a shared event. The source-link audit receipt records the actor, source and reason, and uses the existing append-only system-trigger ledger.
- Management Review can capture current risk and canonical Quality Event/CAPA metrics as dated source snapshots. Existing snapshot digest deduplication and source read permissions apply; users without Quality Events read access do not see these inputs or linked event details.
- Additive migration: `20261229108000_risk_register`. SQL integration coverage exercises concurrent same-source intake, reuse across three sources, tenant isolation, one canonical CAPA count, snapshot deduplication, immutable assessment history, stale revision and signed-closure gates. No live payments, payment activation, environment deployment, final release audit, or historical data conversion is included.

### Batch 41 — QA Programs, PT, validation and two-way quality-event navigation

- Extend the governed shared source-link service to warning/outside-limit QA measurements, unsatisfactory PT scores and immutable failed validation results. The existing QA and PT create-only routes use the same source keys and source locks as the common create/reuse route, preserving historical links and exact retry behavior. Explicitly select severity when creating from these three source types; reuse retains the canonical event's severity and records a reason. New links require both organization-level source and Quality Events read/manage grants.
- PT close readiness is now derived on the server. A linked signed closure satisfies the corrective follow-up requirement without repeating an investigation in the PT record. If a linked event is not signed closed, even a manually entered PT note cannot bypass the guard. The old standalone PT follow-up path remains for unlinked records. PT-specific evidence can still be attached. Previously closed PT events can link historical follow-up without reopening either record.
- Failed validation results can share a quality event and CAPA even when the original project was cancelled. CAPA closure never alters a validation outcome or makes a failed project eligible for completion/activation. Repeat validation needs a distinct record and passing results; canceling a failed project does not cancel the shared CAPA.
- Quality Event detail lists links back to the six supported source record types, filtered before querying by the user's source module read permissions. QA deep links select the plan, indicator and measurement, even outside an ordinary recent-record list. QA inspection packets list a linked event's measurement IDs together and render each CAPA once; existing performance totals already count distinct events before joining actions.
- Additive index migration `20261229109000_quality_source_reverse_lookup` supports reverse lookup on existing immutable event links. No historical merges, deletions, new payment behavior, deployment or final audit. Risk controls: source type eligibility, explicit selection/reason, same-tenant immutable links, permission redaction, source-first lock ordering, signed closure gate, preserved passing-validation requirement, and no automatic record closure or signature.

### Batch 42 — Operational follow-up, supplier qualification and shared CAPA

- Equipment service failures, calibration/maintenance holds, conditional or failed competency assessments and deficient supplier qualification revisions now use the same explicitly selected immutable Quality Event source link and governed CAPA. A permission-filtered operational worklist supports exact source deep links, per-source counts and 50-row pagination. Counts refer to source records, not duplicate CAPA actions; the canonical event workspace remains the sole CAPA register.
- Equipment hold clearance additionally checks signed linked closure and still requires valid calibration or maintenance schedule evidence and an explicit reason; operational readiness uses the same gate. Impact assessments are recorded atomically with their system event and reuse an already explicitly linked open case for the same hold. Historical impact links are preserved; new impact after event closure is separately investigated, never added to a closed event. Failed service history links into the focused quality worklist.
- Competency remediation links to an existing event or creates an explicit one; a linked record requires signed closure in addition to the latest qualifying reassessment and resolution. Original assessment outcomes remain immutable. No automatic personnel qualification or equipment return to service.
- Supplier qualification records are append-only ordered revisions with evidence, disposition and review due date, tenant- and procurement-grant-scoped. The workspace shows not-assessed and overdue suppliers plus recent revision history. Only the current deficient revision of an active supplier is offered for a new link; linked superseded revisions remain visible. Supplier qualification is evidence only: it does not automatically change existing supplier purchasing eligibility, approve orders or enforce a purchasing hold. Procurement permissions are now licensed under laboratory operations; competency follow-up requires the competency entitlement.
- Additive migration `20261229111000_operational_quality_follow_up`; the preceding already-published PT guard migration is retained unchanged. Corrected the earlier equipment impact history database assertion to verify the newly projected event ID for authorized readers and explicit null redaction otherwise. Risk controls include tenant-derived IDs/actor, permission-filtered projections, source-first transaction locks, explicit severity/reason, immutable links and supplier history, stale revision protection, signed closure, no automatic closure and no change to historic evidence. The new migrated-PostgreSQL scenario covers all four sources sharing one event, cross-tenant denial, permission redaction, current hold readiness, qualification history, duplicate intake, impact reuse, and source completion.
- Live payments remain disabled; no merge, deployment, production database migration or release audit. Browser acceptance and database CI are distinct from local automated verification.
- Local development verification: 2,407 tests passed, 174 environment-gated skipped; TypeScript, changed-file ESLint and diff whitespace checks passed. The initial navigation regression exposed two existing administration test selectors; the grant query retains its prior prefix and includes the new module grants. No authorization rule was weakened. PostgreSQL and final browser verification await CI/release acceptance.

### Batch 43 — Inventory quality, recall impact review and inspection readiness

- Immutable quarantined/rejected/recalled lot disposition records and per-lot recall impacts are now explicit shared Quality Event sources. The operator searches/reuses an earlier case or creates one with severity and rationale. Two organization-level module grants are required to read links; both manage grants are required to create/reuse. Current quarantine evidence and terminal adverse dispositions can be linked, while ordinary receipt, acceptance, depletion and expiration are not promoted to quality events automatically. Earlier linked dispositions remain available. A terminal disposition is never undone by investigation closure.
- The lot register and disposition history show the linked case and release readiness (event identity only for dual-authorized readers). Reaccepting a quarantined lot with any earlier unsigned linked adverse disposition is blocked at the service and database layers; the existing acceptance certificate, expiry, quantity and receipt-posting guards still apply. Source linking and acceptance take the same lot lock. Protective disposition remains available without quality closure.
- Recall impact review is integrated into the operational follow-up workspace, including exact recall/lot evidence, recorded use/equipment counts, latest disposition, open/closed status, explicit disposition and close commands, and closed historical reviews. An impact closure requires a disposition and, when linked, signed canonical quality closure. Source-first locks serialize link, review and closure. Recall action events remain append-only. The browser action route enforces same-origin strict JSON and private session scope. The existing internal escalation job remains separate; correct the active-recipient status column to the actual User schema.
- Operational quality reporting separates per-source counts from deduplicated canonical linked Quality Events and events awaiting signed closure. Add an Inventory quality and recall readiness management-review input snapshot using both Inventory and Quality Events read rights. Its dated aggregate metrics include quarantine, release blockers, eligible unlinked adverse dispositions, open/closed impact reviews, disposition backlog and unique linked events awaiting signed closure. Existing snapshot digest, audit and recorded-input controls apply. These are readiness metrics, not a regulator certification or automatic quality decisions.
- Additive migration `20261229112000_inventory_quality_follow_up` preserves original certificate and recall-action lifecycle guards while adding release and closure guards. Tests cover shared-event reuse, permission filtering, exact incident IDs, direct SQL gate attempts, missing disposition, signed closure, unchanged receipt quantity, terminal recall, and before/after snapshot counts. No retroactive source linking, automatic CAPA, live payment activation, merge/deployment, production migrations or final release audit. The user must still make laboratory-specific review/disposition decisions. The final browser acceptance is deferred.

### Batch 44 — Consolidated inspection readiness and captured evidence references

- Reporting & Analytics now separates Inspection readiness from governed reports. The live organization-scoped view covers 14 categories: periodic document reviews, training assignments, competency deficiencies, Quality Events/CAPA, risks, QA measurements, management-review actions, audit findings, accreditation evidence/internal assessment, PT, validation, equipment, inventory/recalls and supplier qualifications. Fixed projections show issue-specific counts, past-due counts and a prioritized paged register. All categories require organization-level report read and their existing licensed source read permissions; competency requires its entitlement; document periodic reviews and linked quality data require the additional corresponding grants. The API does not expose arbitrary queries, historical narratives or attachment content.
- Exact navigation uses existing event, risk, QA measurement, review/action, audit, PT, validation, recall impact and newly wired accreditation program/requirement and lot selection routes. Record types lacking focused links open the appropriate source workspace with the record reference. No source lifecycle/permission behavior or original evidence path is changed.
- Authorized users explicitly choose categories and capture a dated, internally consistent append-only readiness packet. A single repeatable-read transaction records fixed projections, all matching counts and up to 50 prioritized references per selected category, with explicit omitted counts. The canonical JSON digest, scope, capture and export audit receipts are retained. Repeat the same tenant-scoped capture request ID to recover an uncertain response; a different scope/actor within that tenant cannot reuse it. History and download require report export and all original source grants at access time; cross-tenant and partially authorized packet IDs are unavailable. A ZIP contains printable escaped HTML, canonical snapshot JSON and a manifest with individual file hashes. No underlying controlled files or patient data fields are bundled; identifiers are user-entered and the output should still be handled as confidential. Module-specific QA/accreditation evidence archives remain separate.
- Readiness counts are **not** a laboratory compliance score, independent accreditation decision, signature or certification. No category with zero records is declared compliant. Multiple categories can reference the same real-world incident; the Quality Events and CAPA register remains the authoritative event/action record. Past-due calculations use UTC calendar dates. Capture is intentionally bounded; use live pagination and original module-specific evidence for the complete record. User performs review, disposition and signature in the source workflow.
- Additive migration `20261229113000_inspection_readiness_packet`. Integration coverage executes all 14 query projections on migrated PostgreSQL; exercises prioritized pagination, manual capture/retry, digest and repeat-download consistency after source changes, authorization revocation, same-tenant scope, mutation rejection and audit events. Route and unit tests cover malformed scopes, request-origin/JSON boundaries and escaped rendering. No live payment activation, merge/deployment, production migration or final release audit.

### Batch 45 — commercial customer setup and access guidance

- Customer onboarding checklist now surfaces the next authorized workflow opener (profile, provisioning, enrollment, subscription/capacity, activation review, or contacts). Restricted subscription information cannot be treated as activation readiness. All existing governed actions, reasons, confirmations and server validations remain required.
- Tenant Administration Overview surfaces recorded site, department, account, assignment and document-type counts with shortcuts; it is not a compliance or release determination.
- Role preparation accepts a server-defined preset name only, serializes with tenant access changes, creates a role or reuses the sole exact permission match, and rejects same-name conflicts without changing their permissions. Role assignment remains separate and explicit. 15 additional module presets with no automatic grants; organization-only operational roles require organization-wide assignments.
- Operational navigation and Help recommendations now distinguish organization-wide grants from scoped document access and preserve entitlement filtering. Updated Help baseline and controlled manual draft sources are review/publication candidates, not automatically effective instructions.
- Verification includes preset matching/privilege boundaries, scoped navigation, restricted onboarding recommendations, and migrated PostgreSQL coverage for concurrent preparation, conflict rejection, and no implicit assignment.
- Live payment/autopay, deployment, production changes, and final release approval remain disabled/deferred.

### Batch 46 — unified employee work center

Added the authenticated personal My Work register for training, periodic reviews, acknowledgment assignments, CAPA and management review follow-ups. Each underlying workflow remains authoritative, with independently rechecked identity, permissions, entitlement and signature controls. Current work counts do not certify compliance or readiness. Added two owner-focused indexes, targeted regression and migrated PostgreSQL cases. No live payments, external delivery, production deployment, merge or final release audit.

### Batch 49 — unified sandbox invoice-export exception recovery

- Consolidated accounting worklists now include invoice-export jobs in the existing statement and customer-export exception queue, with separate filter/count, exact invoice ledger navigation, and CSV evidence. Failed/review-required jobs, expired processing leases and successful jobs with missing mappings or non-issued local invoices are flagged. The sandbox connection and customer must match the underlying invoice exactly.
- Invoice export exceptions use the same immutable assignment, escalation, follow-up, acknowledgment and independent remediation review workflow. A recovery packet requires the exact successful invoice-export job, issued invoice, customer mapping and invoice mapping. The evidence digest includes these current local facts; a changed job or mapping invalidates verification. Acknowledgment remains tracking only, not proof of QuickBooks execution.
- Additive migration `20261230110000_invoice_export_exception_cases` extends only source-kind constraints, guards and the evidence fingerprint (historical customer and statement fingerprints are preserved). The same database view drives exception detection, assignment validation and remediation readiness. No payment, retry, provider request or ledger mutation is added.
- Local regression and migration-faithful PostgreSQL coverage include source filtering and isolation, missing mapping and expired lease, read-only restrictions, replay, direct SQL cross-customer rejection, independent reviewer, stale evidence, returned packet and recheck. Deployment, merge, live payment/autopay, production QuickBooks synchronization and final comprehensive release audit remain deferred.

### Batch 50 — statement count and navigation consistency

Statement previews (laboratory and platform) return the exact matching transaction count and page size from the same authorized snapshot as opening and closing balances. Page downloads include the period count in addition to the existing exported-row audit metadata; out-of-range empty pages recover to the last available page without changing the dates or currency. The 10,000-transaction viewing and full-CSV export cap is unchanged, and duplicate preview/download filters are rejected. No financial calculation, posting, payment, provider activity or release authorization is added. See `docs/operations/final-workflow-optimization.md` for related inspection-readiness source navigation improvements.

### Batch 51 — reconciliation navigation

The existing client/platform commercial ledger reconciliation preview uses exact aggregate discrepancy counts for page totals and recovers to the last available page when intervening ledger changes remove discrepancies. Changing the applied date range, currency, or platform customer starts at page one. The full CSV remains a fresh independently audited observation, with the existing 10,000-row bound. No settlement execution or provider change.

### Batch 52 — billing support continuation and competency workflow consolidation

In the existing platform Billing requests worklist and invoice-scoped intake, Internal follow-up history now supports newer/older navigation through every recorded assignment revision, not just the latest 20. Each page rechecks platform support and subscription read permissions; the cursor is resolved only against the selected billing request. Existing customer visibility, immutable follow-up events, approval boundaries, audited worklist export and no-provider-write behavior are unchanged. The worklist recovers to a valid page after intervening resolution/reassignment and stops at its existing API page bound. General support users without subscription access retain the general intake but no longer see an approximate billing-only filter. Inspection Readiness and Management Review also share the competency matrix's current required-pair projection. No live payments, actual autopay, production accounting synchronization, real notification delivery, merge or deployment.

### Batch 53 — platform financial worklist consistency

Platform customer payment and credit activity shares the existing exact matching
count from the scoped settlement totals. The display shows current page / bounded
page count and recovers directly from an empty out-of-range observation after
reversals or filter changes; duplicate filter keys are rejected for history and
audited exports. Collection and local sandbox QuickBooks comparison queues
honor their 200-page API limit and recover using the current filtered count.
Collection customer changes reset the scope and selection; stale filter results
are not treated as current. These are read-only navigation refinements. Ledger
amounts, exports, review histories and provider/notification safety gates are
unchanged; no live payments, actual autopay, production accounting sync or
deployment are enabled.

### Batch 54 — complete synthetic autopay follow-up review history

The detached sandbox autopay workbench now pages older and newer failed-rehearsal
review receipts rather than truncating history at ten. Every additional read
revalidates the active financial-review scope and exact failed schedule; legacy
and revision receipts are distinguished and the cursor is bound to the selected
schedule. The current-revision acknowledgement is unchanged; historical
observations do not authorize payment, delivery, a retry or invoice modification.
No provider connection, actual payment/autopay, production synchronization,
live notification delivery, schema change or deployment is included.

### Batch 56 — searchable sandbox reviewer directory

Evidence authorization and held-exception assignment retain the initial
100-person quick list and now offer a scoped, paginated reviewer search with
up to 50 matches per page. Search uses case-insensitive literal names or user
IDs, not wildcard patterns; narrowing the query is available for large
directories. The endpoint returns only eligible active tenant user IDs and
display names, rejects caller-selected tenant information, and rechecks the
action-specific financial permission, sandbox reservation and merchant scope.
Collectors cannot select the issuing actor; assignee lookup requires held
evidence. Submission still revalidates the selected person's eligibility and
independent authorization requirements. No provider operation, real payment,
autopay, production QuickBooks sync, real notification or migration is added.

### Batch 60 — Customer billing request tracking in the Billing Center

- The new **Billing requests** tab is available for active customer accounts
  with any current organization-level billing permission. It shows only the
  signed-in user's billing requests, with exact open, acknowledged, closed
  and total counts, literal subject search and request reference prefix (at least eight
  characters), status filtering and bounded pages. Billing viewers can also
  search exact authorized issued invoice numbers, open an exact invoice and return to the same requests, or open the
  related payment/credit history and return to their original results.
- **View my requests for this invoice** now opens the same request tracker
  inline, scoped to the verified issued or previously issued voided invoice.
  Drafts and other customer invoices are not accessible. Settings-only users
  can follow their own billing questions but cannot search or see invoice
  metadata or use invoice-specific filters. Every read rechecks persisted
  grants, current active customer account, requester, and exact invoice scope.
- All counts and rows share one repeatable-read observation of the existing
  Help Support Request and published Billing Support Resolution records.
  Internal notes, staff identity and raw request descriptions stay outside
  the projection. Submission and customer responses remain in the existing
  Help Center and platform support workflow; no separate case table,
  duplicate submission, financial posting or notification is introduced.
  The read-only query has no ledger, provider or audit-write side effects.
- Only authorized published responses are rendered. New tests address
  mixed categories, literal search, tied timestamps, exact counts,
  pagination, invoice scope, revoked grants, same-tenant peers and other
  tenants, settings-only users and legacy Help Center history. No migration
  is required; migrated PostgreSQL CI and browser acceptance remain required.
  Live payment, actual autopay, production QuickBooks synchronization, real
  notification delivery, merging, deployment and final release audit remain
  deferred.

### Batch 64 — Customer subscription contract history and exact financial activity

- **Subscription → Subscription contract history** lists the account's
  historically contracted subscriptions with exact matching counts, recorded
  status and UTC start-date filters, stable 25-row pages, refresh and recovery
  from an empty page. Active/suspended/expired contracts are included; cancelled
  contracts require recorded active/suspended lifecycle evidence or a previously
  issued invoice. Pending records and cancelled unactivated proposals are
  excluded. Existing contiguous successor previews are unchanged.
- The current contract, recorded renewal preview and historical register share
  the same recorded terms projection, including the legacy plan-version
  fallback, capacity allowances and included modules. History distinguishes
  recorded status from the actual term window at observation. Activation date
  is shown only when a lifecycle event was recorded. The register describes
  last recorded terms (including activated amendments), not reconstructed
  historical prices, historical entitlements, current access or invoice totals.
- **View financial history for this contract** opens existing invoice history
  scoped to the exact subscription ID, not an inferred date range. Payments,
  credits, invoice-detail links, date/currency filters, totals and both CSV
  exports retain that scope; **Clear contract filter** removes only the contract
  restriction. **Back to contract history** returns to the original view.
  Unissued invoice drafts remain invisible. Foreign subscription IDs yield
  no matching financial records.
- The contract register and full filtered CSV require current persisted
  organization-wide billing.read on the active linked customer account.
  No approval reasons, actor identities, proposal contents or internal terms
  notes are returned. CSV exports use the existing formula-safe formatter and
  record actor, filter/date range, observation time, row count and SHA-256.
  Over-limit exports require narrower dates and create no completed receipt.
- Tests address pagination, activation visibility, cancelled unactivated
  records, tenant and persisted-grant isolation, strict filters, CSV scope
  and digest, exact financial history and balance totals. No database migration
  or changes to payment, ledger, subscription lifecycle or entitlement writes
  are introduced. Disposable PostgreSQL CI and real-browser acceptance
  remain required. No live payments, actual autopay, production QuickBooks
  synchronization, real notification delivery, merging, deployment or final
  release audit.

### Batch 66 — Customer contract billing schedule and approved amendments

- **Subscription → Review billing schedule and approved amendments** opens one
  shared contract detail panel for the current contract or any historically
  contracted subscription in the authorized history. It is not a payment
  execution or invoice creation workflow.
- The schedule reuses the existing finite monthly/annual billing boundaries
  and approved amendment pricing rules. It identifies ended/current/future
  periods separately from recorded contract status, displays calculated base
  amounts (not invoices, actual balances, due dates or promised future
  charges), and marks unresolved/partial pricing for review. An incomplete
  schedule is disclosed; at most 120 schedule periods are generated.
- Exact account and subscription scope applies to issued invoice history
  including previously issued voids. Unissued drafts and voided drafts are
  excluded. Exact coverage and overlapping history are distinguished; existing
  invoice detail opens from the schedule and returns to the selected contract.
- Filter periods by UTC start date, current/future versus ended, and presence
  of issued invoice history; use 25-row pages and export all matching bounded
  periods. Approved seat amendments reuse the same existing status and date
  workflow with an exact contract filter and an account-wide view. Separate
  CSV exports record their scope, observation timestamp, counts and SHA-256
  in the existing tenant audit trail. Private approval reasons, draft invoice
  details and internal billing blockers are not returned.
- Strict server-side filters and persisted organization-wide billing.read apply
  to all reads and exports; foreign or uncontracted selections return the same
  unavailable result. Test coverage checks scope, pricing, invoice concealment,
  export receipts and revoked permissions on the migrated disposable database.
  No new migration, payment execution, autopay, production accounting sync,
  real notification delivery, deployment, merging or final release audit.
  Browser acceptance remains deferred.

### Batch 67 — Consolidated training evidence history

- **Training management → Training evidence history** replaces the separate
  recent-100 assessment disclosure and unbounded completion-history download.
  Completion records and manager-only assessment attempts remain distinct
  views; a passing attempt is not an official completion, certificate,
  qualification or competency decision.
- One server-side selector supports literal multiword search, exact assignment,
  employee and course scope, inclusive UTC event dates, attachment availability
  (including missing or no longer available) or assessment outcome/publication
  binding filters. Both views have exact filtered counts, a transaction-observed
  timestamp, stable 50-row pages, refresh and empty-page recovery.
- Assignment rows open their exact evidence history, and evidence rows return to
  their exact assignment. Existing completion and lifecycle commands and
  immutable records are unchanged. The assignment list itself pages its
  existing snapshot in groups of 50; the verification queue and employee drill-in
  clear unrelated exact selection filters. Completion history is loaded only
  when requested, not alongside every assignment-management request.
- Completion history retains organization-wide training.read, and employee
  names require existing personnel.read. Assessment history retains the
  organization-wide training.manage boundary of the old report. Reasoned CSV
  exports additionally require both training.read and training.manage, use
  the same exact scope and a 10,000-row limit, and capture actor, reason,
  scope, observation, row count and SHA-256 in the append-only audit trail.
  No assessment answers, publication contents, storage identifiers, file
  contents or private provider information are returned. An attachment's
  availability is a current observation, not evidence of its historic review.
- A mismatched assessment/assigned publication or inconsistent employee/course
  binding is labeled for review, never treated as proof that completion is
  eligible. The existing completion service remains the authority. Existing
  legacy read API contracts are preserved; no schema migration, notification
  delivery, live payments, actual autopay, production QuickBooks sync,
  merge, deployment or final release audit. Migrated database CI and browser
  acceptance remain required.

### Batch 68 — Governed reporting history and reviewed finalization

- Reporting & Analytics now uses one tenant-scoped chronological report history
  instead of separate capped execution and finalized-report lists. Exact report
  definition, literal code/name/execution-ID search, finalized state and inclusive
  UTC date filters use a consistent observation, exact counts and stable 50-row
  pages with refresh and empty-page recovery.
- Opening a history row or executing a report opens the precise immutable
  snapshot. It distinguishes result groups from records represented, shows the
  original filter and digest, and checks both the execution and any finalized
  copy before exposing results. A malformed, altered or mismatched snapshot is
  labeled for review and cannot be finalized or exported through the governed
  workflow. Existing historic summary-digest encodings remain readable.
- Finalization requires organization-wide report.read and report.manage,
  same-origin requests, the reviewed execution SHA-256 and a nonblank reason.
  The existing finalize endpoint now requires these two review fields as well;
  the report history read/detail routes are additive. A duplicate/racing
  finalization cannot create a second record. Source records and existing
  immutable evidence are not rewritten.
- An authorized finalized CSV download verifies both stored snapshots,
  neutralizes spreadsheet formulas, retains headings for zero-result reports,
  returns a SHA-256 of the exact bytes, and records the actor and hash in the
  audit trail. Legacy list-read contracts remain available; the workspace uses
  the new metadata-only paginated read.
- Added focused regression coverage plus guarded migrated PostgreSQL route
  evidence in the existing CI workflow. No new workflow or schema migration.
  The two existing governed report sources (quality-event and equipment status)
  are retained; no new report-source catalog is claimed. Browser acceptance and
  release-wide verification remain outstanding. No real delivery, live
  payments, actual autopay, production QuickBooks synchronization, merging,
  deployment or final release audit is authorized by this batch.

### Batch 69 — Expanded governed QMS reports and source access

- Batch 68's three PostgreSQL integration jobs failed while creating a
  synthetic organization: the fixture's 51-character login code exceeded
  the migrated 50-character maximum. Shortened the fixture prefix without
  changing the production database constraint, rerouting tests, or treating
  those failures as passes. Corrected candidate must independently pass CI.
- Expanded the approved catalog from two to seventeen status-summary sources:
  quality events, equipment, document identities, quality records,
  personnel, training assignments, CAPA actions, risk assessments (latest
  per risk), audits, audit findings, management reviews, management review
  actions, PT events, validation projects, inventory lot disposition,
  supplier qualification (latest per active supplier, including unassessed),
  and QA plans. Counts are record-state observations, not compliance,
  qualification, attestation or evidence of successful completion.
- A single typed catalog defines UI labels, units, source read permissions and
  approved status filters. SQL uses fixed server-owned relations and bound
  tenant/status arguments; risk and supplier filters apply after selection
  of the latest revision. The additive enum/index migration preserves all
  historic executions and finalized reports. No provider-related migration.
- Organization-wide source read access is now required in addition to
  report.read, including legacy definitions, saved views, execution history,
  finalized lists, detail, finalization, and CSV. This intentionally tightens
  previous report-only grants; loss of source access removes its report
  metadata, counts and artifacts. Writes still require existing manage
  permissions where applicable, and CSV requires report.export.
- An explicit manager action creates or reuses one standard report
  definition per tenant/source (unique code, one creation audit receipt).
  Compatible existing definitions are reused; conflicting or inactive
  reserved codes require manual selection or a custom definition. No
  automatic mutations on reads. Report history filters by permitted source,
  with human-readable source/record-unit labels. Existing custom definitions
  and stored evidence are preserved.
- Guarded migrated PostgreSQL CI now executes all seventeen source contracts,
  verifies tenant isolation, latest revision counts, access revocation across
  history and CSV, and concurrent standard definition creation. Local
  regression and exact-head CI verification are tracked separately. No
  deployment, merge, real notification, live payments, actual autopay,
  production QuickBooks synchronization, or final release audit authorized.
- Development-completion estimate and open work: see
  [QMS development progress](development-progress.md).

### Batch 70 — Exact customer payment and credit review

- Customer financial history now opens the exact payment receipt or credit
  memo, rather than requiring the customer to reinterpret an invoice's full
  activity register. Statement payment/credit and reversal rows open the same
  original transaction record, not the statement event or invoice identifier.
- The customer-only read route validates the kind and UUID, requires persisted
  organization-wide billing.read, derives the account from authenticated
  scope, and returns private/no-store data. Foreign/missing/wrong-kind records
  are indistinguishable. No provider references, private reasons or reviewer
  identities are exposed.
- The exact current ledger view distinguishes original and net applied amounts,
  recorded/received/applied UTC timestamps, payment method and reversal state.
  It explicitly does not establish bank or provider settlement. Existing
  invoice navigation remains available; returning restores the list's applied
  filters, page and trigger focus without reloading its state.
- Reused one exact, tenant-scoped settlement projection for the view and
  current customer/platform documents. Receipt copies now identify the exact
  payment and show status and net applied amount (matching credit memo
  semantics); legacy receipt fields and audit-digested CSV/print/PDF download
  routes remain. No new financial writes or migrations.
- Added route-access and rendering tests and expanded the existing guarded
  migrated PostgreSQL commercial billing integration to exercise initial and
  reversed records, exact identifiers, wrong kinds, missing records, and
  cross-tenant denial. Local test run: 2,608 passed, 200 guarded tests skipped;
  TypeScript and targeted ESLint passed. Exact-head migrated DB and browser
  acceptance pending. No live payments, actual autopay, production QuickBooks,
  real notifications, deployment, merge, or final release audit was enabled.

### Batch 71 — Exact transaction support handoff and reusable links

- Added validated, mutually exclusive receipt/credit/invoice links to the
  existing Billing Center. Customers can copy the exact transaction link,
  open its related invoice, or start a Help Center billing request from its
  verified detail. Link possession never grants access; every financial
  record is read through persisted organization-wide billing permission.
- The existing Help Center checks both invoice and transaction before
  enabling submission, displays original and net applied amounts as current
  ledger observations, and permits explicitly removing unavailable context
  rather than silently converting an invalid link into an invoice-only
  request. The request stores identifiers only, not copies of provider
  references, bank information, private reasons or financial amounts.
- The same existing support request, response, assignment and follow-up
  workflow is reused. The optional structured reference must match an
  issued/currently or previously issued invoice in the requester's account;
  the existing idempotency key binds the exact payment or credit reference
  as well as the original request fields. Submission is audited atomically.
  General and invoice-only requests remain compatible.
- Added an additive migration with nullable reference columns, kind/category
  constraints, composite invoice/transaction foreign keys, scoped indexes
  and an immutable-reference trigger. It preserves existing requests and
  financial history; no migration rewrites, new ledger writes or new
  workflows. The requester's own history and billing worklist expose linked
  transactions only under current billing authorization; search can match
  authorized transaction IDs. Platform billing support can open the exact
  current audited transaction document; support-only roles cannot see the
  structured identifier. The existing minimized billing worklist CSV adds
  transaction kind and ID without private notes or responses.
- Local regression: 2,630 passed, 201 guarded tests skipped; TypeScript and
  changed-file ESLint passed. Route/render coverage exercises link validation,
  malformed and ambiguous contexts, same-origin submission, permission
  boundaries and request compatibility. The existing guarded commercial
  billing PostgreSQL integration adds exact replay/conflict, both kinds,
  wrong invoice/tenant, requester and staff permissions, revocation, audit
  and database reference-immutability cases. Exact-head migrated PostgreSQL
  and authenticated browser acceptance remain pending. No live payment,
  actual autopay, production QuickBooks, real notification delivery,
  deployment, merge or final release audit is enabled.


### Batch 72 — Governed QMS report current-record follow-up

- Shared server-owned population for all 17 governed summary sources supplies
  both counts and current record references, including latest risk assessments
  and active supplier latest qualification/UNASSESSED state. An execution-scoped
  endpoint requires fresh report and organization-wide source permission, the
  exact verified execution digest and a status group present in the stored
  result. Repeatable-read count and bounded 50-row pages use one observation;
  the response is private/no-store and contains only approved identifiers, status
  and fixed internal record destinations. No schema changes or writes.
- The existing report history workspace opens a read-only follow-up panel with
  original stored count, current count and UTC observation time; it never
  asserts historical membership. Stable ID ordering, paging, refresh, and a
  return to the exact reviewed execution replace manual cross-register searches.
  Fourteen sources link to existing tenant-authorized record workspaces (child
  actions carry their exact stored parent); documents, records and personnel
  display approved references without an invented deep link. New tabs preserve
  the follow-up context. Historical result/finalized CSV evidence is unchanged.
- Added route, schema/route-link and render tests, plus guarded migrated PostgreSQL
  coverage across all 17 source projections, changed counts after source updates,
  exact digest, pagination, tenant isolation, revoked scope, malformed parameters,
  and minimal record disclosure. No unaudited export or historical mutation.
- Live payments, actual autopay, production QuickBooks, real delivery, deployment,
  merge and final release audit remain disabled/deferred.
- Final local regression: 2,636 passed / 202 guarded skips (446 passing,
  16 skipped files), 0 failures; TypeScript and changed-file ESLint passed.
  The expanded migrated PostgreSQL cases and authenticated browser acceptance
  require exact-head verification; no deployment is necessary to run CI.


### Batch 73 — Integrated document folders and Navy & Orange visual modernization

- Batch 72 checkpoint `ed0068008b7ab3413b7ae6f2d9d35c06be5034d9`: all nine
  GitHub Actions runs succeeded (CI 53071184598, 53071189671, 53071189740;
  security 53071189779, 53071189596; SQL migration 53071189620, 53071189751;
  fixtures smoke 53071189619, 53071189736).
- The controlled-document library now presents tenant-scoped nested folders,
  All documents, Unfiled, counts of document identities, combined text/status
  filters and cursor pagination in one register. Counts are direct membership,
  not total folder descendants or revision counts. Authorized staff can add
  missing laboratory folders in one explicit action: Administrative, Technical
  (Pre-analytical, Analytical, Post-analytical), Validations, Quality Assurance,
  Safety, Regulatory and Accreditation, Forms and Templates. No new schema or
  automatic document classification; existing placements are retained.
- Folder administration opens from the integrated navigator: create, rename,
  relocate, remove empty folders, place documents or return them to Unfiled.
  Tenant and authorization checks, authenticated same-origin commands, audited
  idempotent placement, and established revision/history rules are retained.
- Navy & Orange replaces the earlier Slate & Teal proposal per the user's
  selection. Shared controls, navigation, cards, tables, login, help and platform
  administration styling updated; training assignment dates and status no
  longer break into individual characters. Shared styling is not a separate
  redesign of every individual screen. Authenticated visual and responsive
  acceptance remain pending.
- Added hierarchy and server-render component tests, permission coverage, and
  guarded migrated PostgreSQL route coverage (including concurrent additive
  setup, exact revision pages, isolation, no-op audit and unfiled behavior).
  Draft only; live payments, actual autopay, production QuickBooks, real delivery,
  deployment, merge and final release audit remain disabled/deferred.
- Risk assessment: grouping a document changes discoverability (not approval,
  effectiveness or retention). Mitigations are explicit opt-in setup, direct
  counts and Unfiled visibility, server-derived tenant context and authorization,
  audit entries on real placement changes, and unchanged revision identities.
  Check folder names/placement, keyboard navigation, narrow layouts, contrast,
  and large-library behavior in candidate acceptance before release. Folder
  administration still uses the existing tenant catalogue; very large tenants
  may need server-side paginated placement search. No compliance claim.

- Final local regression: 2,645 tests passed / 204 guarded skips; 448 files
  passed / 17 skipped, zero failures. The focused design/folder suite passed
  all 16 tests. TypeScript and changed-file ESLint passed. Exact-head migrated
  PostgreSQL and authenticated visual acceptance remain pending.

### Batch 73 supplemental typography refinement — readability

- Retains the selected Navy & Orange palette while strengthening body text,
  table headers, document title/number metadata, folder counts, labels, help,
  login, platform administration and governed evidence picker. Ordinary body
  text uses medium weight, supporting metadata semibold and headings bold.
  Shared supporting text is now `#405064` instead of `#56677a`, and older
  pale neutral metadata colors use the shared token. Key register/type
  metadata, status labels and form controls are 12–14px; narrow registers
  retain scoped horizontal scrolling. No global force-bold or change to
  workflow status colors; neutral status and amber due-date text contrast
  are strengthened, preserving their meaning.
- Added a static regression requiring at least 7:1 contrast between shared
  body/supporting text and normal light surfaces or sidebar metadata and
  navy surfaces, and at least 4.5:1 for key interactive/accent pairs and
  neutral status text; honors the user's preferred higher-contrast system
  setting. These checks are design-token checks, not full accessibility
  certification. Verify authenticated rendering, zoom, clipping and keyboard
  navigation during candidate acceptance.
- Alternative Navy & Green, Navy & Red, and Slate & Teal palettes were shown
  as concept previews only; the application remains Navy & Orange unless
  another palette is selected explicitly. No schema, API, permission,
  regulated behavior, payment, deployment, merge or release audit changes.

- Local verification: 2,646 passed / 204 guarded skips (448 passing, 17
  skipped files), zero failures; focused visual/folder checks 8/8; typecheck,
  changed-file ESLint and parsing of eight changed stylesheets passed.


### Batch 74 — Exact report-to-library destinations and financial history reliability

- Batch 73 original checkpoint `88d20bf4df743846c2f9955ff220f771afe44b04`:
  all nine GitHub workflow runs succeeded. Navy & Orange and the approved
  higher-contrast typography remain unchanged.
- Completed the remaining three governed summary follow-up destinations.
  Controlled document identities open the existing library, filtering by exact
  tenant-scoped document UUID (all matching revisions, not an assumed current
  revision), intersecting folder, search, status and cursor filters. Quality
  records open the existing register with an exact optional UUID filter shared
  by count, row pages and reasoned audited CSV; exports record the applied
  record UUID. Personnel opens the existing tenant-authorized roster filtered
  by exact employee UUID, including inactive/terminated records. All three can
  clear the linked scope to browse their ordinary libraries. Unavailable IDs
  show empty states rather than falling back to an unrelated record.
- All 17 governed source types now have real fixed destinations, with child
  actions still requiring their stored parent. No new source grant, schema
  migration, invented revision, mutation, historical membership claim or
  redundant register. The existing document and record endpoints enforce
  current read grants and authenticated organization. Tests include exact
  identity/folder intersection, invalid/duplicate ID filters, foreign-tenant
  and revoked-grant denial, exact count/export scope, and all source links.
- Client financial history accepts a response only for the applied filter,
  page and refresh cycle; mismatched transaction kinds/pages or invalid
  pagination metadata are rejected. Errors, totals, row actions and CSV
  controls cannot be inherited from an older observation. Export uses the
  query captured at the user's click, with a synchronous duplicate-submit
  guard and scope-bound error feedback; invoice focus returns to the
  original control if present, otherwise the history heading.
- No live payments, actual autopay, production QuickBooks synchronization,
  real notification delivery, deployment, merge or final comprehensive audit.
  No production data writes. Browser acceptance and guarded migrated database
  verification remain separate.
- Risk assessment: a stale or mistargeted follow-up could cause review of the
  wrong source record or an incorrectly interpreted financial result. Exact
  UUID filters inside the existing authorized tenant reads, visible linked
  scope, explicit clearing, no implicit fallback, and request-keyed
  financial observations mitigate this risk. The source library is a current
  view, not historical report evidence; any subsequent write or export
  retains its original grants, audit requirements and server-side validation.
  Verify actual deep-link, clear-filter, keyboard and export behavior on the
  authenticated candidate; no claim of production validation.
- Local final regression: 2,650 passed / 205 guarded skips (449 passing,
  17 skipped files), zero failures; 13 focused tests passed. TypeScript,
  changed-file ESLint and diff checks passed. All three typography
  checkpoint migrated PostgreSQL jobs succeeded; 7/9 complete workflows
  were successful at staging, with remaining CI build/restore checks pending
  if not yet completed. Batch 74 migrated PostgreSQL and browser acceptance
  remain outstanding.


### Batch 75 — Governed bulk document filing and exact invoice contract review

- Replace the folder manager’s unbounded document catalogue and one-document
  placement UI with a tenant-authorized identity register: literal title/number
  search, exact folder/unfiled filtering, deterministic 50-row pages, counts
  and observation timestamp from a repeatable-read transaction. Folder
  navigation opens filing in the current selected scope. The existing
  catalogue and legacy single-document API remain compatible but are no
  longer called by the folder manager.
- Select up to 50 distinct identities on the current page, preview their
  destination and provide a filing reason before confirming. Server binds
  organization and actor, requires document.read + document.create, locks the
  document identities in canonical order, validates all targets and expected
  placements, and commits changes and individual audit events together.
  Rows already at the destination are safe no-ops; conflicting different
  placements abort the entire request. Revision hashes, effective versions,
  approvals, signatures and acknowledgments are not modified. The check
  compares observed current folder identity (not a complete intervening
  placement-history version); return-to-same-folder history is retained in
  the existing audit trail. No automatic classification or live migration.
- Invoice detail resolves the invoice’s exact recorded subscription within the
  same authorized billing transaction and existing historical activation
  scope. Show last-recorded terms and load that contract’s existing read-only
  schedule only when expanded. Never substitute the current subscription or
  reconstruct invoice-time pricing; unissued records and foreign accounts
  remain unavailable. Reuse the existing terms/schedule and CSV path rather
  than introduce a duplicate financial workflow.
- Keep Navy & Orange tokens, strong typography and explicit review. Scope
  changes clear selection, prevent stale rows from being submitted, and
  refresh navigation counts after filing. Browser/keyboard acceptance is
  still required; no demo or production tenant changes were made.
- Local regression: 2,656 tests passed / 206 guarded skips (451 passing, 17
  skipped files), zero failures; 14 focused tests passed. TypeScript,
  changed-file ESLint and diff checks passed. Added guarded migrated database
  coverage for 60-identity pagination, literal search, exact folder/tenant,
  duplicate/stale selection, concurrent placement, audit reasons, unchanged
  revision, exact issued/voided invoice contract and revoked/foreign access.
  Guarded database tests require disposable CI; no live database accessed.
- No schema migration, live payments, actual autopay, production QuickBooks
  sync, real delivery, deployment, merge or final release audit. Estimate
  remains 18.5/20 (92.5%) because this batch improves already-scored areas
  but does not close another partial functional area.


### Batch 76 — Integrated draft filing, bounded attachment selection and invoice contract activity

- Write a controlled draft directly into an optional verified folder, with the
  current library folder preselected. Unfiled remains available. Creation
  with a folder requires the existing document.create and organization
  document.read grants and same-origin browser request; the document identity,
  first draft revision, creation audit and initial placement audit commit
  within one transaction. A missing/foreign folder or denial leaves no draft
  or audit residue. Reuse the existing placement transaction helper; no
  change to version approvals, distribution or signatures.
- The document register now uses bounded database joins and exact relational
  folder/unfiled predicates, rather than expanding every document identity
  in a folder into an in-memory list. Search title, number and type literally
  and case-insensitively; cursor ordering remains creation date + exact ID.
  Explicit duplicate/unknown query inputs are rejected; current tenant
  remains server-derived. No schema migration.
- Replace each file row's first-25-drafts dropdown with a single focused,
  searchable 25-revision cursor-paged picker for the chosen available file.
  Require read plus create grants; candidate list includes only unbound draft
  revisions and their observed lock. Clear selections on query/page/refresh
  changes; verify the selected lock, current revision state and file again
  before invoking the existing attachment command. Keep focused exact-draft
  upload/binding and allow return to the attached draft. No scanner bypass,
  new storage writes in tests or replacement of existing attachments.
- From invoice detail, reuse the exact recorded contract's approved
  amendment history on demand; retain the existing schedule export.
  Schedule distinguishes the current invoice from other issued/voided
  invoice links. Other invoices open in a new tab at the exact authorized
  destination, preserving the original review. Validate contract identity,
  requested page and pagination metadata before rendering; guard duplicate
  schedule/amendment exports. Never substitute a different subscription or
  use calculated schedule values as payment amounts.
- Risk assessment: scope loss or stale candidate could attach a file or
  place a document incorrectly; same-transaction placement, existing tenant
  grants, expected lock, status and scan enforcement, scoped cursors,
  explicit exact revision selection and append-only audit mitigate this.
  Browser/keyboard acceptance including folder-picker failure and concurrent
  edits remains open. Verify performance under realistic tenant volume; no
  production-scale benchmark is claimed.
- Local full regression: 2,663 passed / 207 guarded skips (452 passing,
  17 skipped files), zero failures. 30 focused tests passed; typecheck,
  changed-file lint, CSS parse and diff check passed. Added guarded
  migrated PostgreSQL coverage for atomic initial folder placement/rollback,
  foreign or unavailable folders, permission and origin denial, attachment
  filter/lock, 30-draft pagination, wildcard literals and tenant isolation.
  Batch 75 exact-head all nine GitHub workflows succeeded. Batch 76 remote
  verification pending at staging; no live database accessed.
- Navy & Orange and stronger typography retained. No live payments, actual
  autopay, production QuickBooks synchronization, real delivery, deployment,
  merge or final release audit. Overall planning estimate remains 18.5/20
  (92.5%) rather than a production-ready claim.


### Batch 77 — Direct document folder context and applied billing observations

- Read the exact controlled document identity's current folder and available
  hierarchy paths in a tenant-scoped repeatable-read observation. The new
  `view=placement` request accepts only one exact document ID, requires
  organization document.read, uses no-store, and denies foreign or missing
  identities. It reads no other document titles or version content.
- Display current folder inside the existing revision detail for all readers.
  Browse the exact folder in the existing library and clear conflicting
  report/search filters; protect unsaved draft content before leaving.
  Authorized creators can change folder or unfile the identity with a
  required reason and expected prior folder. Reuse PLACE_DOCUMENTS with a
  single identity; the same atomic placement/audit checks apply to every
  revision. Refresh current placement and folder counts after success or
  uncertainty; no new mutation path, version change or schema migration.
- Statement previews bind the result to endpoint, period, currency, page,
  ledger revision and refresh. The staff endpoint echoes only the authorized
  requested account ID, and the UI verifies it. Reject inconsistent totals,
  page metadata, wrong-period/currency rows and malformed signed movements.
  Hide outdated previews and actions during refresh/errors. CSV/print/PDF
  use a successful current applied preview; downloads still re-read the
  authorized ledger and are not immutable snapshots. Existing reconciliation
  and exact invoice/transaction review are retained.
- Contract history echoes the normalized applied status/date filters and
  validates the response, count, page, dates and statuses. Reapplying,
  reopening or refreshing invalidates the prior observation; use the
  existing audited CSV endpoint with a synchronous duplicate-click fence.
- Risk assessment: wrong-document filing or stale billing results could
  mislead users. Exact IDs, tenant authorization, prior-folder conflict
  checks, required reason, append-only audits, applied-scope checks, and
  current-only actions mitigate these risks. Read-only permission remains
  separate from create permission. Browser/keyboard acceptance and
  production-scale measurement remain open.
- Local regression: 2,687 passed / 208 guarded skips (454 passing, 17 skipped
  files), zero failures; 76 focused tests passed. TypeScript, changed-file
  ESLint, CSS parse and staged diff checks passed. Guarded migrated database
  verification includes exact identity paths, read-only access, foreign
  identity denial, strict request scope, conflict/audit and unchanged
  controlled revisions plus contract-filter and staff-account response
  evidence. No live database accessed; guarded integration requires CI.
- Batch 76: six of nine GitHub workflow runs succeeded at staging, three
  CI runs pending; no failures observed. Batch 77 remote checks pending.
  Navy & Orange retained. Live payments, actual autopay, production
  QuickBooks synchronization, real delivery, deployment, merging and final
  release audit remain disabled/deferred. Estimate 18.5/20 (92.5%).


### Batch 78 — Current-workflow manual and Help candidate source

- Reconcile every one of the 16 UM-QMS-001 section sources and 19 existing
  Help topics through the Batch 77 workflow checkpoint. Centralize the
  updated guidance and explicit section/topic mapping; retain prior
  authority boundaries. Include document hierarchy, initial and bulk
  filing, exact identity context and eligible attachment selection, personal
  work/review queues, quality/operational source records, linked follow-up,
  current billing statement and contract observations, and sandbox limits.
- Add a platform-help-management-only, no-store candidate manifest that
  displays exact ordered manual section text, linked Help topics, section
  and article SHA-256 fingerprints and a combined deterministic source
  fingerprint. This is source review, not a database release inventory.
- Require the fingerprint observed by the author before manual assembly,
  Help baseline assembly or the existing separately controlled Help
  publication operation; reject missing/changed source before database
  transactions. Preserve the existing immutable revision and draft/effective
  release controls and publication checks. Record the accepted fingerprint
  in assembly audit evidence; existing Help status/preview returns the
  candidate fingerprint without changing its data shape.
- Add explicit current-source displays and guarded submission/preview
  controls to the platform manual and Help panels. No automatic assembly,
  publication, effective-date change, real customer notification, or
  migration. Browser acceptance and independent documentation approval
  remain open. Candidate hashes are not signatures or compliance evidence.
- Risk: stale or inconsistent guidance could mislead an operator or be
  assembled into the wrong candidate release. Shared typed coverage, exact
  ordered source fingerprints, server permission checks, stale-source
  rejection before writes, and existing append-only revision history and
  explicit publication controls mitigate this risk.
- Batch 77 exact checkpoint `64def6158c4e603b65cc5c2490f4720c2c07d604`:
  all nine GitHub workflow runs successful. Batch 78 local final regression:
  2,690 passed / 208 guarded skips (455 passing, 17 skipped files), zero
  Vitest failures; TypeScript and changed-file ESLint passed; 205 non-DB
  script tests passed. Isolated PostgreSQL script attempts could not connect
  to the unavailable local test database; migrated integration remains
  pending on exact-head GitHub CI. No live
  database accessed, no merge, deployment, actual autopay, live payment,
  production QuickBooks synchronization or final release audit.
- Estimated implementation coverage advances to 19/20 equal-weight areas
  (95%); final user acceptance, documentation approval and live activation
  are excluded from that planning measure.


### Batch 79 — Exact transaction support and verified billing observations

- Connect the existing requester-owned billing worklist to exact payment receipts
  and credit memos. Require the complete invoice/transaction scope, active billing
  read permission and a verified recorded settlement within the current account.
  Apply the same scope to paginated rows and counts; reject malformed, wrong-kind,
  wrong-invoice and foreign transaction links. Preserve requester isolation and
  staff/private request boundaries. Open the referenced transaction from the
  account worklist and return to that view; inline related requests reuse the
  existing cases and published responses instead of introducing a second queue.
- Bind approved seat amendment and staff payment/credit activity results to the
  applied filters, exact recorded contract/account, page and expected counts.
  Refuse mismatched or malformed results before rendering source links or enabling
  export; re-applying identical filters refreshes the observation. Staff reference
  search remains private to the authorized view, not persisted in audit metadata.
  Existing exports retain server authorization and audit controls.
- The Batch 78 exact checkpoint `d10285bafa8abb82195e89300d309ae3445009be`
  finished six successful and three unsuccessful workflows. The failed migrated
  PostgreSQL assertion expected only `{published: 0}` although the Batch 78
  publication response intentionally includes the exact documentation source
  fingerprint. Correct the assertion to require both; preserve all existing
  authorization, immutable history and controlled publication checks.
- Risk: stale cross-account or cross-transaction observations could lead to
  incorrect record follow-up or financial exports. Exact server-side account,
  transaction and requester verification and fail-closed applied response
  matching mitigate the risk; no financial or regulated history is changed.
- Extend route, response-validation and migrated PostgreSQL regression coverage
  for exact scope, requester isolation, permission revocation, filter/page
  echoes and scope mismatch. Local Vitest regression: 2,731 passed, 208 guarded
  skips (455 passing / 17 skipped files), zero failures; final TypeScript and
  changed-file ESLint passed; 205 non-database Node script tests passed.
  Final targeted regression including updated sources and route tests: 80 passed.
  The new migrated database assertions and corrected Help assertion require
  exact-head CI. Authenticated browser acceptance remains open.
- Update shared manual/Help guidance through Batch 79. No assembly, content
  publication, data migration, live payment, actual autopay, production
  QuickBooks synchronization, real delivery, merge, deployment or release audit.
  Estimated implementation coverage remains 19/20 equal-weight areas (95%),
  pending further closure of billing and external integration scope.

### Batch 80 — Integrated invoice activity and verified reconciliation

- Add a lazy, exact-invoice activity timeline to the current invoice detail. Use
  the same effective-date ledger event source as statements and reconciliation,
  narrowed at each SQL branch by the verified invoice and customer account.
  Issued and voided invoices only; persisted organization-level billing read
  permission, no caller-selected account, private/no-store, repeatable read.
  Show original issue, void, payment, credit and both compensating reversal
  movements, effective and recorded UTC dates, exact-cent running balance,
  current independent ledger balance and a discrepancy warning. Include earlier
  effective receipts recorded after the invoice period; no retroactive erasure.
- Bounded 50-event pages and recovery of empty out-of-range pages. Open existing
  receipt/credit detail for original or reversed movements without leaving the
  invoice; return to the same timeline. Preserve detailed payment/credit filtering
  and Help Center's no-duplicate-support mode. No new ledger writes or duplicate
  financial records.
- Export complete exact-invoice activity as a bounded 10,000-event CSV. Recompute
  at download time, deny oversize rather than truncate, record invoice/account
  authorization, event count, observation time and SHA-256 of the actual file in
  the existing audit event transaction. Omit private reference text, internal
  row identifiers and provider details from the CSV.
- Validate reconciliation period, currency, page, exact staff account echo and
  signed reconciliation arithmetic, exception counts and row scope before
  displaying linked invoices or enabling export. Retain no-difference vs
  offsetting discrepancy semantics, duplicate export fence and audited exports.
- Risk: incorrect invoice or account binding could misdirect financial review
  or disclose another customer's activity. Narrow source predicates,
  persisted-grant authorization, exact response validation, repeatable-read
  observations, audited exports and minimized columns mitigate this risk.
  No bank/processor settlement assertion, migration, live payment, actual
  autopay, production QuickBooks, delivery, documentation publication, merge,
  deployment or release audit. Shared manual and Help source updated, not
  published. Estimated development remains 19/20 (95%).
- Batch 79 exact checkpoint `df42e07d3ec42ed81a1ea2c4f87eab694cbaff14`:
  seven of nine workflow runs successful at observation; all three migrated
  PostgreSQL integration jobs succeeded, including the Batch 78 Help assertion
  correction. Two CI verify jobs still running at observation.
- Local Batch 80 full regression: 2,772 Vitest passed / 208 guarded skips
  (459 passing / 17 skipped files); zero failures; 205 non-database Node script
  tests passed. Final focused rechecks (55 tests), TypeScript and changed-file
  ESLint passed. New migrated PostgreSQL integration assertions require exact-head CI;
  isolated local PostgreSQL runtime unavailable. Authenticated browser
  acceptance remains open.

### Batch 81 — Folder-scoped controlled document register

- Authorized document readers with organization-wide report export access can
  download the complete revision metadata register directly from the library.
  One shared filter contract covers direct folder placement (including Unfiled),
  exact linked identity, literal title/number/type search and lifecycle status.
  Pagination is intentionally excluded. Include full folder paths, revision and
  document identity, lifecycle state, author and dated metadata, not document
  contents, attachment storage keys, signatures or review comments.
- Repeatable-read observation, tenant-owned folder and revision predicates,
  bounded 5,001-row query, explicit 5,000-revision limit (no silent truncation),
  formula-safe CSV, exact UTC observation and append-only audit with row count,
  scope and SHA-256 of served bytes. Missing or foreign folder fails closed;
  audit write failure prevents CSV delivery. No schema migration.
- Reuse the existing Navy & Orange document library controls. Disable the
  download while the applied library query is loading or failed; cancel stale
  responses upon scope change. Exports are metadata observations, not controlled
  file exports, finalized reports or assertions of regulatory compliance.
- Risk: stale filters or incorrect tenant scope could disclose or misclassify
  controlled metadata. Mitigate with shared query predicates, server-side
  permission checks, exact folder context, consistent observation and evidence.
  Manual/Help source updated but not published. No device/provider actions,
  payment execution, actual autopay, production QuickBooks, merge, deployment,
  live notification delivery or final release audit. Score remains 19/20 (95%).
- Exact Batch 79 and Batch 80 checkpoints each passed all nine GitHub workflow
  runs. Batch 80 head: `e610b32f489b8883691c89d4f5879f82070e558b`.
- Local Batch 81 full regression: 2,785 Vitest passed / 209 guarded skips,
  zero failures; 205 non-database Node script tests passed; TypeScript and
  changed-file ESLint passed. Migrated PostgreSQL integration for the new
  register and authenticated browser acceptance remain pending.

### Batch 82 — Hierarchical document scope and operational revision filters

- Document readers may explicitly include the selected named folder and its
  descendants in the same library register. Direct placement remains the
  default. Unfiled and All documents cannot request descendant expansion.
  Descendant IDs are resolved by recursive SQL inside the selected tenant, using
  a deduplicating UNION and the existing parent/placement indexes; page limits
  and opaque revision cursors are preserved. Folder badges remain direct
  identity counts; the selected scope shows the separate subtree identity
  count, not a revision or filtered-result count.
- Add Current and in-process (draft, in review, approved, effective) to hide
  superseded and retired revisions without altering them. Add Review date passed
  for effective revisions with a recorded review timestamp earlier than the
  database observation time; this criterion does not assert assignment state
  or periodic review completion. Keep the existing review queue authoritative.
- The library and authorized complete CSV share scope, search, lifecycle and
  linked-document predicates. Audit explicitly records the inclusion mode,
  current filter, row count, UTC observation and actual file digest. CSV
  verifies returned scope membership, lifecycle and exact linked identity for
  each row; the 5,000 revision cap, permission checks and no-store remain.
  A folder change resets the subtree toggle and pagination; direct detail
  browsing and filing remain exact. No revision, placement or review is
  modified by selecting these read filters. Reuse Navy & Orange styling.
- Risk: ambiguous counts or incorrect descendant scope could mislead quality
  review or disclose metadata. Mitigate with tenant-scoped relational traversal,
  explicit controls and counts, shared filters, UTC observation, per-row
  checks, export audit and tests. No migration or live tenant mutation. Shared
  manual/Help source updated but not published. No payment activation, actual
  autopay, production QuickBooks, delivery, merge, deployment or release audit.
  Implementation coverage remains 19/20 (95%).
- Batch 81 exact checkpoint `4f48aaa0ee0eb6c24a3da6cd79a2dfb48e35c3b5`:
  all nine GitHub workflow runs succeeded, including migrated PostgreSQL
  document-register integration.
- Local Batch 82 full regression: 2,793 Vitest passed / 210 guarded skips
  (462 passing / 17 skipped files), zero failures; 31 final focused tests,
  205 non-database Node script tests, TypeScript, changed-file ESLint and CSS
  parsing passed. New migrated PostgreSQL and authenticated browser
  acceptance remain pending.

### Batch 83 — Unified customer billing requests
- Submit from invoice, receipt, credit, billing request history, subscription
  capacity/renewal and payment settings in a single in-place dialog; use the
  existing Help request API and requester-owned history, not a new ticket
  store. Exact invoice and receipt/credit references are checked on the
  server against current customer scope and permission. Capacity/renewal
  questions use a topic/subject rather than a new contract association.
- Preserve underlying billing context, return focus to the invoking control,
  refresh open requester history on confirmation, and provide a direct
  reference to the confirmed request. For an uncertain response, preserve
  immutable request bytes and the submission UUID in the open dialog;
  retries reuse both. Warn before abandonment and require history review
  acknowledgement before starting another submission after an ambiguous
  response followed by a rejection. Browser family only, no card/bank
  details, secrets or patient data. Prevent mis-scoped payment preview.
- Existing Help Center intake uses the same transport; no schema migration,
  delivery, provider activation, billing ledger mutation, live checkout,
  actual autopay, production QuickBooks, merge, Railway deployment or
  release audit. Maintain the approved Navy & Orange theme and update
  shared draft Help/manual guidance without publication.
- Batch 82 exact checkpoint `fea8bbc55afc822628957331a11ee800ff46cd1b`:
  all nine GitHub workflow runs succeeded. Batch 83 implementation
  coverage remains 19/20 (95%); authenticated browser acceptance remains
  a separate gate.
- Local Batch 83 regression: 2,811 Vitest passed / 210 guarded skips
  (464 passing / 17 skipped files), zero failures; 28 focused support
  tests and 7 focused documentation tests passed; TypeScript,
  changed-file ESLint, CSS parsing and 205 non-database Node tests passed.
  Extended migrated integration covers lost-response replay against the
  real request route with exact receipt context. Local PostgreSQL
  integration is guarded; remote checks remain separate.

### Batch 84 — Exact requester billing request detail
- From My billing requests, transaction history or a confirmed submission,
  open a single in-place read-only dialog. View the full request reference,
  original description, current lifecycle timestamps, priority and customer-
  facing published response. Refresh re-reads the exact request and refreshes
  the existing list; closing preserves current filters, pagination and
  underlying record, with invoking-control or billing-heading focus return.
- Extend the existing billing request GET API with an exact requestId mode
  (mutually exclusive with list filters); optional invoice and transaction
  scopes share the existing scope verification. The exact lookup is
  requester- and organization-bound and billing-category only. The
  original question appears only on exact detail, not in history rows,
  search, audit or exports. No internal notes, identities, assignment,
  diagnostic context, provider data, or submission keys are projected.
  Settings-only roles can read their own unscoped detail without financial
  reference metadata; explicit invoice/transaction lookup requires billing.read.
- Reject stale/mismatched request, invoice or transaction observations and
  unexpected fields before rendering. No cache; abort superseded reads.
  Existing Help navigation remains available outside Billing, including if
  billing access is revoked; no new ticket store or mutation.
- Risk: incorrect request scope or private note disclosure. Mitigate with
  precise server projection, requester and organization predicate, exact
  association checks, permission redaction, strict response validation and
  unit plus guarded migrated database tests. No schema change; no production
  payment, provider, notification, publication, deployment or merging.
  Authenticated browser acceptance is deferred. Maintain Navy & Orange.

- Batch 83 exact checkpoint `841dc03f3886c560d87ab5bab7a11008ac79eab8`:
  all nine GitHub workflow runs succeeded, including the migrated
  database idempotency and exact receipt integration.
- Local Batch 84 regression: 2,824 Vitest passed / 210 guarded skips
  (466 passing / 17 skipped files), zero failures; 26 initial focused
  tests plus the final duplicate-response regression in the full suite,
  TypeScript, changed-file ESLint, CSS parsing and 205 non-database Node
  tests passed. New exact-detail migrated assertions remain gated.
  Implementation coverage remains 19/20 (95%).

### Batch 85 — Training assignment register (core QMS)
- Move the assignment table's search, exact assignment/employee/course
  filters, lifecycle and UTC due-state filters to one server-side register.
  Stable 50-row pages and repeatable-read counts replace the table's local
  full-array filter. Expose no-deadline assignments and explicit course
  selection. The register read and export do not wait for the full overview;
  existing governed action selectors still use their existing assignment
  data and must be ready before action navigation; this is not yet a full replacement
  of all training workspace loads.
- The manager-only awaiting-verification predicate shares the exact
  assignment/employee/course/publication evidence join with existing
  verification; an earlier passing attempt remains valid after later
  failures. A mismatched version or unrelated assignment does not qualify.
  Read-only viewers cannot infer manager assessment results or query the
  verification worklist. Personnel READ is independently required for
  employee names/numbers and name search. Server-side completion checks,
  governed files, lifecycle and audit controls remain unchanged.
- Authorized training READ + MANAGE users can export all rows matching
  the applied filter scope (up to 10,000), not only a screen page; server
  re-reads at export in repeatable-read transaction and records reason,
  filters, count, UTC observation and SHA-256 digest with the audit event.
  CSV formula escaping; no cancellation narratives, answers, raw course
  content or storage identifiers. Browser checks digest before download.
- Risk: incorrect due-date interpretation, tenant leakage, mismatched
  verification evidence, stale UI or unauthorized export. Mitigation:
  tenant-bound joins and strict permission gates, exact filter echo,
  validated page rows and explicit UTC observation, cancellation of
  superseded requests, no-store, shared count/export SQL, export origin
  check and audit. No schema migration, new record store, completion or
  provider activation. Navy & Orange maintained; draft guidance updated.
  Authenticated browser acceptance and exact-head CI remain separate.
- Batch 84 exact checkpoint `6a09c4096cd4435c8cf71f0fa54e4dda21b9056b`:
  all nine GitHub workflow runs succeeded, including migrated exact
  requester detail and permission boundaries.
- Local Batch 85 regression: 2,833 passed / 211 guarded skips
  (468 passing / 17 skipped test files), zero failures; 24 final focused
  register, API, visual and documentation tests passed. Final changed-file
  TypeScript and ESLint, CSS parsing and 205 non-database Node script tests
  passed. New migrated training-register integration is guarded locally.
  Implementation coverage remains 19/20 (95%).

### Batch 86 — Training dashboard and exact action handoffs (core QMS)
- Replace full assignment-history and organization-wide assessment evidence
  downloads from Training Management with tenant-scoped repeatable-read UTC
  grouped counts (overall and by course; by employee only with personnel
  READ). Cancelled assignments are excluded; the six lifecycle/due buckets
  reconcile and manager-only awaiting-verification counts use the same
  pinned-publication predicate as the register. The client rejects malformed
  projections, mismatched bucket totals, duplicate groups and restricted
  information. Existing personnel/course catalogs and competency coverage
  still have their own load paths; no claim of universal pagination.
- Replace redundant full-list completion/lifecycle assignment selectors with
  Training actions → Find open assignments and row actions on the paged
  register. The All open assignments filter includes outstanding assignments
  with each due state, independent of the deadline. Each completion or
  lifecycle form freshly reads the exact open assignment; missing or closed
  records cannot open the form. Assessment evidence is fetched only for that
  exact assignment; the legacy API remains available for other callers.
  Refresh resets the selected form; save and back navigation refresh the
  register. No alteration to eligibility, evidence-file, audited lifecycle
  or optimistic deadline version controls.
- Risk: incorrect aggregate counts, employee identity disclosure, stale/mis-
  scoped target, or missing assessment evidence. Mitigated by shared UTC state
  SQL, strict same-tenant joins and permission gates, exact role-scoped and
  reconciled projections, request cancellation, keyed observations, existing
  authoritative mutation checks, focused unit tests and guarded migrated
  database tests. No new schema or live integration, publication, deployment,
  merge or release audit. Navy & Orange and governed draft guidance retained.
  Authenticated browser acceptance remains to be performed.
- Local Batch 86 regression: 2,838 passed / 212 guarded skips
  (469 passing / 17 skipped files), zero failures. Seventeen focused tests
  passed; TypeScript and changed-file ESLint passed. The expanded summary and
  exact-action migrated PostgreSQL assertions require the isolated CI database.
  Implementation coverage remains 19/20 (95%).

### Batch 87 — Dated requester billing history and audited metadata CSV

- My billing requests, invoice-scoped and transaction-scoped history share
  inclusive UTC submission-date filters, exact status and search counts,
  stable pagination, and a complete matching metadata download. Pending
  edits and the current page do not change the applied export scope.
- The existing requester-only support query and verified financial scope
  are reused. The export rechecks current grants in the authenticated
  transaction, refuses over 10,000 matching rows, and fails closed for
  unavailable invoice/transaction scope. Settings-only users can export
  their own request metadata with no financial reference projection.
- Same-origin POST requires a reason; the export contains subject, priority,
  lifecycle timestamps, response availability and authorized references,
  not descriptions, response text, internal notes or diagnostics. CSV formula
  escaping, private no-store, SHA-256 headers and a transactional audit receipt
  bind the fresh result. The browser verifies the digest before download.
- No parallel help system, schema change, live payment, autopay, production
  QuickBooks synchronization, real delivery, publication, merge or deployment.
  Authenticated browser acceptance and the final comprehensive release audit
  remain deferred.
- Local Batch 87 regression: 2,843 passed / 212 guarded skips
  (469 passing / 17 skipped files), including 81 focused tests; TypeScript
  and changed-file ESLint passed. The expanded guarded PostgreSQL scenario
  covers 51 matching requests across three pages, dates, exact invoice
  scope, requester and role isolation, redaction, audit count and digest.
  It requires migrated CI; local isolated PostgreSQL was unavailable.

### Batch 88 — Server-paged risk register and audited current-assessment metadata (core QMS)

- The Risk Management register no longer downloads the entire tenant register
  and risk narratives. The 50-row server-paged current-assessment metadata
  view shares exact search (literal multi-term number/title/process/owner),
  selected owner (all or authenticated requester), current, high/critical,
  overdue, due within 30 days inclusive, retired and all views. Counts
  reconcile across the selected search/owner scope (high and due counts
  overlap the current count); the server derives the observed UTC day.
  Sort current before retired, score descending, due date, then UUID.
- Opening a risk, including from an exact report link, loads only its exact
  description, current assessment and immutable history. Creation and detail
  fetch separate role-gated active owner options; readers receive none.
  Returning to the register preserves applied filters. Stale observations
  are discarded and an out-of-range page recovers after a record changes.
  Existing creation/reassessment permissions, revision-lock conflict
  protection, and signed-linked-quality-event closure rules are preserved.
- Read + manage permission and a same-origin explicit export reason are
  required for the complete matching metadata CSV (up to 10,000 rows).
  Counts and rows use the same repeatable-read latest-assessment query;
  export excludes descriptions, controls, rationale and historic revisions.
  Formula-safe CSV, private no-store, SHA-256 header verification and
  transactional audit receipt record observed scope, count, digest and reason.
- Risk: stale assessment/owner count, tenant leakage, unverified export or
  wrong-record mutation. Mitigations: authenticated organization and actor,
  tenant-constrained latest joins, strict request and response schema,
  count/row/date/sort validation, bounded paging and export, exact detail
  and revision receipts, retained authoritative mutation checks. Existing
  history and CAPA are unchanged. No migration or new record store; no
  payment/autopay/production QuickBooks action, notification delivery,
  document publication, deployment, merge or final release audit.
  Authenticated UX and isolated migrated integration remain separate gates.
- Local Batch 88 regression: 2,869 passed / 213 guarded skips
  (472 passing / 17 skipped test files), including 33 focused tests.
  TypeScript and changed-file ESLint passed. New guarded migrated tests cover
  54 risks, two pages and UUID tie-breaks, latest revision/owner transitions,
  UTC due scopes, literal search, foreign-tenant and grant denial, redaction,
  full matching CSV and digest/audit receipt. Isolated PostgreSQL unavailable
  locally; exact-head CI and authenticated browser acceptance remain pending.
  Overall implementation estimate remains 19/20 (95%).

### Batch 89 — server-paged personnel register and direct job assignment

- Replaces the Personnel Management workspace's simultaneous unbounded employee,
  job description and tenant assignment loads with a 50-row tenant-scoped register.
  Employee status, literal name/number/status search and active assignment coverage
  (assigned, unassigned, missing primary) are applied in the database. Exact counts
  and page rows share a repeatable-read snapshot and deterministic ordering.
- Opens one exact employee from the library or an existing report link. Active
  assignments and full historical assignments page separately; existing governed
  status changes and end-assignment actions remain attached to exact records.
  Direct job assignment requests only tenant-owned active job code/title options
  on demand, rather than downloading job narratives. Existing create/status/
  assignment mutations, authorization, duplicate prevention and audit remain authoritative.
- Adds explicit manager-only filtered CSV, not just the visible page: bounded
  10,000 records, formula-safe metadata, no linked login IDs or assignment
  narratives. Requires organization-wide personnel read/manage, an export reason,
  same-origin request and transactional SHA-256 receipt with observed scope/count.
  Browser validates response scope and digest before downloading, does not retry
  unconfirmed mutations, and recovers an out-of-range page.
- Legacy GET APIs remain for existing consumers; no schema migration or alternative
  record store, no external provider action, charge, autopay, production QuickBooks,
  notification delivery, document publication, deployment or merge. The controlled
  manual and Help source guidance is reconciled. Authenticated browser acceptance
  remains outstanding; job options are loaded only when needed and are not paged.
- Batch 87 exact checkpoint passed all nine workflow runs; Batch 88 last observation
  seven succeeded, two general CI runs in progress; no unsuccessful runs; all three migrated PostgreSQL CI jobs passed. No prior
  results are assumed for the new head. Local final verification: 2,887 passed / 214 guarded skips (475 passing / 17 skipped test files), including 18 focused tests; TypeScript and changed-file ESLint passed.
  Guarded migrated test covers 52 employees and 52 assignment-history rows,
  active/ended history, tenant/role scope, literal search, complete matching CSV
  and transactional audit receipt. Disposable PostgreSQL is unavailable locally;
  migrated integration remains an exact-head CI gate. Overall implementation
  estimate remains 19/20 (95%), not validation or release readiness.

### Batch 90 — consolidated credential and qualification evidence registers

- Replaces both unbounded personnel evidence/employee loads and duplicated
  workspaces with one shared tenant-scoped 50-row register. Current, active-employee
  due/expired (inclusive 30-day UTC boundary), all-history, literal employee/type
  search and exact employee scope share snapshot-consistent counts and rows.
  Expiring entries sort first with deterministic tie-breakers.
- Resolves exact record focus, prior and successor renewal links server-side,
  without downloading unrelated evidence. A validated projection identifies
  the actual linked successor even when it is outside the visible page.
  Renewal is an exact, freshly read eligible record action; existing
  append-only renewal, scope, date and file eligibility checks remain authoritative.
- Recording new evidence opens the Batch 89 server-paged active/inactive employee
  chooser only on demand, followed by the existing governed evidence picker.
  A confirmed save opens the newly recorded exact entry; uncertain writes require
  reload and review before retry. Legacy API consumers remain supported.
- Adds explicit, same-origin manager-only CSV for the entire matching register
  (10,000-row cap, reason, formula-safe cells, SHA-256 audit receipt and browser
  digest verification). Exports exclude credential numbers, issuing authorities,
  qualification scope text, linked account identifiers and file references.
  Audit records store kind, view, exact employee filter if used, hashed search,
  observed UTC scope, row count and digest.
- Retains organization-wide read/manage boundaries, strict filter/row/date
  validation, immutable evidence, authoritative save checks and existing attachment
  scan gates. No schema change, live payment/autopay/production QuickBooks action,
  real delivery, publication, merge, deployment or final release audit.
- Local verification: 2,910 passed / 215 guarded skips (478 passing / 17 skipped test files), including 23 focused tests; TypeScript and changed-file ESLint passed. Guarded migrated integration covers
  both categories, each with 57 evidence entries (51 due over two pages), explicit
  renewal links, UTC threshold, future/inactive exclusions, literal search, exact
  employee and foreign-tenant denial, manager export grant, redaction and
  transactional audit digest. Local disposable PostgreSQL is unavailable; CI
  and authenticated browser acceptance remain pending.
- Batch 88 passed all nine exact-head workflows. Batch 89 had 6/9 successful, 3 pending and 0 unsuccessful at last observation; all three migrated PostgreSQL integration jobs passed.
  The controlled manual and Help source guidance has been reconciled. Overall
  implementation estimate remains 19/20 (95%), not release readiness.

### Batch 91 — exact regulated record workspace and verified downloads (January 1, 2027)

- Replace nested row action menus with one freshly loaded exact-record detail,
  accessible to read-only roles and linked reports without reusing library filters.
  Return to the preserved library search/page. Confirmed creation opens the new
  exact record; unconfirmed writes require reload/review.
- Keep the existing 50-row server-paged filtered register, observing the exact
  applied scope, count/page, current organization capabilities and retention
  classification before displaying actionable data. Load minimal record-type
  choices independently only when browsing or creating, not in exact detail.
  Remove internal file IDs from the register projection; show linked/available
  as distinct observations. Existing files are never removed.
- Exact archive and selected legal-hold actions remain server-authorized,
  require reasons, and use the canonical retention policy and hold guard.
  Validate the exact selected retention entity and policy/hold associations;
  private hold narratives stay in the separately authorized admin detail.
- Exact file export requires both read and export access. The attachment
  includes its exact record ID and SHA-256; register CSV includes the canonical
  applied-filter digest and byte digest. The browser verifies the actual bytes
  and scope before initiating a download. Same-origin JSON, private no-store,
  formula-safe metadata, bounded export and reason/audit receipt retained.
- No schema migration, provider activation, actual payment/autopay or production
  QuickBooks synchronization, real delivery, merge, deployment or release audit.
  Navy & Orange theme and improved typography are unchanged.
- Guarded migrated integration covers 260-record paging, exact record and
  cross-tenant identity, type option scope, metadata minimization and exact
  retention detail validation. Authenticated browser acceptance and migrated
  PostgreSQL verification of this checkpoint remain pending. The development
  estimate remains 19/20 (95%), not release readiness.
- Local regression: 2,932 tests passed / 215 guarded skips (482 passing /
  17 skipped test files), including 33 focused tests. TypeScript and
  changed-file ESLint passed. No local migrated PostgreSQL test database.
  Batch 89 passed 9/9 exact-head workflow runs; Batch 90 had six successful
  and three still in progress at the most recent verification.


### Batch 92 — bounded equipment register and exact compliance operations (January 2, 2027)

- Replace repeated full-equipment downloads with 50-row server-side pages,
  literal search, status and UTC compliance attention/hold/recall views.
  Observe page/count, filters, organization capability and date classifications
  in a single repeatable-read snapshot; validate the exact response in the browser.
- Open record detail directly from the library or an exact report reference.
  Return to the preserved library scope; no missing target silently defaults to
  another instrument. Operational history uses exact 50-row pages with stable
  ordering and supporting-file presence instead of file IDs. Existing legacy
  read endpoints remain compatible.
- Lazily mount compliance holds, calibration/maintenance evidence and schedule
  correction panels; use the same bounded chooser or exact requested target.
  Refresh the selected record on changes. Confirmed registration opens the newly
  created instrument. Server-side lifecycle, evidence, assignment, hold, recall
  and quality-follow-up authorization remains authoritative; unconfirmed writes
  require review and reload rather than automatic retry.
- Equipment metadata export is manager-only, requires equipment.read and
  equipment.manage and a reason, covers up to 10,000 matching rows in the
  applied scope, uses formula-safe CSV and excludes private narratives and
  evidence IDs. The audit receipt binds scope and content SHA-256, row count
  and UTC observation. Browser verifies both digests before download.
- Risk assessment: a stale filter or wrong instrument could cause incorrect
  compliance review; exact ID/page verification, fresh authorization,
  deterministic date classification, no fallback, preserved existing
  transactional mutation/evidence guards and explicit uncertainty feedback
  mitigate that risk. Schedule correction is not completed service/evidence.
  No schema migration or new deployment/activation path.
- Batch 90 at `590354425b4ac85dda4b4ed9f751f6d23da6a504` and Batch 91 at
  `78bd429d0814a0e80d44308d7cd1c39cbcd9118c` each passed all nine exact-head
  GitHub workflow runs. The implementation estimate remains 19/20 (95%);
  no live payment, actual autopay, production QuickBooks synchronization,
  real notification delivery, merge, deployment or final release audit.
  Navy & Orange theme and improved typography remain unchanged.
- Guarded migrated PostgreSQL coverage includes 55 matching records across two
  pages, literal search, UTC due boundaries, exact/foreign tenant scope,
  separate read/manage permission, formula-safe export and transactional audit
  digest. Disposable local PostgreSQL is unavailable. Authenticated browser
  acceptance and new-checkpoint CI remain pending.
- Exact-source local verification: 2,949 full-regression passes / 216 guarded
  skips (486 passing / 17 skipped files), including 67 passing focused tests;
  TypeScript, changed-file ESLint and staged diff whitespace checks passed.

## Batch 93 — Verified customer ledger history and CSV receipts (January 2, 2027)

- Consolidate invoice, payment and credit history on one strict normalized scope
  shared by the server and browser. Preserve exact invoice and contract IDs,
  transaction/status/currency/date filters, due-date and aging filters, and
  deterministic ordering. Retain 50-row pages and reject duplicate query
  parameters and noncanonical page numbers.
- Return the applied filters and UTC database observation time in each page.
  Include the associated authorized contract ID in financial history projections;
  verify exact IDs, currency, dates, settlement/reversal arithmetic, visible
  counts, ordering, pagination and per-currency totals before enabling detail
  navigation or export. Reject inconsistent observations and show retry feedback.
  Validate the account overview's separate currency balances, UTC aging and
  payment bases and outstanding/overdue/due-soon totals before collection actions.
- Both detail and totals exports recalculate the complete authorized applied
  scope (not just a viewed page) in their own transaction. Retain formula-safe
  CSV and the existing 10,000-detail-row cap. Audit the normalized filters,
  export format, record count, UTC time, scope SHA-256 and content SHA-256
  in the same transaction. The browser checks format, filename, exact scope
  digest, delivered bytes and row count before download, reports successful
  verification, and abandons outdated requests on scope change or navigation.
- Risk assessment: stale or wrong-scope data could misstate receivables or
  cause a user to download a different financial record. Current tenant
  authorization, repeatable-read observations, UTC classification and
  conservative client-side rejection mitigate that risk. The checksum is
  delivery-integrity evidence, not a signature or bank-settlement assertion.
  No new payment, reversal, subscription mutation or external provider operation;
  no database migration. Existing governed ledger and tenant controls remain
  authoritative. Navy & Orange and higher-contrast typography are preserved.
- Local regression: 2,954 passing / 216 guarded skipped tests (486 passing /
  17 skipped files); 52 focused tests passed. TypeScript and changed-file
  ESLint passed. Added guarded migrated PostgreSQL assertions for 105 payments
  across three exact pages, contract-scoped invoice/payment/credit observations,
  detail and totals receipt verification, cross-account empty results and
  matching audit evidence. Disposable migrated PostgreSQL is unavailable
  locally; new-checkpoint CI and authenticated user acceptance remain required.
- Implementation estimate remains 19/20 (95%) under the existing planning
  rubric. Live payments, actual autopay, production QuickBooks sync, real
  notifications, deployment, merge and the independent final release audit
  remain disabled or deferred.
- Batch 92 exact checkpoint `056eef3b756742ed67a9dbe283b6e2d19468e1ae`:
  all nine GitHub Actions runs succeeded, including all three CI jobs with
  migrated PostgreSQL integration. No unsuccessful or pending runs.
  Final controlled-guidance and history focused recheck: 43 tests passed.

## Batch 94 — Consolidated verified financial downloads (January 2, 2027)

- Batch 93 exact checkpoint `118451c1501d8eb1ed09fecf3f2db09106666ae3`
  completed six successful and three unsuccessful GitHub Actions runs. All three
  failed migrated PostgreSQL jobs reported the same due-date history export
  audit assertion: the pre-Batch-93 expected metadata omitted the new
  format, scope digest, content digest and UTC observation. Retain the
  original field requirements and additionally assert all receipt fields
  against the exact delivered bytes and verified history scope in Batch 94.
  Do not reclassify that historical checkpoint as passing.
- Consolidate six tenant billing export routes: financial documents
  (invoice, payment receipt, credit memo, subscription capacity, aging,
  statement page or full period), approved amendments, contract history,
  calculated contract billing schedule, exact invoice activity, and
  commercial reconciliation. Retain existing strict authorization,
  per-route query validation, existing business-row limits and audit action
  types. Do not alter staff-side exports or Batch 93's financial history
  protocol. Scope binds the validated path identity, query parameters and
  format, including distinct page/period and currency. In the same
  transaction, attach and record SHA-256 for content and scope, formatted
  record count, exact byte count, and database UTC observation; preserve
  original business-row metadata and record the content digest as newHash.
- Replace duplicated client download handlers and direct CSV/PDF links with
  one verified customer action. Reject mismatched exact file name, MIME
  type, scope, byte count or content SHA-256, malformed or truncated CSV
  and PDF signature/ending mismatch, or invalid observation. Read at most
  the declared bytes (64 MiB maximum); format includes at most 50,000
  formatted records in addition to existing business-row limits.
  CSV counts include quoted multiline cells and intentional empty section
  dividers. PDF verification checks delivered bytes and signature rather
  than parsing text or asserting settlement. Cancel stale downloads when
  the applied observation changes, a disclosure closes, or navigation hides
  the source. Preserve direct printable HTML navigation, now with a
  server-side audit receipt; browser integrity verification applies to
  downloaded CSV/PDF files, not the printable page.
- Risk: mismatched documents, altered bytes or stale scope could misstate
  financial evidence. Exact current tenant-scoped reads, strict request
  and response checks, capped delivery, transactional append-only audit
  and cancellation mitigate that risk. Digests are integrity evidence,
  not digital signatures or bank/provider settlement. No migration, new
  mutation, charge, live checkout, actual autopay, production QuickBooks
  sync, real delivery, or automatic renewal activation. Navy & Orange
  and higher-contrast typography remain in place. Independent browser
  acceptance, final release audit, merge and deployment remain deferred.
- Guarded migrated PostgreSQL scenarios cover the six routes, including
  wrong-record/contract/currency/page rejection, byte and scope receipts
  and retained tenant-isolation controls. Disposable local PostgreSQL is
  unavailable. Exact-head CI must verify the new and corrected assertions.
  Implementation estimate remains 19/20 (95%).
- Exact-source local verification: 2,982 full-regression passes / 216
  guarded skips (487 passing / 17 skipped files), 56 passing focused
  download/route tests and 47 passing final focused guidance, route,
  receipt and settlement-display tests. TypeScript, changed-file ESLint
  and staged whitespace checks passed. All three Batch 93 verify jobs
  succeeded; their migrated database jobs failed the same assertion,
  corrected above. New exact-head CI remains pending.


### Batch 95 — prioritized supplier qualification register (January 2, 2027)

- Implemented ten server-scoped supplier review queues (All, Needs attention,
  Overdue, Due within 30 days, Not assessed, Conditional, Not qualified,
  Owner gap, My active suppliers, Inactive), applied exact number/name search,
  overlapping facet counts, distinct attention counts, prioritized deterministic
  50-row pages, and one UTC day for the observation. Due-soon includes today
  through day 30. Review opens the exact selected supplier regardless of list
  filters; unavailable records are not silently substituted.
- Risks and controls: the authenticated organization and actor are authoritative;
  the server rejects malformed, duplicate and injected filter parameters.
  Counts and rows are from a repeatable-read transaction. Active-only attention
  and current active owner criteria align with work queues and management
  review. Qualification revision, assignment version, evidence, linked quality
  permissions and purchasing authority remain unchanged. No schema migration,
  new payment/provider pathway or external delivery. Navy & Orange and
  stronger typography are retained. Run authenticated acceptance later.
- Added HTTP coverage and migrated PostgreSQL tests for filtered counts,
  overlapping queues, unavailable/foreign selections and owners, read-only
  access, current revision, deterministic pagination and no duplication.
- Development estimate remains 19/20 (95%); supplier qualification is an
  already-scored area. Live payments, actual autopay, production QuickBooks
  sync, external delivery, deployment, merge and final release audit stay disabled.
- Batch 94 exact checkpoint `0466071b26ab3a01bdb1e942c377282d6d4fe4fd`:
  all nine GitHub Actions workflows completed successfully (three CI,
  two Security, two migration-faithful integration and two fixture smoke).
  All three CI migrated PostgreSQL jobs passed, confirming the prior repair.
- Batch 95 local verification: 2,983 full-regression passes / 216 guarded
  skips (487 passing / 17 skipped files), 14 passing final focused HTTP and
  guidance tests, 30 guarded database skips in that focused run. TypeScript,
  changed-file ESLint and whitespace checks passed. No disposable migrated
  PostgreSQL locally; exact-head CI and authenticated acceptance are pending.
