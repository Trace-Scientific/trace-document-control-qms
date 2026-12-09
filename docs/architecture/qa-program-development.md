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

## QA performance

The dashboard reads up to 100 recent programs for the selected program type. Each row counts only indicators defined directly on that program. An annual program and its monthly child programs therefore remain separate rows. An active period is an approved program containing the current UTC date. An in-review program past its end date is identified by the elapsed period, since review due dates have no separate field.

The dashboard counts measurements recorded with no data separately from indicators with zero recorded measurements. Individual reporting-period gaps are not inferred from an indicator's frequency. Linked event and CAPA counts require organization-scoped Quality Event read access. Indicator history groups observations by end month, quarter or year and preserves the original numerator, denominator and classification.

## Periodic QA summary export

The QA plan workspace can export a CSV summary for the full program or a date range inside it. This supports monthly, quarterly and annual summaries using the laboratory's program dates. A range includes measurements whose end date falls within it. Event and CAPA status reflects the time of export. The export requires `qa.read` and `report.export`, applies the usual Quality Event read gate, and records the program, selected dates, included scope and output SHA-256 in the audit trail. This live performance summary is separate from finalized inspection evidence and signed management review.
