# Prompt 047 — Record Management Foundation

## Scope
This slice begins the Record Management domain defined by the approved system and database architecture after completion of Document Control expansion.

Implemented foundation:
- tenant-scoped governed record types;
- immutable quality-record identity rows;
- optional binding to an AVAILABLE private FileObject;
- dedicated `record.read` and `record.create` permissions;
- System Administrator permission migration and first-administrator bootstrap coverage;
- authenticated list/create APIs;
- append-only audit evidence for record-type and quality-record creation;
- service-level least-privilege and validation tests.

## Regulated behavior and risk controls
QualityRecord creation is append-only in this slice. No ordinary update or delete path is introduced. Record type configuration requires `administration.manage`; record creation requires `record.create`; listing requires `record.read`. Tenant identity comes from authenticated server context at the API boundary and is rechecked by the authorization service.

When a file is attached, the store verifies that the file belongs to the same tenant and is in AVAILABLE state before the record is created. Composite foreign keys preserve tenant-safe relationships to record types, files, and creator users.

Every record type and quality record creation appends an AuditEvent. Historical record mutation, disposition, archival transitions, retention events, legal-hold integration, and record-management UI are deliberately deferred to later Prompt 047 slices so this foundation remains narrow and reviewable.

## Data model
Migration `0019_record_management_foundation` introduces:
- `RecordType`
- `QualityRecord`
- `QualityRecordStatus`
- `record.read`
- `record.create`

No existing regulated document, signature, acknowledgment, audit, retention, legal-hold, or controlled-copy data is rewritten.

## Record workspace save feedback

The record workspace displays pending, confirmed, rejected, and unconfirmed changes for record creation, record type configuration, and archival. Confirmed creation clears the form and refreshes the library. A rejected save preserves form entries and makes the last controlled reason available when retrying the same archive or export in the current workspace. If a successful change cannot refresh the library, the confirmation is displayed along with a reload instruction.

The export workspace announces when a verified attachment has been handed to the browser for download. Record authorization, retention checks, file integrity verification, and audit writes remain in the existing endpoints.

The record creation form can optionally bind a file from the creator's own record uploads. Listing and uploading these files requires record creation permission. The picker waits for the private malware scan before selecting a new upload, and the existing record service checks tenant ownership and availability before binding the file. Export continues to check record export permission, verify the stored file hash, and append the export audit event.
