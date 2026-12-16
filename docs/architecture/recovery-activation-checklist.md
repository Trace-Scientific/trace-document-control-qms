# Recovery activation checklist

Recovery remains disabled until all gates are satisfied.

- Confirm Railway ingress overwrites the configured single-address header and cannot be bypassed.
- Configure separate demo secrets, HTTPS origin, verified sender and restricted recipient list.
- Verify the exact synthetic account's email ownership independently; never infer verification from an existing email field.
- Record verification through an authorized, audited enrollment workflow. Do not backfill existing users.
- Verify recovery tokens are rejected after email changes, verification revocation, credential changes or expiry.
- Test concurrent login/reset and MFA completion/reset against PostgreSQL.
- Confirm both platform and laboratory session guards reject the opposite scope.
- Confirm reset pages and API routes are reachable without an authenticated session.
- Test restricted delivery and generic responses; never log tokens or passwords.
- Establish retention and cleanup for rate limit counters and expired tokens.
- Administrator-assisted recovery must require explicit permission, verified identity, audit evidence and session revocation; never disclose a replacement password in logs.
- Production recovery requires a separate reviewed activation change; no demo credentials or data may be reused.
