# Prompt 048 — Personnel Workspace

## Slice 2 scope
This slice makes the Personnel foundation operational in the application without changing the regulated data model.

It adds:
- a Personnel Management workspace mounted only for users with `personnel.read`;
- independent `personnel.manage` gating for employee, job-description, and assignment creation controls;
- employee search and governed personnel browsing;
- active job-assignment display by employee;
- creation forms that call the authenticated, authorized, audited Personnel APIs introduced in Slice 1;
- focused workspace-visibility tests preserving least privilege.

## Integrity boundary
- no direct browser-to-database write path is introduced;
- all mutations continue through the Personnel service and persistence layer from Slice 1;
- no employee update/delete, assignment end, status transition, credential, qualification, payroll, SSN, compensation, medical, or background-check functionality is introduced here;
- historical assignment records remain append-only in this slice.

## Deferred Prompt 048 slices
- governed employee status transitions and assignment ending;
- employee credentials and expiration tracking;
- employee qualifications and evidence;
- controlled personnel-file attachments/export as needed;
- links into Training and Competency.

## Personnel save feedback

The Personnel Management workspace announces progress and blocks repeated submissions through the list refresh. Employee, job description, and assignment creation forms reset after a confirmed save. Rejected requests preserve entered values for correction. A saved change with a failed refresh still shows its success confirmation. If the response cannot confirm the outcome, the workspace directs the user to reload and review the records before retrying.

The existing personnel endpoints still enforce authorization, lifecycle rules, and audit recording. The feedback changes require no schema changes.

An identical active job assignment is rejected when the employee, job, site, department, primary flag, and assigned date match. Assignment creation checks under an employee row lock, so parallel requests cannot create the same active assignment and audit event twice. Ended assignments stay in history and can be followed by a new assignment.

Credential and qualification entry use the same confirmed-save behavior. A newly uploaded evidence file holds submission until the scan makes the file available or the user explicitly continues without it. Confirmed saves clear the form and evidence selection. Rejected saves retain both so the user can correct the entry.
