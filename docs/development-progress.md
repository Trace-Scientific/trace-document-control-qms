# Trace Scientific QMS — development progress

Date: January 1, 2027. Checkpoint: Batch 88 server-paged risk register and audited current-assessment metadata (draft PR #785).

**Estimated implementation progress: 95%.** This is a
planning estimate, not a requirements-level acceptance result or production
readiness percentage. The equal-weight rubric below counts an area as 1 when
its functional foundation and principal workflow are present in the draft or
main; 0.5 when substantial implementation exists but a material functional or
documentation portion remains; 0 when not implemented. It deliberately
excludes final UAT, independent security/compliance/quality approval,
deployment, merge and live-provider activation from the score. Existing code
and exact-head CI evidence are different levels of verification.

| Functional development area (equal weight) | Score | Development basis |
| --- | ---: | --- |
| Document control | 1 | Controlled versioning, effective state, retrieval, review and integrated governed folder navigation, exact report-to-document focus, bounded searchable filing, audited bulk placement, atomic initial filing and exact unbound draft selection, and direct audited folder context in revision detail (Batches 73–77), plus complete filtered, folder-scoped audited register export (Batch 81), hierarchical library scope, current/review-date filters and matching audited CSV (Batch 82) |
| Document workflows, signatures and acknowledgments | 1 | Review and approval handoffs, distribution and assigned acknowledgments |
| Records and retention | 1 | Record registry, governed export, disposition and exact linked record scope |
| Personnel | 1 | Employee, qualification, credential and assignment workflows with exact linked employee focus |
| Training and competency | 1 | Course reviews/publications, assignments, verification evidence and coverage; server-side 50-row exact assignment register, UTC due filters and audited full filtered CSV (Batch 85), server-side UTC group counts and exact open-assignment action handoffs (Batch 86) |
| Quality events and CAPA | 1 | Investigation, shared actions, accountability and follow-up |
| Risk management | 1 | Versioned assessments, governed disposition and linked CAPA; 50-row server-paged latest-assessment metadata, exact owner/due/severity filters, full matching audited CSV (Batch 88) |
| Quality assurance plans | 1 | Plans, indicators, measurements and schedule accountability |
| Equipment | 1 | Register, maintenance, calibration, holds and assignments |
| Inventory, procurement and supplier qualification | 1 | Lot disposition, stock transactions, receipt/recall and qualification |
| Laboratory methods and validation | 1 | Method versions, validation criteria, results and accountability |
| Proficiency testing | 1 | Program/event workflow, submission, scoring and linked follow-up |
| Audits and accreditation evidence | 1 | Audit register, finding actions, requirements and linked evidence |
| Management review | 1 | Reviews, inputs, decisions and governed action assignments |
| Inspection readiness and personal work | 1 | Evidence packet, readiness visibility and work-center triage |
| Reporting and analytics | 1 | Governed history, finalized CSV and 17 approved sources and current-record follow-up with all 17 exact destinations (Batches 69, 72, 74) |
| Platform administration/customer onboarding | 1 | Separate platform identity and roles, licensing and onboarding |
| Billing/subscriptions and operational follow-up | 0.5 | Substantial client and platform workflows, including exact receipt/credit review and linked support handoff (Batches 70–71), scope-bound financial history (Batch 74), exact invoice-linked contract terms and schedule (Batch 75), and related invoice and approved amendment review (Batch 76), scope-validated statement and contract previews (Batch 77), and transaction-specific requester history, verified amendment and staff activity observations (Batch 79), consolidated invoice activity with exact receipt/credit navigation, audited complete CSV, and applied reconciliation (Batch 80), and single in-place support intake with exact invoice/receipt/credit context and idempotent replay (Batch 83), plus exact, freshly authorized single requester detail and original-question/response review in-place (Batch 84), plus UTC submission-date filters and full matching requester metadata CSV with audit/digest receipt (Batch 87); residual integration and workflow gaps; synthetic only for payments |
| External integration completion | 0.5 | Provider-neutral, QuickBooks and payment rehearsal foundations; actual provider acceptance and activation gated |
| Controlled manual and Help | 1 | All 16 manual sections and 19 Help topics updated with shared current-workflow guidance, candidate preview, cross-topic coverage and source-fingerprint controls (Batch 78); controlled approval and final user acceptance remain separate gates |
| **Total** | **19 / 20** | **95% estimated implementation coverage** |

Reference: repository AGENTS.md mission; validation traceability matrices
(UR-001 through UR-033); existing commercial billing scope and batch log;
Batch 72 exact draft checkpoint `ed0068008b7ab3413b7ae6f2d9d35c06be5034d9` (all nine workflow runs succeeded) and Batch 73 integrated folder navigation and Navy & Orange visual modernization, followed by stronger typography and higher-contrast supporting text. The 20 areas are an explicitly
chosen planning denominator, not an official requirements inventory. Work
remaining in a scored area may still be material; re-score only when the
underlying scope/evidence changes. Batch 73 original checkpoint `88d20bf4df743846c2f9955ff220f771afe44b04` passed all nine workflows. Batch 74 completes the remaining three report-to-library destinations and strengthens Billing Center history display/export scoping. Batch 75 adds bounded, searchable, atomic document filing and invoice-to-exact-contract context without new ledger or provider actions. Batch 76 makes initial folder placement atomic with draft creation, removes unbounded folder-ID expansion in the library, introduces paged unbound attachment selection and reuses approved amendment history from invoice details. Batch 77 adds exact folder placement and audited identity filing directly from document detail, and scope-validated statement and contract history, with downloads gated by verified applied results. Batch 77 exact checkpoint passed all nine workflow runs. Batch 78 closes the controlled manual/Help implementation portion by reconciling all section and topic sources, making their exact draft text inspectable and binding documented assembly operations to the observed source fingerprint. Drafts are not published or approved; subsequent functional changes require corresponding guidance updates. The numerator therefore advances to 19. Batch 78 returned six successful and three unsuccessful workflow runs; each failure was the stale zero-publication result expectation, which omitted the new source fingerprint. Batch 79 corrects that expectation while retaining exact fingerprint verification, connects requester-owned transaction history with receipt/credit detail and strengthens applied-scope observations for amendments and platform activity. Batch 80 exposes one exact invoice ledger activity timeline and strengthens reconciliation preview and export scope. Batch 81 adds bounded metadata CSV export from the exact library filters with folder paths, full revision history, SHA-256 audit evidence and explicit read/export permission. Batch 79, Batch 80 and Batch 81 each passed all nine exact-head workflow runs. Batch 82 adds tenant-scoped recursive folder browsing and register export, current/in-process and review-date-passed filters, separate direct and subtree identity counts, and explicit scope validation. Batch 82 exact checkpoint `fea8bbc55afc822628957331a11ee800ff46cd1b` passed all nine GitHub workflow runs. Batch 83 integrates billing support intake from the same workspace using the existing Help request API, verified financial references and idempotent retry. Payment scope mismatches are blocked; no new request store or payment execution. Batch 83 exact checkpoint `841dc03f3886c560d87ab5bab7a11008ac79eab8` passed all nine GitHub workflow runs. Batch 84 adds an exact billing request detail projection, preserves requester and financial scope, and replaces duplicated Help navigation and response preview with one read-only detail dialog. Batch 84 exact checkpoint `6a09c4096cd4435c8cf71f0fa54e4dda21b9056b` passed all nine GitHub workflow runs. Batch 85 moves the training assignment register to server-scoped pagination and adds exact course, no-due-date and verified assessment filters and audited metadata CSV. Batch 86 removes the training management workspace’s bulk assignment and verification downloads, replacing them with grouped UTC counts, an all-open register filter and freshly scoped single-assignment actions and evidence. Existing personnel/course catalogs and competency coverage are separate loads. Regulated completion still uses server eligibility. Batch 85 and Batch 86 exact checkpoints passed all nine workflow runs each; Batch 86 head was `2589cb852ce73cdac8f4e06c5340a30da52fd0a2`. Batch 87 adds inclusive UTC submission-date filters and a complete, capped requester-owned billing history export using the existing support register, current grants and exact financial scope. It excludes request descriptions and response text, verifies the delivered SHA-256 digest, and stores an audit receipt. Batch 88 replaces the risk register’s unbounded narrative/history list with server-paged latest-assessment metadata, grouped counts at an observed UTC date, own-assignment and due/severity filters, exact detail and separate authorized editor options, and a complete audited metadata CSV. Existing append-only assessments, optimistic revision checks and signed linked-CAPA gate remain unchanged. The planning denominator and estimate remain unchanged. Do not use this estimate to claim regulatory
compliance, validation or commercial availability.

## Remaining work

1. Batch 73, its typography refinement, Batch 74 and Batch 75 exact checkpoints
   passed all nine workflow runs each. Batch 75 exact checkpoint
   `6b9a565ced4289e2fa825544a7d4348a8dfa2721` is fully CI verified including
   migrated PostgreSQL placement and invoice contract integration. Batch 76 and Batch 77 exact checkpoints passed all nine workflow runs each. Batch 82 all nine workflows succeeded, including migrated recursive folder and register scope. Batch 83 all nine workflows succeeded. Batch 84 all nine workflows succeeded. Batch 85 and Batch 86 all nine workflows succeeded. Exercise server-paged risk scopes and latest-version counts, exact record and editor handoffs, full filtered risk CSV/audit checks and existing reassessment/linked-CAPA gates; exercise dated billing request filtering, full metadata CSV and its audit receipt, and exercise server-paged register filters, CSV audit/digest, grouped UTC summary, open filter, exact completion/lifecycle handoffs and refresh/retry behavior; and exercise the in-place submit/detail dialogs, scope refresh, focus restoration, request-history refresh and uncertain submission recovery; exercise initial filing, direct folder filing/browsing, rollback, bounded attachment selection, stale lock handling, linked contract activity and current statement/contract previews and filtered document register download, optional subfolder scope and revision/review-date filters in authenticated acceptance. No folders have been created in a live tenant.
2. Finish identified Billing Center and core QMS workflow gaps, usability
   consistency and remaining cross-module report needs. Reconcile user stories
   against actual code, and remove redundant steps without weakening controls.
3. Maintain manual/Help source reconciliation as future workflows change.
   Perform controlled documentation approval and authenticated workflow
   acceptance only in the separately authorized release process.
4. After explicit authorization: perform exact-candidate acceptance,
   independent security and regulatory validation, backup/restore and
   environment readiness, merge and deployment planning. External provider
   test-mode acceptance and production integration activation are separately
   authorized actions. Live charges, actual autopay, production QuickBooks
   and real delivery remain disabled.
