# Centralized laboratory QA program development

Build on existing quality events, CAPA, accreditation evidence, management reviews, PT, training and document control rather than duplicating their records.

Initial implementation sequence:
1. Tenant-scoped QA plans with period, owner, objectives and controlled approval lifecycle.
2. Versioned quality indicator definitions, laboratory-configured thresholds and measurement periods; explicit numerator, denominator and missing-data handling.
3. Pre-analytical, analytical and post-analytical categorization; site and department scope.
4. Review and action linkage to existing quality events and CAPA; evidence and audit history.
5. Dashboard, trend reporting, periodic management review and inspection evidence exports.

No default threshold is a universal regulatory requirement. Verify existing authorization, audit, and workflow conventions before implementing new records. Test tenant isolation and approval controls. Regulatory compliance and live acceptance remain separate verification activities.

## Measurement follow-up

Measurement history reads the existing `QA_MEASUREMENT` system trigger and shows the linked event, latest investigation, CAPA activity and signed closure date from the same organization. Organization-scoped `qa.read` grants measurement access. Organization-scoped `quality_event.read` is also required for the follow-up data. Event and CAPA work continues through the governed Quality workspace.

The trust boundary is the measurement history endpoint. It omits the quality-record query when the caller lacks Quality Event access. Effectiveness uses the governed closure rule of at least one passing check per completed action, with full check history available in the Quality workspace. Escalation retries retain the existing event and its original details. This read-only summary requires no new migration.
