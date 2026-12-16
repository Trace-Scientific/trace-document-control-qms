# Controlled User Manual Launch Baseline

## Controlled identity

The authoritative product manual is reserved as:

- Document code: `UM-QMS-001`
- Name: **Trace QMS Controlled User Manual**
- Owner: Trace Scientific product/QMS governance
- Release model: existing `UserManualRelease` controlled release architecture

The platform Controlled User Manual panel lists releases, assembles reviewed section revisions, retains PDF snapshots, and publishes release compositions.

## Required launch sections

1. Document control and manual governance
2. Access, authentication, and user responsibilities
3. Navigation and contextual Help
4. Document operations and controlled files
5. Review queues and approval assignments
6. Records management
7. Personnel, credentials, and qualifications
8. Training and competency
9. Quality events
10. Laboratory operations
11. Reporting and analytics
12. Administration and configuration
13. Notifications
14. Help, customer support, and controlled support access
15. Evidence handling, integrity, and prohibited content
16. Glossary and status definitions

## Release rule

Manual content is not authoritative merely because a section revision exists. A controlled release must snapshot explicit section-revision IDs, be published by an authorized platform Help manager, and reach its configured effective date before ordinary authenticated users can see it.

Review the source content against the actual launch build. In the platform Controlled User Manual panel, enter the draft version and assembly reason. The initial version defaults to `0.1`. Subsequent versions use numeric major and minor components with an optional patch component, such as `1.1` or `1.1.1`. Refreshing a draft version applies the reviewed source composition to that draft. Published and archived versions retain their original section revisions.

Generate and review a controlled PDF snapshot of the draft before opening its publication form. Enter an effective date and publication reason. Dates entered in the panel take effect at midnight UTC. If an effective time is already configured, the panel displays it for confirmation. Publication records the actor, reason, and effective time. Readers gain access when that time is reached.

## Separation

The product manual is platform documentation. It does not grant tenant permissions, replace tenant SOPs, create signatures or approvals, or modify regulated tenant records.
