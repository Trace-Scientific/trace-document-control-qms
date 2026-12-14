# Client Billing & Subscription Center

Approved development scope; not a release or deployment authorization.

## Client experience
- Open **Billing & subscription** from the laboratory dashboard sidebar. It appears when the active customer account is linked and the user has an organization-wide billing permission.
- Billing overview: current, outstanding, overdue and year-to-date net payments, separated by currency.
- Select a positive **Outstanding balance** to view issued invoices with a balance due in that currency, including partially settled invoices. Select **Past due** to see only overdue invoices, or use **Balance by age** to open a specific age range. Select **Outstanding** in the invoice status filter to see all currencies when no currency filter is applied. The invoice CSV uses the applied filters.
- Issued and historical invoices, including voided records; exclude drafts from customer visibility.
- Invoice detail, due dates, paid, partially paid, credited, open and overdue balances.
- Aging based on due date: current, 1–30, 31–60, 61–90, 91–120 and over 120 days. Define UTC calendar-day semantics consistently across client and platform reports.
- In **Account overview → Download an aging report**, choose **All currencies** or a single currency for CSV, printable HTML, or PDF. The overview shows when balances were retrieved in UTC. Downloads recalculate current balances and record the selected currency and snapshot time in the audit history.
- Select a positive **Due in the next 30 days** amount to open matching invoices in that currency, sorted soonest due first. When more than one currency has an amount due, the overview also offers an all-currency shortcut. The date window starts on the UTC day of the overview snapshot and runs through the next 29 days. In **Financial history → Filters**, choose **Payment due date** for any invoice date range. The CSV uses the same due-date filter and sort order.
- Payment and credit history shows the original and net amount for each entry. Use **Transaction status** to select recorded or reversed entries. The filter applies to the CSV and stays selected when switching between payments and credits. Date filters still use the original receipt or credit date. Reversed entries retain their original amount and show a zero net amount and the reversal date in UTC. Payment rows also show the recorded method.
- Downloadable invoices, receipts, credit memos and account statements with server-side authorization on every download. PDF downloads support Western European accents and common currency symbols. Printable HTML supports customer names that use other scripts.
- In **Statements**, select a currency to apply it to the opening, running and closing balances, the transaction list and all statement downloads. Leave **All currencies** selected for a statement with separate totals per currency.
- **Full statement CSV** exports the entire selected date range in UTC order. Periods above 10,000 transactions require shorter date ranges. Page downloads are available in CSV, print and PDF.
- Select an invoice number in **Financial history** or **Statements** to open invoice details. From the detail view, review the amount, net payments and credits, balance due, and UTC dates. Use **View payments**, **View credits**, or the invoice download links for supporting records. After opening payment or credit activity, select **Back to previous results** to restore the history filters and page, or **Back to statement** to resume the original statement period. **Filters** shows the applied status and date range when collapsed. Date filters include both selected UTC calendar days. Invoices can use the issue or due date. Payments use receipt dates, and credits use posting dates.
- Open a credit memo from **Financial history → Credits** in CSV, printable HTML, or PDF. A reversed memo shows the original credit, reversal timestamp and zero net applied credit. Statements link payment and credit rows to the current receipt or memo, including rows for their reversals. The statement totals and transaction dates still reflect the selected historical period.
- Choose a **Currency** in financial history to filter invoices, payments and credits. The currency stays selected when switching transaction types and applies to CSV exports.
- Use **Export invoices CSV**, **Export payments CSV**, or **Export credits CSV** in **Financial history**. The file contains all rows matching the applied filters, up to 10,000 records. Narrow the filters if the export exceeds that limit. Payment and credit exports include original and net amounts and identify reversals. Successful downloads record the export scope and row count.
- Expand **Billing help** for pointers about the current tab. The **Open billing Help Center** link opens published billing guidance when it is available and keeps support requests associated with the billing workspace.
- Subscription package, licensed modules, user capacity, renewal and next scheduled billing date when known.
- In **Subscription → Module access**, compare plan inclusion and current access in one row per module. Plan inclusion appears when a current contract is confirmed. Current access uses the same active-plan and account override rules as the application. The table identifies modules enabled through the plan, enabled for the account, disabled for the account, or unavailable. Individual users still need the relevant laboratory role.
- In **Administration → Users & access**, create and assign **Billing Contacts Only** for staff who maintain contacts. **Billing Viewer** grants financial read access. **Billing Contact Manager** grants both. Assign these roles with **Entire organization** scope.
- Billing contacts open first for users with both settings permissions. Expand **Payment settings** to check payment availability. If a save cannot be confirmed, use **Retry same submission**. When the last saved version matches the original submitter and contact list, the retry confirms it without creating a second revision. If a contact save conflicts with another edit, the draft stays visible until the user confirms a reload and the latest contacts load successfully.
- Online payments, automatic payment enrollment and reminders: separate provider configuration and acceptance; no live charges or messages by default.
- Select **Ask about this invoice** from an invoice to start a billing question, including for settled or previously issued voided invoices. **Ask for payment instructions** is available from an invoice with a balance due or from **Payment settings** while online payments are unavailable. The Help Center opens a request in the **Billing** category with an editable subject. After submitting, select **View submitted request** to open the exact request. A request opened from an invoice includes its verified invoice reference unless the customer removes it. The requester can track it under **My support requests** and open the linked invoice to review its balance and download documents. The link requires current organization-wide billing read access for that invoice. **Back to support requests** returns to the same request list or detail. Staff with **Subscription read** can see the linked invoice number in the support queue. Platform support staff can select **Billing requests only** in the support queue. Staff with **Support request**, **Organization read**, and **Subscription read** can choose **Open customer billing** to go directly to the account linked to the request. When the request has an invoice reference, **Open linked invoice** opens that invoice in a customer-scoped register. Use **Open customer billing** from that view to see the full account workspace. **Back to billing requests** restores the queue with its filters.

