# Release-candidate certification checklist

Record each item as pass, fail, or not applicable with evidence and an approver.

## Build and traceability

- [ ] The reviewed dependency lockfile matches the manifest and every release
      artifact uses frozen dependency installation.
- [ ] Release commit matches the approved pull request and change record.
- [ ] CI, CodeQL, dependency audit, tests, migrations, integrity checks, runtime
      smoke tests, and container build are green.
- [ ] Requirements, risk assessment, design, implementation, and test evidence
      are traceable for changed critical functions.
- [ ] Known limitations and residual risks have documented owners and approval.

## Security and privacy

- [ ] Production secrets are present only in the approved secret manager.
- [ ] TLS, network access, database roles, session settings, and tenant isolation
      have been verified.
- [ ] High or critical vulnerabilities are resolved or formally risk accepted.
- [ ] Logs and alerts redact credentials and minimize tenant/personal data.

## Recovery and operations

- [ ] A production-compatible backup exists and its restoration procedure has
      current evidence.
- [ ] RPO/RTO, retention, monitoring, alert routing, and on-call ownership are
      approved.
- [ ] Liveness, readiness, overdue monitoring, notification recovery, rollback,
      and incident escalation have named owners.
- [ ] Deployment and rollback have been rehearsed in the validation environment.

## Quality release decision

- [ ] Validation deviations are closed or approved.
- [ ] Quality owner approves the validation evidence.
- [ ] Product/service owner approves operational readiness.
- [ ] Security owner approves residual security risk.
- [ ] Final decision, approvers, timestamps, release SHA, and environment are
      stored in the controlled release record.

## Synthetic customer acceptance

Run this scenario in the designated validation environment on the recorded
release candidate. Use two synthetic laboratory organizations, separate
platform and laboratory identities, and synthetic invoices and ledger entries.
Record the candidate SHA, environment, tester, date, observed results, and
evidence references for each step.

| Step | Expected result |
| --- | --- |
| Provision and activate | A platform operator provisions the first laboratory, records its subscription and capacity, enrolls its initial administrator, and activates the account. The administrator can sign into the correct laboratory. Platform and laboratory sessions stay separate. |
| Verify licensed modules | Give a laboratory user organization-wide QA and accreditation evidence roles. With Quality Events licensed, verify the QA sidebar link, QA workspace, and accreditation evidence access. Remove the entitlement from the synthetic contract via the approved subscription workflow or use the second laboratory with an otherwise equivalent role and an unlicensed contract. The QA link disappears and direct QA and accreditation evidence requests deny access. Check that a site-only QA grant also leaves organization-wide QA unavailable. |
| Verify QA and follow-up | Link a monthly plan to an annual plan. After independent approval, verify an overdue objective and measurement window. Record an out-of-limit measurement and an objective review, then open the linked Quality Event. Confirm repeated escalation keeps one event, QA approvers need a separate grant to record measurements or reviews, and Quality Event and CAPA deadlines retain the selected UTC calendar date. |
| Verify contracted capacity | Reach the first laboratory's recorded full-user and active-site limits. Verify that the next full-user or site addition is refused without a partial account or site record. |
| Verify billing permissions | Confirm the laboratory administrator needs an explicit billing grant. With a Billing Viewer role, confirm the sidebar and invoice, statement, and download access. With **Billing Contacts Only**, verify contact writes succeed and balances, invoices, and subscription data are denied. Verify site and department assignments for billing-only roles are rejected. |
| Reconcile the ledger | Seed issued and draft invoices, partial payments, credits, reversals and a void. Verify the statement's opening and closing balances, draft exclusion, and reconciliation of outstanding invoices across all six UTC aging buckets. Compare currency totals independently and confirm that a later reversal does not change an earlier statement. Verify the issued invoice download and its audit event. |
| Verify tenant separation | While signed into each laboratory, request the other laboratory's known synthetic accreditation evidence and invoice IDs through the normal detail and file routes. Verify denial without record details or file bytes. Keep provider synchronization, payment collection and reminders disabled throughout this scenario. |
