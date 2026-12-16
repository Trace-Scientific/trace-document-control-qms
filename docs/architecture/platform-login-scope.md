# Platform login scope (issue #736)

Status: proposed; not yet implemented.

Reserve `trace-qms` as a platform login context, not a customer laboratory. Display Trace QMS. Resolve the existing human credential only through an unambiguous active platform identity and membership. Never duplicate or export password hashes. Preserve existing laboratory membership and permissions.

Persist an explicit server-side session scope and bind MFA challenges to the intended scope. Platform requests must reject laboratory sessions; laboratory requests must reject platform sessions unless a separately authorized, audited support context is established. Do not infer scope from a client header, URL, or email. Recheck active identity and membership on each platform request. Require verified MFA before issuing platform sessions. Existing sessions without explicit scope must not silently acquire platform scope; plan a controlled migration and owner recovery path before enforcement.

Reserve the login code against tenant creation and rename. Reject ambiguous identities and disabled credentials with generic errors. Apply rate limits to unknown and known identities. Password recovery must use verified delivery, expiring single-use tokens stored as hashes, session revocation and audit events without secrets.

Acceptance: synthetic platform and laboratory accounts; same email across contexts; correct and incorrect password; inactive identity/membership; missing MFA; challenge scope tampering; replay; laboratory-to-platform denial; platform-to-laboratory denial; authorized support access; reserved code collision; existing laboratory administrator workflows; recovery token expiration and reuse. Verify demo database, storage and secrets remain separate from production. Do not change production owner access until demo acceptance and a controlled recovery path are verified.