If a response is lost while submitting a support request, select **Retry same request**. An exact retry confirms the original submission and creates no duplicate request or audit event. **My support requests** can be opened while the original draft is preserved.

Platform staff with **Support request** and **Subscription read** can select **Resolve with customer response**, then **Publish response and close**. The requester can open the exact response from **Open support request** in the notification bell or find it under **My support requests**. The published response is retained with the closed request and produces the usual in-app closure notification. The platform audit records who published it without copying the message into the audit log.

## Platform billing contacts

In the selected customer’s **Customer billing** workspace, expand **Billing contacts** to see saved recipients and their purposes. The view requires **Subscription read** on an active platform membership and loads only the selected customer’s current contacts. Contact changes remain in the laboratory billing workspace under **Billing contacts**.

## Platform account statements

In the selected account’s **Customer billing** workspace, expand **Account statements**, choose a period, and select **View statement**. The platform uses the same UTC ledger rules as the client statement. After the first preview, narrow the results to any currency recorded on an issued invoice for that account. Select an invoice number to open the exact invoice in that customer’s register. **Back to statement** returns to the selected transaction and keeps the statement period, currency, and page. **Current document** links open the printable invoice, payment receipt, or credit memo.

Users with **Subscription read** can download the full period as CSV or the current page as CSV, printable HTML, or PDF. The downloaded statement identifies the customer and account code. Each completed download records the platform actor, account, period, currency filter, transaction count, format, and file digest. The preview creates no export event.

If you also have **Platform audit read**, select **View statement download history** to see only completed statement downloads for the selected customer. Expand a result to review the operator, date, filters, format, and file digest. Use **Back to customer billing** to return to the account.

## Platform receivables exports

In **Subscriptions & entitlements → Accounts receivable aging**, refresh the report and optionally filter by customer or currency before selecting **Export aging CSV**. A customer-focused workspace limits the download to that customer. The server rechecks platform subscription access and generates the CSV using balances at export time. The report uses UTC due dates and separates currencies. If the export exceeds 10,000 customer-currency rows, narrow the filter or open the customer workspace.

Select a positive customer balance under an age bucket or **Total outstanding** to open the matching invoices in the register. The register keeps the customer, currency, and bucket applied while searching or changing pages. It reads current balances, so refresh the aging report to reconcile invoices after a payment, credit, or reversal. Invoices due today stay current for the full UTC day. Use **Clear aging filter** to return to the report.

Each successful export records the platform actor, scope, timestamp, row count, and SHA-256 digest. The audit event excludes the search text and balances. Previewing, permission denial, and rejected requests create no completed-export event.

## Billing schedule and invoice register

Open **Preview contract billing schedules** in the customer billing workspace or across all commercial accounts. Open periods use the same pricing as draft creation, including activated seat amendments. A period on hold shows why it cannot be drafted. If the price changes before submission, refresh the schedule and review the new amount. Periods already covered by an invoice show its stored number, status and amount. The draft picker offers a replacement only when the latest invoice for that exact period was voided before issuance. The replacement receives its own invoice number and links back to the voided draft. A newly saved draft appears against its period after the schedule refreshes. Select the invoice number to open that exact record in the register, then use **Back to billing schedule** to return and refresh its status.

In **Invoice register**, combine the invoice search with **Draft**, **Issued**, or **Voided** status. The active filters stay in place after paging, issuance, voiding, or recording a payment or credit. If a change empties the current page, the register checks the previous page. **Export invoices CSV** includes all matches for the applied filters, up to 10,000 invoices. The audit records the filter scope, row count and file digest. The CSV shows balance due on issued invoices. Use **Payment due dates** to filter by an inclusive UTC date range, or select **Invoices due in the next 30 days** to load outstanding invoices due today through the next 29 UTC calendar days. The shortcut keeps the customer scope and invoice search. The shortcut sorts invoices soonest due first. In the platform customer billing dashboard, select a positive amount under **Due in the next 30 days (UTC)** to open matching outstanding invoices for that customer and currency, soonest due first. The shortcut uses the UTC day of the summary snapshot. Select **Outstanding balance** to see all issued invoices with a balance due in that currency. Select **Overdue balance** to see the subset whose due date was before the current UTC day. The register uses current balances. **Back to billing summary** returns to the amount you selected. The CSV and its audit entry include the applied date range, sort order, and any currency selected from the summary.

In **Invoice register → Invoice downloads**, platform operators with subscription read access can download the customer-facing invoice as CSV, printable HTML, or PDF. Downloads record the operator, invoice, customer, format and file digest. Voided invoices retain their visible void status if they were issued. Open **Receipt downloads** or **Credit memo downloads** on a transaction to retrieve the customer-facing copy in the same formats. The audit also records the payment or credit ID.

## Platform payment and credit history

In **Customer billing → Payments and credits**, review recorded and reversed activity across the selected account’s invoices. Filter by currency, status, invoice number, transaction reference, or inclusive UTC dates. Reference searches match any part of the recorded reference and ignore capitalization. Dates use the original receipt or credit posting date. Reversed entries retain the original amount, show zero net activity, and display the reversal date. The invoice link opens the exact register entry. **Back to payments and credits** returns to the filtered results.

Users with **Subscription read** can export the filtered activity up to 10,000 rows or open the individual receipt or credit memo. Platform results and CSVs include the recorded reference. Each completed CSV download records the account, filters, actor, row count, and file digest. For reference searches, the audit records that a search was used without retaining the search text.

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
